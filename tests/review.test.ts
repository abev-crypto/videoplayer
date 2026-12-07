import { test } from "node:test";
import assert from "node:assert/strict";
import type { Marker } from "../src/shared/contracts.ts";
import {
  adjacentMarker,
  activeLoopRange,
  clearLoopPoint,
  emptyReview,
  loopMode,
  markerRange,
  moveLoopPoint,
  normalizeReview,
  setLoopPoint,
  sortedMarkers,
  timelineMarkers,
  validLoop,
} from "../src/domain/review.ts";

const marker = (id: string, time: number): Marker => ({
  id,
  time,
  text: "日本語のメモ",
  color: "lime",
  resolved: false,
});

test("fresh reviews do not share mutable arrays or loop state", () => {
  const first = emptyReview();
  const second = emptyReview();
  first.markers.push(marker("a", 1));
  first.loop.start = 1;
  assert.deepEqual(second, {
    version: 1,
    markers: [],
    annotations: [],
    loop: { start: null, end: null, enabled: false, mode: "all" },
  });
});

test("valid imported reviews normalize timestamps and preserve text", () => {
  const review = normalizeReview(
    {
      version: 1,
      markers: [marker("later", 20), marker("early", -1)],
      loop: { start: 2, end: 20, enabled: true },
    },
    10,
  );
  assert.deepEqual(
    review.markers.map((item) => item.time),
    [0, 10],
  );
  assert.equal(review.markers[0].text, "日本語のメモ");
  assert.deepEqual(review.loop, { start: 2, end: 10, enabled: true, mode: "range" });
});

test("unsupported schemas and invalid marker data are rejected", () => {
  for (const input of [
    null,
    {},
    { version: 2 },
    { version: 1, markers: [], loop: {} },
    {
      ...emptyReview(),
      markers: [marker("duplicate", 1), marker("duplicate", 2)],
    },
    { ...emptyReview(), markers: [{ ...marker("a", 1), time: NaN }] },
    { ...emptyReview(), markers: [{ ...marker("a", 1), color: "red" }] },
    { ...emptyReview(), markers: [{ ...marker("a", 1), resolved: "false" }] },
    { ...emptyReview(), loop: { start: "1", end: 2, enabled: true } },
  ]) {
    assert.throws(() => normalizeReview(input, 10));
  }
});

test("loops require an ordered nonempty range inside media, including duration endpoint", () => {
  assert.equal(validLoop({ start: 0, end: 10, enabled: true }, 10), true);
  for (const [start, end] of [
    [null, 2],
    [1, null],
    [2, 2],
    [3, 2],
    [-1, 2],
    [0, 11],
    [0, Infinity],
  ]) {
    assert.equal(validLoop({ start, end, enabled: false }, 10), false);
  }
  assert.deepEqual(
    normalizeReview(
      { ...emptyReview(), loop: { start: 5, end: 2, enabled: true, mode: "range" } },
      10,
    ).loop,
    { start: 5, end: null, enabled: false, mode: "range" },
  );
});

test("setting loop points clears incompatible endpoint without swapping intent", () => {
  const loop = { start: 2, end: 5, enabled: true };
  assert.deepEqual(setLoopPoint(loop, "start", 6, 10), {
    start: 6,
    end: null,
    enabled: false,
    mode: "range",
  });
  assert.deepEqual(setLoopPoint(loop, "end", 1, 10), {
    start: null,
    end: 1,
    enabled: false,
    mode: "range",
  });
  assert.deepEqual(setLoopPoint(loop, "end", 20, 10), {
    start: 2,
    end: 10,
    enabled: true,
    mode: "range",
  });
  assert.deepEqual(loop, { start: 2, end: 5, enabled: true });
});

test("marker navigation skips current timestamp and sorting does not mutate source", () => {
  const markers = [
    marker("b", 4),
    marker("a", 1),
    marker("same", 4),
    marker("c", 8),
  ];
  assert.deepEqual(
    sortedMarkers(markers).map((item) => item.id),
    ["a", "b", "same", "c"],
  );
  assert.deepEqual(
    markers.map((item) => item.id),
    ["b", "a", "same", "c"],
  );
  assert.equal(adjacentMarker(markers, 4, 1)?.id, "c");
  assert.equal(adjacentMarker(markers, 4, -1)?.id, "a");
  assert.equal(adjacentMarker(markers, 0, -1), null);
  assert.equal(adjacentMarker(markers, 9, 1), null);
});

test("marker ranges use next distinct marker and final media boundary", () => {
  const markers = [
    marker("a", 1),
    marker("same", 1),
    marker("b", 4),
    marker("last", 10),
  ];
  assert.deepEqual(markerRange(markers, "a", 12), { start: 1, end: 4 });
  assert.deepEqual(markerRange(markers, "b", 12), { start: 4, end: 10 });
  assert.deepEqual(markerRange(markers, "last", 12), { start: 10, end: 12 });
  assert.equal(markerRange(markers, "last", 10), null);
  assert.equal(markerRange(markers, "missing", 12), null);
});

test("repetition remains independent but always respects a selected In/Out interval", () => {
  const loop = { ...emptyReview().loop, enabled: true };
  assert.equal(loopMode(loop), "all");
  assert.deepEqual(activeLoopRange(loop, 10), { start: 0, end: 10 });
  const withPoints = setLoopPoint(setLoopPoint(loop, "start", 2, 10), "end", 4, 10);
  assert.equal(withPoints.enabled, true);
  assert.deepEqual(activeLoopRange(withPoints, 10), { start: 2, end: 4 });
  assert.deepEqual(clearLoopPoint(withPoints, "both"), { start: null, end: null, mode: "all", enabled: true });
  assert.equal(activeLoopRange(loop, 0), null);
  assert.equal(activeLoopRange({ ...loop, enabled: false }, 10), null);
});

test("range mode requires valid points while legacy saved loops keep their meaning", () => {
  assert.equal(loopMode({ start: 2, end: 4, enabled: true }), "range");
  assert.equal(loopMode({ start: null, end: null, enabled: true }), "all");
  assert.equal(loopMode({ start: 2, end: null, enabled: false }), "all");
  assert.deepEqual(activeLoopRange({ start: 2, end: 4, enabled: true }, 10), { start: 2, end: 4 });
  assert.equal(activeLoopRange({ start: null, end: null, enabled: true, mode: "range" }, 10), null);
  const normalized = normalizeReview({ ...emptyReview(), loop: { start: null, end: null, enabled: true, mode: "range" } }, 10);
  assert.equal(normalized.loop.enabled, false);
  const whole = normalizeReview({ ...emptyReview(), loop: { start: null, end: null, enabled: true, mode: "all" } }, 10);
  assert.equal(whole.loop.enabled, true);
  assert.throws(() => normalizeReview({ ...emptyReview(), loop: { start: null, end: null, enabled: false, mode: "invalid" } }, 10));
});

test("dragging loop flags clamps without dropping the opposite flag", () => {
  const loop = { start: 2, end: 4, enabled: true, mode: "range" as const };
  assert.deepEqual(moveLoopPoint(loop, "start", 7, 10), { ...loop, start: 3.999 });
  assert.deepEqual(moveLoopPoint(loop, "end", -1, 10), { ...loop, end: 2.001 });
  assert.deepEqual(moveLoopPoint(loop, "start", -1, 10), { ...loop, start: 0 });
  assert.deepEqual(moveLoopPoint(loop, "end", 20, 10), { ...loop, end: 10 });
  assert.deepEqual(clearLoopPoint(loop, "start"), { ...loop, start: null, enabled: false });
  assert.deepEqual(clearLoopPoint(loop, "end"), { ...loop, end: null, enabled: false });
  assert.deepEqual(loop, { start: 2, end: 4, enabled: true, mode: "range" });
});

test("timeline markers exclude independent IO bounds and normalize legacy kinds", () => {
  const review = emptyReview();
  review.markers = [{ ...marker("chapter", 3), kind: "chapter" }, marker("regular", 1)];
  review.loop = { start: 2, end: 5, mode: "all", enabled: true };
  assert.deepEqual(timelineMarkers(review).map(item => [item.id, item.kind, item.time]), [
    ["regular", "marker", 1], ["chapter", "marker", 3],
  ]);
  assert.equal(review.markers.length, 2);
  assert.equal(review.markers[1].kind, undefined);
  assert.throws(() => normalizeReview({ ...review, markers: [marker("__in", 1)] }, 10));
  assert.throws(() => normalizeReview({ ...review, markers: [marker("__out", 1)] }, 10));
});
