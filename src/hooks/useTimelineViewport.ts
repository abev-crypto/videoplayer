import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { constrainTimeline, scrollTimelineToTime, zoomTimeline } from "../domain/timeline";
import type { TimelineAutoScroll, TimelineRange } from "../domain/timeline";
import type { PlaybackDirection } from "../domain/playbackDirection";

export function useTimelineViewport(mediaId: string | undefined, base: TimelineRange, {
  time, autoScroll, playback, isDragging,
}: {
  time: number;
  autoScroll: TimelineAutoScroll;
  playback?: PlaybackDirection;
  isDragging(): boolean;
}) {
  const key = `${mediaId}|${base.start}|${base.end}`;
  const [saved, setSaved] = useState<{ key: string; range: TimelineRange } | null>(null);
  const range = saved?.key === key ? constrainTimeline(saved.range, base) : base;
  const current = useRef(range);
  current.current = range;
  const update = useCallback((next: TimelineRange) => {
    current.current = next;
    setSaved({ key, range: next });
  }, [key]);
  useEffect(() => {
    setSaved(value => value?.key === key ? value : null);
  }, [key]);
  useLayoutEffect(() => {
    if (isDragging()) return;
    const view = current.current;
    const next = scrollTimelineToTime(view, { start: base.start, end: base.end }, time, autoScroll, playback);
    if (next.start !== view.start || next.end !== view.end) update(next);
  }, [time, base.start, base.end, autoScroll, playback, isDragging, update]);
  return {
    range,
    setRange:update,
    zoomed: range.end - range.start < base.end - base.start - .0001,
    zoom: (factor: number, fraction = .5) => update(zoomTimeline(current.current, base, factor, fraction)),
    reset: () => update(base),
  };
}
