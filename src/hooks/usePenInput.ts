import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { appendStrokePoint } from "../domain/annotations";
import type { AnnotationPoint } from "../domain/annotations";
import { sourcePoint } from "../domain/viewport";
import { useScopedInteraction } from "./useDragTransaction";

interface Gesture { pointerId: number; mediaId: string; bounds: DOMRect; points: AnnotationPoint[]; element: HTMLElement; unregister(): void }
/** Pointer drafts never enter review history. A completed gesture commits exactly once. */
export function usePenInput(mediaId: string | undefined, enabled: boolean, commit: (points: AnnotationPoint[]) => void, flipX = false) {
  const [points, setPoints] = useState<AnnotationPoint[]>([]);
  const gesture = useRef<Gesture | null>(null), frame = useRef(0), latest = useRef({ mediaId, commit });
  latest.current = { mediaId, commit };
  const scope = useScopedInteraction();
  const cancel = useCallback(() => { const active=gesture.current;gesture.current = null;active?.unregister();if(active?.element.hasPointerCapture(active.pointerId))active.element.releasePointerCapture(active.pointerId);cancelAnimationFrame(frame.current); frame.current = 0; setPoints([]); }, []);
  useEffect(() => { cancel(); return cancel; }, [mediaId, enabled, flipX, cancel]);
  const append = (event: PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const { bounds } = active;
    active.points = appendStrokePoint(active.points, sourcePoint({ x: (event.clientX - bounds.x) / bounds.width, y: (event.clientY - bounds.y) / bounds.height },flipX), bounds.width, bounds.height);
  };
  return {
    points, cancel,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (!enabled || !mediaId || event.button !== 0 || gesture.current) return;
      const bounds = event.currentTarget.getBoundingClientRect(); if (!bounds.width || !bounds.height) return;
      event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
      const unregister=scope.registerDrag(cancel);
      gesture.current = { pointerId: event.pointerId, mediaId, bounds, points: [],element:event.currentTarget,unregister }; append(event); setPoints(gesture.current.points);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (!gesture.current) return; event.stopPropagation(); append(event);
      if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; if (gesture.current) setPoints(gesture.current.points); });
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      if (gesture.current?.pointerId !== event.pointerId) return;
      event.stopPropagation(); append(event); const active = gesture.current;
      if (active.mediaId === latest.current.mediaId && active.points.length) latest.current.commit(active.points);
      cancel();
    },
    onPointerCancel: cancel,
  };
}
