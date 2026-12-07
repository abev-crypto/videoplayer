import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyReview } from "../src/domain/review.ts";
import { emptyReviewHistory, recordReview, redoReview, restoreReviewData, sameReview, undoReview } from "../src/domain/reviewHistory.ts";

test("review undo/redo restores marker and IO edits without touching source data", () => {
  const original = emptyReview();
  let history = emptyReviewHistory(original);
  const changed = { ...original, markers: [{ id: "a", time: 2, text: "User text", color: "amber" as const, resolved: false }] };
  history = recordReview(history, changed);
  assert.equal(history.past.length, 1);
  const undone = undoReview(history)!;
  assert.deepEqual(undone.present, original);
  assert.deepEqual(redoReview(undone)!.present, changed);
  assert.equal(original.markers.length, 0);
});

test("a drag transaction becomes one undo operation and a new branch drops redo", () => {
  const original = emptyReview();
  let history = emptyReviewHistory(original);
  history = recordReview(history, { ...original, loop: { ...original.loop, start: 1 } }, "drag-1");
  history = recordReview(history, { ...original, loop: { ...original.loop, start: 2 } }, "drag-1");
  history = recordReview(history, { ...original, loop: { ...original.loop, start: 3 } }, "drag-1");
  assert.equal(history.past.length, 1);
  assert.deepEqual(undoReview(history)!.present, original);
  const undone = undoReview(history)!;
  const branched = recordReview(undone, { ...original, loop: { ...original.loop, end: 4 } });
  assert.equal(branched.future.length, 0);
});

test("history snapshots are bounded and optional legacy defaults do not create phantom edits", () => {
  const original = emptyReview();
  let history = emptyReviewHistory(original);
  for (let index = 1; index <= 70; index++) history = recordReview(history, { ...original, loop: { ...original.loop, start: index } });
  assert.equal(history.past.length, 50);
  assert.equal(sameReview(original, { version: 1, markers: [], loop: { start: null, end: null, enabled: false } }), true);
  const external = { ...original, markers: [{ id: "a", time: 0, text: "before", color: "lime" as const, resolved: false }] };
  history = emptyReviewHistory(external);
  external.markers[0].text = "after";
  assert.equal(history.present.markers[0].text, "before");
});

test("review history ignores loop transport preferences and restores IO with safe active-range state", () => {
  const original = emptyReview();
  const enabled = { ...original, loop: { ...original.loop, enabled: true } };
  assert.equal(sameReview(original, enabled), true);
  assert.equal(recordReview(emptyReviewHistory(original), enabled).past.length, 0);
  const restored = restoreReviewData(original, enabled, 10);
  assert.equal(restored.loop.enabled, true);
  const range = restoreReviewData(original, { ...enabled, loop: { start: 1, end: 2, mode: "range", enabled: true } }, 10);
  assert.equal(range.loop.enabled, false);
  assert.equal(range.loop.mode, "range");
});
