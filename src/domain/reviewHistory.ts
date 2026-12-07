import type { Review } from "../shared/contracts.ts";
import { loopMode, validLoop } from "./review.ts";

export interface ReviewHistory {
  past: Review[];
  present: Review;
  future: Review[];
  group: string | null;
}
const LIMIT = 50;
const copy = (review: Review): Review => structuredClone(review);

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (typeof value === "object" && value !== null) return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
  return JSON.stringify(value);
}

export function sameReview(first: Review, second: Review): boolean {
  const canonical = (review: Review) => ({
    ...review,
    markers: review.markers.map(marker => ({ ...marker, kind: marker.kind ?? "marker" })),
    annotations: review.annotations ?? [],
    loop: { start: review.loop.start, end: review.loop.end },
  });
  return stable(canonical(first)) === stable(canonical(second));
}

/** Playback preferences are not review edits; undo restores only authored review data. */
export function restoreReviewData(snapshot: Review, current: Review, duration: number): Review {
  const saved = copy(snapshot);
  const loop = { ...current.loop, start: saved.loop.start, end: saved.loop.end };
  if (loop.enabled && loopMode(loop) === "range" && !validLoop(loop, duration)) loop.enabled = false;
  return { ...current, markers: saved.markers, annotations: saved.annotations ?? [], loop };
}

export function emptyReviewHistory(review: Review): ReviewHistory {
  return { past: [], present: copy(review), future: [], group: null };
}

export function recordReview(history: ReviewHistory, next: Review, group: string | null = null): ReviewHistory {
  if (sameReview(history.present, next)) return history;
  return {
    past: group && history.group === group ? history.past : [...history.past, copy(history.present)].slice(-LIMIT),
    present: copy(next), future: [], group,
  };
}

export function undoReview(history: ReviewHistory): ReviewHistory | null {
  const previous = history.past.at(-1);
  return previous ? { past: history.past.slice(0, -1), present: copy(previous), future: [copy(history.present), ...history.future].slice(0, LIMIT), group: null } : null;
}

export function redoReview(history: ReviewHistory): ReviewHistory | null {
  const next = history.future[0];
  return next ? { past: [...history.past, copy(history.present)].slice(-LIMIT), present: copy(next), future: history.future.slice(1), group: null } : null;
}
