import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { chromium } from "playwright";
import { confirmNativeSequence } from "./native-ui-helpers.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output", "playwright");
const folder = join(output, `alpha-${Date.now()}`);
function png(color) {
  const chunk = (name, data) => {
    const type = Buffer.from(name), length = Buffer.alloc(4), checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length); checksum.writeUInt32BE(crc32(Buffer.concat([type, data])));
    return Buffer.concat([length, type, data, checksum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(96); header.writeUInt32BE(64, 4); header[8] = 8; header[9] = 6;
  const row = Buffer.alloc(1 + 96 * 4);
  for (let pixel = 0; pixel < 96; pixel++) color.forEach((value, channel) => { row[1 + pixel * 4 + channel] = value; });
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: 64 }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}
for (const source of ["A", "B"]) {
  mkdirSync(join(folder, source), { recursive: true });
  [[255, 0, 0, 255], [0, 255, 0, 0], [0, 0, 255, 0]].forEach((color, index) => writeFileSync(join(folder, source, `alpha${source}.${index + 1}.png`), png(color)));
}
const image = source => join(folder, source);
const endpoint = "http://127.0.0.1:9230";
const selector = ".primary-slot .sequence-picture";
const errors = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let child, browser, page;
async function at(index) {
  await page.waitForFunction(({ selector, index }) => Number(document.querySelector(selector)?.dataset.frameIndex) === index, { selector, index });
}
async function drop(path) {
  await page.evaluate(path => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "tauri://drag-drop", payload: { paths: [path], position: { x: 100, y: 100 } } }), path);
  await confirmNativeSequence(page);
}
async function menu(label) {
  const popup = page.locator(".export-menu");
  if (!await popup.evaluate(element => element.open)) await popup.locator("summary").click();
  await popup.getByRole("button", { name: "View", exact: true }).click();
  await popup.getByRole("button", { name: label, exact: true }).click();
}
function rgbMean(buffer) {
  const raw = execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: buffer, windowsHide: true });
  return raw.reduce((sum, value) => sum + value, 0) / raw.length;
}
try {
  child = spawn(join(root, "src-tauri", "target", "release", "frame-review-player.exe"), [image("A")], { cwd: root, windowsHide: true,
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9230" } });
  for (let attempt = 0; attempt < 150; attempt++) {
    try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {}
    if (child.exitCode !== null) throw new Error("FRAME exited before loading.");
    await wait(200);
  }
  browser = await chromium.connectOverCDP(endpoint); page = browser.contexts()[0].pages()[0]; page.setDefaultTimeout(30_000);
  page.on("pageerror", error => errors.push(error.message));
  await confirmNativeSequence(page);
  await at(0);
  if (await page.locator(".app.is-immersive").count()) {
    await page.mouse.move(200, (await page.evaluate(() => innerHeight)) - 2);
    await page.getByRole("button", { name: "Restore window", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector(".app").classList.contains("is-immersive"));
  }
  assert.deepEqual(await page.locator(selector).evaluate(canvas => [...canvas.getContext("2d").getImageData(48, 32, 1, 1).data]), [255, 0, 0, 255]);
  await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press("ArrowRight"); await at(1);
  assert.equal(await page.locator(selector).evaluate(canvas => {
    const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    for (let index = 3; index < pixels.length; index += 4) if (pixels[index] !== 0) return false;
    return true;
  }), true, "Transparent frame must clear every opaque pixel of the previous frame.");
  console.log("PASS actual opaque→transparent canvas pixels clear without ghosting");

  await drop(image("B")); await at(0); await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press("ArrowRight"); await at(1);
  await drop(image("A")); await at(1); await menu("Difference comparison");
  const source = page.getByRole("combobox", { name: "Comparison video", exact: true });
  await source.selectOption(await source.locator("option").filter({ hasText: "alphaB" }).getAttribute("value"));
  await page.waitForFunction(() => document.querySelector(".comparison .sequence-picture")?.dataset.frameIndex === "1");
  await wait(120);
  const plane = await page.locator(".primary-slot .media-plane").boundingBox();
  const center = { x: Math.floor(plane.x + plane.width / 2 - 20), y: Math.floor(plane.y + plane.height / 2 - 20), width: 40, height: 40 };
  const difference = rgbMean(await page.screenshot({ clip: center }));
  assert.ok(difference < 1, `Identical transparent sequence difference must be black; mean was ${difference}.`);
  console.log("PASS actual identical transparent PNG difference pixels render black", { difference });

  await menu("Wipe comparison"); const boundary = page.getByRole("slider", { name: "Wipe boundary", exact: true });
  await boundary.press("Home"); for (let index = 0; index < 5; index++) await boundary.press("Shift+ArrowRight");
  const clip = { x: Math.floor(plane.x + plane.width * .25), y: Math.floor(plane.y + plane.height / 2), width: 8, height: 8 };
  const left = rgbMean(await page.screenshot({ clip })), right = rgbMean(await page.screenshot({ clip: { ...clip, x: Math.floor(plane.x + plane.width * .75) } }));
  assert.ok(Math.abs(left - right) < 1 && left >= 7 && left <= 9, `Transparent wipe backgrounds must match (${left},${right}).`);
  assert.deepEqual(errors, []);
  console.log("PASS transparent PNG wipe uses identical A/B image backgrounds", { left, right });
  await page.getByRole("button", { name: "Close", exact: true }).click();
  for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt++) await wait(100);
  assert.notEqual(child.exitCode, null);
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(output, "alpha-failure.png") }).catch(() => {});
  throw error;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (child?.exitCode === null) child.kill();
}
