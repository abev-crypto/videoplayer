import { test } from "node:test";
import assert from "node:assert/strict";
import { advanceSequenceFrame, retimeSequenceReview, sequenceDecodedSize, sequenceDuration, sequenceFrameAt, sequenceFrameRange, sequenceFrameTime } from "../src/domain/sequence.ts";
import { emptyReview } from "../src/domain/review.ts";

test("fractional FPS sequence time is based on ordinals and clamps the file endpoint", () => {
  const fps = 30000 / 1001;
  assert.equal(sequenceDuration(300, fps), 10.01);
  assert.equal(sequenceFrameAt(sequenceFrameTime(219, fps), 300, fps), 219);
  assert.equal(sequenceFrameAt(sequenceDuration(300, fps), 300, fps), 299);
  assert.equal(sequenceFrameAt(Infinity, 300, fps), 299);
  assert.equal(sequenceFrameAt(-3, 300, fps), 0);
  assert.equal(sequenceFrameAt(NaN, 300, fps), 0);
  assert.equal(sequenceDuration(3, NaN), 0.1);
  assert.equal(sequenceDuration(-1, 30), 0);
});

test("loop frame endpoints are half-open with safe one-frame and empty sequences", () => {
  assert.deepEqual(sequenceFrameRange({ start: 2 / 30, end: 5 / 30 }, 10, 30), { first: 2, last: 4 });
  assert.deepEqual(sequenceFrameRange({ start: 0.01, end: 0.011 }, 10, 30), { first: 1, last: 1 });
  assert.deepEqual(sequenceFrameRange(null, 1, 30), { first: 0, last: 0 });
  assert.equal(sequenceFrameRange(null, 0, 30), null);
  assert.equal(sequenceFrameRange({ start: 1, end: 0 }, 10, 30), null);
  const range = { first: 2, last: 4 };
  assert.deepEqual(advanceSequenceFrame(4, 1, range, true), { index: 2, ended: false });
  assert.deepEqual(advanceSequenceFrame(2, -1, range, true), { index: 4, ended: false });
  assert.deepEqual(advanceSequenceFrame(2, -7, range, true), { index: 4, ended: false });
  assert.deepEqual(advanceSequenceFrame(0, 1, range, true), { index: 2, ended: false });
  assert.deepEqual(advanceSequenceFrame(9, -1, range, true), { index: 4, ended: false });
  assert.deepEqual(advanceSequenceFrame(4, 1, range, false), { index: 4, ended: true });
  assert.deepEqual(advanceSequenceFrame(2, -1, range, false), { index: 2, ended: true });
});

test("FPS changes preserve note, chapter, annotation and loop frame ordinals without mutation", () => {
  const original = { ...emptyReview(),
    markers: [{ id: "chapter", kind: "chapter" as const, time: 2, text: "日本語", color: "amber" as const, resolved: false }],
    loop: { start: 1, end: 3, mode: "range" as const, enabled: true },
    annotations: [{ id: "note", time: 2, duration: 0.5, x: 0.2, y: 0.4, text: "注釈", color: "#fff", fontSize: 0.035 }],
  };
  const changed = retimeSequenceReview(original, 30, 24);
  assert.equal(changed.markers[0].time * 24, original.markers[0].time * 30);
  assert.equal(changed.loop.end! * 24, original.loop.end * 30);
  assert.equal(changed.annotations![0].duration, 0.625);
  assert.equal(changed.markers[0].text, "日本語");
  assert.equal(original.markers[0].time, 2);
  assert.notEqual(changed.markers[0], original.markers[0]);
});

test("decoded preview size retains aspect and cannot exceed a 64 MiB RGBA budget", () => {
  assert.deepEqual(sequenceDecodedSize(1920, 1080), { width: 1920, height: 1080 });
  const huge = sequenceDecodedSize(12000, 8000);
  assert.ok(huge.width * huge.height * 4 <= 64 * 1024 * 1024);
  assert.ok(Math.abs(huge.width / huge.height - 1.5) < 0.001);
  assert.deepEqual(sequenceDecodedSize(NaN, -2), { width: 1, height: 1 });
});
