import { clamp } from "./time.ts";
import type { Review } from "../shared/contracts.ts";

export interface SequenceFrameRange { first: number; last: number }

export function sequenceFrameRate(fps: number): number {
  return Number.isFinite(fps) && fps > 0 ? fps : 30;
}

function count(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

export function sequenceDuration(frameCount: number, fps: number): number {
  return count(frameCount) / sequenceFrameRate(fps);
}

/** Filename numbers do not create empty frames: time addresses consecutive ordinals. */
export function sequenceFrameAt(time: number, frameCount: number, fps: number): number {
  const last = Math.max(0, count(frameCount) - 1);
  const seconds = Number.isFinite(time) ? time : time === Infinity ? Infinity : 0;
  return clamp(Math.floor(seconds * sequenceFrameRate(fps) + 1e-7), 0, last);
}

export function sequenceFrameTime(index: number, fps: number): number {
  return Math.max(0, Number.isFinite(index) ? Math.floor(index) : 0) / sequenceFrameRate(fps);
}

/** In/Out is half-open. A sub-frame interval holds its one nearest available frame. */
export function sequenceFrameRange(
  range: { start: number; end: number } | null,
  frameCount: number,
  fps: number,
): SequenceFrameRange | null {
  const frames = count(frameCount);
  if (!frames) return null;
  if (!range) return { first: 0, last: frames - 1 };
  if (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end <= range.start) return null;
  const rate = sequenceFrameRate(fps);
  const first = clamp(Math.ceil(range.start * rate - 1e-7), 0, frames - 1);
  const last = clamp(Math.ceil(range.end * rate - 1e-7) - 1, first, frames - 1);
  return { first, last };
}

export function advanceSequenceFrame(
  index: number,
  delta: number,
  range: SequenceFrameRange,
  loop: boolean,
): { index: number; ended: boolean } {
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  if (loop && (index < range.first || index > range.last))
    return { index: step < 0 ? range.last : range.first, ended: false };
  const target = index + step;
  if (!loop) return { index: clamp(target, range.first, range.last), ended: target < range.first || target > range.last };
  const length = range.last - range.first + 1;
  return { index: range.first + ((target - range.first) % length + length) % length, ended: false };
}

/** A frame-rate edit changes time, while preserving every authored frame position. */
export function retimeSequenceReview(review: Review, oldFps: number, newFps: number): Review {
  const scale = sequenceFrameRate(oldFps) / sequenceFrameRate(newFps);
  return {
    ...review,
    markers: review.markers.map(marker => ({ ...marker, time: marker.time * scale })),
    loop: {
      ...review.loop,
      start: review.loop.start === null ? null : review.loop.start * scale,
      end: review.loop.end === null ? null : review.loop.end * scale,
    },
    ...(review.annotations ? { annotations: review.annotations.map(annotation => ({
      ...annotation, time: annotation.time * scale, duration: annotation.duration * scale,
    })) } : {}),
  };
}

/** RGBA preview storage is bounded even for a source larger than the cache budget. */
export function sequenceDecodedSize(width: number, height: number, maxBytes = 64 * 1024 * 1024): { width: number; height: number } {
  const w = Math.max(1, Math.floor(Number.isFinite(width) ? width : 1));
  const h = Math.max(1, Math.floor(Number.isFinite(height) ? height : 1));
  const scale = Math.min(1, Math.sqrt(Math.max(4, maxBytes) / (w * h * 4)));
  return { width: Math.max(1, Math.floor(w * scale)), height: Math.max(1, Math.floor(h * scale)) };
}
