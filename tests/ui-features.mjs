import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, basename } from "node:path";
import { chromium } from "playwright";
import {setNativeComparisonOffset} from "./native-ui-helpers.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output", "playwright");
mkdirSync(output, { recursive: true });
const fixture = join(output, "features-日本語.mp4");
const second = join(output, "features-B.mp4");
const identical = join(output, "features-identical.mp4");
const folder = join(output, "folder-navigation");
mkdirSync(folder, { recursive: true });
const engine = process.env.FRAME_FFMPEG_PATH || "ffmpeg";
execFileSync(engine, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=10", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", fixture], { windowsHide: true });
execFileSync(engine, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25:duration=12", "-vf", "hue=h=70", "-c:v", "libx264", "-pix_fmt", "yuv420p", second], { windowsHide: true });
copyFileSync(fixture, identical);
for (const name of ["Clip1.mp4", "Clip2.mp4", "Clip10.mp4"]) copyFileSync(fixture, join(folder, name));
const executable = join(root, "src-tauri", "target", "release", "frame-review-player.exe");
const endpoint = "http://127.0.0.1:9224";
const main = ".primary-slot .media-plane > video";
const errors = [], warnings = [];
let child, browser, page;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function launch() {
  child = spawn(executable, [fixture], { cwd: root, env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9224" }, windowsHide: true });
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {}
    if (child.exitCode !== null) throw new Error("FRAME exited before loading.");
    await wait(200);
  }
  browser = await chromium.connectOverCDP(endpoint);
  page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(20_000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "warning" || message.type() === "error") warnings.push(message.text()); });
  await page.waitForFunction(selector => document.querySelector(selector)?.readyState >= 2, main);
  if (await page.locator(".app.is-immersive").count()) {
    await page.mouse.move(200, (await page.evaluate(() => innerHeight)) - 2);
    await page.getByRole("button", { name: "Restore window", exact: true }).click();
    await page.waitForFunction(() => !document.querySelector(".app").classList.contains("is-immersive"));
  }
}
async function close() {
  await page.getByRole("button", { name: "Close", exact: true }).click();
  for (let i = 0; i < 100 && child.exitCode === null; i++) await wait(100);
  assert.notEqual(child.exitCode, null);
  await browser.close(); browser = undefined;
}
async function jump(time) {
  const input = page.getByRole("textbox", { name: "Go to time", exact: true });
  await input.fill(String(time)); await input.press("Enter");
  await timeIs(time);
}
async function timeIs(time, tolerance = .04) {
  await page.waitForFunction(({ selector, time, tolerance }) => {
    const video = document.querySelector(selector);
    return video && !video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - time) < tolerance;
  }, { selector: main, time, tolerance });
}
async function menu(label) {
  const popup = page.locator(".export-menu");
  if (!await popup.evaluate(element => element.open)) await popup.locator("summary").click();
  const group = ["Audio waveform", "Wipe comparison", "Difference comparison"].includes(label) ? "View"
    : ["Previous file", "Next file", "Continue to next video", "Compatible playback"].includes(label) ? "Playback" : null;
  if (group) await popup.getByRole("button", { name: group, exact: true }).click();
  await popup.getByRole("button", { name: label, exact: true }).click();
}
async function drop(path) {
  await page.locator(".new-tab-target").evaluate((target, path) => {
    const { x, y, width, height } = target.getBoundingClientRect();
    const position = { x: (x + width / 2) * devicePixelRatio, y: (y + height / 2) * devicePixelRatio };
    return window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "tauri://drag-drop", payload: { paths: [path], position } });
  }, path);
  await page.waitForFunction(name => [...document.querySelectorAll("[role=tab]")].some(tab => tab.textContent === name && tab.getAttribute("aria-selected") === "true"), basename(path));
  await page.waitForFunction(selector => document.querySelector(selector)?.readyState >= 2, main);
}
async function burst(locator, count, deltaY = -120) {
  await locator.evaluate((element, { count, deltaY }) => {
    for (let i = 0; i < count; i++) element.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }));
  }, { count, deltaY });
}
async function setRange(locator, value) {
  await locator.evaluate((input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, String(value));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}
function rgbMean(png) {
  const raw = execFileSync(engine, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: png, windowsHide: true });
  return raw.reduce((sum, value) => sum + value, 0) / raw.length;
}
try {
  await launch();
  const speed = page.getByRole("combobox", { name: "Playback speed", exact: true });
  await speed.selectOption("1"); await burst(speed, 6);
  await page.waitForFunction(() => document.querySelector(".speed-select").value === "8");
  await speed.selectOption("1");
  const zoom = page.getByRole("combobox", { name: "Zoom", exact: true });
  await burst(zoom, 4); assert.equal(await zoom.inputValue(), "2");
  await wait(200); await burst(zoom, 1, -2); assert.equal(await zoom.inputValue(), "2.25");
  await zoom.selectOption("1");
  await jump(2.9); await burst(page.locator(".seek-wrap"), 1, -2); await timeIs(3);
  await burst(page.locator(".seek-wrap"), 3, -120); await timeIs(6);
  console.log("PASS first tiny wheel motion, rapid same-batch selector/seek notches, no throttle loss");

  await jump(5);
  await page.locator(main).focus(); await page.keyboard.press("m");
  const strip = page.locator(".seek-wrap");
  await strip.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, altKey: true, clientX: bounds.left + bounds.width * .3, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => Number(document.querySelector(".seek-wrap").dataset.viewStart) > 0);
  assert.equal(Number(await strip.getAttribute("data-view-start")), 1.5);
  assert.equal(Number(await strip.getAttribute("data-view-end")), 6.5);
  const timelineMarker = page.locator(".seek-marker:not(.in-marker):not(.out-marker)").last();
  assert.ok(Math.abs(Number(await timelineMarker.evaluate(element => parseFloat(element.style.left))) - 70) < .1);
  const axis = await strip.boundingBox();
  await page.mouse.move(axis.x + axis.width * .5, axis.y + 8);
  await page.keyboard.down("Alt"); await page.mouse.down();
  await page.mouse.move(axis.x + axis.width * .6, axis.y + 8); await page.mouse.up(); await page.keyboard.up("Alt");
  assert.ok(Math.abs(Number(await strip.getAttribute("data-view-start")) - 1) < .03);
  await page.getByRole("button", { name: "Fit whole timeline", exact: true }).click();
  assert.equal(Number(await strip.getAttribute("data-view-start")), 0);
  assert.equal(Number(await strip.getAttribute("data-view-end")), 10);
  await timelineMarker.click({ button: "right" });
  console.log("PASS independent time-axis zoom, shared marker coordinates, pan and whole-timeline reset");

  await jump(1); await jump(7);
  const undo = page.getByRole("button", { name: "Return to previous position (Shift+Backspace)", exact: true });
  await undo.click(); await timeIs(1); await undo.click(); await timeIs(7);
  await page.locator(".seek-input").evaluate(input => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    for (const value of [2, 3, 4]) { setter.call(input, String(value)); input.dispatchEvent(new Event("input", { bubbles: true })); }
  });
  await timeIs(4); await undo.click(); await timeIs(7);
  console.log("PASS seek return/toggle and continuous scrub origin");

  await zoom.selectOption("2");
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await page.mouse.click(size.width - 5, size.height - 100, { button: "right" });
  const context = page.getByRole("menu", { name: "Video actions" });
  await context.waitFor();
  const bounds = await context.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= size.width && bounds.y + bounds.height <= size.height);
  await page.keyboard.press("End"); assert.match(await page.locator(":focus").innerText(), /Fullscreen/);
  await page.keyboard.press("Home"); await page.keyboard.press("ArrowDown");
  assert.equal(await page.locator(":focus").getAttribute("role"), "menuitem");
  await page.keyboard.press("Escape"); await context.waitFor({ state: "detached" });
  assert.equal(await zoom.inputValue(), "2", "Closing context menu must not reset zoom.");
  await zoom.selectOption("1");
  await page.locator(main).click({ button: "right", position: { x: 100, y: 100 } });
  await context.getByRole("menuitem", { name: "Add marker", exact: false }).click();
  await page.locator(".seek-marker:not(.in-marker):not(.out-marker)").waitFor();
  await page.locator(main).click({ button: "right", position: { x: 100, y: 100 } });
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await context.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.locator(".export-menu summary").click();
  assert.equal(await page.locator(".export-menu").getByRole("button", { name: "Sample", exact: true }).count(), 0);
  await page.keyboard.press("Escape");
  await page.locator(".export-menu summary").click();
  await page.locator(".export-menu").getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("button", { name: "Back to more", exact: true }).press("Enter");
  await page.waitForFunction(() => document.activeElement?.closest(".more-panel") && !document.querySelector(".more-back"));
  await page.keyboard.press("Escape");
  console.log("PASS FRAME context menu, edge clamping, keyboard/outside/Escape closure, debug menu cleanup");

  await menu("Audio waveform");
  await page.getByRole("img", { name: "Audio waveform", exact: true }).waitFor();
  assert.ok((await page.locator(".audio-waveform path").getAttribute("d")).length > 100);
  assert.equal(Math.round((await page.locator(".seek-wrap").boundingBox()).height), 44);
  await menu("Audio waveform");
  assert.equal(Math.round((await page.locator(".seek-wrap").boundingBox()).height), 20);
  console.log("PASS actual cached audio waveform and optional compact layout");

  await page.evaluate(() => {
    const Original = window.AudioContext;
    window.AudioContext = class extends Original {
      createGain() {
        const gain = super.createGain();
        const analyser = this.createAnalyser(); analyser.fftSize = 2048;
        gain.connect(analyser);
        window.__frameGainTest = { context: this, gain, analyser };
        return gain;
      }
    };
  });
  const volume = page.getByRole("slider", { name: "Volume", exact: true });
  // Chromium does not expose the internal range-thumb computed style reliably; inspect rendered pixels.
  const sliderPng = await volume.screenshot({ scale: "css" });
  const sliderWidth = sliderPng.readUInt32BE(16), sliderHeight = sliderPng.readUInt32BE(20);
  const sliderPixels = execFileSync(engine, ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: sliderPng, windowsHide: true });
  const accent = [];
  for (let y = 0; y < sliderHeight; y++) for (let x = 0; x < sliderWidth; x++) {
    const offset = (y * sliderWidth + x) * 3;
    if (Math.abs(sliderPixels[offset] - 189) < 18 && Math.abs(sliderPixels[offset + 1] - 222) < 18 && Math.abs(sliderPixels[offset + 2] - 176) < 18) accent.push({ x, y });
  }
  assert.ok(accent.length >= 10 && Math.max(...accent.map(pixel => pixel.x)) - Math.min(...accent.map(pixel => pixel.x)) <= 2
    && Math.max(...accent.map(pixel => pixel.y)) - Math.min(...accent.map(pixel => pixel.y)) >= 8, "The rendered volume indicator must be a narrow line, without a round knob.");
  await volume.press("End");
  await jump(2); await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForFunction(() => window.__frameGainTest?.context.state === "running");
  async function rms() {
    await wait(180);
    return page.evaluate(() => {
      const data = new Float32Array(2048); window.__frameGainTest.analyser.getFloatTimeDomainData(data);
      return Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
    });
  }
  const boosted = await rms(); await setRange(volume, 1); const normal = await rms();
  assert.ok(normal > .03 && boosted / normal > 1.9 && boosted / normal < 2.1, `Gain must double real audio samples (${normal},${boosted}).`);
  await setRange(volume, 1.6); await page.getByRole("button", { name: "Toggle mute", exact: true }).click();
  assert.equal(await volume.inputValue(), "1.6"); assert.equal(await page.locator(main).evaluate(video => video.muted), true);
  await page.getByRole("button", { name: "Toggle mute", exact: true }).click();
  assert.equal(await volume.inputValue(), "1.6"); assert.equal(await page.locator(main).evaluate(video => video.muted), false);
  await page.getByRole("button", { name: "Pause", exact: true }).click(); await setRange(volume, 1);
  assert.equal(warnings.filter(message => /CORS|outputs zeroes/i.test(message)).length, 0);
  console.log("PASS real 2x audio amplification, 0–200% inline slider, mute/restored level and CORS");

  await jump(2); await page.getByRole("group", { name: "Video viewer", exact: true }).focus(); await page.keyboard.press("i");
  await jump(4); await page.getByRole("group", { name: "Video viewer", exact: true }).focus(); await page.keyboard.press("o");
  await jump(3);
  const loopButton = page.getByRole("button", { name: "Loop (L)", exact: true });
  const loopSource = page.getByRole("button", { name: "Use In/Out for looping", exact: true });
  for (const range of [false, true]) {
    if ((await loopSource.getAttribute("aria-pressed") === "true") !== range) await loopSource.click();
    await page.locator(main).evaluate(video => {
      window.__loopSeeks = 0; video.addEventListener("seeking", () => window.__loopSeeks++);
    });
    const latencies = [];
    for (let i = 0; i < 12; i++) latencies.push(await loopButton.evaluate(button => new Promise(resolve => {
      const start = performance.now(); button.click(); requestAnimationFrame(() => resolve(performance.now() - start));
    })));
    assert.equal(await page.evaluate(() => window.__loopSeeks), 0, "Loop toggles inside the range must not decode-seek.");
    latencies.sort((a, b) => a - b);
    assert.ok(latencies[6] < 50 && latencies[11] < 150, `Loop response must not wait for save/decode: ${latencies}.`);
  }
  await page.getByRole("button", { name: "Reset In/Out markers", exact: true }).click();
  console.log("PASS whole/range loop click-to-paint latency and no unnecessary seeks inside range");

  await drop(join(folder, "Clip1.mp4"));
  const tabCount = await page.getByRole("tab").count();
  await page.waitForFunction(() => !document.querySelector(".busy-indicator"));
  await wait(100);
  async function fileKey(key, name) {
    await page.getByRole("group", { name: "Video viewer", exact: true }).focus(); await page.keyboard.press(key);
    await page.waitForFunction(name => [...document.querySelectorAll("[role=tab]")].some(tab => tab.textContent === name && tab.getAttribute("aria-selected") === "true"), name);
    await page.waitForFunction(selector => document.querySelector(selector)?.readyState >= 2, main);
    assert.equal(await page.getByRole("tab").count(), tabCount);
    await wait(100);
  }
  await fileKey("PageDown", "Clip2.mp4"); await fileKey("PageDown", "Clip10.mp4");
  await fileKey("PageDown", "Clip10.mp4"); await fileKey("PageUp", "Clip2.mp4");
  await drop(join(folder, "Clip10.mp4"));
  await drop(join(folder, "Clip1.mp4"));
  await page.getByRole("tab", { name: "Clip2.mp4", exact: true }).click();
  await jump(3);
  await page.getByRole("tab", { name: "Clip1.mp4", exact: true }).click({ button: "middle" }); await timeIs(3);
  await page.getByRole("tab", { name: "Clip1.mp4", exact: true }).waitFor({ state: "detached" });
  await page.getByRole("group", { name: "Video viewer", exact: true }).focus(); await page.keyboard.press("Control+w");
  await page.getByRole("tab", { name: "Clip2.mp4", exact: true }).waitFor({ state: "detached" });
  assert.equal(await page.getByRole("button", { name: "Add video tab (Ctrl+T)", exact: true }).count(), 1);
  await page.getByRole("group", { name: "Video viewer", exact: true }).focus(); await page.keyboard.press("Control+Tab");
  await page.waitForFunction(name => [...document.querySelectorAll("[role=tab]")].some(tab => tab.textContent === name && tab.getAttribute("aria-selected") === "true"), basename(fixture));
  await drop(join(folder, "Clip1.mp4")); await menu("Continue to next video");
  await speed.selectOption("8"); await jump(9.7); await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll("[role=tab]")].some(tab => tab.textContent === "Clip2.mp4" && tab.getAttribute("aria-selected") === "true") && !document.querySelector(".primary-slot video").paused);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await menu("Continue to next video"); await speed.selectOption("1");
  assert.equal(await page.getByRole("tab", { name: "Clip1.mp4", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Close Clip2.mp4", exact: true }).click();
  await page.getByRole("tab", { name: "Clip2.mp4", exact: true }).waitFor({ state: "detached" });
  await page.getByRole("tab", { name: "Clip1.mp4", exact: true }).waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelector('[role=tab][aria-selected=true]')?.textContent === "Clip10.mp4"
    && document.querySelector(".primary-slot video")?.getAttribute("aria-label") === "Clip10.mp4");
  for (const name of ["Clip1.mp4", "Clip2.mp4", "Clip10.mp4"]) {
    const tab = page.getByRole("button", { name: `Close ${name}`, exact: true }); if (await tab.count()) await tab.click();
  }
  await page.getByRole("tab", { name: basename(fixture), exact: true }).click();
  console.log("PASS natural folder order/bounds, middle-close, Ctrl+W/Ctrl+Tab, plus action and continuous next playback");

  await drop(second); await page.getByRole("tab", { name: basename(fixture), exact: true }).click();
  await jump(3); await page.getByRole("button", { name: "Side-by-side comparison", exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".comparison video")?.readyState >= 2);
  await page.getByLabel("Comparison time alignment", { exact: true }).click();
  await setNativeComparisonOffset(page,1,true);
  await page.waitForFunction(() => Math.abs(document.querySelector(".comparison video").currentTime - 4) < .04);
  await page.getByRole("button", { name: "Move comparison forward one frame", exact: true }).click();
  await page.waitForFunction(() => Math.abs(document.querySelector(".comparison video").currentTime - 4.04) < .04);
  await setNativeComparisonOffset(page,-5,true);
  await page.waitForFunction(() => document.querySelector(".comparison video").currentTime === 0 && document.querySelector(".comparison video").paused);
  await page.getByRole("button", { name: "Enter exact Comparison time offset (seconds)", exact: true }).click({button:"middle"});
  await page.getByLabel("Comparison time alignment", { exact: true }).click();
  await menu("Wipe comparison");
  const boundary = page.getByRole("slider", { name: "Wipe boundary", exact: true });
  await boundary.press("Home"); await boundary.press("ArrowRight");
  assert.equal(await boundary.getAttribute("aria-valuenow"), "1");
  const stage = await page.locator(".video-stage").boundingBox();
  await boundary.press("End");
  await page.mouse.move(stage.x + stage.width - 2, stage.y + stage.height / 2); await page.mouse.down();
  await page.mouse.move(stage.x + stage.width * .35, stage.y + stage.height / 2); await page.mouse.up();
  assert.ok(Math.abs(Number(await boundary.getAttribute("aria-valuenow")) - 35) <= 1);
  await page.getByRole("button", { name: "Close comparison", exact: true }).click();
  await drop(identical); await page.getByRole("tab", { name: basename(fixture), exact: true }).click(); await jump(0);
  await menu("Difference comparison");
  const source = page.getByRole("combobox", { name: "Comparison video", exact: true });
  await source.selectOption({ label: basename(identical) });
  await page.waitForFunction(() => document.querySelector(".comparison video")?.readyState >= 2 && !document.querySelector(".comparison video").seeking);
  await wait(200);
  const clip = { x: Math.round(stage.width / 2 - 32), y: Math.round(stage.y + stage.height / 2 - 32), width: 64, height: 64 };
  const mean = rgbMean(await page.screenshot({ clip }));
  assert.ok(mean < 1, `Identical source difference should render black, measured mean ${mean}.`);
  await source.selectOption({ label: basename(second) }); await wait(300);
  const changed = rgbMean(await page.screenshot({ clip }));
  assert.ok(changed > 5, `Changed source should yield visible pixel difference, measured mean ${changed}.`);
  await page.screenshot({ path: join(output, "native-new-features.png") });
  await page.getByRole("button", { name: "Close comparison", exact: true }).click();
  console.log("PASS comparison seconds/frames/edge holds, draggable wipe and actual black/nonblack difference pixels");
  await jump(4.25); await close(); await launch(); await timeIs(4.25);
  console.log("PASS ordinary filename launch and persisted resume after actual restart");
  await close();
  assert.deepEqual(errors, []);
  console.log("All added native UI feature checks passed.");
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(output, "native-feature-failure.png") }).catch(() => {});
  throw error;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (child?.exitCode === null) child.kill();
}
