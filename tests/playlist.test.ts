import test from "node:test";
import assert from "node:assert/strict";
import { adjacentVideo, orderedVideos } from "../src/domain/playlist.ts";
test("folder navigation sorts natural numeric names, deduplicates Windows paths and never wraps", () => {
  const files = ["10", "2", "1"].map(n => ({ name: `Clip${n}.mp4`, path: `C:\\Videos\\Clip${n}.mp4` }));
  const sorted = orderedVideos([...files, { name: "clip2.mp4", path: "c:\\videos\\clip2.mp4" }]);
  assert.deepEqual(sorted.map(file => file.name.toLowerCase()), ["clip1.mp4", "clip2.mp4", "clip10.mp4"]);
  assert.equal(files[0].name, "Clip10.mp4");
  assert.equal(adjacentVideo(sorted, sorted[0].path, -1), null);
  assert.equal(adjacentVideo(sorted, sorted[2].path, 1), null);
  assert.equal(adjacentVideo(sorted, "C:\\Videos\\CLIP2.mp4", 1)?.name, "Clip10.mp4");
});
