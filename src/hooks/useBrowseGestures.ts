import { useEffect, useLayoutEffect, useRef } from "react";
import type { PointerEvent, RefObject } from "react";
import type { FolderNavigation } from "./useFolderNavigation";
import type { Player } from "./usePlayer";
import { desktop } from "../infrastructure/desktop";

type Press = { x: number; y: number; id: number; mouseFile: boolean; swipe: boolean };
type Pointer = PointerEvent<HTMLDivElement>;

export function useBrowseGestures(p: Player, folder: FolderNavigation | undefined,
  surface: RefObject<HTMLDivElement | null>, zoom: number, motion: boolean, enabled: boolean) {
  const press = useRef<Press | null>(null);
  const contacts = useRef(new Map<number, {x: number; y: number}>());
  const pinch = useRef(0);
  function span() {
    const [a, b] = contacts.current.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  const offset = useRef({ x: 0, scale: 1 });
  const frame = useRef(0);
  const pull = useRef({ amount: 0, timer: 0 });
  const latest = useRef({ folder, enabled, zoom, p });
  latest.current = { folder, enabled, zoom, p };

  // Native presentation samples the live bounds of the plane on style mutations.
  function paint(x: number, scale = 1) {
    const plane = p.mediaPlaneRef.current;
    offset.current = { x, scale };
    if (!plane) return;
    plane.style.setProperty("--browse-x", x + "px");
    plane.style.setProperty("--browse-scale", String(scale));
  }
  function animate(x = 0, scale = 1, duration = 240) {
    cancelAnimationFrame(frame.current);
    if (!motion) { paint(0); return; }
    const from = offset.current;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.pow(1 - Math.min(1, Math.max(0, (now - start) / duration)), 3);
      paint(x + (from.x - x) * t, scale + (from.scale - scale) * t);
      if (t > 0) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }
  function reset() {
    press.current = null;
    contacts.current.clear();
    pinch.current = 0;
    clearTimeout(pull.current.timer);
    pull.current.amount = 0;
    cancelAnimationFrame(frame.current);
    paint(0);
  }
  useLayoutEffect(() => {
    reset();
    const blur = () => reset();
    window.addEventListener("blur", blur);
    return () => { window.removeEventListener("blur", blur); reset(); };
  }, [p.media?.id, enabled, zoom, motion, folder?.overview]);
  useLayoutEffect(() => {
    const entry = folder?.direction.current;
    if (!entry || !folder || !p.ready || p.media?.path !== entry.path) return;
    folder.direction.current = null;
    if (motion && !folder.overview) {
      paint(entry.sign * Math.min(125, innerWidth * .12), .975);
      animate(0, 1, 300);
    }
  }, [p.media?.id, p.ready, folder?.overview]);

  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    let total = 0, previous = -Infinity, fired = false;
    const horizontal = (e: WheelEvent) => {
      const current = latest.current;
      if (!current.enabled || !current.folder?.canBrowse || current.zoom > 1 ||
          Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.4) return;
      e.preventDefault();
      const now = performance.now();
      if (now - previous > 220 || total * e.deltaX < 0) { total = 0; fired = false; }
      previous = now;
      total += e.deltaX * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1);
      if (!fired && Math.abs(total) >= 80) {
        fired = true;
        void current.folder.openAdjacent(total > 0 ? 1 : -1).catch(current.p.report);
      }
    };
    element.addEventListener("wheel", horizontal, { passive: false });
    return () => element.removeEventListener("wheel", horizontal);
  }, [surface]);

  return {
    wheel(event: WheelEvent) {
      if (event.defaultPrevented) return false;
      if (!enabled || !folder?.canBrowse || zoom !== 1 || event.deltaY <= 0) {
        if (pull.current.amount) reset();
        return true;
      }
      event.preventDefault();
      event.stopPropagation();
      const state = pull.current;
      clearTimeout(state.timer);
      state.amount += event.deltaMode ? 1 : Math.abs(event.deltaY) >= 60
        ? Math.max(1, Math.round(event.deltaY / 120)) : event.deltaY / 100;
      if (state.amount >= 3) {
        state.amount = 0;
        folder.showOverview();
      } else {
        animate(0, 1 - state.amount * .045, 120);
        state.timer = window.setTimeout(() => { state.amount = 0; animate(); }, 480);
      }
      return false;
    },
    down(e: Pointer) {
      if (e.pointerType === "touch" && !e.isPrimary && contacts.current.size === 1 && folder?.canBrowse) {
        contacts.current.set(e.pointerId, {x:e.clientX, y:e.clientY});
        e.currentTarget.setPointerCapture(e.pointerId);
        press.current = null;
        pinch.current = span();
        return true;
      }
      if (!p.media || !enabled || p.busy || !e.isPrimary || e.ctrlKey || e.altKey || e.metaKey) return false;
      const mouseFile = !!p.media.stillImage && e.pointerType === "mouse" &&
        !!(e.target as Element).closest(".still-image");
      if (!(mouseFile && e.shiftKey) && (zoom > 1 || (!mouseFile && !folder?.canBrowse))) return false;
      reset();
      if (e.pointerType === "touch") contacts.current.set(e.pointerId, {x:e.clientX, y:e.clientY});
      press.current = { x: e.clientX, y: e.clientY, id: e.pointerId, mouseFile, swipe: false };
      e.currentTarget.setPointerCapture(e.pointerId);
      return true;
    },
    move(e: Pointer) {
      if (contacts.current.has(e.pointerId)) {
        contacts.current.set(e.pointerId, {x:e.clientX, y:e.clientY});
        if (pinch.current > 0 && folder) {
          const delta = pinch.current - span();
          if (delta >= Math.max(42, pinch.current * .22)) {
            reset();
            folder.showOverview();
          } else if (motion) paint(0, 1 - Math.min(.15, Math.max(0, delta / pinch.current) * .6));
          return true;
        }
      }
      const start = press.current;
      if (!start || start.id !== e.pointerId) return false;
      const x = e.clientX - start.x, y = e.clientY - start.y;
      if (!(e.buttons & 1)) { reset(); return true; }
      if (Math.hypot(x, y) < 5 && !start.swipe) return true;
      const edge = Math.min(e.clientX, innerWidth - e.clientX, e.clientY, innerHeight - e.clientY) < 7;
      if (start.mouseFile && p.media && (e.shiftKey || zoom > 1 || edge || !folder?.canBrowse ||
          (!start.swipe && Math.abs(y) > Math.abs(x)))) {
        reset();
        e.currentTarget.releasePointerCapture(e.pointerId);
        void desktop.dragImage(p.media.id).catch(p.report);
      } else if (start.swipe || Math.abs(x) > Math.abs(y) * 1.25) {
        start.swipe = true;
        if (motion) paint(Math.tanh(x / 260) * ((x < 0 ? folder?.next : folder?.previous) ? 142 : 34));
      }
      return true;
    },
    up(e: Pointer) {
      if (contacts.current.delete(e.pointerId) && pinch.current) {
        contacts.current.clear();
        pinch.current = 0;
        animate();
        return;
      }
      const start = press.current;
      if (!start || start.id !== e.pointerId) return;
      press.current = null;
      const x = e.clientX - start.x;
      if (start.swipe && folder && Math.abs(x) >= 55 && Math.abs(x) > Math.abs(e.clientY - start.y) * 1.25 &&
          (x < 0 ? folder.next : folder.previous)) {
        animate(Math.sign(x) * 160, .97, 155);
        void folder.openAdjacent(x < 0 ? 1 : -1).catch(p.report).finally(() => {
          if (latest.current.p.media?.id === p.media?.id) animate();
        });
      } else if (start.swipe) animate();
    },
    cancel() { if (press.current || contacts.current.size) reset(); },
  };
}
