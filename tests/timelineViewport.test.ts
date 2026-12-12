import test from "node:test";
import assert from "node:assert/strict";
import { buildTimelineRuler, timelineRange, timelineTime, timelinePercent, panTimeline, zoomTimeline, selectedIORange, moveIORange, minimumIOInterval, timelineInterval, scrollTimelineToTime } from "../src/domain/timeline.ts";
test("time axis zoom preserves cursor time and all coordinate consumers share one range", () => {
  const view = zoomTimeline(timelineRange(100), 100, 4, .3);
  assert.deepEqual(view, { start: 22.5, end: 47.5 });
  assert.equal(timelineTime(.3, view), 30);
  assert.equal(timelinePercent(30, view), 30);
  const ruler = buildTimelineRuler(100, 900, view);
  assert.ok(ruler.ticks.every(tick => tick.time >= view.start && tick.time <= view.end && tick.percent >= 0 && tick.percent <= 100));
});

test("IO remaps source seconds across the entire seek width without moving an outside playhead", () => {
  const selection = selectedIORange({ start: 20, end: 40 }, 100, 30);
  assert.equal(timelineTime(0, selection), 20);
  assert.equal(timelineTime(1, selection), 40);
  assert.equal(timelineTime(.5, selection), 30);
  assert.equal(timelinePercent(5, selection), 0);
  assert.equal(timelinePercent(95, selection), 100);
  const ticks = buildTimelineRuler(100, 1000, selection).ticks;
  assert.ok(ticks.every(tick => tick.time >= 20 && tick.time <= 40));
  assert.equal(ticks.find(tick => tick.time === 30)?.percent, 50);
});

test("IO boundary moves preserve one fractional-rate frame and very short clips", () => {
  const minimum = 1 / 29.97;
  assert.equal(minimumIOInterval(10, 29.97), minimum);
  const moved = moveIORange({ start: 2, end: 3 }, "start", 100, 10, 29.97);
  assert.ok(Math.abs(moved.end - moved.start - minimum) < 1e-12);
  assert.equal(moved.end, 3);
  assert.equal(moveIORange({ start: 2, end: 3 }, "end", -100, 10, 29.97).start, 2);
  assert.deepEqual(selectedIORange({ start: null, end: null }, .01, 30), { start: 0, end: .01 });
  assert.deepEqual(moveIORange({ start: 0, end: .01 }, "start", .009, .01, 30), { start: 0, end: .01 });
  assert.deepEqual(selectedIORange({ start: null, end: 4 }, 10), { start: 0, end: 4 });
  assert.deepEqual(selectedIORange({ start: 4, end: null }, 10), { start: 4, end: 10 });
  assert.deepEqual(moveIORange({ start: 0, end: 1 }, "end", 1, NaN), { start: 0, end: 0 });
});

test("local timeline zoom and pan remain inside the selected original-time interval", () => {
  const selected = { start: 20, end: 40 };
  const view = zoomTimeline(selected, selected, 2, .25);
  assert.deepEqual(view, { start: 22.5, end: 32.5 });
  assert.equal(timelineTime(.25, view), 25);
  assert.deepEqual(panTimeline(view, selected, -1000), { start: 20, end: 30 });
  assert.deepEqual(panTimeline(view, selected, 1000), { start: 30, end: 40 });
  assert.deepEqual(zoomTimeline(view, selected, .0001, .5), selected);
});

test("annotation display intervals clip at the same selected source boundaries", () => {
  const view = { start: 20, end: 40 };
  assert.deepEqual(timelineInterval(25, 10, view), { left: 25, width: 50 });
  assert.deepEqual(timelineInterval(15, 10, view), { left: 0, width: 25 });
  assert.deepEqual(timelineInterval(35, 10, view), { left: 75, width: 25 });
  assert.equal(timelineInterval(10, 10, view), null);
  assert.equal(timelineInterval(40, 1, view), null);
  assert.equal(timelineInterval(25, -1, view), null);
});
test("time axis pan/zoom clamps at media edges and supports subsecond precision", () => {
  const view = zoomTimeline(timelineRange(100), 100, 10, .5);
  assert.deepEqual(panTimeline(view, 100, -1000), { start: 0, end: 10 });
  assert.deepEqual(panTimeline(view, 100, 1000), { start: 90, end: 100 });
  assert.deepEqual(zoomTimeline(view, 100, .001, .5), { start: 0, end: 100 });
  const tiny = zoomTimeline(timelineRange(.05), .05, 1000, .5);
  assert.deepEqual(tiny, { start: 0, end: .05 });
  const detailed = buildTimelineRuler(3600, 1000, { start: 60, end: 60.5 });
  assert.ok(detailed.ticks.some(tick => tick.label?.startsWith("1:00.")));
});

test("timeline paging moves by exact view widths in either direction", () => {
  const bounds = { start: 5, end: 38 };
  const view = { start: 15, end: 25 };
  assert.equal(scrollTimelineToTime(view, bounds, 24.9, "page", "forward"), view);
  assert.equal(scrollTimelineToTime(view, bounds, 25, "page"), view);
  assert.deepEqual(scrollTimelineToTime(view, bounds, 25, "page", "forward"), { start: 25, end: 35 });
  assert.deepEqual(scrollTimelineToTime(view, bounds, 25.4, "page", "forward"), { start: 25, end: 35 });
  assert.deepEqual(scrollTimelineToTime(view, bounds, 15, "page", "reverse"), { start: 5, end: 15 });
  assert.deepEqual(scrollTimelineToTime({ start: 5, end: 15 }, bounds, 27, "page"), { start: 25, end: 35 });
  assert.deepEqual(scrollTimelineToTime(view, bounds, 36, "page", "forward"), { start: 28, end: 38 });
  assert.equal(scrollTimelineToTime(view, bounds, 39, "page", "forward"), view);
});

test("timeline follow centers playback and preserves the view for in-range paused seeks", () => {
  const bounds = { start: 5, end: 38 };
  const view = { start: 15, end: 25 };
  assert.deepEqual(scrollTimelineToTime(view, bounds, 23, "follow", "forward"), { start: 18, end: 28 });
  assert.deepEqual(scrollTimelineToTime(view, bounds, 17, "follow", "reverse"), { start: 12, end: 22 });
  assert.deepEqual(scrollTimelineToTime(view, bounds, 6, "follow", "reverse"), { start: 5, end: 15 });
  assert.deepEqual(scrollTimelineToTime(view, bounds, 37, "follow", "forward"), { start: 28, end: 38 });
  assert.equal(scrollTimelineToTime(view, bounds, 23, "follow"), view);
  assert.equal(scrollTimelineToTime(bounds, bounds, 20, "follow", "forward"), bounds);
});
