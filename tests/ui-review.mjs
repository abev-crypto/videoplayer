import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { basename, join } from "node:path";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output", "playwright");
mkdirSync(output, { recursive: true });
const fixture = join(output, "review-history-日本語.mp4");
const second = join(output, "review-history-B.mp4");
const h264 = join(output, "codec-h264.mov");
const qtrle = join(output, "codec-qtrle.mov");
const ffv1 = join(output, "codec-ffv1.mov");
const retry = join(output, "codec-retry.mov");
const engine = process.env.FRAME_FFMPEG_PATH || "ffmpeg";
const ffmpeg = args => execFileSync(engine, ["-hide_banner", "-loglevel", "error", "-y", ...args], { windowsHide: true });
ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", fixture]);
copyFileSync(fixture, second);
ffmpeg(["-i", fixture, "-c", "copy", h264]);
ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25:duration=2", "-c:v", "qtrle", "-pix_fmt", "rgb24", qtrle]);
ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25:duration=2", "-c:v", "ffv1", "-tag:v", "FFV1", "-strict", "-2", ffv1]);
const repairedRetry = readFileSync(ffv1);
const damagedRetry = Buffer.from(repairedRetry);
for (let offset = 0; offset + 8 <= damagedRetry.length;) {
  let size = damagedRetry.readUInt32BE(offset);
  const type = damagedRetry.toString("ascii", offset + 4, offset + 8);
  if (size === 1) size = Number(damagedRetry.readBigUInt64BE(offset + 8));
  if (!size) size = damagedRetry.length - offset;
  if (type === "mdat") { damagedRetry.fill(0xff, offset + 8, Math.min(offset + size, damagedRetry.length)); break; }
  offset += size;
}
writeFileSync(retry, damagedRetry);
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const hashes = new Map([h264, qtrle, ffv1].map(path => [path, hash(path)]));
const executable = join(root, "src-tauri", "target", "release", "frame-review-player.exe");
const endpoint = "http://127.0.0.1:9227";
const main = ".primary-slot .media-plane > video";
const markerSelector = ".seek-marker:not(.in-marker):not(.out-marker)";
const errors = [];
let child, browser, page;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function launch() {
  child = spawn(executable, [fixture], { cwd: root, windowsHide: true,
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9227" } });
  for (let attempt = 0; attempt < 150; attempt++) {
    try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {}
    if (child.exitCode !== null) throw new Error("FRAME exited before loading.");
    await wait(200);
  }
  browser = await chromium.connectOverCDP(endpoint);
  page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(30_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.waitForFunction(selector => document.querySelector(selector)?.readyState >= 2, main);
  if (await page.locator(".app.is-immersive").count()) {
    await page.mouse.move(200, (await page.evaluate(() => innerHeight)) - 2);
    await page.getByRole("button", { name: "Restore window", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector(".app").classList.contains("is-immersive"));
  }
}
async function shortcut(key) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press(key);
}
async function jump(time) {
  const input = page.getByRole("textbox", { name: "Go to time", exact: true });
  await input.fill(String(time)); await input.press("Enter");
  await page.waitForFunction(({ selector, time }) => {
    const video = document.querySelector(selector);
    return video && !video.seeking && Math.abs(video.currentTime - time) < .01;
  }, { selector: main, time });
}
async function drop(path, compatible = false) {
  await page.evaluate(path => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
    event: "tauri://drag-drop", payload: { paths: [path], position: { x: 100, y: 100 } },
  }), path);
  await page.waitForFunction(name => [...document.querySelectorAll("[role=tab]")].some(tab => tab.textContent === name && tab.getAttribute("aria-selected") === "true"), basename(path));
  if (compatible) await page.waitForFunction(selector => {
    const video = document.querySelector(selector);
    return video?.readyState >= 2 && video.currentSrc === new URL(video.getAttribute("src"), document.baseURI).href && video.currentSrc.toLowerCase().endsWith(".mp4");
  }, main);
  else await page.waitForFunction(selector => { const video = document.querySelector(selector); return video?.readyState >= 2 && video.currentSrc === new URL(video.getAttribute("src"), document.baseURI).href; }, main);
}
async function count(expected) { await page.waitForFunction(({ selector, expected }) => document.querySelectorAll(selector).length === expected, { selector: markerSelector, expected }); }

try {
  await launch(); await jump(1); await shortcut("m"); await count(1);
  await shortcut("Control+z"); await count(0);
  await shortcut("Control+Shift+z"); await count(1);
  await page.getByRole("button", { name: "Notes & chapters", exact: true }).click();
  await page.getByRole("button", { name: "Edit comment", exact: true }).click();
  await page.getByRole("textbox", { name: "Edit comment", exact: true }).fill("レビューUndo確認");
  await page.locator(".marker-card").getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Marker レビューUndo確認", exact: true }).waitFor();
  await shortcut("Control+z"); assert.equal(await page.getByRole("button", { name: "Marker レビューUndo確認", exact: true }).count(), 0); await count(1);
  await shortcut("Control+Shift+z"); await page.getByRole("button", { name: "Marker レビューUndo確認", exact: true }).waitFor();
  await page.getByRole("button", { name: "Delete marker", exact: true }).click(); await count(0);
  await shortcut("Control+z"); await count(1);
  const marker = page.locator(markerSelector); const id = await marker.getAttribute("data-marker-id");
  const strip = await page.locator(".timeline-strip").boundingBox(), original = await marker.boundingBox();
  await page.mouse.move(original.x + original.width / 2, original.y + original.height / 2); await page.mouse.down();
  await page.mouse.move(strip.x + strip.width * .5, original.y + original.height / 2, { steps: 8 }); await page.mouse.up();
  assert.ok(Math.abs(Number(await marker.getAttribute("data-time")) - 3) < .04);
  await shortcut("Control+z"); assert.ok(Math.abs(Number(await page.locator(`[data-marker-id="${id}"]`).getAttribute("data-time")) - 1) < .01);
  await shortcut("Control+Shift+z"); assert.ok(Math.abs(Number(await marker.getAttribute("data-time")) - 3) < .04);
  await page.getByRole("button", { name: "Close notes", exact: true }).click();
  console.log("PASS marker add/edit/delete/drag undo and redo with Japanese user text");

  await page.getByRole("button", { name: "Add or edit video annotations", exact: true }).click();
  const image = await page.locator(".annotation-layer").boundingBox();
  await page.mouse.click(image.x + image.width * .3, image.y + image.height * .35);
  await page.getByRole("textbox", { name: "Annotation text", exact: true }).fill("注釈Undo");
  await page.getByRole("textbox", { name: "Annotation text", exact: true }).press("Enter");
  const annotation = page.getByRole("button", { name: "Annotation: 注釈Undo", exact: true });
  const before = await annotation.boundingBox();
  await page.mouse.move(before.x + 4, before.y + 4); await page.mouse.down();
  await page.mouse.move(before.x + 90, before.y + 45, { steps: 10 }); await page.mouse.up();
  const moved = await annotation.boundingBox(); assert.ok(moved.x - before.x > 70);
  await shortcut("Control+z"); const restored = await annotation.boundingBox(); assert.ok(Math.abs(restored.x - before.x) < 1);
  await shortcut("Control+Shift+z"); assert.ok(Math.abs((await annotation.boundingBox()).x - moved.x) < 1);
  await annotation.dblclick(); const editor = page.getByRole("textbox", { name: "Annotation text", exact: true });
  await editor.press("End"); await editor.pressSequentially("abc"); const typed = await editor.inputValue();
  await editor.press("Control+z"); assert.notEqual(await editor.inputValue(), typed, "Text fields must retain native text undo.");
  await editor.fill("注釈の編集確認"); await page.getByRole("textbox", { name: "Annotation text", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Annotation: 注釈の編集確認", exact: true }).waitFor();
  await page.getByRole("button", { name: "Loop (L)", exact: true }).click();
  await shortcut("Control+z"); await annotation.waitFor();
  assert.equal(await page.getByRole("button", { name: "Loop (L)", exact: true }).getAttribute("aria-pressed"), "true", "Review undo must not undo loop transport preferences.");
  await shortcut("Control+Shift+z"); await page.getByRole("button", { name: "Annotation: 注釈の編集確認", exact: true }).waitFor();
  await page.getByRole("button", { name: "Loop (L)", exact: true }).click();
  console.log("PASS annotation drag is one undo operation; Japanese editing/native text undo; playback loop preferences excluded");

  await drop(second); await jump(.5); await shortcut("m"); await count(1); await shortcut("Control+z"); await count(0);
  await page.getByRole("tab", { name: basename(fixture), exact: true }).click();
  await page.getByRole("button", { name: "Annotation: 注釈の編集確認", exact: true }).waitFor();
  await shortcut("Control+z"); await annotation.waitFor();
  await page.getByRole("tab", { name: basename(second), exact: true }).click();
  await shortcut("Control+Shift+z"); await count(1);
  await page.getByRole("tab", { name: basename(fixture), exact: true }).click(); await annotation.waitFor();
  await shortcut("m"); await count(2); await shortcut("Control+Shift+z"); await count(2);
  assert.equal(await page.getByRole("button", { name: "Annotation: 注釈の編集確認", exact: true }).count(), 0);
  console.log("PASS per-tab review histories and new-edit redo branch clearing");

  await page.evaluate(() => {
    window.__codecErrors = [];
    document.addEventListener("error", event => {
      if (event.target instanceof HTMLVideoElement) window.__codecErrors.push({ src: event.target.currentSrc, code: event.target.error?.code });
    }, true);
  });
  await drop(h264);
  assert.ok((await page.locator(main).evaluate(video => video.currentSrc)).includes("codec-h264.mov"));
  await drop(qtrle, true);
  await drop(ffv1, true);
  const failures = await page.evaluate(() => window.__codecErrors);
  assert.ok(failures.some(item => item.src.includes("codec-qtrle.mov") && [3, 4].includes(item.code)));
  assert.ok(failures.some(item => item.src.includes("codec-ffv1.mov") && [3, 4].includes(item.code)));
  console.log("PASS actual H.264 MOV plays directly; actual QTRLE/FFV1 MOV decode failures automatically create compatible playback");

  await page.evaluate(path => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "tauri://drag-drop", payload: { paths: [path], position: { x: 100, y: 100 } } }), retry);
  const failure = page.getByRole("alert").filter({ hasText: "Could not" });
  await failure.waitFor();
  await page.getByRole("button", { name: "Open compatible playback", exact: true }).waitFor();
  await wait(350);
  assert.equal(await page.locator(".busy-indicator").count(), 0, "Automatic fallback must not retry a failing source in a loop.");
  assert.ok((await page.locator(main).evaluate(video => video.currentSrc)).includes("codec-retry.mov"));
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const alertBounds = await failure.boundingBox();
  assert.ok(alertBounds.x >= 0 && alertBounds.y >= 0 && alertBounds.x + alertBounds.width <= viewport.width && alertBounds.y + alertBounds.height <= viewport.height, "Long native errors must remain inside the viewport.");
  assert.ok(alertBounds.height < viewport.height * .4, "Native errors must not cover the player.");
  const dismiss = page.getByRole("button", { name: "Dismiss notification", exact: true });
  const dismissBounds = await dismiss.boundingBox();
  assert.ok(dismissBounds.y >= 0 && dismissBounds.y + dismissBounds.height <= viewport.height, "Dismiss must remain visible above the independently scrolling error text.");
  await dismiss.click();
  await failure.waitFor({ state: "detached" });
  writeFileSync(retry, repairedRetry);
  assert.equal(await page.getByRole("button", { name: "Open compatible playback", exact: true }).evaluate(button => {
    const bounds = button.getBoundingClientRect();
    return Boolean(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)?.closest('[aria-label="Open compatible playback"]'));
  }), true, "Manual retry must not be covered after dismissing the error.");
  await page.getByRole("button", { name: "Open compatible playback", exact: true }).click();
  await page.waitForFunction(selector => document.querySelector(selector)?.readyState >= 2 && document.querySelector(selector).currentSrc.endsWith(".mp4"), main);
  for (const [path, value] of hashes) assert.equal(hash(path), value, `Source was modified: ${path}`);
  assert.deepEqual(errors, []);
  console.log("PASS corrupt FFV1 MOV reports a real decoder failure, stays available for manual retry after repair; original valid MOV files unchanged; no renderer errors");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt++) await wait(100);
  assert.notEqual(child.exitCode, null);
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(output, "review-failure.png") }).catch(() => {});
  throw error;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (child?.exitCode === null) child.kill();
}
