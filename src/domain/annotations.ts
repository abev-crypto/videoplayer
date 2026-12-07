import type { Annotation } from "../shared/contracts.ts";
import { clamp } from "./time.ts";
import { adjacentTimedItem } from "./interaction.ts";

export const MAX_ANNOTATIONS = 500;
export const MAX_STROKE_POINTS = 2048;
export const MAX_ANNOTATION_POINTS = 64_000;
export type AnnotationPoint = { x: number; y: number };
export const annotationLabel = (value: Annotation) => value.kind === "pen" ? "Pen annotation" : value.text;
export function adjacentAnnotation(values: readonly Annotation[], time: number, direction: -1 | 1, range?: { start: number; end: number }) {
  const targets = range ? values.flatMap(annotation => {
    const start = annotationPlaybackTime(annotation, range);
    return start === null ? [] : [{ ...annotation, time: start }];
  }) : values;
  return adjacentTimedItem(targets, time, direction);
}
export const annotationPointCount = (values: readonly Annotation[]) => values.reduce((total, value) => total + (value.kind === "pen" ? value.points?.length ?? 0 : 0), 0);

/** Navigate to the visible part of an annotation without changing its authored interval. */
export function annotationPlaybackTime(annotation: Pick<Annotation, "time" | "duration">, range: { start: number; end: number }): number | null {
  const start = Math.max(annotation.time, range.start), end = Math.min(annotation.time + annotation.duration, range.end);
  return Number.isFinite(start) && start < end ? start : null;
}

/** Retain endpoints while bounding a long pointer gesture independently of event rate. */
export function appendStrokePoint(points: readonly AnnotationPoint[], point: AnnotationPoint, width: number, height: number): AnnotationPoint[] {
  const next = { x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1) };
  const last = points.at(-1);
  if (last && Math.hypot((next.x-last.x)*width, (next.y-last.y)*height) < 1) return points as AnnotationPoint[];
  const retained = points.length >= MAX_STROKE_POINTS ? points.filter((_, index) => index % 2 === 0 || index === points.length - 1) : points;
  return [...retained, next];
}

export const ANNOTATION_COLORS = [
  "#ffffff",
  "#d5f680",
  "#69baff",
  "#ffc56e",
  "#ff8eaa",
  "#171b1d",
] as const;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Normalize persisted image-space text without accepting executable CSS values. */
export function normalizeAnnotation(
  input: unknown,
  mediaDuration: number,
): Annotation {
  if (
    !record(input) ||
    typeof input.id !== "string" ||
    !input.id ||
    input.id.length > 128 ||
    typeof input.text !== "string" ||
    (input.kind !== "pen" && !input.text.trim()) ||
    [...input.text].length > 2000 ||
    input.text.includes("\0") ||
    typeof input.color !== "string" ||
    !/^#[\da-f]{6}$/i.test(input.color) ||
    ![input.time, input.duration, input.x, input.y, input.fontSize].every(
      (value) => typeof value === "number" && Number.isFinite(value),
    ) ||
    (input.duration as number) <= 0 ||
    (input.kind !== undefined && input.kind !== "pen")
  ) {
    throw new Error("The review file contains an invalid video annotation.");
  }
  const limit = Number.isFinite(mediaDuration) ? Math.max(0, mediaDuration) : 0;
  const time = clamp(input.time as number, 0, Math.max(0, limit - 0.001));
  let pen: Partial<Annotation> = {};
  if (input.kind === "pen") {
    if (!Array.isArray(input.points) || input.points.length < 1 || input.points.length > MAX_STROKE_POINTS ||
      typeof input.strokeWidth !== "number" || !Number.isFinite(input.strokeWidth) || input.strokeWidth < .0005 || input.strokeWidth > .05 ||
      input.points.some(point => !record(point) || ![point.x,point.y].every(value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1)))
      throw new Error("The review contains an invalid pen stroke.");
    pen = { kind: "pen", points: input.points.map(point => ({ x: point.x as number, y: point.y as number })), strokeWidth: input.strokeWidth };
  }
  return {
    id: input.id,
    text: input.text,
    color: input.color.toLowerCase(),
    time,
    duration: Math.min(input.duration as number, Math.max(0.001, limit - time)),
    x: clamp(input.x as number, 0, 1),
    y: clamp(input.y as number, 0, 1),
    fontSize: clamp(input.fontSize as number, 0.005, 0.25),
    ...pen,
  };
}

/** Annotation visibility is a half-open interval, matching frame/loop time ranges. */
export function activeAnnotations(
  annotations: readonly Annotation[],
  time: number,
  mediaDuration = Infinity,
): Annotation[] {
  if (!Number.isFinite(time)) return [];
  if (Number.isFinite(mediaDuration) && time >= mediaDuration)
    time = Math.max(0, mediaDuration - 0.001);
  return annotations.filter(
    (annotation) =>
      time >= annotation.time && time < annotation.time + annotation.duration,
  );
}
