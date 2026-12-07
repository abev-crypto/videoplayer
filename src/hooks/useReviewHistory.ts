import { useCallback, useRef } from "react";
import { emptyReviewHistory, recordReview, redoReview, restoreReviewData, sameReview, undoReview } from "../domain/reviewHistory";
import type { ReviewHistory } from "../domain/reviewHistory";
import type { Review } from "../shared/contracts";

/** Review history is isolated per source; playback seeks have their own separate history. */
export function useReviewHistory() {
  const histories = useRef(new Map<string, ReviewHistory>());
  const transaction = useRef<{ path: string; key: string } | null>(null);
  const activate = useCallback((path: string, review: Review) => {
    const previous = histories.current.get(path);
    if (!previous || !sameReview(previous.present, review)) histories.current.set(path, emptyReviewHistory(review));
    transaction.current = null;
  }, []);
  const record = useCallback((path: string, previous: Review, next: Review) => {
    const history = histories.current.get(path) ?? emptyReviewHistory(previous);
    histories.current.set(path, recordReview(history, next, transaction.current?.path === path ? transaction.current.key : null));
  }, []);
  const begin = useCallback((path: string) => { transaction.current = { path, key: crypto.randomUUID() }; }, []);
  const end = useCallback(() => { transaction.current = null; }, []);
  const reset = useCallback((path: string, review: Review) => {
    histories.current.set(path, emptyReviewHistory(review));
    transaction.current = null;
  }, []);
  const undo = useCallback((path: string, current: Review, duration: number): Review | null => {
    transaction.current = null;
    const previous = histories.current.get(path);
    const next = previous ? undoReview(previous) : null;
    if (!next) return null;
    histories.current.set(path, next);
    return restoreReviewData(next.present, current, duration);
  }, []);
  const redo = useCallback((path: string, current: Review, duration: number): Review | null => {
    transaction.current = null;
    const previous = histories.current.get(path);
    const next = previous ? redoReview(previous) : null;
    if (!next) return null;
    histories.current.set(path, next);
    return restoreReviewData(next.present, current, duration);
  }, []);
  const canUndo = useCallback((path: string) => Boolean(histories.current.get(path)?.past.length), []);
  const canRedo = useCallback((path: string) => Boolean(histories.current.get(path)?.future.length), []);
  return { activate, reset, record, begin, end, undo, redo, canUndo, canRedo };
}
