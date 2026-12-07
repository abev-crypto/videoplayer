import { test } from "node:test";
import assert from "node:assert/strict";
import { directionalLoopStart, directionalLoopTarget, reverseToSource, sourceToReverse } from "../src/domain/playbackDirection.ts";

test("reverse clock maps the last decoded frame rather than the duration endpoint", () => {
  const reverse = { anchor: 239 / 30, duration: 8, fps: 30 };
  assert.equal(reverseToSource(0, reverse, 8), 239 / 30);
  assert.equal(reverseToSource(239 / 30, reverse, 8), 0);
  assert.equal(sourceToReverse(8, reverse), 0);
  assert.ok(Math.abs(reverseToSource(sourceToReverse(2.5, reverse), reverse, 8) - 2.5) < 1e-9);
  assert.equal(reverseToSource(100, reverse, 8), 0);
});

test("fractional FPS and CFR-normalized VFR previews keep an invertible source clock", () => {
  const reverse = { anchor: 119 / 29.97, duration: 120 / 29.97, fps: 29.97 };
  for (const time of [0, 0.5, 1, 2.25, reverse.anchor]) {
    assert.ok(Math.abs(reverseToSource(sourceToReverse(time, reverse), reverse, 10) - time) < 1e-9);
  }
});

test("reverse range loops restart below Out while whole-file loops finish the first frame", () => {
  assert.equal(directionalLoopStart({ start: 2, end: 4 }, "forward", 30), 2);
  assert.equal(directionalLoopStart({ start: 2, end: 4 }, "reverse", 30), 4 - 1 / 30);
  assert.equal(directionalLoopTarget(1.9, { start: 2, end: 4 }, "reverse", 30), 4 - 1 / 30);
  assert.equal(directionalLoopTarget(0, { start: 0, end: 8 }, "reverse", 30), null);
  assert.equal(directionalLoopTarget(4, { start: 2, end: 4 }, "forward", 30), 2);
});
