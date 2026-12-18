import test from "node:test";
import assert from "node:assert/strict";
import { dockSize, dropEdge, placePanel, readDockLayout } from "../src/domain/workspaceDock.ts";

test("dock placement swaps occupied edges and keeps the other panel when detaching", () => {
  const base = readDockLayout(null);
  const left = placePanel(base, "explorer", "left");
  const both = placePanel(left, "canvas", "left");
  assert.deepEqual(both.slots, { explorer: "right", canvas: "left" });
  const bottom = placePanel(both, "canvas", "bottom");
  const swapped = placePanel(bottom, "explorer", "bottom");
  assert.deepEqual(swapped.slots, { explorer: "bottom", canvas: "right" });
  assert.deepEqual(placePanel(swapped, "canvas", null).slots, { explorer: "bottom", canvas: null });
  assert.deepEqual(readDockLayout(JSON.stringify(swapped)), swapped);
});

test("saved sizes are bounded by the available space without losing preferences", () => {
  const layout = readDockLayout(JSON.stringify({
    slots: { explorer: "left", canvas: "right" }, sizes: { left: 650, right: -1, bottom: 510 }
  }));
  assert.equal(dockSize(layout, "left", 760), 258);
  assert.equal(dockSize(layout, "right", 2000), 350);
  assert.equal(dockSize(layout, "left", 2000), 650);
  assert.equal(dockSize(layout, "bottom", 400), 248);
  assert.deepEqual(readDockLayout("{").slots, { explorer: null, canvas: null });
  assert.deepEqual(readDockLayout('{"slots":{"explorer":"left","canvas":"left"}}').slots, { explorer: "left", canvas: null });
});

test("drop zones keep the lower corners available to the side docks", () => {
  assert.equal(dropEdge(100, 490, 1000, 500), "left");
  assert.equal(dropEdge(890, 480, 1000, 500), "right");
  assert.equal(dropEdge(500, 480, 1000, 500), "bottom");
  assert.equal(dropEdge(1050, 490, 1000, 500), null);
  assert.equal(dropEdge(250, -1, 1000, 500), null);
});
