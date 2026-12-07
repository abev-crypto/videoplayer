import test from "node:test";
import assert from "node:assert/strict";
import { defaultScreenshotPreferences, safeScreenshotPart, screenshotName, screenshotPreview } from "../src/domain/screenshotNaming.ts";

test("screenshot names distinguish local capture date/time from canonical source time/frame and honor token order", () => {
  const date = new Date(2026, 10, 12, 15, 4, 5, 123), context = { source: "日本語 Clip.mov", sequence: null, time: 12.3459, frame: 219 };
  const preferences = { ...defaultScreenshotPreferences, tokens: ["capturedDate", "capturedTime", "source", "sourceTime", "sourceFrame", "counter"] as const };
  const name = screenshotName({ ...preferences, tokens: [...preferences.tokens] }, context, date);
  assert.equal(screenshotPreview(name), "20261112_150405123_日本語 Clip_00-00-12.345_f219_001.png");
  assert.equal(screenshotPreview(name, 27).endsWith("_027.png"), true);
  assert.equal(screenshotName({ ...defaultScreenshotPreferences, tokens: ["sequence", "source"], separator: "-" }, { ...context, source: "shot0012.png", sequence: "shot.png" }, date).template, "shot-shot0012.png");
  assert.equal(screenshotName({ ...defaultScreenshotPreferences, tokens: ["sequence", "source"] }, context, date).template, "日本語 Clip.png");
});
test("source names cannot inject paths, reserved devices or a counter template, and long names preserve the counter", () => {
  assert.equal(safeScreenshotPart("CON"), "_CON"); assert.equal(safeScreenshotPart('a:/b\\c*?{counter} .'), "a__b_c___counter_");
  const name = screenshotName({ ...defaultScreenshotPreferences, tokens: ["source", "sequence", "counter"] }, { source: "a".repeat(300) + ".mov", sequence: "b".repeat(300) + ".png", time: 0, frame: 0 });
  assert.ok(name.template.length <= 184); assert.ok(name.template.endsWith("_{counter}.png")); assert.ok(screenshotPreview(name, 3).endsWith("_003.png"));
});
