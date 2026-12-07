import assert from "node:assert/strict";
import test from "node:test";
import { centerLens,editLens, visibleLens } from "../src/domain/viewportControls.ts";

test("viewport ranges describe the visible portion without destroying a shared offscreen focus", () => {
  assert.deepEqual(visibleLens(.1, 1.4, 2), { start: 0, end: .7 });
  assert.deepEqual(visibleLens(.9, 1, 2), { start: .5, end: 1 });
  assert.deepEqual(visibleLens(.1, 2, 1), { start: 0, end: 1 });
});

test("viewport range movement keeps zoom and clamps both image edges", () => {
  const initial = { start: .25, end: .75 };
  assert.deepEqual(editLens(initial, "move", -1, 1), { focus: .25, zoom: 2 });
  assert.deepEqual(editLens(initial, "move", 1, 1), { focus: .75, zoom: 2 });
  assert.deepEqual(editLens(initial, "move", .1, 1), { focus: .6, zoom: 2 });
});

test("viewport range edges preserve the opposite edge and share configured zoom limits", () => {
  const inward = editLens({ start: .25, end: .75 }, "start", 1, 1,4);
  assert.deepEqual(inward, { focus: .625, zoom: 4 });
  assert.deepEqual(editLens({ start: .25, end: .75 }, "end", -1, 1,4), { focus: .375, zoom: 4 });
  assert.deepEqual(editLens({ start: 0, end: .5 }, "end", 1, 1), { focus: .5, zoom: 1 });
  assert.equal(editLens({start:.25,end:.75},'start',1,1).zoom,16);
  assert.equal(editLens({start:.25,end:.75},'end',-1,1,64).zoom,64);
});

test('blank position clicks center the lens and preserve its span at either source edge',()=>{
  assert.deepEqual(centerLens({start:.25,end:.5},.65),{start:.525,end:.775});
  assert.deepEqual(centerLens({start:.25,end:.5},0),{start:0,end:.25});
  assert.deepEqual(centerLens({start:.25,end:.5},1),{start:.75,end:1});
});
