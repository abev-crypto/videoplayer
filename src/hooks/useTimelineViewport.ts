import { useCallback, useEffect, useRef, useState } from "react";
import { constrainTimeline, panTimeline, timelineRange, zoomTimeline } from "../domain/timeline";
import type { TimelineRange } from "../domain/timeline";

export function useTimelineViewport(mediaId: string | undefined, duration: number, time: number, selection?: TimelineRange) {
  const base = selection ?? timelineRange(duration);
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
  useEffect(() => {
    const view = current.current;
    if (time < base.start || time > base.end) return;
    if (time < view.start || time > view.end) {
      const span = view.end - view.start;
      update(constrainTimeline({ start: time - span / 2, end: time + span / 2 }, base));
    }
  }, [time, base.start, base.end, update]);
  return {
    range,
    setRange:update,
    zoomed: range.end - range.start < base.end - base.start - .0001,
    zoom: (factor: number, fraction = .5) => update(zoomTimeline(current.current, base, factor, fraction)),
    pan: (seconds: number) => update(panTimeline(current.current, base, seconds)),
    reset: () => update(base),
  };
}
