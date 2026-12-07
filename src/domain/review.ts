import type { Marker, MarkerColor, Review } from "../shared/contracts.ts";
import { clamp } from "./time.ts";
import { normalizeAnnotation, annotationPointCount, MAX_ANNOTATION_POINTS } from "./annotations.ts";
import { selectedIORange } from "./timeline.ts";
import { effectivePlaybackRange } from "./playbackRange.ts";

const COLORS: ReadonlySet<MarkerColor> = new Set([
  "lime",
  "blue",
  "amber",
  "rose",
]);
const MAX_MARKERS = 10_000;
const MAX_COMMENT_LENGTH = 20_000;
export type TimelineMarker = Omit<Marker, "kind"> & {
  kind: "marker";
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function mediaDuration(duration: number): number {
  return Number.isFinite(duration) ? Math.max(0, duration) : 0;
}

export function emptyReview(): Review {
  return {
    version: 1,
    markers: [],
    annotations: [],
    loop: { start: null, end: null, enabled: false, mode: "all" },
  };
}

export function sortedMarkers(markers: readonly Marker[]): Marker[] {
  return [...markers].sort((a, b) => a.time - b.time);
}

export function validLoop(loop: Review["loop"], duration: number): boolean {
  return (
    finiteTime(loop.start) &&
    finiteTime(loop.end) &&
    loop.start >= 0 &&
    loop.start < loop.end &&
    loop.end <= mediaDuration(duration)
  );
}

/** Older reviews used valid In/Out pairs as the only loop mode. */
export function loopMode(loop: Review["loop"]): "all" | "range" {
  if (loop.mode) return loop.mode;
  return finiteTime(loop.start) && finiteTime(loop.end) && loop.start >= 0 && loop.start < loop.end
    ? "range" : "all";
}

export function activeLoopRange(loop: Review["loop"], duration: number, fps = 30): { start: number; end: number } | null {
  if (!loop.enabled || mediaDuration(duration) <= 0) return null;
  if (loopMode(loop) === "range" && !validLoop(loop, duration)) return null;
  const { start, end } = effectivePlaybackRange(loop, duration, fps);
  return { start, end };
}

/** Authored markers remain independent from ranges and annotations. */
export function timelineMarkers(review: Review): TimelineMarker[] {
  const result: TimelineMarker[] = review.markers
    .filter(marker => marker.id !== "__in" && marker.id !== "__out")
    .map(marker => ({ ...marker, kind: "marker" }));
  return result.sort((a, b) => a.time - b.time);
}

/** Validate persisted/imported data before using it, then constrain times to the media. */
export function normalizeReview(input: unknown, duration: number, fps?: number): Review {
  if (!record(input) || input.version !== 1) {
    throw new Error(
      "Unsupported review file. Choose a version 1 JSON file.",
    );
  }
  if (
    !Array.isArray(input.markers) ||
    input.markers.length > MAX_MARKERS ||
    !record(input.loop)
  ) {
    throw new Error("The review file contains invalid markers or loop settings.");
  }
  const ids = new Set<string>();
  const limit = mediaDuration(duration);
  const markers = input.markers.map((value: unknown): Marker => {
    if (
      !record(value) ||
      typeof value.id !== "string" ||
      !value.id ||
      value.id === "__in" || value.id === "__out" ||
      value.id.length > 200 ||
      ids.has(value.id) ||
      !finiteTime(value.time) ||
      typeof value.text !== "string" ||
      value.text.length > MAX_COMMENT_LENGTH ||
      !COLORS.has(value.color as MarkerColor) ||
      typeof value.resolved !== "boolean" ||
      (value.kind !== undefined &&
        value.kind !== "marker" &&
        value.kind !== "chapter")
    ) {
      throw new Error("The review file contains an invalid marker.");
    }
    ids.add(value.id);
    return {
      id: value.id,
      time: clamp(value.time, 0, limit),
      text: value.text,
      color: value.color as MarkerColor,
      resolved: value.resolved,
      ...(value.kind !== undefined
        ? { kind: "marker" }
        : {}),
    };
  });

  const sourceLoop = input.loop;
  if (
    (sourceLoop.start !== null && !finiteTime(sourceLoop.start)) ||
    (sourceLoop.end !== null && !finiteTime(sourceLoop.end)) ||
    typeof sourceLoop.enabled !== "boolean" ||
    (sourceLoop.mode !== undefined && sourceLoop.mode !== "all" && sourceLoop.mode !== "range")
  ) {
    throw new Error("The review file contains invalid loop settings.");
  }
  const loop: Review["loop"] = {
    start:
      sourceLoop.start === null
        ? null
        : clamp(sourceLoop.start as number, 0, limit),
    end:
      sourceLoop.end === null
        ? null
        : clamp(sourceLoop.end as number, 0, limit),
    enabled: sourceLoop.enabled,
    ...(sourceLoop.mode !== undefined ? { mode: sourceLoop.mode as "all" | "range" } : {}),
  };
  const mode = loopMode({
    start: sourceLoop.start as number | null,
    end: sourceLoop.end as number | null,
    enabled: sourceLoop.enabled,
    ...(sourceLoop.mode !== undefined ? { mode: sourceLoop.mode as "all" | "range" } : {}),
  });
  if (mode === "range") loop.mode = "range";
  loop.enabled = loop.enabled && (mode === "all" || validLoop(loop, limit));
  if (loop.start !== null && loop.end !== null && loop.start >= loop.end)
    loop.end = null;
  if (fps && fps > 0 && loop.start !== null && loop.end !== null && loop.start < loop.end) Object.assign(loop,selectedIORange(loop,limit,fps));
  if (
    input.annotations !== undefined &&
    (!Array.isArray(input.annotations) || input.annotations.length > 500)
  ) {
    throw new Error("The review file contains invalid video annotations.");
  }
  const annotationIds = new Set<string>();
  const annotations = ((input.annotations as unknown[] | undefined) ?? []).map(
    (value) => {
      const annotation = normalizeAnnotation(value, limit);
      if (annotationIds.has(annotation.id))
        throw new Error("Video annotation IDs must be unique.");
      annotationIds.add(annotation.id);
      return annotation;
    },
  );
  if (annotationPointCount(annotations) > MAX_ANNOTATION_POINTS) throw new Error("The review contains too many pen points.");
  return { version: 1, markers: sortedMarkers(markers), annotations, loop };
}

export function setLoopPoint(
  loop: Review["loop"],
  which: "start" | "end",
  time: number,
  duration: number,
): Review["loop"] {
  const next = { ...loop, mode: loopMode(loop), [which]: clamp(time, 0, mediaDuration(duration)) };
  if (next.start !== null && next.end !== null && next.start >= next.end) {
    next[which === "start" ? "end" : "start"] = null;
  }
  next.enabled = next.enabled && (next.mode === "all" || validLoop(next, duration));
  return next;
}

/** Dragging a flag preserves the opposite boundary and clamps before crossing it. */
export function moveLoopPoint(
  loop: Review["loop"], which: "start" | "end", time: number, duration: number,
): Review["loop"] {
  const limit = mediaDuration(duration);
  let min = 0;
  let max = limit;
  if (which === "start" && loop.end !== null) max = Math.max(0, Math.min(limit, loop.end - 0.001));
  if (which === "end" && loop.start !== null) min = Math.min(limit, Math.max(0, loop.start + 0.001));
  const next = { ...loop, mode: loopMode(loop), [which]: clamp(time, min, max) };
  next.enabled = next.enabled && (next.mode === "all" || validLoop(next, duration));
  return next;
}

export function clearLoopPoint(loop: Review["loop"], which: "start" | "end" | "both"): Review["loop"] {
  const mode = loopMode(loop);
  return {
    ...loop, mode,
    ...(which !== "end" ? { start: null } : {}),
    ...(which !== "start" ? { end: null } : {}),
    enabled: mode === "all" && loop.enabled,
  };
}

export function adjacentMarker(
  markers: readonly Marker[],
  time: number,
  direction: -1 | 1,
): Marker | null {
  const ordered = sortedMarkers(markers);
  if (direction === 1)
    return ordered.find((marker) => marker.time > time + 1e-6) ?? null;
  for (let index = ordered.length - 1; index >= 0; index--) {
    if (ordered[index].time < time - 1e-6) return ordered[index];
  }
  return null;
}

/** A marker's range runs to the next distinct marker, or to the media endpoint. */
export function markerRange(
  markers: readonly Marker[],
  id: string,
  duration: number,
): { start: number; end: number } | null {
  const marker = markers.find((candidate) => candidate.id === id);
  if (!marker || marker.time < 0 || marker.time >= mediaDuration(duration))
    return null;
  const next = adjacentMarker(markers, marker.time, 1);
  const end = Math.min(next?.time ?? duration, mediaDuration(duration));
  return end > marker.time ? { start: marker.time, end } : null;
}
