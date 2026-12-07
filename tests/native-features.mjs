import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { join, basename } from "node:path";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const executable = join(root, "src-tauri/target/release/frame-review-player.exe");
const output = join(root, "output/playwright/native-features");
const endpoint = "http://127.0.0.1:9226";
const settingsPath = join(process.env.APPDATA, "local.frame.reviewplayer/window-settings.json");
const previousSettings = existsSync(settingsPath) ? readFileSync(settingsPath) : null;
mkdirSync(output, { recursive: true });
assert(existsSync(executable), "Build the native candidate before this test.");
const running = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "@(Get-Process -Name frame-review-player -ErrorAction SilentlyContinue).Count"], { encoding: "utf8", windowsHide: true }).trim();
assert.equal(running, "0", "Close existing FRAME windows before running native acceptance; this test starts and restarts its own app.");

const first = join(output, "Native1-日本語.mp4"), second = join(output, "Native2.mp4"), third = join(output, "Native10.mp4");
function fixture(destination, audio) {
  const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=25:d=3"];
  if (audio) args.push("-f", "lavfi", "-i", "sine=frequency=330:duration=3", "-c:a", "aac");
  args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", destination);
  execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", args, { windowsHide: true });
}
fixture(first, true); fixture(second, false); fixture(third, false);
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
let child, browser, page, clipboard;
const errors = [];

async function launch(args = [`--media=${first}`]) {
  child = spawn(executable, args, { cwd: root, windowsHide: true, env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9226" } });
  for (let index = 0; index < 150; index++) {
    try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {}
    if (child.exitCode !== null) throw Error(`FRAME exited during startup (${child.exitCode}).`);
    await wait(200);
  }
  browser = await chromium.connectOverCDP(endpoint);
  page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(15_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.locator(".primary-slot .media-plane > video").waitFor();
  await page.waitForFunction(() => document.querySelector(".primary-slot .media-plane > video")?.readyState >= 2);
}
const invoke = (command, args) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
async function until(read, condition, message) {
  for (let index = 0; index < 100; index++) { const value = await read(); if (condition(value)) return value; await wait(100); }
  throw Error(message);
}
async function close() {
  await invoke("plugin:window|close", { label: "main" }).catch(() => {});
  await until(() => child.exitCode, value => value !== null, "The player did not close gracefully.");
  await browser.close().catch(() => {}); browser = undefined;
  await wait(150);
}
function resize(x, y, width, height) {
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(root, "tests/native-window-helper.ps1"), String(child.pid), String(x), String(y), String(width), String(height)], { windowsHide: true });
}
async function bounds() {
  return { ...(await invoke("plugin:window|outer_position", { label: "main" })), ...(await invoke("plugin:window|outer_size", { label: "main" })) };
}
async function clipboardHelper() {
  const process = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", join(root, "tests/clipboard-native-helper.ps1")], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const pending = [], buffered = [];
  let failure = "";
  process.stderr.on("data", data => { failure = (failure + data.toString()).slice(-2_000); });
  process.stdin.on("error", () => {});
  createInterface({ input: process.stdout }).on("line", line => {
    const value = JSON.parse(line); const receive = pending.shift(); if (receive) receive(value); else buffered.push(value);
  });
  process.on("exit", () => { for (const receive of pending.splice(0)) receive({ ready: false, error: failure || "Clipboard helper exited." }); });
  const next = () => buffered.length ? Promise.resolve(buffered.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Clipboard helper timed out before modifying or verifying clipboard data.")), 10_000);
    pending.push(value => { clearTimeout(timer); resolve(value); });
  });
  const ready = await next().catch(error => { process.stdin.end(); throw error; });
  assert(ready.ready, `Clipboard snapshot failed safely before copying: ${ready.error}`);
  return { process, ask: async command => { process.stdin.write(command + "\n"); return next(); } };
}

try {
  await launch();
  const config = await invoke("plugin:path|resolve_directory", { directory: 13 });
  assert.equal(config.toLowerCase().replace(/[\\/]+$/, ""), join(process.env.APPDATA, "local.frame.reviewplayer").toLowerCase());
  const session = await invoke("open_path", { path: first });
  const id = session.media.id;
  await invoke("save_position", { id, time: 1.25 });
  assert.equal(await invoke("get_position", { id }), 1.25);
  await assert.rejects(invoke("save_position", { id, time: -1 }));
  await assert.rejects(invoke("save_position", { id, time: 100 }));
  const waveform = await invoke("waveform", { id });
  assert(waveform.peaks.length > 0 && waveform.peaks.length <= 1200);
  assert(waveform.peaks.every(peak => Number.isFinite(peak) && peak >= 0 && peak <= 1));
  const silent = await invoke("open_path", { path: second });
  assert.deepEqual((await invoke("waveform", { id: silent.media.id })).peaks, []);
  assert.deepEqual((await invoke("list_sibling_videos", { id })).map(file => file.name).sort(), [basename(first), basename(second), basename(third)].sort());
  console.log("PASS native resume bounds, real audio waveform/no-audio cache and scoped sibling listing");

  clipboard = await clipboardHelper();
  await invoke("copy_frame", { request: { mediaId: id, kind: "png", time: 1.121, start: null, end: null, crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, annotations: [{ id: "copy-caption", time: 1, duration: 1, x: 0.3, y: 0.3, text: "COPY 日本語", color: "#ffffff", fontSize: 0.08 }] } });
  const copied = await clipboard.ask("inspect");
  assert(copied.image); assert.equal(copied.width, 320); assert.equal(copied.height, 180);
  const restored = await clipboard.ask("restore"); assert(restored.restored); assert.equal(restored.missing, 0);
  clipboard.process.stdin.end(); clipboard = undefined;
  console.log("PASS actual cropped/annotated image clipboard and preserved original clipboard formats");

  const scale = await invoke("plugin:window|scale_factor", { label: "main" });
  if (await invoke("plugin:window|is_maximized", { label: "main" })) await invoke("player_window_action",{action:"toggleMaximize"});
  await wait(150);
  const outer = await invoke("plugin:window|outer_size", { label: "main" });
  const inner = await invoke("plugin:window|inner_size", { label: "main" });
  resize(100, 70, Math.round(760 * scale) + outer.width - inner.width, Math.round(420 * scale) + outer.height - inner.height); await wait(500);
  const layout = await page.evaluate(() => {
    const problems = [];
    for (const selector of [".top-tools", ".controlbar"]) {
      const group = document.querySelector(selector);
      const children = Array.from(group?.children ?? []).filter(element => element.getClientRects().length > 0 && getComputedStyle(element).display !== "none");
      const rects = children.map(element => ({ name: element.getAttribute("aria-label") || element.className, rect: element.getBoundingClientRect() }));
      for (const { name, rect } of rects) if (rect.left < -1 || rect.right > innerWidth + 1) problems.push(`${selector}: ${name} leaves the viewport`);
      for (let index = 1; index < rects.length; index++) if (rects[index - 1].rect.right > rects[index].rect.left + 1) problems.push(`${selector}: controls overlap`);
    }
    return { width: innerWidth, height: innerHeight, problems };
  });
  assert(layout.width >= 760 && layout.height >= 420, JSON.stringify(layout)); assert.deepEqual(layout.problems, []);
  console.log("PASS actual native minimum760×420 client control bounds without overlap");

  resize(120, 80, Math.round(1060 * scale), Math.round(720 * scale)); await wait(500);
  const normal = await bounds();
  const originalPin = await invoke("get_always_on_top");
  await invoke("set_always_on_top", { enabled: !originalPin });
  assert.equal(await invoke("get_always_on_top"), !originalPin);
  await page.locator(".primary-slot .media-plane > video").evaluate(video => { video.pause(); video.currentTime = 1.25; });
  await page.waitForFunction(() => Math.abs(document.querySelector(".primary-slot .media-plane > video").currentTime - 1.25) < 0.02);
  await invoke("save_position", { id, time: 1.25 });
  await invoke("player_window_action",{action:"toggleMaximize"});
  await until(() => invoke("plugin:window|is_maximized", { label: "main" }), value => value, "Maximize failed.");
  await close();
  await launch();
  assert.equal(await invoke("plugin:window|is_maximized", { label: "main" }), true);
  assert.equal(await invoke("get_always_on_top"), !originalPin);
  await page.waitForFunction(() => Math.abs(document.querySelector(".primary-slot .media-plane > video").currentTime - 1.25) < 0.05);
  await invoke("set_always_on_top", { enabled: originalPin });
  await invoke("player_window_action",{action:"toggleMaximize"});
  await wait(250); const restoredBounds = await bounds();
  for (const key of ["x", "y", "width", "height"]) assert(Math.abs(restoredBounds[key] - normal[key]) <= 3, `${key}: ${restoredBounds[key]} != ${normal[key]}`);
  console.log("PASS restart restores normal geometry, maximized state, on-top preference and playback position");

  const forwarded = spawn(executable, [second, third, second], { cwd: root, windowsHide: true });
  await until(() => forwarded.exitCode, value => value !== null, "The forwarded instance did not exit.");
  for (const path of [first, second, third]) await page.getByRole("tab", { name: basename(path), exact: true }).waitFor();
  assert.equal(await page.getByRole("tab", { name: basename(second), exact: true }).count(), 1);
  console.log("PASS second-instance ordinary filename arguments reuse one window without duplicate tabs");
  await close(); await launch([first, second]);
  for (const path of [first, second]) await page.getByRole("tab", { name: basename(path), exact: true }).waitFor();
  console.log("PASS initial multiple ordinary filename arguments are queued without losing startup files");
  assert.deepEqual(errors, []);
  await close();
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(output, "failure.png") }).catch(() => {});
  throw error;
} finally {
  if (clipboard) { await clipboard.ask("restore").catch(() => {}); clipboard.process.stdin.end(); }
  if (child?.exitCode === null && page && !page.isClosed()) await close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
  if (child?.exitCode === null) child.kill();
  if (previousSettings) writeFileSync(settingsPath, previousSettings);
  else if (existsSync(settingsPath)) unlinkSync(settingsPath);
}
