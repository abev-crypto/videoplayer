import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clampCrop,
  cropFromDrag,
  cropToPixels,
  isFullFrame,
} from "../src/domain/geometry.ts";

test("crop validation intersects image bounds and rejects invisible or invalid rectangles", () => {
  assert.deepEqual(clampCrop({ x: -0.1, y: 0.5, width: 0.6, height: 1 }), {
    x: 0,
    y: 0.5,
    width: 0.5,
    height: 0.5,
  });
  for (const crop of [
    { x: 1, y: 0, width: 1, height: 1 },
    { x: -1, y: 0, width: 0.5, height: 1 },
    { x: 0, y: 0, width: 0, height: 1 },
    { x: 0, y: 0, width: -1, height: 1 },
    { x: NaN, y: 0, width: 1, height: 1 },
    { x: 0, y: 0, width: Infinity, height: 1 },
  ])
    assert.equal(clampCrop(crop), null);
});

test("drag direction is independent and accounts for image viewport offset", () => {
  const viewport = { left: 100, top: 50, width: 800, height: 400 };
  assert.deepEqual(
    cropFromDrag({ x: 300, y: 150 }, { x: 700, y: 350 }, viewport),
    { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
  );
  assert.deepEqual(
    cropFromDrag({ x: 700, y: 350 }, { x: 300, y: 150 }, viewport),
    { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
  );
  assert.equal(
    cropFromDrag({ x: 300, y: 150 }, { x: 300, y: 350 }, viewport),
    null,
  );
  assert.equal(
    cropFromDrag({ x: 1, y: 1 }, { x: 2, y: 2 }, { ...viewport, width: 0 }),
    null,
  );
});

test("drag over letterbox bars clips to actual image bounds", () => {
  assert.deepEqual(
    cropFromDrag(
      { x: 0, y: 0 },
      { x: 1000, y: 800 },
      { left: 100, top: 50, width: 800, height: 400 },
    ),
    { x: 0, y: 0, width: 1, height: 1 },
  );
  assert.equal(
    cropFromDrag(
      { x: 0, y: 0 },
      { x: 50, y: 30 },
      { left: 100, top: 50, width: 800, height: 400 },
    ),
    null,
  );
});

test("pixel crops round outward without crossing source dimensions", () => {
  assert.deepEqual(
    cropToPixels({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, 1920, 1080),
    { x: 480, y: 270, width: 960, height: 540 },
  );
  assert.deepEqual(
    cropToPixels({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 }, 101, 99),
    { x: 50, y: 49, width: 51, height: 50 },
  );
  assert.equal(
    cropToPixels({ x: 0, y: 0, width: 1, height: 1 }, 0, 1080),
    null,
  );
  assert.equal(
    cropToPixels({ x: 0, y: 0, width: 1, height: 1 }, 1920.5, 1080),
    null,
  );
  assert.equal(isFullFrame(null), true);
  assert.equal(isFullFrame({ x: 0, y: 0, width: 1, height: 1 }), true);
  assert.equal(
    isFullFrame({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 }),
    false,
  );
});
