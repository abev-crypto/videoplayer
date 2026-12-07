import { test } from "node:test";
import assert from "node:assert/strict";
import { clampPan, fitMedia, imageFocus, panForFocus, reframePan } from "../src/domain/viewport.ts";
import type { ViewportGeometry } from "../src/domain/viewport.ts";

const initial: ViewportGeometry = { viewport: { width: 800, height: 600 }, fit: { width: 800, height: 450 }, zoom: 2 };
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test("zoom selection preserves the image point under the viewport center", () => {
  const next = reframePan({ x: 100, y: -30 }, initial, { ...initial, zoom: 3 });
  assert.deepEqual(next, { x: 150, y: -45 });
  close(-100 / (initial.fit.width * initial.zoom), -next.x / (initial.fit.width * 3));
  close(30 / (initial.fit.height * initial.zoom), -next.y / (initial.fit.height * 3));
});

test("wheel zoom keeps the same image point beneath an off-center cursor", () => {
  const anchor = { x: 200, y: 100 };
  const pan = { x: 100, y: -30 };
  const after = { ...initial, zoom: 3 };
  const next = reframePan(pan, initial, after, anchor);
  close((anchor.x - pan.x) / (initial.fit.width * initial.zoom), (anchor.x - next.x) / (after.fit.width * after.zoom));
  close((anchor.y - pan.y) / (initial.fit.height * initial.zoom), (anchor.y - next.y) / (after.fit.height * after.zoom));
  assert.deepEqual(next, { x: 50, y: -95 });
});

test("resizing preserves visual focus and only clamps axes that no longer overflow", () => {
  const bigger = { viewport: { width: 1000, height: 800 }, fit: { width: 1000, height: 562.5 }, zoom: 2 };
  assert.deepEqual(reframePan({ x: 200, y: 100 }, initial, bigger), { x: 250, y: 125 });
  const wide = { viewport: { width: 1200, height: 300 }, fit: fitMedia({ width: 1200, height: 300 }, 16 / 9), zoom: 2 };
  const next = reframePan({ x: 200, y: 100 }, initial, wide);
  assert.equal(next.x, 0);
  close(next.y, 100 * 300 / 450);
});

test("Fit naturally recenters and empty initial geometry stays finite", () => {
  assert.deepEqual(reframePan({ x: 100, y: -30 }, initial, { ...initial, zoom: 1 }), { x: 0, y: 0 });
  assert.deepEqual(fitMedia({ width: 1000, height: 800 }, 2), { width: 1000, height: 500 });
  assert.deepEqual(fitMedia({ width: 0, height: 0 }, 0), { width: 0, height: 0 });
  assert.deepEqual(reframePan({ x: 0, y: 0 }, { viewport: { width: 0, height: 0 }, fit: { width: 0, height: 0 }, zoom: 1 }, initial), { x: 0, y: 0 });
  assert.deepEqual(clampPan({ x: Infinity, y: NaN }, initial), { x: 0, y: 0 });
});

test("linked views preserve normalized image focus across different fits and viewport sizes", () => {
  const focus = imageFocus({ x: 160, y: -90 }, initial);
  const other = { viewport: { width: 500, height: 500 }, fit: { width: 500, height: 500 }, zoom: 2 };
  const pan = panForFocus(focus, other);
  close(pan.x, 100); close(pan.y, -100);
  const recovered = imageFocus(pan, other);
  close(recovered.x, focus.x); close(recovered.y, focus.y);
});

test("each linked pane clamps independently without changing the intended shared focus", () => {
  const focus = { x: 0.25, y: 0.4 };
  const wide = { viewport: { width: 1200, height: 300 }, fit: { width: 300, height: 300 }, zoom: 2 };
  const pan = panForFocus(focus, wide); assert.equal(pan.x, 0); close(pan.y, 60);
  assert.deepEqual(focus, { x: 0.25, y: 0.4 });
  const enlarged = { ...wide, zoom: 4 };
  close(panForFocus(focus, enlarged).y, 120);
  assert.deepEqual(panForFocus(focus, { ...initial, zoom: 1 }), { x: 0, y: 0 });
});
