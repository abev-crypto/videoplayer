import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptySeekHistory,
  recordSeek,
  revertSeek,
} from "../src/domain/seekHistory.ts";

test("a manual jump returns to its origin and toggles back from the current playback clock", () => {
  const history = recordSeek(emptySeekHistory(), 4.25, 30, 100);
  const back = revertSeek(history, 31.75)!;
  assert.equal(back.time, 4.25);
  assert.equal(revertSeek(back.history, 4.25)!.time, 31.75);
});
test("continuous scrubbing retains the first origin while independent jumps replace it", () => {
  const first = recordSeek(emptySeekHistory(), 5, 10, 100);
  const scrub = recordSeek(first, 10, 20, 200, true);
  assert.equal(revertSeek(scrub, 20)!.time, 5);
  const later = recordSeek(scrub, 20, 25, 1000);
  assert.equal(revertSeek(later, 25)!.time, 20);
  assert.deepEqual(recordSeek(later, NaN, 2, 1200), later);
  assert.equal(revertSeek(emptySeekHistory(), 2), null);
});
