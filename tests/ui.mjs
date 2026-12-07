import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { basename, join } from "node:path";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const executable = join(root, "src-tauri", "target", "release", "frame-review-player.exe");
const output = join(root, "output", "playwright");
const fixture = join(output, "review-test-日本語.mp4");
const secondFixture = join(output, "comparison-test-日本語.mp4");
const unsupported = join(output, "fallback-test.avi");
const endpoint = "http://127.0.0.1:9223";
mkdirSync(output, { recursive: true });
assert.ok(existsSync(executable), "Build the native app with npm run package -- --no-bundle first.");

function makeVideo(destination, size, rate, duration, codec = "libx264") {
  execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "lavfi", "-i",
    `testsrc2=size=${size}:rate=${rate}:duration=${duration}`, "-c:v", codec,
    ...(codec === "libx264" ? ["-pix_fmt", "yuv420p", "-movflags", "+faststart"] : []), destination,
  ], { windowsHide: true });
}

function resizeNativeWindow(width, height) {
  // Resize this test process only, without granting extra production window permissions.
  const command = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class FrameTestWindow { [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; } [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr window, out Rect rect); [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags); }'; $window = (Get-Process -Id ${child.pid}).MainWindowHandle; if ($window -eq 0) { throw 'FRAME test window was not found.' }; $outer = New-Object FrameTestWindow+Rect; $client = New-Object FrameTestWindow+Rect; [FrameTestWindow]::GetWindowRect($window, [ref]$outer) | Out-Null; [FrameTestWindow]::GetClientRect($window, [ref]$client) | Out-Null; $width = ${width} + $outer.Right - $outer.Left - $client.Right + $client.Left; $height = ${height} + $outer.Bottom - $outer.Top - $client.Bottom + $client.Top; if (![FrameTestWindow]::SetWindowPos($window, [IntPtr]::Zero, 0, 0, $width, $height, 0x0016)) { throw 'FRAME test window could not be resized.' }`;
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true });
}
makeVideo(fixture, "1280x720", 30, 8);
makeVideo(secondFixture, "640x360", 25, 10);
makeVideo(unsupported, "320x180", 25, 2, "ffv1");

const errors = [];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mainSelector = ".primary-slot .media-plane > video";
const secondarySelector = ".comparison-picture > video";
let child, browser, page;

async function launch(path = fixture, playable = true) {
  child = spawn(executable, [`--media=${path}`], {
    cwd: root,
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9223" },
    windowsHide: true,
  });
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {}
    if (child.exitCode !== null) throw new Error(`App exited before opening: ${child.exitCode}`);
    await wait(200);
  }
  browser = await chromium.connectOverCDP(endpoint);
  page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.locator(mainSelector).waitFor();
  if (playable) await playableMain();
  await page.getByRole("tab", { name: basename(path), exact: true }).waitFor();
}

async function playableMain() {
  await page.waitForFunction((selector) => document.querySelector(selector)?.readyState >= 2, mainSelector);
}

async function timeIs(time, tolerance = 0.025) {
  await page.waitForFunction(({ selector, time, tolerance }) => {
    const video = document.querySelector(selector);
    return video?.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - time) < tolerance;
  }, { selector: mainSelector, time, tolerance });
}

async function jump(time) {
  const input = page.getByRole("textbox", { name: "Go to time", exact: true });
  await input.click();
  await input.fill(String(time));
  await input.press("Enter");
  await timeIs(Number(time));
}

async function shortcut(key) {
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.keyboard.press(key);
}

async function wheel(control, delta, modifiers = []) {
  const bounds = await control.boundingBox();
  assert.ok(bounds, "Wheel target must be visible.");
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.wheel(0, delta);
  for (const key of [...modifiers].reverse()) await page.keyboard.up(key);
  await wait(110);
}

async function edgeControls() {
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.mouse.move(size.width / 2, size.height - 2);
  await page.waitForFunction(() => document.querySelector(".app").classList.contains("controls-visible"));
}

async function hideControls() {
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.mouse.click(size.width / 2, size.height / 2);
  await page.waitForFunction(() => !document.querySelector(".app").classList.contains("controls-visible"));
  await page.waitForFunction(() => Number(getComputedStyle(document.querySelector(".bottom-chrome")).opacity) === 0);
}

async function drawer(open) {
  if (Boolean(await page.locator(".notes-drawer").count()) !== open)
    await page.getByRole("button", { name: "Notes & chapters", exact: true }).click();
}

async function comment(text) {
  await shortcut("Control+m");
  const note = page.getByRole("textbox", { name: "Add comment", exact: true });
  await note.fill(text);
  await note.press("Control+Enter");
  await page.locator(".notes-drawer .marker-text").filter({ hasText: text }).waitFor();
}

async function openDroppedFile(path) {
  // Exercise the desktop drop listener and real Rust file-open path without an OS dialog.
  await page.evaluate((path) => window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
    event: "tauri://drag-drop", payload: { paths: [path], position: { x: 120, y: 120 } },
  }), path);
  await selectedTab(basename(path));
}

async function selectedTab(name) {
  await page.waitForFunction((name) => [...document.querySelectorAll(".media-tabs [role=tab]")]
    .some((tab) => tab.textContent === name && tab.getAttribute("aria-selected") === "true"), name);
  await page.waitForFunction(({ name, selector }) => {
    const video = document.querySelector(selector);
    return video?.getAttribute("aria-label") === name && video.readyState >= 2;
  }, { name, selector: mainSelector });
}

async function selectTab(name, time) {
  await page.getByRole("tab", { name, exact: true }).click();
  await selectedTab(name);
  if (time !== undefined) await timeIs(time);
}

async function synchronized(playing = false) {
  await page.waitForFunction(({ primary, secondary, playing }) => {
    const a = document.querySelector(primary), b = document.querySelector(secondary);
    return a?.readyState >= 2 && b?.readyState >= 2 && !a.seeking && !b.seeking
      && Math.abs(a.currentTime - b.currentTime) < (playing ? 0.13 : 0.025)
      && a.paused === !playing && b.paused === !playing && b.muted && a.playbackRate === b.playbackRate;
  }, { primary: mainSelector, secondary: secondarySelector, playing });
}

async function close() {
  await page.getByRole("button", { name: "Close", exact: true }).click();
  for (let i = 0; i < 100 && child.exitCode === null; i++) await wait(100);
  assert.notEqual(child.exitCode, null, "Native close should flush metadata and exit.");
  await browser.close();
  browser = undefined;
}

try {
  await launch();
  assert.equal(await page.locator(mainSelector).evaluate((video) => video.videoWidth), 1280);
  assert.equal(await page.locator(".notes-drawer").count(), 0, "Notes should be closed initially.");
  assert.equal(await page.locator(".annotation-layer").count(), 0, "Annotations should be hidden initially.");
  const nonEnglishChrome = await page.locator("[aria-label]").evaluateAll((elements) => elements
    .filter((element) => !element.closest(".media-tab") && element.tagName !== "VIDEO")
    .map((element) => element.getAttribute("aria-label"))
    .filter((label) => /[\u3040-\u30ff\u4e00-\u9fff]/.test(label)));
  assert.deepEqual(nonEnglishChrome, [], "Application chrome should be English while source filenames retain their original text.");
  const nativeError = await page.evaluate(async () => {
    try { await window.__TAURI_INTERNALS__.invoke("step_frame", { id: "not-selected", time: 0, direction: 1 }); return ""; }
    catch (error) { return String(error); }
  });
  assert.match(nativeError, /Reopen the video/);
  console.log("PASS native launch, scoped asset playback, Unicode path, unobstructed initial viewer");

  const layout = await page.evaluate(() => {
    const box = (selector) => { const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect(); return { x, y, width, height }; };
    return { viewport: { width: innerWidth, height: innerHeight }, stage: box(".video-stage"), top: box(".topbar"), bottom: box(".controlbar"), seek: box(".seek-wrap"), end: box(".window-close"), overflow: document.documentElement.scrollWidth > innerWidth };
  });
  assert.ok(Math.abs(layout.stage.height - (layout.viewport.height - 96)) <= 3, "Video should occupy all but the 36px/20px/40px control rows.");
  assert.ok(layout.top.height <= 38 && layout.bottom.height <= 42, "Controls must stay in one compact row.");
  assert.ok(layout.seek.x === 0 && Math.abs(layout.seek.width - layout.viewport.width) <= 1);
  assert.ok(Math.abs(layout.seek.y - layout.stage.y - layout.stage.height) <= 1 && Math.abs(layout.seek.y + layout.seek.height - layout.bottom.y) <= 1);
  assert.ok(layout.end.x + layout.end.width <= layout.viewport.width + 1);
  assert.equal(layout.overflow, false);
  await page.locator(".ruler-tick").first().waitFor();
  assert.ok(await page.locator(".ruler-tick").count() <= 200);
  const playhead = await page.locator(".seek-playhead").boundingBox();
  assert.ok(playhead.width <= 2 && playhead.height >= 8, "The seek head is a hairline rather than a round knob.");
  console.log("PASS normal window layout, English chrome and independent full-width ruler with a hairline playhead");

  await page.getByRole("button", { name: "Maximize or restore", exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".app").classList.contains("is-immersive"));
  await hideControls();
  const immersive = await page.evaluate(() => ({ stage: document.querySelector(".video-stage").getBoundingClientRect().height, height: innerHeight, headerInert: document.querySelector(".topbar").inert, bottomInert: document.querySelector(".bottom-chrome").inert }));
  assert.ok(Math.abs(immersive.stage - immersive.height) <= 1);
  assert.equal(immersive.headerInert, true);
  assert.equal(immersive.bottomInert, true);
  await page.screenshot({ path: join(output, "native-immersive.png") });
  await edgeControls();
  assert.equal(await page.locator(".bottom-chrome").evaluate((element) => element.inert), false);
  await hideControls();
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => document.querySelector(".bottom-chrome").contains(document.activeElement));
  await wait(500);
  assert.equal(await page.locator(".app").evaluate((element) => element.classList.contains("controls-visible")), true, "Keyboard focus keeps controls visible.");
  await hideControls();
  await edgeControls();
  await page.getByRole("slider", { name: "Volume", exact: true }).focus();
  await page.getByRole("slider", { name: "Volume", exact: true }).press("ArrowRight");
  await page.mouse.move(200, 200);
  await wait(500);
  assert.equal(await page.locator(".app").evaluate((element) => element.classList.contains("controls-visible")), true, "Focused volume adjustment keeps controls visible.");
  await hideControls();
  await edgeControls();
  await page.getByRole("button", { name: "Show tools and tabs", exact: true }).click();
  assert.equal(await page.locator(".topbar").evaluate((element) => element.inert), false);
  await page.mouse.move(200, 200);
  await wait(500);
  assert.equal(await page.locator(".app").evaluate((element) => element.classList.contains("tools-open")), true);
  await page.getByRole("combobox", { name: "Zoom", exact: true }).selectOption("2");
  await page.locator(".export-menu > summary").click();
  assert.equal(await page.locator(".export-menu").evaluate((element) => element.open), true);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".export-menu").evaluate((element) => element.open), false);
  assert.equal(await page.locator(".app").evaluate((element) => element.classList.contains("tools-open")), true, "Escape closes the export menu before the tools row.");
  assert.equal(await page.locator(".zoom-select").inputValue(), "2");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".app").classList.contains("tools-open"));
  assert.equal(await page.locator(".zoom-select").inputValue(), "2", "Closing tools with Escape must preserve the current zoom.");
  await edgeControls();
  await page.getByRole("button", { name: "Show tools and tabs", exact: true }).click();
  await page.getByRole("button", { name: "Toggle grid", exact: true }).click({ button: "right" });
  await page.getByRole("dialog", { name: "Grid options", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("dialog", { name: "Grid options", exact: true }).isVisible(), false);
  assert.equal(await page.locator(".app").evaluate((element) => element.classList.contains("tools-open")), true, "Grid options consume Escape without closing tools.");
  assert.equal(await page.locator(".zoom-select").inputValue(), "2");
  await page.getByRole("combobox", { name: "Zoom", exact: true }).selectOption("1");
  await page.getByRole("button", { name: "Show tools and tabs", exact: true }).click();
  console.log("PASS Escape dismisses nested menus and tools without resetting zoom");
  await hideControls();
  await edgeControls();
  await page.getByRole("button", { name: "Restore window", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector(".app").classList.contains("is-immersive"));
  await shortcut("f");
  await page.waitForFunction(() => Boolean(document.fullscreenElement) && document.querySelector(".app").classList.contains("is-immersive"));
  await hideControls();
  await edgeControls();
  await page.getByRole("button", { name: "Restore window", exact: true }).click();
  await page.waitForFunction(() => !document.fullscreenElement && !document.querySelector(".app").classList.contains("is-immersive"));
  console.log("PASS maximized/fullscreen immersive video, hidden inert chrome, edge reveal, keyboard/menu hold, tools access and restore");

  await jump(1);
  for (let i = 0; i < 5; i++) await page.getByRole("button", { name: "Next frame (→)", exact: true }).click();
  await timeIs(1 + 5 / 30 + 0.001, 0.01);
  await page.getByRole("button", { name: "Previous frame (←)", exact: true }).click();
  await timeIs(1 + 4 / 30 + 0.001, 0.01);
  await page.getByRole("combobox", { name: "Skip seconds", exact: true }).selectOption("3");
  await jump(1);
  await page.getByRole("button", { name: "Forward 3s", exact: true }).click();
  await timeIs(4);
  await page.getByRole("button", { name: "Back 3s", exact: true }).click();
  await timeIs(1);
  await page.getByRole("combobox", { name: "Playback speed", exact: true }).selectOption("0.75");
  await shortcut("[");
  assert.equal(await page.getByRole("combobox", { name: "Playback speed", exact: true }).inputValue(), "0.375");
  await page.getByRole("combobox", { name: "Playback speed", exact: true }).selectOption("2");
  assert.equal(await page.locator(mainSelector).evaluate((video) => video.playbackRate), 2);
  console.log("PASS queued frame stepping, configurable seconds skip and variable playback speeds");

  const skipSelect = page.getByRole("combobox", { name: "Skip seconds", exact: true });
  await wheel(skipSelect, -120);
  assert.equal(await skipSelect.inputValue(), "5");
  await wheel(skipSelect, 120);
  assert.equal(await skipSelect.inputValue(), "3");
  const speedSelect = page.getByRole("combobox", { name: "Playback speed", exact: true });
  await speedSelect.selectOption("0.75");
  await shortcut("[");
  await wheel(speedSelect, -120);
  assert.equal(await speedSelect.inputValue(), "0.5", "Wheel picks the next numeric rate after a custom 0.375x value.");
  await speedSelect.selectOption("2");
  const zoomSelect = page.getByRole("combobox", { name: "Zoom", exact: true });
  await zoomSelect.selectOption("1.5");
  await wheel(zoomSelect, -120);
  assert.equal(await zoomSelect.inputValue(), "1.75");
  await wheel(zoomSelect, 120);
  assert.equal(await zoomSelect.inputValue(), "1.5");
  await zoomSelect.selectOption("1");
  const timeControl = page.getByRole("textbox", { name: "Go to time", exact: true });
  await jump(3.25);
  await wheel(timeControl, -120);
  await timeIs(4);
  await jump(3.25);
  await wheel(timeControl, -120, ["Shift"]);
  await timeIs(6);
  await jump(3.25);
  await wheel(timeControl, -120, ["Control"]);
  await timeIs(8);
  await jump(3.25);
  await wheel(timeControl, 120, ["Control"]);
  await timeIs(0);
  await jump(3.25);
  await wheel(page.locator(".timeline-strip"), -120);
  await timeIs(4);
  await jump(3.25);
  await wheel(page.locator(".timeline-strip"), -120, ["Shift"]);
  await timeIs(6);
  await jump(1);
  console.log("PASS numeric wheel neighbors and whole-second time/timeline seeking with Shift skip and Ctrl minute bounds");

  const markerCount = await page.locator(".seek-marker").count();
  await shortcut("m");
  assert.equal(await page.locator(".seek-marker").count(), markerCount + 1);
  assert.equal(await page.locator(".seek-marker.color-amber").count(), 1, "New quick markers default to Amber.");
  assert.equal(await page.locator(".notes-drawer").count(), 0, "M adds a marker without taking over the viewer.");
  await shortcut("c");
  const chapterInput = page.getByRole("textbox", { name: "Chapter title", exact: true });
  await chapterInput.fill("構図の確認");
  await chapterInput.press("Enter");
  await page.getByRole("button", { name: "Chapter 構図の確認", exact: true }).waitFor();
  await comment("確認用コメント I O M []");
  assert.equal(await page.locator(mainSelector).evaluate((video) => video.paused), true);
  await drawer(false);
  console.log("PASS direct markers, chapter dialog and Japanese comments without shortcut collisions");

  const loopButton = page.getByRole("button", { name: "Loop (L)", exact: true });
  const loopSource = page.getByRole("button", { name: "Use In/Out for looping", exact: true });
  const inButton = page.getByRole("button", { name: "Set In marker (I)", exact: true });
  const outButton = page.getByRole("button", { name: "Set Out marker (O)", exact: true });
  assert.equal(await loopSource.getAttribute("aria-pressed"), "false");
  await loopButton.click();
  await jump(7.6);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForFunction((selector) => document.querySelector(selector).currentTime > 7.75, mainSelector);
  await page.waitForFunction((selector) => document.querySelector(selector).currentTime < 0.5, mainSelector);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await jump(1);
  await inButton.click();
  await jump(2);
  await outButton.click();
  assert.equal(await loopButton.getAttribute("aria-pressed"), "true");
  await loopSource.click();
  assert.equal(await loopButton.getAttribute("aria-pressed"), "true", "Changing loop scope preserves the enabled state.");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForFunction((selector) => document.querySelector(selector).currentTime > 1.75, mainSelector);
  await page.waitForFunction((selector) => document.querySelector(selector).currentTime < 1.25, mainSelector);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await loopSource.click();
  assert.equal(await loopButton.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator(".seek-loop.enabled").count(), 0, "Stored In/Out does not look active during whole-file looping.");
  await page.getByRole("button", { name: "Reset In/Out markers", exact: true }).click();
  assert.equal(await page.locator(".in-marker,.out-marker").count(), 0);
  assert.equal(await loopButton.getAttribute("aria-pressed"), "true", "Clearing markers preserves whole-file looping.");
  console.log("PASS whole-file looping without markers, range mode and scope/reset state preservation");

  await jump(1);
  await inButton.click();
  await jump(2);
  await outButton.click();
  await jump(4);
  const ids = await page.locator(".seek-marker").evaluateAll((markers) => markers.map((marker) => marker.dataset.markerId));
  await shortcut("m");
  const newId = await page.locator(".seek-marker").evaluateAll((markers, ids) => markers.find((marker) => !ids.includes(marker.dataset.markerId)).dataset.markerId, ids);
  const movable = page.locator(`.seek-marker[data-marker-id="${newId}"]`);
  const track = await page.locator(".seek-wrap").boundingBox();
  async function dragTo(marker, time) {
    const before = await marker.boundingBox();
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width * time / 8, before.y + before.height / 2, { steps: 6 });
    await page.mouse.up();
    assert.ok(Math.abs(Number(await marker.getAttribute("data-time")) - time) < 0.025);
  }
  await dragTo(movable, 4.5);
  await timeIs(4);
  await movable.click();
  await timeIs(4.5);
  await page.getByRole("button", { name: "Previous marker", exact: true }).click();
  await timeIs(2);
  await page.getByRole("button", { name: "Next marker", exact: true }).click();
  await timeIs(4.5);
  await movable.focus();
  await movable.press("ArrowRight");
  assert.ok(Math.abs(Number(await movable.getAttribute("data-time")) - (4.5 + 1 / 30)) < 0.025);
  await timeIs(4.5);
  await movable.press("Shift+ArrowLeft");
  assert.ok(Math.abs(Number(await movable.getAttribute("data-time")) - (3.5 + 1 / 30)) < 0.025);
  await movable.press("Delete");
  assert.equal(await movable.count(), 0);
  await dragTo(page.locator(".in-marker"), 1.25);
  await dragTo(page.locator(".out-marker"), 2.5);
  await page.locator(".out-marker").click({ button: "right" });
  assert.equal(await page.locator(".out-marker").count(), 0);
  assert.equal(await page.locator(".in-marker").count(), 1);
  assert.equal(await loopButton.getAttribute("aria-pressed"), "true");
  await page.locator(".in-marker").press("Delete");
  assert.equal(await page.locator(".in-marker").count(), 0);
  await loopButton.click();
  await jump(1);
  await inButton.click();
  await jump(2);
  await outButton.click();
  await loopSource.click();
  await loopButton.click();
  await jump(3);
  assert.equal(await loopButton.getAttribute("aria-pressed"), null);
  console.log("PASS draggable markers/In/Out, click seek, keyboard frame/second nudges, Delete/right-click removal and range-loop seek exit");

  await page.getByRole("combobox", { name: "Zoom", exact: true }).selectOption("2");
  assert.equal(await page.getByRole("combobox", { name: "Zoom", exact: true }).inputValue(), "2");
  const viewport = await page.locator(".primary-slot .preview").boundingBox();
  const center = { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 };
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 110, center.y + 70, { steps: 5 });
  await page.mouse.up();
  const imagePointAt = async (point) => {
    const box = await page.locator(".primary-slot .media-plane").boundingBox();
    return { x: (point.x - box.x) / box.width, y: (point.y - box.y) / box.height };
  };
  const focusBefore = await imagePointAt(center);
  assert.ok(Math.abs(focusBefore.x - 0.5) > 0.01 && Math.abs(focusBefore.y - 0.5) > 0.01);
  await page.getByRole("combobox", { name: "Zoom", exact: true }).selectOption("3");
  const focusAfter = await imagePointAt(center);
  assert.ok(Math.abs(focusAfter.x - focusBefore.x) < 0.002 && Math.abs(focusAfter.y - focusBefore.y) < 0.002, "Changing zoom preserves the panned focal point.");
  const cursor = { x: viewport.x + viewport.width * 0.3, y: viewport.y + viewport.height * 0.35 };
  const cursorBefore = await imagePointAt(cursor);
  await page.mouse.move(cursor.x, cursor.y);
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(() => document.querySelector('.zoom-select').value === "3.25");
  const cursorAfter = await imagePointAt(cursor);
  assert.ok(Math.abs(cursorAfter.x - cursorBefore.x) < 0.002 && Math.abs(cursorAfter.y - cursorBefore.y) < 0.002, "Wheel zoom preserves the image point underneath the cursor.");
  await page.getByRole("button", { name: "Select crop", exact: true }).click();
  let plane = await page.locator(".primary-slot .media-plane").boundingBox();
  await page.mouse.move(plane.x + plane.width * 0.25, plane.y + plane.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(plane.x + plane.width * 0.75, plane.y + plane.height * 0.75, { steps: 5 });
  await page.mouse.up();
  await page.locator(".crop-region").waitFor();
  assert.match(await page.locator(".crop-region").innerText(), /640 × 360/);
  await page.getByRole("button", { name: "Clear crop", exact: true }).click();
  console.log("PASS panned zoom2→3 focus preservation, cursor-anchored wheel zoom and normalized crop selection");

  const gridToggle = page.getByRole("button", { name: "Toggle grid", exact: true });
  await gridToggle.click();
  assert.equal(await page.getByRole("dialog", { name: "Grid options", exact: true }).isVisible(), false, "Left-click toggles the grid without opening options.");
  await page.locator('.video-grid[data-divisions="3"]').waitFor();
  await gridToggle.click({ button: "right" });
  const gridCount = page.getByRole("spinbutton", { name: "Grid divisions", exact: true });
  await gridCount.fill("7");
  await wheel(gridCount, -120);
  assert.equal(await gridCount.inputValue(), "8");
  await wheel(gridCount, 120);
  assert.equal(await gridCount.inputValue(), "7");
  await page.locator('.video-grid[data-divisions="7"]').waitFor();
  assert.equal(await page.locator(".video-grid line").count(), 12);
  const gridBox = await page.locator(".video-grid").boundingBox();
  const imageBox = await page.locator(".primary-slot .media-plane").boundingBox();
  assert.ok(Math.abs(gridBox.x - imageBox.x) < 1 && Math.abs(gridBox.y - imageBox.y) < 1 && Math.abs(gridBox.width - imageBox.width) < 1 && Math.abs(gridBox.height - imageBox.height) < 1);
  await gridCount.press("Escape");
  resizeNativeWindow(1000, 700);
  await page.waitForFunction(() => Math.abs(innerWidth - 1000) <= 3 && Math.abs(innerHeight - 700) <= 3);
  await page.getByRole("combobox", { name: "Zoom", exact: true }).selectOption("3");
  const smallPreview = await page.locator(".primary-slot .preview").boundingBox();
  await page.mouse.move(smallPreview.x + smallPreview.width / 2, smallPreview.y + smallPreview.height / 2);
  await page.mouse.down();
  await page.mouse.move(smallPreview.x + smallPreview.width / 2 + 90, smallPreview.y + smallPreview.height / 2 + 50, { steps: 5 });
  await page.mouse.up();
  const smallLayout = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, stage: document.querySelector(".video-stage").getBoundingClientRect().height, strip: document.querySelector(".timeline-strip").getBoundingClientRect().width, overflow: document.documentElement.scrollWidth > innerWidth,
    headerControls: [...document.querySelectorAll(".top-tools > .tool,.top-tools select,.window-controls > .tool,.grid-menu > button,.export-menu > summary")].map((control) => { const box = control.getBoundingClientRect(); return { left: box.left, right: box.right }; }) }));
  assert.ok(Math.abs(smallLayout.stage - smallLayout.height + 96) <= 3 && Math.abs(smallLayout.strip - smallLayout.width) <= 1);
  assert.equal(smallLayout.overflow, false);
  assert.ok(smallLayout.headerControls.every((control) => control.left >= 0 && control.right <= smallLayout.width + 1), "Right-aligned tools and window buttons remain inside a narrow window.");
  await page.screenshot({ path: join(output, "native-small-grid.png") });
  await page.getByRole("combobox", { name: "Zoom", exact: true }).selectOption("1");
  resizeNativeWindow(1480, 940);
  await page.waitForFunction(() => Math.abs(innerWidth - 1480) <= 3 && Math.abs(innerHeight - 940) <= 3);
  await gridToggle.click();
  assert.equal(await page.locator(".video-grid").count(), 0);
  console.log("PASS grid left-toggle/right-options, numeric wheel, image geometry and narrow right-aligned header");

  await page.getByRole("button", { name: "Add or edit video annotations", exact: true }).click();
  plane = await page.locator(".primary-slot .media-plane").boundingBox();
  await page.mouse.click(plane.x + plane.width * 0.2, plane.y + plane.height * 0.25);
  await page.getByRole("textbox", { name: "Annotation text", exact: true }).fill("注釈 日本語 I O M []");
  await page.getByRole("textbox", { name: "Annotation text", exact: true }).press("Enter");
  const annotation = page.getByRole("button", { name: "Annotation: 注釈 日本語 I O M []", exact: true });
  await annotation.waitFor();
  const before = await annotation.boundingBox();
  await page.mouse.move(before.x + 10, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + 10 + plane.width * 0.1, before.y + before.height / 2 + plane.height * 0.1, { steps: 5 });
  await page.mouse.up();
  const moved = await annotation.boundingBox();
  assert.ok(moved.x > before.x + plane.width * 0.08 && moved.y > before.y + plane.height * 0.08, "Text must move in image-relative coordinates.");
  await page.getByRole("button", { name: "Add or edit video annotations", exact: true }).click();
  await page.getByRole("button", { name: "Show annotations", exact: true }).click();
  assert.equal(await page.locator(".annotation-layer").count(), 0);
  await page.getByRole("button", { name: "Show annotations", exact: true }).click();
  await annotation.waitFor();
  console.log("PASS opt-in text overlay, Japanese text, drag placement and visibility toggle");

  const seek = await page.locator(".seek-wrap").boundingBox();
  await page.mouse.move(seek.x + seek.width * 0.6, seek.y + seek.height / 2);
  await page.getByAltText("Preview at seek position", { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector(".seek-preview img")?.naturalWidth > 0);
  assert.match(await page.locator(".seek-preview").innerText(), /構図の確認/);
  await page.mouse.move(20, 70);
  await page.getByRole("combobox", { name: "Playback quality", exact: true }).selectOption("360");
  await page.waitForFunction((selector) => document.querySelector(selector)?.videoHeight === 360, mainSelector);
  await timeIs(3, 0.05);
  await page.getByRole("combobox", { name: "Playback quality", exact: true }).selectOption("0");
  await page.waitForFunction((selector) => document.querySelector(selector)?.videoHeight === 720, mainSelector);
  await timeIs(3, 0.05);
  console.log("PASS real timeline thumbnail, chapter tooltip, quality proxy and original-quality restore");

  await jump(2.5);
  await openDroppedFile(secondFixture);
  assert.equal(await page.getByRole("tab").count(), 2);
  await jump(4);
  await comment("タブB専用コメント");
  await selectTab(basename(fixture), 2.5);
  await drawer(true);
  await page.locator(".marker-text").filter({ hasText: "確認用コメント I O M []" }).waitFor();
  assert.equal(await page.locator(".marker-text").filter({ hasText: "タブB専用コメント" }).count(), 0);
  await selectTab(basename(secondFixture), 4);
  await page.locator(".marker-text").filter({ hasText: "タブB専用コメント" }).waitFor();
  assert.equal(await page.locator(".marker-text").filter({ hasText: "確認用コメント I O M []" }).count(), 0);
  await drawer(false);
  await selectTab(basename(fixture), 2.5);
  console.log("PASS two tabs restore independent playback positions and comments");

  await page.getByRole("button", { name: "Side-by-side comparison", exact: true }).click();
  await page.locator(".comparison.is-split").waitFor();
  const options = await page.getByRole("combobox", { name: "Comparison video", exact: true }).locator("option").evaluateAll((options) => options.filter((option) => option.value).map((option) => ({ value: option.value, label: option.label })));
  const selected = options.find((option) => option.label === basename(secondFixture));
  assert.ok(selected, "An inactive media tab must be available for comparison.");
  await page.getByRole("combobox", { name: "Comparison video", exact: true }).selectOption(selected.value);
  await synchronized();
  await jump(0.75);
  await synchronized();
  await page.getByRole("button", { name: "Next frame (→)", exact: true }).click();
  await synchronized();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await synchronized(true);
  await page.waitForFunction((selector) => document.querySelector(selector).currentTime > 1.5, mainSelector);
  await synchronized(true);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await synchronized();
  await page.getByRole("button", { name: "Overlay comparison", exact: true }).click();
  await page.locator(".comparison.is-overlay").waitFor();
  const opacity = page.getByRole("slider", { name: "Comparison opacity", exact: true });
  await opacity.focus();
  await opacity.press("Home");
  await opacity.press("ArrowRight");
  assert.equal(await page.locator(secondarySelector).evaluate((video) => video.style.opacity), "0.01");
  await synchronized();
  await page.getByRole("button", { name: "Close comparison", exact: true }).click();
  console.log("PASS split/overlay comparison, existing-tab source, muted seek/frame/2x synchronization and opacity keyboard control");

  await page.getByRole("button", { name: `Close ${basename(secondFixture)}`, exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".media-tabs [role=tab]").length === 1);
  await selectedTab(basename(fixture));
  assert.equal(await page.getByRole("tab").count(), 1);
  await jump(3.25);
  await page.screenshot({ path: join(output, "native-review.png") });
  await page.getByRole("button", { name: `Close ${basename(fixture)}`, exact: true }).click();
  await page.locator(".empty-actions").waitFor();
  assert.equal(await page.getByRole("tab").count(), 0);
  await openDroppedFile(fixture);
  await jump(3.25);
  await drawer(true);
  await page.locator(".marker-text").filter({ hasText: "確認用コメント I O M []" }).waitFor();
  await comment("終了直前の保存テスト");
  await close();
  await launch();
  assert.equal(await page.locator(".annotation-layer").count(), 0, "Saved text stays opt-in after restart.");
  await drawer(true);
  await page.locator(".marker-text").filter({ hasText: "終了直前の保存テスト" }).waitFor();
  await drawer(false);
  await jump(3.25);
  await page.getByRole("button", { name: "Show annotations", exact: true }).click();
  await page.getByRole("button", { name: "Annotation: 注釈 日本語 I O M []", exact: true }).waitFor();
  await close();
  console.log("PASS close inactive/final tabs, reopen metadata, immediate-close save and opt-in annotation persistence");

  await launch(unsupported, false);
  await page.getByRole("button", { name: "Open compatible playback", exact: true }).click();
  await playableMain();
  assert.equal(await page.locator(".playback-error").count(), 0);
  await jump(0.5);
  await page.getByRole("button", { name: "Next frame (→)", exact: true }).click();
  await page.waitForFunction((selector) => document.querySelector(selector).currentTime > 0.51, mainSelector);
  await close();
  console.log("PASS unsupported AVI fallback and frame stepping on converted source");
  assert.deepEqual(errors, [], "No renderer errors");
  console.log("All native UI checks passed.");
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(output, "native-failure.png") }).catch(() => {});
  throw error;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (child?.exitCode === null) child.kill();
}
