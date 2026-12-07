import test from "node:test";
import assert from "node:assert/strict";
import { effectivePlaybackRange, clampPlaybackTime, containsPlaybackTime, playbackBoundary } from "../src/domain/playbackRange.ts";
import { activeLoopRange } from "../src/domain/review.ts";
import { reviewDropPlan } from "../src/domain/reviewDrop.ts";

test("IO selects one canonical playback interval independently of repetition and legacy loop mode", () => {
  const loop = { start: 2, end: 4, mode: "all" as const, enabled: false };
  assert.deepEqual(effectivePlaybackRange(loop, 10), { start: 2, end: 4, restricted: true });
  assert.equal(activeLoopRange(loop, 10), null);
  assert.deepEqual(activeLoopRange({ ...loop, enabled: true }, 10), { start: 2, end: 4 });
  assert.deepEqual(effectivePlaybackRange({ start: null, end: null }, 10), { start: 0, end: 10, restricted: false });
  assert.deepEqual(effectivePlaybackRange({ start: 2, end: null }, 10), { start: 2, end: 10, restricted: true });
});

test("all navigation uses the half-open interval and holds an available last-frame time", () => {
  const range = effectivePlaybackRange({ start: 2, end: 4 }, 10);
  assert.equal(clampPlaybackTime(-1, range), 2);
  assert.equal(clampPlaybackTime(99, range), 3.9999);
  assert.equal(clampPlaybackTime(3.123, range), 3.123);
  assert.equal(containsPlaybackTime(2, range), true);
  assert.equal(containsPlaybackTime(4, range), false);
  const tiny = effectivePlaybackRange({ start: null, end: null }, .00001);
  assert.ok(clampPlaybackTime(Infinity, tiny) < tiny.end);
  assert.equal(clampPlaybackTime(NaN, tiny), 0);
});

test("forward/reverse clocks stop or repeat at the same interval without changing its selection", () => {
  const range = { start: 2, end: 4, restricted: true };
  assert.equal(playbackBoundary(3, range, "forward", false), null);
  assert.deepEqual(playbackBoundary(4, range, "forward", false), { time: 3.9999, stop: true });
  assert.deepEqual(playbackBoundary(4, range, "forward", true), { time: 2, stop: false });
  assert.equal(playbackBoundary(2, range, "reverse", false), null, "first frame is included");
  assert.deepEqual(playbackBoundary(1.9, range, "reverse", false), { time: 2, stop: true });
  assert.deepEqual(playbackBoundary(1.9, range, "reverse", true), { time: 3.9999, stop: false });
});

test("review JSON drop routing precedes media routing and refuses an ambiguous target", () => {
  assert.deepEqual(reviewDropPlan(["A.MOV"]), { kind: "media", paths: ["A.MOV"] });
  assert.deepEqual(reviewDropPlan(["notes.JSON"]), { kind: "review", review: "notes.JSON" });
  assert.deepEqual(reviewDropPlan(["notes.frame.json", "A.MOV"]), { kind: "review", review: "notes.frame.json", media: "A.MOV" });
  assert.equal(reviewDropPlan(["A.mov", "B.mov", "review.json"]).kind, "error");
  assert.equal(reviewDropPlan(["a.json", "b.json"]).kind, "error");
});
