import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { prepareRustEnvironment } from "../scripts/rust-env.mjs";
import {chooseNativeComparison,resetNativeInputs,restoreNativeInputs,testUiDefaults} from './native-ui-helpers.mjs';

const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output", "loading-cancellation"); mkdirSync(output, { recursive: true });
const helper = join(output, "slow-probe-helper.exe"), log = join(output, "slow-probe.log");
execFileSync("cl.exe", ["/nologo", "/EHsc", "/std:c++17", join(root, "tests", "slow-probe-helper.cpp"),
  `/Fe:${helper}`, `/Fo:${join(output, "slow-probe-helper.obj")}`], { cwd: root, env: prepareRustEnvironment(), windowsHide: true });
const actualProbe = process.env.FRAME_FFPROBE_PATH || execFileSync("where.exe", ["ffprobe"], { encoding: "utf8", windowsHide: true }).trim().split(/\r?\n/)[0];
const first = join(output, "Active-A.mp4"), second = join(output, "Active-B.mp4"), slow = join(output, "cancel-slow.mp4");
execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
  "testsrc2=s=320x180:r=30:d=8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", first], { windowsHide: true });
copyFileSync(first, second); copyFileSync(first, slow); writeFileSync(log, "");
if (process.argv.includes("--prepare")) {
  console.log("Prepared the slow-probe fixture and helper.");
  process.exit(0);
}
const endpoint = "http://127.0.0.1:9233";
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let child, browser, page, originalPreferences;
const recentPath = join(process.env.APPDATA, "local.frame.reviewplayer/recent-files.json");
let recentBefore;
let savedInputs;
const errors = [], timings = [];
const invoke = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
async function ready(path,fresh=true) {
  await page.waitForFunction(name => document.querySelector(".primary-slot .native-video-picture")?.getAttribute("aria-label") === name
    && document.querySelector(".video-stage.has-native-pictures") && !document.querySelector('.busy-indicator'), basename(path));
  const pause=page.getByRole('button',{name:'Pause',exact:true});if(fresh)await pause.waitFor();if(await pause.count())await pause.click();
}
async function drop(path, bounds) {
  const ratio = await page.evaluate(() => devicePixelRatio || 1);
  const target = bounds ?? await page.locator(".add-tab").boundingBox();
  const point = { x: (target.x + target.width / 2) * ratio, y: (target.y + target.height / 2) * ratio };
  await invoke("plugin:event|emit", { event: "tauri://drag-drop", payload: { paths: [path], position: point } });
}
async function pendingSlow(bounds) {
  const count = readFileSync(log, "utf8").trim().split(/\s+/).filter(Boolean).length;
  await drop(slow, bounds);
  for (let i = 0; i < 100; i++) {
    if (readFileSync(log, "utf8").trim().split(/\s+/).filter(Boolean).length > count) return;
    await wait(50);
  }
  throw new Error("The slow native probe did not start.");
}
async function assertStopped() {
  for (let i = 0; i < 40; i++) {
    const active = execFileSync("powershell.exe", ["-NoProfile", "-Command", "(Get-Process -Name slow-probe-helper -ErrorAction SilentlyContinue | Measure-Object).Count"], { encoding: "utf8", windowsHide: true }).trim();
    if (Number(active) === 0) return;
    await wait(50);
  }
  throw new Error("Cancelled native probe is still running.");
}
try {
  assert.equal(Number(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count"], { encoding: "utf8", windowsHide: true })), 0, "Close FRAME before this exclusive native acceptance slot.");
  recentBefore = existsSync(recentPath) ? readFileSync(recentPath) : null;
  child = spawn(join(root, "src-tauri", "target", "release", "frame-review-player.exe"), [], { cwd: root, windowsHide: true,
    env: { ...process.env, FRAME_FFPROBE_PATH: helper, FRAME_REAL_FFPROBE: actualProbe, FRAME_SLOW_PROBE_LOG: log,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9233" } });
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {} await wait(100); }
  browser = await chromium.connectOverCDP(endpoint); page = browser.contexts()[0].pages()[0]; page.setDefaultTimeout(20_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.waitForFunction(() => Boolean(document.querySelector(".app")) && typeof window.__TAURI_INTERNALS__?.invoke === "function");
  originalPreferences = await invoke("get_ui_preferences");
  savedInputs=await resetNativeInputs(page);await invoke('patch_ui_preferences',{patch:testUiDefaults});
  await page.getByRole("button", { name: "Close", exact: true }).waitFor();
  assert.equal((await invoke("native_capabilities")).available, true);
  await drop(first); await ready(first); await drop(second); await ready(second);
  await pendingSlow();
  const zoom = page.getByRole("combobox", { name: "Zoom", exact: true });
  assert.equal(await zoom.isEnabled(), true); await zoom.selectOption("2");
  await page.locator(".preview").focus(); await page.keyboard.press("m");
  const markers = await page.locator(".seek-marker:not(.in-marker):not(.out-marker)").count(); assert.ok(markers > 0);
  const started = performance.now(); await page.keyboard.press("Escape");
  await page.locator('.busy-indicator').waitFor({ state: "hidden" });
  timings.push({ check: "escape", ms: performance.now() - started });
  assert.equal(await zoom.inputValue(), "2", "Loading cancellation takes precedence over viewport reset.");
  assert.equal(await page.locator(".primary-slot .native-video-picture").getAttribute("aria-label"), basename(second));
  assert.equal(await page.locator(".seek-marker:not(.in-marker):not(.out-marker)").count(), markers);
  await assertStopped();
  console.log("PASS Esc cancels a real30s native probe, keeps current media/edits and leaves controls usable");

  await pendingSlow();
  const switching = performance.now(); await page.getByRole("tab").filter({ hasText: basename(first) }).click(); await ready(first,false);
  timings.push({ check: "switch-tab", ms: performance.now() - switching }); await assertStopped();
  assert.ok(timings.at(-1).ms < 5000, "Tab selection waited for the30s cancelled source.");
  console.log("PASS tab activation cancels pending source immediately and does not serialize behind the probe");

  // Comparison On/Off never chooses a source; picture drops explicitly open B.
  await drop(second,await page.locator('.primary-slot .preview').boundingBox());
  const comparison = page.locator(".comparison").first(); await comparison.waitFor();
  await page.waitForFunction(() => document.querySelector('.comparison [data-native-slot="secondary"]')&&document.querySelector('.comparison')?.getAttribute('aria-busy')==='false');
  await chooseNativeComparison(page,'split');
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await pendingSlow(await comparison.boundingBox());
  const before = await page.getByRole("textbox", { name: /Go to (time|frame)/ }).inputValue();
  await wait(300);
  assert.notEqual(await page.getByRole("textbox", { name: /Go to (time|frame)/ }).inputValue(), before, "A must keep playing while B loads.");
  await comparison.getByRole("button", { name: "Remove comparison", exact: true }).focus();
  await page.keyboard.press("Escape"); await assertStopped();
  assert.equal(await page.locator(".primary-slot .native-video-picture").getAttribute("aria-label"), basename(first));
  assert.equal(await page.getByRole("button", { name: "Pause", exact: true }).count(), 1);
  console.log("PASS comparison-load cancellation preserves main playback and its source");
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  assert.deepEqual(errors, []); writeFileSync(join(output, "result.json"), JSON.stringify({ timings, errors }, null, 2));
  await invoke("set_ui_preferences", { preferences: originalPreferences }); originalPreferences = null;await restoreNativeInputs(page,savedInputs);savedInputs=null;
  await page.getByRole("button", { name: "Close", exact: true }).click();
  for (let i = 0; i < 100 && child.exitCode === null; i++) await wait(50);
  assert.notEqual(child.exitCode, null);
} finally {
  if (originalPreferences && page && !page.isClosed()) await invoke("set_ui_preferences", { preferences: originalPreferences }).catch(() => {});
  if(savedInputs&&page&&!page.isClosed())await restoreNativeInputs(page,savedInputs);
  if (browser) await browser.close().catch(() => {});
  if (child?.exitCode === null) child.kill();
  if (recentBefore) writeFileSync(recentPath, recentBefore); else if (recentBefore === null && existsSync(recentPath)) unlinkSync(recentPath);
}
