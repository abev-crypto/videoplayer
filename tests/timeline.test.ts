import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTimelineRuler } from "../src/domain/timeline.ts";

test("31-second clip at 900px has one-second ticks and five-second labels", () => {
  const ruler = buildTimelineRuler(31, 900);
  assert.equal(ruler.interval, 1);
  assert.equal(ruler.majorInterval, 5);
  assert.deepEqual(ruler.ticks.filter((tick) => tick.major).map((tick) => [tick.time, tick.label]),
    [[0, "0"], [5, "5"], [10, "10"], [15, "15"], [20, "20"], [25, "25"], [30, "30"]]);
  assert.equal(ruler.ticks.at(-1)?.time, 31);
  assert.equal(ruler.ticks.at(-1)?.percent, 100);
});

test("window resizing changes ruler density while preserving timestamps", () => {
  const narrow = buildTimelineRuler(31, 450);
  const wide = buildTimelineRuler(31, 1800);
  assert.equal(narrow.interval, 2);
  assert.equal(wide.interval, 0.5);
  assert.ok(narrow.ticks.length < wide.ticks.length);
  assert.equal(narrow.ticks.find((tick) => tick.time === 10)?.percent,
    wide.ticks.find((tick) => tick.time === 10)?.percent);
});

test("subsecond clips retain readable decimal timing", () => {
  const ruler = buildTimelineRuler(0.5, 900);
  assert.equal(ruler.interval, 0.02);
  assert.equal(ruler.ticks.find((tick) => tick.time === 0.1)?.label, "0.1");
  assert.equal(ruler.ticks.at(-1)?.label, "0.5");
  assert.ok(ruler.ticks.every((tick) => tick.time >= 0 && tick.time <= 0.5));
});

test("hour-long media use minute-scale intervals and clock labels", () => {
  const ruler = buildTimelineRuler(3600, 900);
  assert.equal(ruler.interval, 120);
  assert.equal(ruler.ticks.find((tick) => tick.time === 600)?.label, "10:00");
  assert.equal(ruler.ticks.at(-1)?.label, "1:00:00");
});

test("large and narrow timelines stay bounded, ordered, and inside the strip", () => {
  for (const [duration, width] of [[31, 1], [1e12, 100_000], [0.003, 2500], [100_000, 420]]) {
    const ruler = buildTimelineRuler(duration, width);
    assert.ok(ruler.ticks.length > 0 && ruler.ticks.length <= 200);
    assert.ok(ruler.ticks.every((tick, index) => tick.percent >= 0 && tick.percent <= 100
      && tick.time <= duration && (index === 0 || tick.time > ruler.ticks[index - 1].time)));
    assert.equal(ruler.ticks[0].time, 0);
  }
});

test("unloaded or invalid dimensions produce no ruler", () => {
  for (const [duration, width] of [[0, 900], [-1, 900], [NaN, 900], [Infinity, 900], [31, 0], [31, NaN]])
    assert.deepEqual(buildTimelineRuler(duration, width).ticks, []);
});
