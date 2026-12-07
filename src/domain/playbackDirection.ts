import { clamp } from "./time.ts";

export type PlaybackDirection = "forward" | "reverse";
export interface ReverseClock { anchor: number; duration: number; fps: number }

/** The reverse preview starts with the last decoded frame, not the file endpoint. */
export function reverseToSource(time: number, reverse: ReverseClock, sourceDuration: number): number {
  const value = Number.isFinite(time) ? time : 0;
  const maximum = Number.isFinite(sourceDuration) ? Math.max(0, sourceDuration) : 0;
  return clamp(reverse.anchor - value, 0, maximum);
}

export function sourceToReverse(time: number, reverse: ReverseClock): number {
  const value = Number.isFinite(time) ? time : 0;
  return clamp(reverse.anchor - value, 0, Math.max(0, reverse.duration - 0.0001));
}

export function directionalLoopStart(
  range: { start: number; end: number }, direction: PlaybackDirection, fps: number,
): number {
  const frame = 1 / (Number.isFinite(fps) && fps > 0 ? fps : 30);
  return direction === "forward" ? range.start : Math.max(range.start, range.end - frame);
}

export function directionalLoopTarget(
  time: number, range: { start: number; end: number }, direction: PlaybackDirection, fps: number,
): number | null {
  if (direction === "forward") return time < range.start || time >= range.end ? range.start : null;
  // A full-file reverse reaches its final displayed frame before the decoder's ended event.
  // Let ended finish that frame instead of wrapping early at the canonical zero clamp.
  return time >= range.end || (range.start > 0 && time < range.start)
    ? directionalLoopStart(range, direction, fps) : null;
}
