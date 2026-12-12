import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { Point } from "../domain/geometry";
import { clampPan, fitMedia, imageFocus, panForFocus, reframePan } from "../domain/viewport";
import type { ViewportGeometry } from "../domain/viewport";
import { useScopedInteraction } from "./useDragTransaction";
import { useInteractionSettings } from "./useInteractionPreferences";
import { interactionZoomStep,stepAcrossDefault } from "../domain/interaction";
import { defaultInteractionPreferences } from "../domain/interactionPreferences";
import { useWheelSteps } from "./useWheelSteps";
import {useViewPresentation} from './ViewPresentationProvider';

interface Options {
  containerRef: RefObject<HTMLDivElement | null>;
  mediaId: string | undefined;
  ratio: number;
  zoom: number;
  setZoom: (value: number) => void;
  wheelEnabled: boolean;
  filterWheel?: (event: WheelEvent) => boolean;
  focus?: Point;
  setFocus?: (value: Point) => void;
  flipX?: boolean;
}

export function useViewport({ containerRef, mediaId, ratio, zoom, setZoom, wheelEnabled, filterWheel, focus, setFocus, flipX = false }: Options) {
  const interactionSettings=useInteractionSettings()??defaultInteractionPreferences;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [localPan, setPan] = useState<Point>({ x: 0, y: 0 });
  const previous = useRef<(ViewportGeometry & { mediaId: string | undefined; flipX: boolean }) | null>(null);
  const pendingAnchor = useRef<{ mediaId: string | undefined; from: number; to: number; point: Point; focus?: Point } | null>(null);
  const drag = useRef<{ start: Point; origin: Point; focus?: Point; unregister(): void } | null>(null);
  const interaction = useScopedInteraction();
  const fit = fitMedia(size, ratio);
  const controlled = Boolean(focus && setFocus);
  const pan = controlled ? panForFocus(focus!, { viewport: size, fit, zoom }, flipX) : localPan;
  const presentation=useViewPresentation();
  const paintZoom=presentation?.zoom??zoom;
  const paintPan=presentation&&controlled?panForFocus(presentation.focus,{viewport:size,fit,zoom:paintZoom},flipX):pan;
  const latest = useRef({ focus, pan, fit, size, zoom, setFocus, controlled });
  latest.current = { focus, pan, fit, size, zoom, setFocus, controlled };
  const cancelPan = useCallback(() => {
    const active = drag.current; if (!active) return;
    drag.current = null; active.unregister();
    if (latest.current.controlled) latest.current.setFocus?.(active.focus ?? {x:.5,y:.5});
    else setPan(active.origin);
  }, []);
  useEffect(() => () => { drag.current?.unregister(); drag.current = null; }, []);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((current) => current.width === width && current.height === height ? current : { width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [containerRef]);

  useLayoutEffect(() => {
    const before = previous.current;
    const after = { viewport: size, fit, zoom, mediaId, flipX };
    previous.current = after;
    drag.current?.unregister(); drag.current = null;
    const pending = pendingAnchor.current;
    const anchor = pending && pending.mediaId === mediaId && pending.from === before?.zoom && pending.to === zoom
      ? pending.point : undefined;
    if (!before || before.zoom !== zoom || before.mediaId !== mediaId) pendingAnchor.current = null;
    if (controlled) {
      if (zoom === 1 && focus && (focus.x !== 0.5 || focus.y !== 0.5)) setFocus!({ x: 0.5, y: 0.5 });
      return;
    }
    setPan((current) => {
      const next = !before || before.mediaId !== mediaId
        ? { x: 0, y: 0 }
        : reframePan(before.flipX !== flipX ? {x:-current.x,y:current.y} : current, before, after, anchor);
      return current.x === next.x && current.y === next.y ? current : next;
    });
  }, [mediaId, zoom, size.width, size.height, fit.width, fit.height, controlled, setFocus, flipX]);

  useWheelSteps(containerRef,(direction,event)=>{
    const element = containerRef.current;
    if (!element || !wheelEnabled) return;
      const pending = pendingAnchor.current;
      const from = pending && pending.mediaId === mediaId && pending.from === zoom ? pending.to : zoom;
      const next = stepAcrossDefault(from,direction*interactionZoomStep(interactionSettings,event),1,interactionSettings.zoomMax??16,1);
      if (next === from) return;
      const bounds = element.getBoundingClientRect();
      const point = { x: event.clientX - bounds.left - bounds.width / 2, y: event.clientY - bounds.top - bounds.height / 2 };
      const geometry = { viewport: latest.current.size, fit: latest.current.fit, zoom: from };
      const nextFocus = controlled ? imageFocus(reframePan(
        pending?.focus ? panForFocus(pending.focus, geometry, flipX) : latest.current.pan,
        geometry, { ...geometry, zoom: next }, point,
      ), { ...geometry, zoom: next }, flipX) : undefined;
      pendingAnchor.current = {
        mediaId, from: zoom, to: next,
        point, focus: nextFocus,
      };
      if (nextFocus) setFocus!(nextFocus);
      setZoom(next);
  },{shouldHandle:event=>wheelEnabled && (filterWheel?.(event) ?? true)});

  return {
    size,
    fit,
    pan,
    paintZoom,paintPan,
    startPan(point: Point) { const unregister=interaction.registerDrag(cancelPan); drag.current = { start: point, origin: pan, focus, unregister }; },
    movePan(point: Point) {
      const move = drag.current;
      if (!move) return;
      const next = clampPan({ x: move.origin.x + point.x - move.start.x, y: move.origin.y + point.y - move.start.y }, { viewport: size, fit, zoom });
      if (controlled) setFocus!(imageFocus(next, { viewport: size, fit, zoom }, flipX));
      else setPan((current) => current.x === next.x && current.y === next.y ? current : next);
    },
    endPan() { drag.current?.unregister(); drag.current = null; },
    cancelPan,
  };
}
