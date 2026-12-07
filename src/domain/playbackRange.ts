import { selectedIORange } from "./timeline.ts";
import { clamp } from "./time.ts";

export interface PlaybackRange { start: number; end: number; restricted: boolean }

/** In/Out chooses the playable source interval independently of repetition. */
export function effectivePlaybackRange(loop: { start: number | null; end: number | null }, duration: number, fps = 30): PlaybackRange {
  const total = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  const range = selectedIORange(loop, total, fps);
  return { ...range, restricted: range.start > 1e-7 || range.end < total - 1e-7 };
}

/** Exact seeks use a point just before the half-open end to retain its last frame. */
export function playbackRangeLast(range: Pick<PlaybackRange, "start" | "end">): number {
  return Math.max(range.start, range.end - Math.min(.0001, (range.end - range.start) / 2));
}

export function clampPlaybackTime(time: number, range: Pick<PlaybackRange, "start" | "end">): number {
  return clamp(Number.isFinite(time) ? time : time === Infinity ? range.end : range.start, range.start, playbackRangeLast(range));
}

export function containsPlaybackTime(time: number, range: Pick<PlaybackRange, "start" | "end">): boolean {
  return Number.isFinite(time) && time >= range.start && time < range.end;
}

/** One canonical end rule for forward/reverse clocks. Null means continue. */
export function playbackBoundary(time: number, range: PlaybackRange, direction: "forward" | "reverse", repeat: boolean): { time: number; stop: boolean } | null {
  if (range.end <= range.start) return { time: 0, stop: true };
  if (direction === "forward") {
    if (time < range.start) return { time: range.start, stop: false };
    if (time >= range.end) return { time: repeat ? range.start : playbackRangeLast(range), stop: !repeat };
  } else {
    if (time >= range.end) return { time: playbackRangeLast(range), stop: false };
    if (time < range.start) return { time: repeat ? playbackRangeLast(range) : range.start, stop: !repeat };
  }
  return null;
}
