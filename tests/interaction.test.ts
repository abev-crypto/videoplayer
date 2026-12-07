import { test } from "node:test";
import assert from "node:assert/strict";
import { adjacentTimedItem, seekAmount, stepOption, wholeSecondSeek } from "../src/domain/interaction.ts";

test("relative seeks land on whole seconds, including fractional and boundary positions", () => {
  assert.equal(wholeSecondSeek(2.9, 1, 30.8), 3);
  assert.equal(wholeSecondSeek(2.9, -1, 30.8), 1);
  assert.equal(wholeSecondSeek(12.3, 5, 30.8), 17);
  assert.equal(wholeSecondSeek(12.3, -5, 30.8), 7);
  assert.equal(wholeSecondSeek(29.8, 60, 30.8), 30);
  assert.equal(wholeSecondSeek(0.5, -60, 30.8), 0);
  assert.equal(wholeSecondSeek(0.2, 1, 0.9), 0);
  assert.equal(wholeSecondSeek(1.9999999999999998, 1, 30), 3);
  assert.equal(wholeSecondSeek(NaN, 1, 30), 1);
});

test("seek modifiers select one second, configured skip, or a minute with clear precedence", () => {
  assert.equal(seekAmount({}, 5), 1);
  assert.equal(seekAmount({ shiftKey: true }, 5), 5);
  assert.equal(seekAmount({ ctrlKey: true }, 5), 60);
  assert.equal(seekAmount({ metaKey: true, shiftKey: true }, 5), 60);
  assert.equal(seekAmount({ altKey: true }, 5), 0);
  assert.equal(seekAmount({ shiftKey: true }, NaN), 1);
});

test("numeric select steps follow numerical value and stop at bounds without cycling", () => {
  const values = [2, 0.5, 1, 4, 8, 1];
  assert.equal(stepOption(1, values, 1), 2);
  assert.equal(stepOption(1, values, -1), 0.5);
  assert.equal(stepOption(8, values, 1), 8);
  assert.equal(stepOption(0.5, values, -1), 0.5);
  assert.equal(stepOption(1.5, values, 1), 2);
  assert.equal(stepOption(1.5, values, -1), 1);
});

test("listed select stepping preserves Original-to-proxy menu order", () => {
  const quality = [0, 1080, 720, 480];
  assert.equal(stepOption(0, quality, -1, "listed"), 1080);
  assert.equal(stepOption(1080, quality, 1, "listed"), 0);
  assert.equal(stepOption(720, quality, -1, "listed"), 480);
  assert.equal(stepOption(480, quality, -1, "listed"), 480);
  assert.equal(stepOption(0, quality, 1, "listed"), 0);
});

test("marker navigation is strict, nearest, non-mutating, and independent of item kind", () => {
  const items = [{ id: "chapter", kind: "chapter", time: 6 }, { id: "__out", kind: "out", time: 8 },
    { id: "marker", kind: "marker", time: 2 }, { id: "__in", kind: "in", time: 4 }];
  assert.equal(adjacentTimedItem(items, 4, 1)?.id, "chapter");
  assert.equal(adjacentTimedItem(items, 4, -1)?.id, "marker");
  assert.equal(adjacentTimedItem(items, 4.1, -1)?.id, "__in");
  assert.equal(adjacentTimedItem(items, 9, 1), null);
  assert.equal(adjacentTimedItem(items, 1, -1), null);
  assert.equal(items[0].id, "chapter");
});
