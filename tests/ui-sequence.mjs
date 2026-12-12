import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { chromium } from "playwright";
import {confirmNativeSequence,chooseNativeComparison,nativeInvoke,revealNativeHeader,setNativeComparisonOffset} from './native-ui-helpers.mjs';

const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output", "playwright");
const folder = join(output, `sequence-${Date.now()}`);
const jpegFolder = join(folder, "jpeg");
mkdirSync(jpegFolder, { recursive: true });
const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255], [255, 128, 0], [255, 255, 255]];
const numbers = [1001, 1002, 1004, 1005, 1006, 1007, 1008, 1009];
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const value of buffer) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function png(color, width = 96, height = 64) {
  const chunk = (name, data) => {
    const type = Buffer.from(name), length = Buffer.alloc(4), checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length); checksum.writeUInt32BE(crc32(Buffer.concat([type, data])));
    return Buffer.concat([length, type, data, checksum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const row = Buffer.alloc(1 + width * 3);
  for (let pixel = 0; pixel < width; pixel++) color.forEach((channel, index) => { row[1 + pixel * 3 + index] = channel; });
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}
const images = numbers.map((number, index) => {
  const path = join(folder, `shot.${number}.png`); writeFileSync(path, png(colors[index])); return path;
});
const twinFolder = join(folder, "twin"); mkdirSync(twinFolder);
const twinImages = numbers.map((number, index) => {
  const path = join(twinFolder, `twin.${number}.png`); writeFileSync(path, png(colors[index])); return path;
});
const groupsFolder = join(folder, "groups"); mkdirSync(groupsFolder);
for (const prefix of ["alpha", "beta"]) for (let index = 1; index <= 2; index++)
  writeFileSync(join(groupsFolder, `${prefix}.${String(index).padStart(4, "0")}.png`), png(prefix === "alpha" ? colors[2] : colors[0]));
for (let index = 0; index < 3; index++) execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", [
  "-hide_banner", "-loglevel", "error", "-y", "-i", images[index], "-frames:v", "1", "-q:v", "2", join(jpegFolder, `paint${String(index + 1).padStart(3, "0")}.jpg`),
], { windowsHide: true });
const sourceHashes = images.map(path => createHash("sha256").update(readFileSync(path)).digest("hex"));
const audioVideo = join(folder, "audio-a.mp4"), audioVideoB = join(folder, "audio-b.mp4");
execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=96x64:r=24:d=6", "-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", audioVideo], { windowsHide: true });
writeFileSync(audioVideoB, readFileSync(audioVideo));
const executable = join(root, "src-tauri", "target", "release", "frame-review-player.exe");
const endpoint = "http://127.0.0.1:9229";
const selector = ".primary-slot .sequence-picture";
const errors = [];
let child, browser, page, preferences;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function launch() {
  child = spawn(executable, [folder], { cwd: root, windowsHide: true,
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9229" } });
  for (let attempt = 0; attempt < 150; attempt++) {
    try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {}
    if (child.exitCode !== null) throw new Error("FRAME exited before loading the sequence.");
    await wait(200);
  }
  browser = await chromium.connectOverCDP(endpoint);
  page = browser.contexts()[0].pages()[0]; page.setDefaultTimeout(30_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.waitForFunction(() => Boolean(window.__TAURI_INTERNALS__));
  preferences = await nativeInvoke(page, "get_ui_preferences");
  await nativeInvoke(page, "patch_ui_preferences", {patch:{timeDisplay:"timecode",controlsStyle:"classic",barsVisibility:"always",loopShortVideos:false}});
  await confirmNativeSequence(page);
  await page.waitForFunction(selector => document.querySelector(selector)?.width > 0, selector);
  await pause();
  await jump(0);
  await page.waitForFunction(selector => document.querySelector(selector)?.width > 0, selector);
  await page.evaluate(() => {
    const decode = window.createImageBitmap.bind(window), close = ImageBitmap.prototype.close;
    const records = [], lookup = new WeakMap();
    window.__bitmapLifetime = { records, maximumDecodedBytes: 0 };
    ImageBitmap.prototype.close = function(...args) {
      const record = lookup.get(this); if (record) record.closed = true;
      return close.apply(this, args);
    };
    window.createImageBitmap = async (...args) => {
      const bitmap = await decode(...args);
      const record = { bitmap: new WeakRef(bitmap), bytes: bitmap.width * bitmap.height * 4, closed: false };
      records.push(record); lookup.set(bitmap, record);
      const retained = records.filter(record => !record.closed && record.bitmap.deref()).reduce((sum, record) => sum + record.bytes, 0);
      window.__bitmapLifetime.maximumDecodedBytes = Math.max(window.__bitmapLifetime.maximumDecodedBytes, retained);
      return bitmap;
    };
  });
  await page.waitForFunction(selector => document.querySelector(selector)?.width > 0, selector);
  if (await page.locator(".app.is-immersive").count()) {
    await page.mouse.move(200, (await page.evaluate(() => innerHeight)) - 2);
    await page.getByRole("button", { name: "Restore window", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector(".app").classList.contains("is-immersive"));
  }
}
async function shortcut(key) { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press(key); }
async function index() { return Number(await page.locator(selector).getAttribute("data-frame-index")); }
async function at(expected) { await page.waitForFunction(({ selector, expected }) => Number(document.querySelector(selector)?.dataset.frameIndex) === expected, { selector, expected }); }
async function pixel() {
  return page.locator(selector).evaluate(canvas => [...canvas.getContext("2d").getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data].slice(0, 3));
}
async function assertPixel(expected) {
  const actual = await pixel();
  actual.forEach((channel, index) => assert.ok(Math.abs(channel - expected[index]) < 8, `Expected ${expected}, displayed ${actual}`));
}
async function jump(time) {
  const input = page.getByRole("textbox", { name: "Go to time", exact: true });
  await input.fill(String(time)); await input.press("Enter");
}
async function setFps(value) {
  await page.getByLabel("Sequence frame rate", { exact: true }).click();
  await page.getByRole('button', { name: 'Enter exact Sequence FPS', exact: true }).click({button:'right'});
  const input = page.getByRole("textbox", { name: "Sequence FPS value", exact: true });
  await input.fill(String(value)); await input.press("Enter");
  await page.locator(".preview").click({ position: { x: 10, y: 10 } });
  await page.waitForFunction(value => document.querySelector('[aria-label="Sequence frame rate"]')?.textContent === `${value} fps`
    && !document.querySelector('[aria-label="Go to time"]')?.disabled, value);
}
async function pause() {
  const button = page.getByRole("button", { name: "Pause", exact: true });
  if (await button.count()) await button.click();
}
async function drop(path,target='primary') {
  const selectSequence = /\.(png|jpe?g)$/i.test(path);
  if (selectSequence) path = dirname(path);
  if(target==='primary')await revealNativeHeader(page);
  const bounds=await page.locator(target==='comparison'?'.primary-slot .preview':'.add-tab').boundingBox(),ratio=await page.evaluate(()=>devicePixelRatio||1);
  await page.evaluate(({path,position}) => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
    event: "tauri://drag-drop", payload: { paths: [path], position },
  }), {path,position:{x:(bounds.x+bounds.width/2)*ratio,y:(bounds.y+bounds.height/2)*ratio}});
  if (selectSequence) await confirmNativeSequence(page);
  if(target==='comparison')await page.locator('.comparison[aria-busy="false"]').waitFor();
}
async function chooseComparison(text) {
  const select = page.getByRole("combobox", { name: "Comparison video", exact: true });
  const value = await select.locator("option").filter({ hasText: text }).getAttribute("value");
  await select.selectOption(value);
}
function rgbMean(buffer) {
  const raw = execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: buffer, windowsHide: true });
  return raw.reduce((sum, value) => sum + value, 0) / raw.length;
}
async function instrumentAudio() {
  await page.evaluate(() => {
    const Original = window.AudioContext;
    window.__audioLifetime = [];
    window.AudioContext = class extends Original {
      constructor(...args) {
        super(...args);
        this.record = { context: new WeakRef(this), sourceDisconnected: false, gainDisconnected: false, video: null };
        window.__audioLifetime.push(this.record);
      }
      createMediaElementSource(video) {
        const source = super.createMediaElementSource(video);
        this.record.video = new WeakRef(video);
        const disconnect = source.disconnect.bind(source), record = this.record;
        source.disconnect = (...args) => { record.sourceDisconnected = true; return disconnect(...args); };
        return source;
      }
      createGain() {
        const gain = super.createGain(), disconnect = gain.disconnect.bind(gain), record = this.record;
        gain.disconnect = (...args) => { record.gainDisconnected = true; return disconnect(...args); };
        return gain;
      }
    };
  });
}
async function audioStats() {
  return page.evaluate(() => ({
    created: window.__audioLifetime.length,
    active: window.__audioLifetime.filter(record => record.context.deref()?.state && record.context.deref().state !== "closed").length,
    connected: window.__audioLifetime.filter(record => !record.sourceDisconnected || !record.gainDisconnected).length,
    states: window.__audioLifetime.map(record => record.context.deref()?.state ?? "collected"),
    detachedVideos: window.__audioLifetime.filter(record => record.video?.deref() && !record.video.deref().isConnected).length,
    domVideos: document.querySelectorAll(".primary-slot video").length,
  }));
}

try {
  await launch(); await at(0); await assertPixel(colors[0]);
  assert.equal(await page.locator(".primary-slot .media-plane > video").count(), 0, "Sequence transport must not create a fake video element.");
  await shortcut("ArrowRight"); await at(1); await assertPixel(colors[1]);
  await shortcut("ArrowRight"); await at(2); await assertPixel(colors[2]);
  assert.equal(Number(await page.locator(selector).getAttribute("data-frame-number")), 1004, "Missing filename1003 must not insert a blank frame.");
  console.log("PASS real PNG image pixels, numeric grouping, exact stepping and consecutive playback across a filename gap");

  await setFps(2); await at(2);
  const clock = page.getByRole("textbox", { name: "Go to time", exact: true });
  assert.equal(await clock.inputValue(), "00:00:01:00", "FPS edit preserves ordinal2 and retimes its canonical clock.");
  await jump(2); await at(4); await assertPixel(colors[4]);
  await page.getByRole("button", { name: "Reverse playback (R)", exact: true }).click();
  await at(3); await pause(); await assertPixel(colors[3]);
  await shortcut("ArrowLeft"); await at(2);
  await shortcut("r");
  console.log("PASS configurable FPS, canonical seeking, continuous reverse and paused exact stepping without a video proxy");

  await jump(0.5); await at(1); await shortcut("i");
  await jump(1.5); await at(3); await shortcut("o");
  // Selecting range mode and enabling it are explicit controls in the shared player.
  const range = page.getByRole("button", { name: "Use In/Out for looping", exact: true });
  if (await range.getAttribute("aria-pressed") !== "true") await range.click();
  await shortcut("l");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const seen = new Set();
  for (let sample = 0; sample < 35; sample++) { seen.add(await index()); await wait(40); }
  await pause();
  assert.ok(seen.size >= 2, `Range loop should advance, saw ${[...seen]}`);
  for (const value of seen) assert.ok(value >= 1 && value <= 2, `Half-open Out frame must not display: ${[...seen]}`);
  console.log("PASS sequence In/Out loops share canonical boundaries and exclude the Out frame");

  await shortcut("l"); await jump(1); await at(2); await shortcut("m");
  const marker = page.locator(".seek-marker:not(.in-marker):not(.out-marker)");
  await marker.waitFor(); assert.equal(Number(await marker.getAttribute("data-time")), 1);
  await setFps(4); await at(2);
  await page.waitForFunction(() => Math.abs(Number(document.querySelector(".seek-marker:not(.in-marker):not(.out-marker)")?.dataset.time) - 0.5) < 0.0001);
  assert.equal(await clock.inputValue(), "00:00:00:02");
  console.log("PASS authored marker and displayed-frame clocks retime together when sequence FPS changes");

  await drop(jpegFolder);
  const picker = page.getByRole("dialog", { name: "Open image sequence", exact: true });
  await picker.waitFor();
  assert.equal(await picker.getByRole("combobox", { name: "Image sequence", exact: true }).locator("option").count(), 1);
  await picker.getByRole("button", { name: "Enter exact Sequence FPS", exact: true }).click({button:"right"}); await picker.getByRole("textbox", { name: "Sequence FPS value", exact: true }).fill("23.976"); await picker.getByRole("textbox", { name: "Sequence FPS value", exact: true }).press("Enter");
  await picker.getByRole("button", { name: "Open", exact: true }).click();
  await at(0); await assertPixel(colors[0]);
  await page.waitForFunction(() => document.querySelector('[aria-label="Sequence frame rate"]')?.textContent.includes("23.976"));
  await shortcut("ArrowRight"); await at(1); await assertPixel(colors[1]);
  await drop(images[0]); await at(2); await assertPixel(colors[2]);
  assert.equal(await clock.inputValue(), "00:00:00:02", "Tab switch restores the current sequence FPS and ordinal.");
  for (let number = 0; number < images.length; number++) assert.equal(createHash("sha256").update(readFileSync(images[number])).digest("hex"), sourceHashes[number]);
  assert.deepEqual(errors, []);
  await drop(groupsFolder); await picker.waitFor();
  const groupSelect = picker.getByRole("combobox", { name: "Image sequence", exact: true });
  assert.equal(await groupSelect.locator("option").count(), 2);
  await groupSelect.selectOption(await groupSelect.locator("option").filter({ hasText: "beta." }).getAttribute("value"));
  await picker.getByRole("button", { name: "Open", exact: true }).click(); await at(0); await assertPixel(colors[0]);
  await drop(images[0]); await at(2);
  console.log("PASS real JPEG decode, single/multiple folder group choices, fractional FPS and per-tab sequence position/FPS; sources unchanged");

  await drop(twinImages[0]); await at(0); await setFps(4);
  await drop(images[0]); await at(2); await jump(0.5);
  await drop(twinImages[0],'comparison');await chooseNativeComparison(page,'difference');await chooseComparison("twin.");
  await page.waitForFunction(() => document.querySelector(".comparison .sequence-picture")?.dataset.frameIndex === "2");
  const plane = await page.locator(".primary-slot .media-plane").boundingBox();
  const center = { x: Math.floor(plane.x + plane.width / 2 - 24), y: Math.floor(plane.y + plane.height / 2 - 24), width: 48, height: 48 };
  await wait(150);
  assert.ok(rgbMean(await page.screenshot({ clip: center })) < 1, "Identical aligned sequence difference must render black pixels.");
  await setNativeComparisonOffset(page,.25);
  await page.waitForFunction(() => document.querySelector(".comparison .sequence-picture")?.dataset.frameIndex === "3");
  assert.ok(rgbMean(await page.screenshot({ clip: center })) > 200, "Positive one-frame B offset must create visible blue-vs-yellow difference.");
  await chooseNativeComparison(page,'wipe');
  const boundary = page.getByRole("slider", { name: "Wipe boundary", exact: true });
  await boundary.press("Home"); for (let step = 0; step < 5; step++) await boundary.press("Shift+ArrowRight");
  assert.equal(await boundary.getAttribute("aria-valuenow"), "50");
  const left = { x: Math.floor(plane.x + plane.width * .25 - 4), y: Math.floor(plane.y + plane.height / 2 - 4), width: 8, height: 8 };
  const right = { ...left, x: Math.floor(plane.x + plane.width * .75 - 4) };
  const leftMean = rgbMean(await page.screenshot({ clip: left })), rightMean = rgbMean(await page.screenshot({ clip: right }));
  assert.ok(leftMean > 165 && leftMean < 175 && rightMean > 80 && rightMean < 90, `Wipe must show B-yellow left/A-blue right (${leftMean},${rightMean}).`);
  await page.getByRole("button", { name: "Remove comparison", exact: true }).click();
  console.log("PASS sequence comparison ordinal offset, actual black/nonblack difference pixels and fitted wipe alignment");

  await drop(audioVideo); await page.waitForFunction(() => document.querySelector(".primary-slot video")?.readyState >= 2);
  await drop(images[0]); await at(2);
  await drop(audioVideo,'comparison');await chooseNativeComparison(page,'split');await chooseComparison("audio-a.mp4");
  await page.waitForFunction(() => {
    const video = document.querySelector(".comparison video");
    return video?.readyState >= 2 && video.paused && !video.seeking && Math.abs(video.currentTime - 0.5) < .01;
  });
  await shortcut("ArrowRight"); await at(3);
  await page.waitForFunction(() => {
    const video = document.querySelector(".comparison video");
    return video?.paused && !video.seeking && Math.abs(video.currentTime - .75) < .01;
  });
  await page.getByRole("tab", { name: "audio-a.mp4", exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".primary-slot video")?.readyState >= 2);
  await chooseComparison("twin."); await jump(.75);
  await page.waitForFunction(() => document.querySelector(".comparison .sequence-picture")?.dataset.frameIndex === "3");
  await page.getByRole("button", { name: "Remove comparison", exact: true }).click();
  await drop(images[0]); await at(3); await jump(.5); await at(2);
  console.log("PASS sequence A/video B and video A/sequence B follow canonical displayed-frame time through the shared transport");

  await instrumentAudio();
  let expectedContexts = 0;
  for (let cycle = 0; cycle < 3; cycle++) {
    await drop(audioVideo);
    await page.waitForFunction(() => document.querySelector(".primary-slot video")?.readyState >= 2);
    if (cycle === 0) {
      await page.getByRole("slider", { name: "Volume", exact: true }).evaluate(input => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "2");
        input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    expectedContexts++;
    await page.waitForFunction(expected => window.__audioLifetime.length === expected, expectedContexts);
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.waitForFunction(() => window.__audioLifetime.at(-1).context.deref()?.state === "running");
    await pause();
    await page.waitForFunction(() => window.__audioLifetime.at(-1).context.deref()?.state === "suspended");
    await drop(audioVideoB); await page.waitForFunction(() => document.querySelector(".primary-slot video")?.currentSrc.includes("audio-b.mp4"));
    assert.equal((await audioStats()).created, expectedContexts, "Same video DOM element reuses its graph across tabs.");
    await drop(images[0]); await at(2);
    await page.waitForFunction(() => window.__audioLifetime.every(record => !record.context.deref() || record.context.deref().state === "closed"));
    const stats = await audioStats();
    assert.equal(stats.active, 0); assert.equal(stats.connected, 0); assert.equal(stats.domVideos, 0);
  }
  const session = await page.context().newCDPSession(page);
  await session.send("HeapProfiler.collectGarbage"); await session.detach();
  const finalAudio = await audioStats();
  assert.ok(finalAudio.detachedVideos <= 1, `Detached media elements must not accumulate: ${JSON.stringify(finalAudio)}`);
  assert.deepEqual(errors, []);
  console.log("PASS bounded audio graph/DOM lifetime across repeated video↔sequence switches; same-element reuse, paused suspension and detached-video collection", finalAudio);

  await setFps(2); await jump(3.5); await at(7); await assertPixel(colors[7]); await shortcut("m");
  const lastMarker = page.locator('.seek-marker:not(.in-marker):not(.out-marker)').last();
  await page.waitForFunction(() => [...document.querySelectorAll('.seek-marker:not(.in-marker):not(.out-marker)')].some(marker => Math.abs(Number(marker.dataset.time) - 3.5) < .0001));
  const lastMarkerId = await lastMarker.getAttribute("data-marker-id");
  const activeTab = page.getByRole("tab", { selected: true });
  const tabName = await activeTab.textContent();
  await page.getByRole("button", { name: `Close ${tabName}`, exact: true }).click();
  await page.getByRole("tab", { name: tabName, exact: true }).waitFor({ state: "detached" });
  await drop(folder); await picker.waitFor();
  await picker.getByRole("button", { name: "Enter exact Sequence FPS", exact: true }).click({button:"right"}); await picker.getByRole("textbox", { name: "Sequence FPS value", exact: true }).fill("24"); await picker.getByRole("textbox", { name: "Sequence FPS value", exact: true }).press("Enter");
  await picker.getByRole("button", { name: "Open", exact: true }).click();
  await at(7);
  await page.waitForFunction(id => Math.abs(Number(document.querySelector(`[data-marker-id="${id}"]`)?.dataset.time) - 7 / 24) < .0001, lastMarkerId);
  await page.waitForFunction(() => document.querySelector('[aria-label="Sequence frame rate"]')?.textContent === "24 fps"
    && document.querySelector('[aria-label="Go to time"]')?.value === "00:00:00:07"
    && !document.querySelector('[aria-label="Go to time"]')?.disabled);
  await assertPixel(colors[7]);
  assert.equal(await page.getByRole("alert").count(), 0);
  console.log("PASS closed-tab folder reopen at higher FPS retimes a saved last-frame marker and resume before native shorter-duration validation");

  await drop(folder); await picker.waitFor();
  await picker.getByRole("button", { name: "Enter exact Sequence FPS", exact: true }).click({button:"right"}); await picker.getByRole("textbox", { name: "Sequence FPS value", exact: true }).fill("48"); await picker.getByRole("textbox", { name: "Sequence FPS value", exact: true }).press("Enter");
  await picker.getByRole("button", { name: "Open", exact: true }).click();
  await at(7);
  await page.waitForFunction(id => Math.abs(Number(document.querySelector(`[data-marker-id="${id}"]`)?.dataset.time) - 7 / 48) < .0001, lastMarkerId);
  await page.waitForFunction(() => document.querySelector('[aria-label="Sequence frame rate"]')?.textContent === "48 fps"
    && !document.querySelector('[aria-label="Go to time"]')?.disabled);
  await assertPixel(colors[7]);
  assert.equal(await page.getByRole("tab", { name: tabName, exact: true }).count(), 1, "Existing-tab picker route updates its FPS without adding a duplicate tab.");
  assert.deepEqual(errors, []);
  console.log("PASS existing-tab folder reopen applies requested different FPS and preserves last-frame marker/position without duplicate tabs");
  const bitmapStats = await page.evaluate(() => {
    const { records, maximumDecodedBytes } = window.__bitmapLifetime;
    const retained = records.filter(record => !record.closed && record.bitmap.deref());
    return { created: records.length, explicitlyClosed: records.filter(record => record.closed).length,
      retained: retained.length, retainedBytes: retained.reduce((sum, record) => sum + record.bytes, 0), maximumDecodedBytes };
  });
  assert.ok(bitmapStats.created > 15 && bitmapStats.explicitlyClosed > 10, "Source switches must explicitly release decoded bitmaps.");
  assert.ok(bitmapStats.retainedBytes <= 8 * 96 * 64 * 4, `Only the current sequence cache remains retained: ${JSON.stringify(bitmapStats)}`);
  assert.ok(bitmapStats.maximumDecodedBytes <= 128 * 1024 * 1024, "Combined primary/comparison decoded caches stay bounded.");
  console.log("PASS actual browser bitmap close/cache lifetime counters", bitmapStats);
  await page.screenshot({ path: join(output, "sequence-final.png") });
  await nativeInvoke(page, "set_ui_preferences", {preferences});
  preferences = null;
  await page.getByRole("button", { name: "Close", exact: true }).click();
  for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt++) await wait(100);
  assert.notEqual(child.exitCode, null);
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(output, "sequence-failure.png") }).catch(() => {});
  throw error;
} finally {
  if (preferences && page && !page.isClosed()) await nativeInvoke(page, "set_ui_preferences", {preferences}).catch(() => {});
  if (browser) await browser.close().catch(() => {});
  if (child?.exitCode === null) child.kill();
}
