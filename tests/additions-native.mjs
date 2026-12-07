import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output", "playwright", `additions-native-${Date.now()}`);
mkdirSync(output, { recursive: true });
const main = join(output, "A-black.mp4"), secondary = join(output, "B-blue.mp4"), last = join(output, "C-green.mp4");
for (const [file, color] of [[main, "black"], [secondary, "blue"], [last, "green"]]) {
  execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=640x360:r=30:d=8`,
    "-f", "lavfi", "-i", "sine=frequency=440:duration=8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", file], { windowsHide: true });
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const endpoint = "http://127.0.0.1:9237", errors = [];
let child, browser, page, clipboard, previousPreferences;
const invoke = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
const records = () => page.evaluate(() => window.__additions);
const latest = slot => page.evaluate(slot => window.__additions.latest[slot], slot);
async function shortcut(key) { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press(key); }
async function jump(time) {
  const input = page.getByRole("textbox", { name: "Go to time", exact: true });
  await input.fill(String(time)); await input.press("Enter"); await input.blur();
  await page.waitForFunction(time => Math.abs(window.__additions.latest.primary?.time - time) < .04, time);
}
async function drop(paths) {
  const ratio = await page.evaluate(() => devicePixelRatio || 1);
  await invoke("plugin:event|emit", { event: "tauri://drag-drop", payload: { paths, position: { x: 100 * ratio, y: 100 * ratio } } });
}
async function clipboardHelper() {
  const helper = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", join(root, "tests/clipboard-native-helper.ps1")], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const pending = [], buffered = [];
  createInterface({ input: helper.stdout }).on("line", line => { const value = JSON.parse(line), receive = pending.shift(); if (receive) receive(value); else buffered.push(value); });
  const next = () => buffered.length ? Promise.resolve(buffered.shift()) : new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Clipboard helper timed out.")), 10000);
    pending.push(value => { clearTimeout(timer); resolve(value); });
  });
  const ready = await next();
  if (!ready.ready) { helper.stdin.end(); throw new Error(`Clipboard snapshot failed safely: ${ready.error}`); }
  return { process: helper, ask: async command => { helper.stdin.write(command + "\n"); return next(); } };
}

try {
  assert.equal(Number(execFileSync("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count"], { encoding: "utf8", windowsHide: true })), 0, "Close FRAME before native acceptance.");
  child = spawn(join(root, "src-tauri", "target", "release", "frame-review-player.exe"), [main], { cwd: root, windowsHide: true,
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9237" } });
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {} await wait(100); }
  browser = await chromium.connectOverCDP(endpoint); page = browser.contexts()[0].pages()[0]; page.setDefaultTimeout(20000);
  page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "Close", exact: true }).waitFor();
  previousPreferences = await invoke("get_ui_preferences");
  await page.evaluate(async () => {
    window.__additions = { latest: {}, commands: [] };
    const handler = window.__TAURI_INTERNALS__.transformCallback(event => { window.__additions.latest[event.payload.slot] = event.payload; });
    await window.__TAURI_INTERNALS__.invoke("plugin:event|listen", { event: "native-playback-state", target: { kind: "Any" }, handler });
  });
  if (await page.locator(".app.is-immersive").count()) {
    await page.mouse.move(200, (await page.evaluate(() => innerHeight)) - 2);
    await page.locator('button[aria-label="Restore window"]:visible').first().click();
  }
  await page.waitForFunction(() => document.querySelector('[aria-label="Go to time"]')?.disabled === false);
  if (await page.getByRole("button", { name: "Pause", exact: true }).count()) await page.getByRole("button", { name: "Pause", exact: true }).click();
  await jump(1); await shortcut("m"); await shortcut("i"); await jump(4); await shortcut("o");
  const timeline = page.locator(".timeline-strip"), range = page.getByRole("group", { name: "In/Out interval", exact: true });
  await page.waitForFunction(() => Number(document.querySelector(".timeline-strip").dataset.viewStart) === 1 && Number(document.querySelector(".timeline-strip").dataset.viewEnd) === 4);
  assert.equal(await page.locator(".seek-marker").count(), 1, "I/O must not become authored markers.");
  assert.equal(await page.getByRole("button", { name: "Loop (L)", exact: true }).evaluate(button => button.classList.contains("active")), false);
  const bounds = await range.boundingBox(), handle = await page.getByRole("slider", { name: "In point", exact: true }).boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .25, handle.y + handle.height / 2, { steps: 5 }); await page.mouse.up();
  assert.ok(Math.abs(Number(await range.getAttribute("data-start")) - 2) < .03);
  await timeline.hover(); await page.locator('.audio-waveform:not([hidden]) svg path').first().waitFor();
  const height = (await page.locator(".timeline").boundingBox()).height;
  await page.mouse.move(10, 80); assert.equal((await page.locator(".timeline").boundingBox()).height, height); assert.equal(height, 32);
  console.log("PASS native IO range remaps seek view, keeps loop/markers independent, and hover waveform adds no height");

  await jump(2.5);
  await page.getByRole("button", { name: "Add or edit video annotations", exact: true }).click();
  await page.getByRole("button", { name: "Draw pen annotation tool", exact: true }).click();
  const color = page.getByLabel("Pen annotation color", { exact: true });
  await color.evaluate(input => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "#ff0000"); input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
  const plane = await page.locator(".annotation-layer").boundingBox();
  await page.mouse.move(plane.x + plane.width * .25, plane.y + plane.height * .5); await page.mouse.down();
  await page.mouse.move(plane.x + plane.width * .75, plane.y + plane.height * .5, { steps: 12 }); await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll(".seek-annotation").length === 1);
  await shortcut("Control+z"); await page.waitForFunction(() => !document.querySelector(".seek-annotation"));
  await shortcut("Control+Shift+z"); await page.waitForFunction(() => document.querySelectorAll(".seek-annotation").length === 1);
  await page.getByRole("button", { name: "Add or edit video annotations", exact: true }).click();
  await jump(1); await page.getByRole("button", { name: "Next annotation", exact: true }).click();
  await page.waitForFunction(() => Math.abs(window.__additions.latest.primary?.time - 2.5) < .04);
  await page.waitForFunction(async path => {
    const saved = await window.__TAURI_INTERNALS__.invoke("open_path", { path });
    await window.__TAURI_INTERNALS__.invoke("release_media", { id: saved.media.id });
    return saved.review.annotations.length === 1 && saved.review.annotations[0].kind === "pen" && saved.review.annotations[0].points.length > 1;
  }, main, { polling: 250 });
  clipboard = await clipboardHelper();
  await shortcut("Control+c");
  await page.getByText("Frame image copied.", { exact: true }).waitFor();
  const copied = await clipboard.ask("inspect"); assert.deepEqual({ width: copied.width, height: copied.height }, { width: 640, height: 360 });
  assert.ok(copied.center.r > 200 && copied.center.g < 30 && copied.center.b < 30, "Native clipboard must contain the displayed red pen stroke.");
  assert.equal((await clipboard.ask("restore")).missing, 0); clipboard.process.stdin.end(); clipboard = undefined;
  console.log("PASS pen pointer stroke is one undo/redo, annotation navigation is separate, and native clipboard includes the active stroke");

  const before = await latest("primary"), visibleMarkers = await page.locator(".seek-marker").count(); await drop([secondary, last]);
  await page.waitForFunction(name => document.querySelector(".comparison-name")?.textContent.includes(name) && window.__additions.latest.secondary?.ready, basename(last));
  assert.equal(await page.locator(".primary-slot .native-video-picture").getAttribute("aria-label"), basename(main));
  assert.ok(Math.abs((await latest("primary")).time - before.time) < .04); assert.equal(await page.locator(".seek-marker").count(), visibleMarkers);
  await page.getByRole("button", { name: "Close comparison", exact: true }).click();
  await page.getByRole("button", { name: "Loop (L)", exact: true }).click(); await range.dblclick({ position: { x: bounds.width * .5, y: 6 } });
  assert.equal(Number(await timeline.getAttribute("data-view-start")), 0); assert.equal(Number(await timeline.getAttribute("data-view-end")), 8);
  assert.equal(await page.locator(".seek-marker").count(), 1, "The original marker remains authored outside the earlier IO display interval.");
  assert.equal(await page.getByRole("button", { name: "Loop (L)", exact: true }).evaluate(button => button.classList.contains("active")), true);
  await page.getByRole("button", { name: "Loop (L)", exact: true }).click();
  console.log("PASS ordinary multiple drop keeps A/time/review and selects last B; IO reset preserves enabled whole looping");

  const oldAccent = await page.locator(".app").evaluate(element => element.style.getPropertyValue("--accent"));
  await page.getByRole("button", { name: "Random accent color", exact: true }).click();
  assert.notEqual(await page.locator(".app").evaluate(element => element.style.getPropertyValue("--accent")), oldAccent);
  await page.locator('summary[aria-label="Export & more"]').click();
  await page.getByRole("button", { name: "Interface", exact: true }).hover();
  await page.getByRole("button", { name: "Floating immersive controls", exact: true }).click();
  await page.getByRole("button", { name: "Maximize or restore", exact: true }).click();
  await page.mouse.move(200, (await page.evaluate(() => innerHeight)) - 2);
  const floating = page.locator(".floating-controls"); await floating.waitFor({ state: "visible" });
  const original = await floating.boundingBox(), grip = await page.getByRole("button", { name: "Move playback controls", exact: true }).boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2); await page.mouse.down();
  await page.mouse.move(150, 150, { steps: 5 }); await page.mouse.up();
  const moved = await floating.boundingBox(); assert.ok(Math.abs(moved.y - original.y) > 40); assert.ok(moved.x >= 0 && moved.y >= 0);
  await page.getByRole("button", { name: "Move playback controls", exact: true }).dblclick();
  assert.ok(Math.abs((await floating.boundingBox()).y - original.y) < 2);
  await shortcut("g");
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Go to time");
  assert.equal(await page.getByRole("textbox", { name: "Go to time", exact: true }).isVisible(), true);
  await jump(3); await shortcut("Escape");
  await page.mouse.move(200, (await page.evaluate(() => innerHeight)) - 2);
  await floating.waitFor({ state: "visible" });
  await floating.getByRole("button", { name: "Restore window", exact: true }).click();
  const prefs = await invoke("get_ui_preferences"); assert.equal(prefs.controlsStyle, "floating"); assert.notEqual(prefs.accent, oldAccent);
  console.log("PASS native settings persist accent/floating style and the maximized capsule moves/resets inside the viewport");

  await page.getByRole("button", { name: "Minimize", exact: true }).click(); await wait(200);
  assert.equal(await invoke("plugin:window|is_minimized", { label: "main" }), true);
  assert.equal(await invoke("plugin:window|is_focused", { label: "main" }), false);
  await invoke("plugin:event|emit", { event: "taskbar-transport", payload: "toggle-play" });
  await page.waitForFunction(() => window.__additions.latest.primary?.playing);
  const start = (await latest("primary")).time; await wait(700);
  await invoke("plugin:event|emit", { event: "taskbar-transport", payload: "toggle-play" });
  await page.waitForFunction(() => !window.__additions.latest.primary?.playing);
  const paused = (await latest("primary")).time; assert.ok(paused - start > .35);
  assert.equal(await invoke("plugin:window|is_minimized", { label: "main" }), true);
  assert.equal(await invoke("plugin:window|is_focused", { label: "main" }), false);
  await invoke("plugin:event|emit", { event: "taskbar-transport", payload: "next-frame" });
  await page.waitForFunction(time => window.__additions.latest.primary?.time > time + .02, paused);
  console.log("PASS taskbar event transport plays/pauses/steps the active native source while minimized without focusing the window");
  assert.deepEqual(errors, []);
  writeFileSync(join(output, "events.json"), JSON.stringify(await records(), null, 2));
} catch (error) {
  if (page && !page.isClosed()) {
    writeFileSync(join(output, "failure-events.json"), JSON.stringify(await records().catch(() => null), null, 2));
    writeFileSync(join(output, "failure-ui.json"), JSON.stringify({ errors, ui: await page.evaluate(() => ({ app: document.querySelector(".app")?.className, fullscreen: !!document.fullscreenElement,
      title: document.title, text: document.body.innerText.slice(-6000), comparison: document.querySelector(".comparison")?.outerHTML.slice(0, 2000) })).catch(() => null) }, null, 2));
    await page.screenshot({ path: join(output, "ui-only-failure.png") }).catch(() => {});
  }
  throw error;
} finally {
  if (clipboard) { await clipboard.ask("restore").catch(() => {}); clipboard.process.stdin.end(); }
  if (page && !page.isClosed()) {
    if (previousPreferences) await invoke("set_ui_preferences", { preferences: previousPreferences }).catch(() => {});
    if (child?.exitCode === null) {
      await invoke("plugin:window|close", { label: "main" }).catch(() => {});
      for (let i = 0; i < 100 && child.exitCode === null; i++) await wait(100);
    }
  }
  await browser?.close().catch(() => {});
  if (child?.exitCode === null) child.kill();
}
