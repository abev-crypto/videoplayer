import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { nativePlayback } from "../infrastructure/nativePlayback";
import type { MediaInfo } from "../shared/contracts";
import type { NativePicturePlane, NativePictureScene, NativeRect } from "../shared/nativePlayback";
import { NativeSceneController } from "./nativeSceneController";
import { isVisibleGlassRegion } from "./nativeGlassVisibility";
import { hasPictureMargins } from "../domain/letterbox";

interface Picture {
  slot?:import('../shared/nativePlayback').NativeSlot;
  media: MediaInfo | null;
  requestId: number;
  imageIndex?: number;
  maxHeight?: number;
  enabled: boolean;
  element(): Element | null;
  viewport(): Element | null;
}
interface Options {
  available: boolean;
  wanted: boolean;
  stage: RefObject<HTMLElement | null>;
  root?: RefObject<HTMLElement | null>;
  flipX?: boolean;
  monochrome?: boolean;
  solo?: NativePictureScene["solo"];
  effectsEnabled?: boolean;
  glassRegions?: () => Element[];
  primary: Picture;
  secondary: Picture;
  additional?:Picture[];
  mode: NativePictureScene["mode"];
  opacity: number;
  wipe: number;
  report(reason: unknown): void;
  presentImage?(id: string, error?: string): void;
}
const rect = (element: Element): NativeRect => { const value = element.getBoundingClientRect(); return { x: value.x, y: value.y, width: value.width, height: value.height }; };
const clip = (a: NativeRect, b: NativeRect): NativeRect => {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) };
};
// Moving HUDs and edge controls paint one translucent DOM surface. They must not
// create a second sampled native region or participate in geometry observation.
const sampledChrome = (element:Element) => !element.closest('.hud-shell,.viewport-edge-controls,.floating-controls,.comparison-wipe-knob');

/** Sole scene writer: DOM provides geometry; native owns every composed picture. */
export function useNativeScene(options: Options) {
  const latest = useRef(options); latest.current = options;
  const controller = useRef<NativeSceneController | null>(null);
  const serial = useRef(Date.now() * 1000);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const measure = useRef<() => void>(() => {});
  useEffect(() => {
    if (!options.available) { setActive(false); return; }
    const instance = new NativeSceneController(nativePlayback, (visible, reason, scene) => {
      const primary = latest.current.primary.media;
      if (primary?.stillImage && scene?.planes.some(plane => plane.slot === "primary" && plane.image?.mediaId === primary.id)) {
        latest.current.presentImage?.(primary.id, reason ?? undefined);
        setActive(visible && !reason);
        return;
      }
      setActive(visible); setError(previous => previous === reason ? previous : reason);
    }, () => ++serial.current);
    controller.current = instance;
    measure.current();
    return () => { if (controller.current === instance) controller.current = null; instance.dispose(); };
  }, [options.available]);
  useEffect(() => { if (error) latest.current.report(new Error(`Could not present native pictures.\n${error}`)); }, [error]);
  const key = [options.available, options.wanted, options.mode, options.opacity, options.wipe,
    options.flipX, options.monochrome, options.solo, options.effectsEnabled,
    options.primary.media?.id, options.primary.requestId, options.primary.imageIndex, options.primary.maxHeight,
    options.secondary.media?.id, options.secondary.requestId, options.secondary.imageIndex, options.secondary.maxHeight,
    options.primary.enabled, options.secondary.enabled,JSON.stringify(options.additional?.map(p=>[p.slot,p.media?.id,p.requestId,p.imageIndex,p.enabled]))].join("|");
  useLayoutEffect(() => {
    let frame = 0;
    const collect = () => {
      frame = 0;
      const value = latest.current, stage = value.root?.current ?? value.stage.current;
      if (!stage || !controller.current) return;
      const viewport = rect(stage);
      if (!viewport.width || !viewport.height) return;
      const planes: NativePicturePlane[] = [];
      if (value.wanted) {
        for (const [slot,picture] of [["primary",value.primary],[value.secondary.slot??"secondary",value.secondary],...(value.additional??[]).map(p=>[p.slot!,p] as const)] as const) {
          if (!picture.enabled || !picture.media) continue;
          const imageIndex = picture.media.stillImage ? 0 : picture.imageIndex;
          const isImage = picture.media.stillImage || picture.media.sequence;
          const image = picture.element(), view = picture.viewport();
          if (!image || !view || (isImage ? imageIndex === undefined : !picture.requestId)) return;
          const imageRect = rect(image), clipRect = clip(rect(view), viewport);
          if (!imageRect.width || !imageRect.height || !clipRect.width || !clipRect.height) return;
          planes.push({ slot, requestId: isImage ? 0 : picture.requestId, imageRect, clipRect,
            image: isImage && imageIndex !== undefined ? { mediaId: picture.media.id, index: imageIndex } : undefined,
            maxHeight: picture.maxHeight || 0 });
        }
      }
      const regions = value.effectsEnabled && value.wanted ? (value.glassRegions?.() ?? []).filter(sampledChrome).filter(isVisibleGlassRegion)
        .map(element => clip(rect(element), viewport)).filter(rect => rect.width > 0 && rect.height > 0).slice(0,32) : [];
      controller.current.submit({ viewport, scale: window.devicePixelRatio || 1, planes,
        mode: planes.some(plane => plane.slot !== "primary") ? value.mode : "single", opacity: value.opacity, wipe: value.wipe,
        flipX: Boolean(value.flipX), monochrome:Boolean(value.effectsEnabled&&value.monochrome), solo: planes.some(plane => plane.slot === value.solo) ? value.solo : undefined,
        letterbox:Boolean(value.effectsEnabled&&planes.some(plane=>hasPictureMargins(plane.clipRect,plane.imageRect))),
        glass: regions.length ? { regions, radius: 16 } : undefined });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(collect); };
    measure.current = schedule;
    const resize = new ResizeObserver(schedule), mutation = new MutationObserver(schedule);
    const value = latest.current;
    // Switching a single dock from left to right can move the picture without
    // changing its size. Observe the grid tracks as well as the stage bounds.
    const grid = value.stage.current?.parentElement;
    if (grid) mutation.observe(grid, { attributes: true, attributeFilter: ["style"] });
    const elements = [value.stage.current, value.primary.element(), value.primary.viewport(), value.secondary.element(), value.secondary.viewport(),...(value.additional??[]).flatMap(p=>[p.element(),p.viewport()])];
    for (const element of new Set(elements.filter((element): element is Element => Boolean(element)))) {
      resize.observe(element); mutation.observe(element, { attributes: true, attributeFilter: ["style"] });
    }
    let glassResize: ResizeObserver | undefined, glassMutation: MutationObserver | undefined;
    let stopGlassTransitions: (() => void) | undefined;
    if (value.effectsEnabled && value.wanted && value.root?.current) {
      glassResize = new ResizeObserver(schedule);
      const observeRegions = () => {
        glassResize!.disconnect();
        glassMutation!.disconnect();
        const root = value.root!.current!;
        glassMutation!.observe(root, { attributes: true, attributeFilter: ["class","hidden","inert","open"], childList: true, subtree: true });
        const ancestors = new Set<Element>();
        for (const element of (latest.current.glassRegions?.() ?? []).filter(sampledChrome)) {
          glassResize!.observe(element);
          for (let ancestor: Element | null = element; ancestor && ancestor !== root; ancestor = ancestor.parentElement) ancestors.add(ancestor);
        }
        for (const ancestor of ancestors) glassMutation!.observe(ancestor, { attributes: true, attributeFilter: ["style","class","hidden","inert","open"] });
      };
      glassMutation = new MutationObserver(changes => { if (changes.some(change => change.type === "childList")) observeRegions(); schedule(); });
      observeRegions();
      const root = value.root.current;
      const transition = (event: TransitionEvent) => { if (["opacity","visibility","content-visibility"].includes(event.propertyName)) schedule(); };
      root.addEventListener("transitionend", transition);
      root.addEventListener("transitioncancel", transition);
      stopGlassTransitions = () => { root.removeEventListener("transitionend", transition); root.removeEventListener("transitioncancel", transition); };
    }
    window.addEventListener("resize", schedule);
    schedule();
    return () => { cancelAnimationFrame(frame); resize.disconnect(); mutation.disconnect(); glassResize?.disconnect(); glassMutation?.disconnect(); stopGlassTransitions?.(); window.removeEventListener("resize", schedule); };
  }, [key]);
  return { active: active && options.wanted, error };
}
