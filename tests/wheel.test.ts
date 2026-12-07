import { test } from "node:test";
import assert from "node:assert/strict";
import { consumeWheel, emptyWheelGesture } from "../src/domain/wheel.ts";

test("rapid discrete mouse notches are all preserved instead of being throttled", () => {
  let gesture = emptyWheelGesture(),
    total = 0;
  for (let i = 0; i < 20; i++) {
    const result = consumeWheel(gesture, -120, 0, i * 10);
    gesture = result.gesture;
    total += result.steps;
  }
  assert.equal(total, 20);
  assert.equal(consumeWheel(gesture, -240, 0, 210).steps, 2);
});
test("the first small motion responds immediately and subsequent trackpad motion retains remainder", () => {
  let result = consumeWheel(emptyWheelGesture(), -2, 0, 0);
  assert.equal(result.steps, 1);
  let total = result.steps;
  for (let i = 1; i <= 6; i++) {
    result = consumeWheel(result.gesture, -2, 0, i * 10);
    total += result.steps;
  }
  assert.equal(total, 2);
  const reversed = consumeWheel(result.gesture, 1, 0, 80);
  assert.equal(reversed.direction, -1);
  assert.equal(reversed.steps, 1);
  assert.equal(consumeWheel(reversed.gesture, 1, 0, 400).steps, 1);
});
test("line/page devices respond on one event and invalid input is ignored", () => {
  const initial = emptyWheelGesture();
  assert.equal(consumeWheel(initial, 3, 1, 0).steps, 1);
  assert.equal(consumeWheel(initial, 1, 2, 0).steps, 1);
  assert.equal(consumeWheel(initial, NaN, 0, 0).steps, 0);
  assert.equal(consumeWheel(initial, 0, 0, 0).steps, 0);
});
