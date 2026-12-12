import type { PlaybackDirection } from "./playbackDirection.ts";

export interface RulerTick {
  time: number;
  percent: number;
  major: boolean;
  label: string | null;
}

export interface TimelineRuler {
  interval: number;
  majorInterval: number;
  ticks: RulerTick[];
}
export interface TimelineRange { start: number; end: number }
export const timelineAutoScrollOptions = [
  { value: "page", label: "Move by range width" },
  { value: "follow", label: "Follow" },
] as const;
export type TimelineAutoScroll = (typeof timelineAutoScrollOptions)[number]["value"];

export function minimumIOInterval(duration: number, fps = 30): number {
  const total = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  return Math.min(total, 1 / (Number.isFinite(fps) && fps > 0 ? fps : 30));
}

/** Nullable canonical boundaries select the remainder of the original source. */
export function selectedIORange(loop: { start: number | null; end: number | null }, duration: number, fps = 30): TimelineRange {
  const total = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  const minimum = minimumIOInterval(total, fps);
  const start = Math.max(0, Math.min(total - minimum, Number.isFinite(loop.start) ? loop.start! : 0));
  const end = Math.min(total, Math.max(start + minimum, Math.min(total, Number.isFinite(loop.end) ? loop.end! : total)));
  return { start, end };
}

/** Moving a boundary clamps before its counterpart instead of deleting it. */
export function moveIORange(range: TimelineRange, which: "start" | "end", time: number, duration: number, fps = 30): TimelineRange {
  const selected = selectedIORange(range, duration, fps);
  if (!Number.isFinite(time)) return selected;
  const minimum = minimumIOInterval(duration, fps);
  return which === "start"
    ? { start: Math.max(0, Math.min(selected.end - minimum, time)), end: selected.end }
    : { start: selected.start, end: Math.min(Number.isFinite(duration) ? Math.max(0, duration) : 0, Math.max(selected.start + minimum, time)) };
}

/** Clip a displayed interval once, shared by annotation ticks and duration bands. */
export function timelineInterval(time: number, duration: number, range: TimelineRange): { left: number; width: number } | null {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0 || range.end <= range.start) return null;
  const start = Math.max(time, range.start), end = Math.min(time + duration, range.end);
  if (end <= start) return null;
  const left = timelinePercent(start, range);
  return { left, width: timelinePercent(end, range) - left };
}

export function timelineRange(duration: number, start = 0, span = duration): TimelineRange {
  const total = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  const length = Math.min(total, Math.max(Math.min(.1, total), Number.isFinite(span) ? span : total));
  const left = Math.max(0, Math.min(total - length, Number.isFinite(start) ? start : 0));
  return { start: left, end: left + length };
}
export function timelinePercent(time: number, range: TimelineRange): number {
  return range.end > range.start ? Math.max(0, Math.min(100, (time - range.start) / (range.end - range.start) * 100)) : 0;
}
export function timelineTime(fraction: number, range: TimelineRange): number {
  return range.start + Math.max(0, Math.min(1, fraction)) * (range.end - range.start);
}
export function constrainTimeline(range: TimelineRange, bounds: TimelineRange): TimelineRange {
  const local = timelineRange(bounds.end - bounds.start, range.start - bounds.start, range.end - range.start);
  return { start: bounds.start + local.start, end: bounds.start + local.end };
}
export function zoomTimeline(range: TimelineRange, duration: number | TimelineRange, factor: number, fraction: number): TimelineRange {
  if (!Number.isFinite(factor) || factor <= 0) return range;
  const bounds = typeof duration === "number" ? { start: 0, end: duration } : duration;
  const anchor = timelineTime(fraction, range);
  const next = timelineRange(bounds.end - bounds.start, 0, (range.end - range.start) / factor);
  const span = next.end - next.start;
  return constrainTimeline({ start: anchor - Math.max(0, Math.min(1, fraction)) * span, end: anchor + (1 - Math.max(0, Math.min(1, fraction))) * span }, bounds);
}
export function panTimeline(range: TimelineRange, duration: number | TimelineRange, delta: number): TimelineRange {
  return constrainTimeline({ start: range.start + delta, end: range.end + delta }, typeof duration === "number" ? { start: 0, end: duration } : duration);
}

export function scrollTimelineToTime(
  view: TimelineRange,
  bounds: TimelineRange,
  time: number,
  mode: TimelineAutoScroll,
  playback?: PlaybackDirection,
): TimelineRange {
  const span = view.end - view.start;
  if (!Number.isFinite(time) || time < bounds.start || time > bounds.end ||
      span <= 0 || (view.start === bounds.start && view.end === bounds.end)) return view;

  if (mode === "follow") {
    if (!playback && time >= view.start && time <= view.end) return view;
    return panTimeline(view, bounds, time - (view.start + span / 2));
  }

  const forward = time > view.end || (time === view.end && playback === "forward");
  const backward = time < view.start || (time === view.start && playback === "reverse");
  if (forward && view.end < bounds.end) {
    const pages = (time - view.end) / span;
    return panTimeline(view, bounds, span * (playback === "forward" ? Math.floor(pages) + 1 : Math.ceil(pages)));
  }
  if (backward && view.start > bounds.start) {
    const pages = (view.start - time) / span;
    return panTimeline(view, bounds, -span * (playback === "reverse" ? Math.floor(pages) + 1 : Math.ceil(pages)));
  }
  return view;
}

const STEPS = [
  0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5,
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600,
  7200, 18000, 36000, 86400, 172800, 432000, 864000,
] as const;

function intervalAtLeast(minimum: number): number {
  const common = STEPS.find((step) => step >= minimum);
  if (common !== undefined) return common;
  const magnitude = 10 ** Math.floor(Math.log10(minimum));
  return [1, 2, 5, 10].map((factor) => factor * magnitude)
    .find((step) => step >= minimum) ?? magnitude * 10;
}

function labelTime(seconds: number, interval: number): string {
  const precision = interval < 1 ? Math.min(9, Math.max(0, Math.ceil(-Math.log10(interval)))) : 0;
  if (seconds < 60) {
    return Number(seconds.toFixed(precision)).toString();
  }
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const remainder = (seconds - whole + whole % 60).toFixed(precision).padStart(precision ? precision + 3 : 2, "0");
  return hours
    ? `${hours}:${minutes.toString().padStart(2, "0")}:${remainder}`
    : `${minutes}:${remainder}`;
}

/** Keep small ticks near 24px apart and labels five ticks apart, with a hard DOM bound. */
export function buildTimelineRuler(duration: number, width: number, range: TimelineRange = { start: 0, end: duration }): TimelineRuler {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(width) || width <= 0)
    return { interval: 0, majorInterval: 0, ticks: [] };
  const maximumIntervals = Math.max(1, Math.min(199, Math.floor(width / 24)));
  const span = range.end - range.start;
  if (!(span > 0)) return { interval: 0, majorInterval: 0, ticks: [] };
  const interval = intervalAtLeast(span / maximumIntervals);
  const first = Math.ceil(range.start / interval - 1e-9);
  const count = Math.min(199, Math.floor(range.end / interval + 1e-9) - first);
  const ticks = Array.from({ length: count + 1 }, (_, index): RulerTick => {
    const time = Number(((first + index) * interval).toPrecision(12));
    const major = (first + index) % 5 === 0;
    return {
      time,
      percent: timelinePercent(time, range),
      major,
      label: major ? labelTime(time, interval) : null,
    };
  });
  return { interval, majorInterval: interval * 5, ticks };
}
