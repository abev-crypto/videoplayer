import { useCallback, useMemo, useRef } from "react";
import { activeAnnotations, normalizeAnnotation, MAX_ANNOTATION_POINTS, annotationPointCount } from "../domain/annotations";
import type { Annotation } from "../shared/contracts";
import type { Player } from "./usePlayer";

export type AnnotationInput = Pick<Annotation, "x" | "y" | "text"> &
  Partial<Pick<Annotation, "color" | "fontSize" | "duration" | "time">>;

export function useAnnotations(player: Player, enabled = false) {
  const current = useRef(player);
  current.current = player;
  const annotations = player.review.annotations ?? [];
  const active = useMemo(
    () =>
      enabled
        ? activeAnnotations(annotations, player.time, player.media?.duration)
        : [],
    [annotations, player.time, player.media?.duration, enabled],
  );
  const addAnnotation = useCallback(
    (input: AnnotationInput): Annotation | null => {
      const p = current.current;
      if (!p.media || !input.text.trim()) return null;
      if ((p.review.annotations?.length ?? 0) >= 500) {
        p.setNotice("You can add up to 500 video annotations.");
        return null;
      }
      const annotation = normalizeAnnotation(
        {
          ...input,
          id: crypto.randomUUID(),
          time: input.time ?? p.time,
          duration: input.duration ?? 3,
          color: input.color ?? "#ffffff",
          fontSize: input.fontSize ?? 0.035,
        },
        p.media.duration,
      );
      p.updateReview((review) => ({
        ...review,
        annotations: [...(review.annotations ?? []), annotation],
      }));
      return annotation;
    },
    [],
  );
  const updateAnnotation = useCallback(
    (id: string, patch: Partial<Omit<Annotation, "id">>) => {
      const p = current.current;
      if (!p.media) return;
      p.updateAnnotations([{id,patch}]);
    },
    [],
  );
  const deleteAnnotation = useCallback((id: string) => {
    current.current.updateReview((review) => ({
      ...review,
      annotations: (review.annotations ?? []).filter(
        (annotation) => annotation.id !== id,
      ),
    }));
  }, []);
  const addPen = useCallback((points: NonNullable<Annotation["points"]>, color: string, strokeWidth: number, duration: number): Annotation | null => {
    const p = current.current;
    if (!p.media || !points.length) return null;
    if ((p.review.annotations?.length ?? 0) >= 500 || annotationPointCount(p.review.annotations ?? []) + points.length > MAX_ANNOTATION_POINTS) {
      p.setNotice("Annotation limit reached. Remove an annotation before adding another stroke."); return null;
    }
    const annotation = normalizeAnnotation({ id: crypto.randomUUID(), kind: "pen", points, strokeWidth, text: "", x: 0, y: 0, fontSize: .035, color, duration, time: p.getCurrentTime() }, p.media.duration);
    p.endReviewEdit();
    p.updateReview(review => ({ ...review, annotations: [...(review.annotations ?? []), annotation] }));
    return annotation;
  }, []);
  const deleteAnnotations = useCallback((ids:readonly string[]) => {
    current.current.updateReview(review=>({...review,annotations:(review.annotations??[]).filter(value=>!ids.includes(value.id))}));
  },[]);
  return {
    annotations,
    active,
    addAnnotation,
    updateAnnotation,
    deleteAnnotation,
    deleteAnnotations,
    addPen,
  };
}
