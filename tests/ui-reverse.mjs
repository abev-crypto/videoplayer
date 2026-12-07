import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output", "playwright");
mkdirSync(output, { recursive: true });
const fixture = join(output, "reverse-日本語.mp4");
execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", [
  "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
  "testsrc2=size=640x360:rate=30:duration=8", "-f", "lavfi", "-i",
  "sine=frequency=440:duration=8", "-c:v", "libx264", "-pix_fmt", "yuv420p",
  "-c:a", "aac", "-movflags", "+faststart", fixture,
], { windowsHide: true });
const executable = join(root, "src-tauri", "target", "release", "frame-review-player.exe");
const endpoint = "http://127.0.0.1:9225";
const selector = ".primary-slot .media-plane > video";
const errors = [];
let child, browser, page;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function launch() {
  child = spawn(executable, [fixture], {
    cwd: root, windowsHide: true,
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9225" },
  });
  for (let attempt = 0; attempt < 150; attempt++) {
    try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {}
    if (child.exitCode !== null) throw new Error(`FRAME exited before loading: ${child.exitCode}`);
    await wait(200);
  }
  browser = await chromium.connectOverCDP(endpoint);
  page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(30_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.waitForFunction(selector => document.querySelector(selector)?.readyState >= 2, selector);
  if (await page.locator(".app.is-immersive").count()) {
    await page.mouse.move(200, (await page.evaluate(() => innerHeight)) - 2);
    await page.getByRole("button", { name: "Restore window", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector(".app").classList.contains("is-immersive"));
  }
}
async function close() {
  await page.getByRole("button", { name: "Close", exact: true }).click();
  for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt++) await wait(100);
  assert.notEqual(child.exitCode, null, "Close should persist the canonical source position.");
  await browser.close(); browser = undefined;
}
async function sourceTime() {
  const code = await page.getByRole("textbox", { name: "Go to time", exact: true }).inputValue();
  const [hours, minutes, seconds, frames] = code.split(":").map(Number);
  return hours * 3600 + minutes * 60 + seconds + frames / 30;
}
async function waitTime(predicate, message) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const value = await sourceTime();
    if (predicate(value)) return value;
    await wait(30);
  }
  throw new Error(message);
}
async function jump(time) {
  const input = page.getByRole("textbox", { name: "Go to time", exact: true });
  await input.fill(String(time)); await input.press("Enter");
  await waitTime(value => Math.abs(value - time) < .04, `Canonical seek did not reach ${time}.`);
}
async function pause() {
  const button = page.getByRole("button", { name: "Pause", exact: true });
  if (await button.count()) await button.click();
  await page.waitForFunction(selector => document.querySelector(selector).paused, selector);
}
async function reverse() {
  await page.getByRole("button", { name: "Reverse playback (R)", exact: true }).click();
  await page.waitForFunction(selector => {
    const video = document.querySelector(selector);
    return video?.readyState >= 2 && !video.paused && video.currentSrc.includes("reverse-");
  }, selector, { timeout: 120_000 });
}

try {
  await launch();
  const original = await page.locator(selector).evaluate(video => video.currentSrc);
  await jump(5);
  await reverse();
  const before = await sourceTime();
  const decoded = await page.locator(selector).evaluate(async video => {
    let frames = 0, seeks = 0, handle = 0;
    const seeking = () => seeks++;
    const frame = () => { frames++; handle = video.requestVideoFrameCallback(frame); };
    video.addEventListener("seeking", seeking);
    handle = video.requestVideoFrameCallback(frame);
    const start = video.currentTime;
    await new Promise(resolve => setTimeout(resolve, 900));
    video.cancelVideoFrameCallback(handle);
    video.removeEventListener("seeking", seeking);
    return { frames, seeks, start, end: video.currentTime, rate: video.playbackRate, muted: video.muted };
  });
  const after = await sourceTime();
  assert.ok(decoded.frames >= 15, `Expected continuous decoded frames, got ${decoded.frames}.`);
  assert.equal(decoded.seeks, 0, "Smooth reverse must not be implemented by repeated seeks.");
  assert.ok(decoded.end - decoded.start > .7);
  assert.ok(before - after > .7 && before - after < 1.2);
  assert.equal(decoded.rate, 1); assert.equal(decoded.muted, true);
  console.log("PASS native-decoded 1x reverse: canonical clock decreases, decoder clock increases, no seek loop, muted audio", decoded);

  await pause(); await jump(2.5);
  await page.getByRole("button", { name: "Next frame (→)", exact: true }).click();
  await page.waitForFunction(({ selector, original }) => {
    const video = document.querySelector(selector);
    return video.currentSrc === original && video.paused && !video.seeking && video.currentTime > 2.52 && video.currentTime < 2.56;
  }, { selector, original });
  assert.equal(await page.locator(selector).evaluate(video => video.muted), false);
  assert.equal(await page.getByRole("button", { name: "Reverse playback (R)", exact: true }).getAttribute("aria-pressed"), null);
  console.log("PASS exact frame stepping returns to the original forward source and restores mute state");

  await jump(5);
  await page.getByRole("combobox", { name: "Playback speed", exact: true }).selectOption("2");
  await reverse();
  const fastStart = await sourceTime(); await wait(550); const fastEnd = await sourceTime();
  assert.ok(fastStart - fastEnd > .85 && fastStart - fastEnd < 1.45);
  assert.equal(await page.locator(selector).evaluate(video => video.playbackRate), 2);
  await pause();
  console.log("PASS 2x reverse uses the native decoder rate");

  await jump(2); await page.getByRole("button", { name: "Set In marker (I)", exact: true }).click();
  await jump(3.5); await page.getByRole("button", { name: "Set Out marker (O)", exact: true }).click();
  const loopMode = page.getByRole("button", { name: "Use In/Out for looping", exact: true });
  if (await loopMode.getAttribute("aria-pressed") !== "true") await loopMode.click();
  await page.getByRole("button", { name: "Loop (L)", exact: true }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await waitTime(value => value < 2.2 && value >= 2, "Reverse did not approach In.");
  await waitTime(value => value > 3.2 && value < 3.5, "Reverse In/Out did not wrap to Out.");
  await loopMode.click();
  await jump(.3);
  await waitTime(value => value > 7.4, "Whole-file reverse did not wrap after the first frame.");
  await pause();
  console.log("PASS reverse range and whole-file loops use canonical In/Out and source endpoints");

  const saved = await sourceTime();
  await close(); await launch();
  await waitTime(value => Math.abs(value - saved) < .08, "Resume restored proxy time instead of the source clock.");
  assert.equal(await page.getByRole("button", { name: "Reverse playback (R)", exact: true }).getAttribute("aria-pressed"), null);
  assert.deepEqual(errors, []);
  await close();
  console.log("PASS reverse-close resume restores the canonical source position; no renderer errors");
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(output, "reverse-failure.png") }).catch(() => {});
  throw error;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (child?.exitCode === null) child.kill();
}
