import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { nativeInvoke } from "./native-ui-helpers.mjs";
import { observeNativeIpc } from "./native-ipc-recorder.mjs";
import { makeExtraImages } from "./extra-image-thumbnails.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output/playwright", `image-viewer-${Date.now()}`);
mkdirSync(output, { recursive: true });
const executable = process.env.FRAME_TEST_EXE || join(root, "src-tauri/target/release/frame-review-player.exe");
const ffmpeg = process.env.FRAME_FFMPEG_PATH || join(root, "media-tools/runtime/ffmpeg.exe");
const endpoint = "http://127.0.0.1:9284";
const recent = join(process.env.APPDATA, "local.frame.reviewplayer/recent-files.json");
const previousRecent = existsSync(recent) ? readFileSync(recent) : null;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

assert.equal(Number(execFileSync("powershell.exe", ["-NoProfile", "-Command",
  "@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count"], { encoding: "utf8", windowsHide: true })),
  0, "Close Videotape before native acceptance.");

const first = join(output, "shot.0001.png"), second = join(output, "shot.0002.png"), video = join(output, "clip.mp4");
const nextVideo = join(output, "clip2.mp4");
const prior = join(output, "prior.png");
const make = (path, source, args) => execFileSync(ffmpeg, [
  "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "lavfi", "-i", source, ...args, path,
], { windowsHide: true });
make(first, "testsrc=s=1920x1080", ["-frames:v", "1"]);
make(second, "testsrc2=s=1080x1920", ["-frames:v", "1"]);
make(prior, "testsrc2=s=320x180", ["-frames:v", "1"]);
make(video, "testsrc2=s=320x180:r=24:d=2", ["-c:v", "libx264", "-pix_fmt", "yuv420p"]);
make(nextVideo, "testsrc=s=320x180:r=24:d=2", ["-c:v", "libx264", "-pix_fmt", "yuv420p"]);
const formats = ["jpg", "bmp", "gif", "tiff", "webp"].map(extension => {
  const path = join(output, `format.${extension}`);
  make(path, "testsrc=s=240x120", ["-frames:v", "1"]);
  return path;
});
const extraFormats = makeExtraImages(join(output, "extra"));
const broken = join(output, "extra", "broken.psd");
writeFileSync(broken, readFileSync(extraFormats.at(-1)).subarray(0, 40));

let child, browser, page;
const invoke = (command, args) => nativeInvoke(page, command, args);
const picture = name => page.getByRole("img", { name, exact: true });
async function checkTabs(...files) {
  const names = files.map(path => basename(path));
  await page.waitForFunction(names => {
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    return tabs.length === names.length && tabs.every((tab, i) => tab.textContent === names[i]);
  }, names);
}
async function arrow(direction) {
  await page.locator(`.preview .view-arrow.is-${direction}`).click();
}
async function shown(path) {
  await picture(basename(path)).waitFor();
  await page.waitForFunction(() => document.querySelector(".video-stage.has-native-pictures")
    && !document.querySelector(".busy-indicator") && !document.querySelector(".playback-error"));
}
async function drop(path) {
  const position = await page.locator(".video-stage").evaluate(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x: (x + width / 2) * devicePixelRatio, y: (y + height / 2) * devicePixelRatio };
  });
  await invoke("plugin:event|emit", { event: "tauri://drag-drop", payload: { paths: [path], position } });
}
try {
  const start = performance.now();
  child = spawn(executable, [first], { cwd: root, windowsHide: true,
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9284" } });
  for (let attempt = 0; attempt < 200; attempt++) {
    try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {}
    if (child.exitCode !== null) throw Error("Videotape exited before opening the image.");
    await wait(25);
  }
  browser = await chromium.connectOverCDP(endpoint);
  page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await shown(first);
  const launchMs = Math.round(performance.now() - start);
  assert.equal(await page.locator("video,.bottom-chrome,.floating-controls,.sequence-picture").count(), 0);
  const thumbnail = page.getByRole("tab", { name: basename(first), exact: true }).locator(".tab-thumbnail");
  await thumbnail.waitFor({state:"attached"});
  await thumbnail.evaluate(image => image.decode());
  assert.equal(await thumbnail.evaluate(image => image.naturalWidth), 192);
  await page.waitForFunction(() => !document.querySelector('button[aria-label^="Next image"]')?.disabled
    && document.querySelector('button[aria-label^="Next image"]'));

  await page.keyboard.press("Control+s");
  const dialog = page.getByRole("dialog", { name: "Resize / Convert" });
  await dialog.getByRole("button", { name: "50%" }).click();
  const width = dialog.getByLabel("Width (px)"), height = dialog.getByLabel("Height (px)");
  assert.deepEqual([await width.inputValue(), await height.inputValue()], ["960", "540"]);
  const lock = dialog.getByLabel("Keep aspect ratio");
  await lock.uncheck();
  await height.fill("512");
  assert.equal(await width.inputValue(), "960");
  await lock.check();
  assert.equal(await height.inputValue(), "540");
  await dialog.getByLabel("Format").selectOption("jpeg");
  await dialog.getByLabel("Quality").fill("86");
  await width.fill("0");
  assert.equal(await dialog.getByRole("button", { name: /^Save as/ }).isDisabled(), true);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  console.log("PASS resize presets, aspect lock, JPEG quality, invalid sizes and Escape");

  await page.evaluate(observeNativeIpc);
  await page.evaluate(async () => {
    window.imageIpc = [];
    window.addEventListener("frame-test-ipc", event => window.imageIpc.push(event.detail));
  });
  // selectOption() alone bypasses the pointer path that opens the native
  // WebView picker. Exercise the arrow first while playback owns focus.
  async function checkPicker(choice, whileOpen) {
    const rect = await choice.boundingBox();
    await page.mouse.click(rect.x + rect.width - 9, rect.y + rect.height / 2);
    await page.waitForFunction(el => el.matches(":open"), await choice.elementHandle(), {timeout: 1500});
    if (whileOpen) await whileOpen();
    await page.keyboard.press("Escape");
  }
  const overview = page.getByRole("dialog", {name:"Folder overview"});
  async function pullOverview() {
    const rect = await page.locator(".preview").boundingBox();
    await page.mouse.move(rect.x + rect.width/2, rect.y + rect.height/2);
    await page.mouse.wheel(0, 120);
    await page.mouse.wheel(0, 120);
    await wait(70);
    assert.equal(await overview.count(), 0);
    await page.mouse.wheel(0, 120);
    await overview.waitFor();
  }
  const snap = async name => page.screenshot({path:join(root, "output", name + ".png")});
  await picture(basename(first)).click();
  await page.locator(".app.focus-view").waitFor();
  await picture(basename(first)).click();
  await page.locator(".app.focus-view").waitFor({state:"detached"});
  await pullOverview();
  await page.waitForFunction(() => document.querySelectorAll(".overview-tile img").length >= 9);
  await wait(350);
  await snap("folder-overview");
  await overview.getByRole("button", {name:"Videos",exact:true}).click();
  assert.equal(await overview.locator(".overview-tile").count(),2);
  await overview.locator("img").evaluateAll(images => Promise.all(images.map(i => i.decode())));
  await checkPicker(overview.getByLabel("Sort by"));
  await overview.getByLabel("Sort by").selectOption("size");
  await overview.getByLabel("Sort ascending").or(overview.getByLabel("Sort descending")).click();
  await overview.getByLabel("Sort by").selectOption("name");
  assert.equal(await overview.locator(".overview-tile").first().getAttribute("title"),basename(nextVideo));
  await overview.getByLabel("Sort ascending").click();
  await overview.getByRole("button", {name:"Images",exact:true}).click();
  await overview.getByRole("button", {name:basename(second)}).click();
  await shown(second);
  await checkTabs(second);
  const swipe = async dx => {
    const rect = await page.locator(".preview").boundingBox();
    const x = rect.x + rect.width/2, y = rect.y + rect.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y,{steps:8});
    await page.mouse.up();
  };
  await swipe(125);
  await shown(first);
  await checkTabs(first);
  console.log("PASS click focus toggle, zoom threshold, mixed previews, filtering, sorting, jump and swipe");
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", {
    type, touchPoints: points.map((x,id) => ({x, y: 210, id})),
  });
  await touch("touchStart", [410]);
  await touch("touchMove", [345]);
  await touch("touchMove", [290]);
  await touch("touchEnd", []);
  await shown(second);
  await touch("touchStart",[260,520]);
  await touch("touchMove",[315,470]);
  await touch("touchEnd",[]);
  await overview.waitFor();
  await page.keyboard.press("Escape");
  await overview.waitFor({state:"detached"});
  await page.mouse.move(390,210);
  await page.mouse.wheel(-120,0);
  await shown(first);
  await checkTabs(first);
  await cdp.detach();
  await page.getByRole("button",{name:"Folder overview"}).click();
  await overview.getByRole("button",{name:"Slideshow"}).click();
  await page.getByLabel("Pause slideshow").click();
  await page.getByLabel("Next slide").click();
  await shown(second);
  await checkTabs(second);
  await page.getByLabel("Previous slide").click();
  await shown(first);
  await checkTabs(first);
  await page.getByLabel("Stop slideshow").click();
  console.log("PASS touch swipe, pinch overview, horizontal wheel and same-tab folder slideshow");
  // The last manual step was backwards. Stopping the slideshow switches
  // its wraparound target to the preceding image in the folder.
  await page.waitForFunction(name => window.imageIpc.some(entry =>
    entry.command === "prepare_next_image" && entry.args.name === name), basename(prior));
  const opened = performance.now();
  await page.evaluate(() => {
    window.navigationStart = window.imageIpc.length;
    window.peakTabs = 1;
    window.tabObserver = new MutationObserver(() => {
      window.peakTabs = Math.max(window.peakTabs, document.querySelectorAll('[role="tab"]').length);
    });
    window.tabObserver.observe(document.querySelector('[role="tablist"]'), { childList: true, subtree: true });
  });
  await page.keyboard.press("PageDown");
  await shown(second);
  await checkTabs(second);
  assert.equal(await page.getByRole("button", { name: /^Next image/ }).isEnabled(), false);
  await page.waitForFunction(() => document.querySelector(".view-arrow.is-previous:enabled"));
  await page.keyboard.press("ArrowLeft");
  await shown(first);
  await checkTabs(first);
  await arrow("next");
  await shown(second);
  await checkTabs(second);
  assert.equal(await page.locator(".view-arrow.is-next").isDisabled(), true);
  await arrow("previous");
  await shown(first);
  await checkTabs(first);
  assert.equal(await page.evaluate(() => { window.tabObserver.disconnect(); return window.peakTabs; }), 1);
  const browseCommands = await page.evaluate(() => window.imageIpc.slice(window.navigationStart).map(entry => entry.command));
  assert.equal(browseCommands.includes("inspect_sequence"), false, "still navigation bypasses sequence inspection");
  assert.ok(browseCommands.filter(name => name === "list_sibling_videos").length < 2, "adjacent images reuse the folder listing");
  await drop(second);
  await shown(second);
  await checkTabs(first, second);
  await arrow("previous");
  await shown(first);
  await checkTabs(first, second);
  await arrow("next");
  await shown(second);
  await checkTabs(first, second);
  await page.waitForFunction(() => !document.querySelector(".busy-indicator"));
  const imageRequests = await page.evaluate(() => window.imageIpc.map(entry => entry.command));
  assert.ok(imageRequests.includes("native_scene"));
  assert.equal(imageRequests.filter(command => command === "native_load").length, 0);
  console.log(`PASS native image presentation, stripped controls, and 192px tab thumbnail (startup observed in ${launchMs} ms)`);
  console.log(`PASS seven image opens, same-tab navigation and existing-tab reuse in ${Math.round(performance.now() - opened)} ms`);

  for (const path of formats) {
    const { media } = await invoke("open_path", { path }).catch(reason => {
      if (path.endsWith(".webp") && String(reason).includes("0x88982F50")) {
        console.log("SKIP WebP: Windows image codec is unavailable");
        return {};
      }
      throw reason;
    });
    if (!media) continue;
    assert.deepEqual([media.stillImage, media.width, media.height], [true, 240, 120]);
    await invoke("thumbnail", { id: media.id, time: 0 });
    await invoke("release_media", { id: media.id });
    console.log(`PASS Windows decoding and thumbnail for ${basename(path)}`);
  }

  await page.getByRole("button",{name:"Start slideshow"}).click();
  const controls = page.locator(".slide-controls");
  const counter = controls.locator("span");
  assert.equal(await counter.evaluate(el => getComputedStyle(el).userSelect), "none");
  const number = await counter.boundingBox();
  await page.mouse.move(number.x + 6, number.y + number.height / 2);
  await page.mouse.down();
  await page.mouse.move(number.x + number.width - 4, number.y + number.height / 2, { steps: 6 });
  await page.mouse.up();
  assert.equal(await page.evaluate(() => document.getSelection()?.toString()), "");
  const duration = controls.getByLabel("Slide duration");
  await duration.selectOption("1");
  await checkPicker(duration, async () => {
    await wait(1250);
    assert.ok(await duration.evaluate(el => el.matches(":open")));
    assert.equal(await picture(basename(second)).isVisible(), true, "picker should suspend slide changes");
  });
  console.log("PASS opening both native pickers by mouse, no counter selection, and no advance during a duration change");
  await shown(first);
  await page.keyboard.press("Space");
  await controls.getByLabel("Resume slideshow").waitFor();
  await wait(1200);
  await shown(first);
  await controls.getByLabel("Next slide").click();
  await shown(second);
  await page.keyboard.press("Escape");
  await controls.waitFor({state:"detached"});
  await checkTabs(first, second);
  await wait(400);
  console.log("PASS slideshow across open tabs, timed wrap, Space pause, manual next, Escape stop");

  const box = await picture(basename(second)).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(width => document.querySelector(".media-plane").getBoundingClientRect().width > width + 1, box.width);
  const drag = async () => {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 30, { steps: 4 });
    await page.mouse.up();
  };
  await drag();
  assert.equal(await page.evaluate(() => window.imageIpc.some(i => i.command === "drag_image")), false);
  await page.keyboard.down("Shift");
  await drag();
  await page.keyboard.up("Shift");
  // CDP synthetic mouse input stops at the OS button-state guard.
  await page.waitForFunction(() => window.imageIpc.some(i => i.command === "drag_image"));
  console.log("PASS zoomed drag pans locally and Shift+drag requests a file transfer");
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(width => Math.abs(document.querySelector(".media-plane").getBoundingClientRect().width - width) < 1, box.width);

  await drop(video);
  await shown(video);
  await checkTabs(first, second, video);
  await pullOverview();
  await overview.getByRole("button", {name:basename(nextVideo)}).click();
  await shown(nextVideo);
  await checkTabs(first, second, nextVideo);
  await page.waitForFunction(() => document.querySelector(".view-arrow.is-previous:enabled"));
  await swipe(130);
  await shown(video);
  console.log("PASS video overview and swipe");
  await arrow("next");
  await shown(nextVideo);
  await checkTabs(first, second, nextVideo);
  await page.waitForFunction(() => document.querySelector(".view-arrow.is-previous:enabled"));
  await page.keyboard.press("PageUp");
  await shown(video);
  await checkTabs(first, second, video);
  console.log("PASS same-tab video navigation by viewer arrow and PageUp");
  assert.equal(await page.locator(".bottom-chrome").count(), 1);
  await page.getByRole("tab", { name: basename(first), exact: true }).evaluate(button => button.click());
  await shown(first);
  await arrow("previous");
  await shown(prior);
  await checkTabs(prior, second, video);
  await arrow("next");
  await shown(first);
  await checkTabs(first, second, video);
  console.log("PASS switching the first tab preserves both other tabs and their order");
  assert.equal(await page.locator(".bottom-chrome").count(), 0);
  const inspection = await invoke("inspect_sequence", { path: first });
  assert.equal(inspection.groups[0].frameCount, 2);
  await drop(output);
  const picker = page.getByRole("dialog", { name: "Open image sequence" });
  const choices = picker.getByRole("combobox", { name: "Image sequence" });
  const group = choices.locator("option").filter({ hasText: basename(first) });
  await group.waitFor({ state: "attached" });
  await choices.selectOption(await group.getAttribute("value"));
  await picker.getByRole("button", { name: "Open", exact: true }).click();
  await page.locator(".primary-slot .sequence-picture").waitFor();
  assert.equal(await page.locator(".bottom-chrome").count(), 1);
  for (const path of extraFormats) {
    await drop(path);
    await shown(path);
    const tab = page.getByRole("tab", { name: basename(path), exact: true });
    await tab.locator(".tab-thumbnail").evaluate(image => image.decode());
    if (path.endsWith(".psd")) {
      assert.equal(await tab.locator(".tab-thumbnail").evaluate(image => image.naturalWidth),
        basename(path) === "preview.psd" ? 160 : 192);
    }
    assert.equal(await page.locator(".bottom-chrome").count(), 0);
  }
  console.log("PASS GPU presentation and tab thumbnails for EXR, TGA, HDR, QOI, PPM, DDS and both PSD preview paths");
  const tabCount = await page.getByRole("tab").count();
  await arrow("previous");
  await page.waitForFunction(() => window.imageIpc.some(i => i.command === "open_path" && i.args.path.endsWith("broken.psd")));
  await page.waitForFunction(() => window.imageIpc.some(i => i.command === "release_media" && i.at >
    window.imageIpc.find(i => i.command === "open_path" && i.args.path.endsWith("broken.psd")).at));
  await shown(extraFormats.at(-1));
  assert.equal(await page.getByRole("tab").count(), tabCount);
  console.log("PASS failed PSD decode keeps the original image and tab count");
  const many = join(output, "many");
  mkdirSync(many);
  const bytes = readFileSync(prior);
  for (let n=1; n<=380; n++) writeFileSync(join(many, "photo"+n+".png"), bytes);
  await drop(join(many, "photo275.png"));
  await shown(join(many, "photo275.png"));
  await page.getByRole("button",{name:"Folder overview"}).click();
  const currentTile = overview.locator(".overview-tile[aria-current=true]");
  await currentTile.waitFor();
  assert.equal(await currentTile.getAttribute("title"),"photo275.png");
  assert.ok(await overview.locator(".overview-tile").count() < 150);
  await overview.locator(".overview-scroll").evaluate(el => el.scrollTop=el.scrollHeight);
  const last = overview.getByRole("button",{name:"photo380.png"});
  await last.locator("img").evaluate(img=>img.decode());
  await last.click();
  await shown(join(many,"photo380.png"));
  console.log("PASS 380-file overview, centered current file, virtualized scrolling, last-thumbnail jump");
  assert.deepEqual(errors, []);
  console.log("PASS zoom, fit, video-to-image tab switching, and explicit sequence playback");
} catch (e) {
  if (page && !page.isClosed()) await page.screenshot({path:join(root, "output","gallery-failure.png")}).catch(()=>{});
  throw e;
} finally {
  if (page && !page.isClosed()) {
    await invoke("native_shutdown").catch(() => {});
    await invoke("plugin:window|destroy", {label:"main"}).catch(() => {});
  }
  await browser?.close();
  if (child && child.exitCode === null) child.kill();
  if (previousRecent) writeFileSync(recent, previousRecent);
  else rmSync(recent, { force: true });
}
