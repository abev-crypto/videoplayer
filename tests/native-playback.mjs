import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import {resetNativeInputs,restoreNativeInputs,testUiDefaults,playbackInterval} from './native-ui-helpers.mjs';

const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output", "playwright", `native-playback-${Date.now()}`); mkdirSync(output, { recursive: true });
const first = join(output, "native-clock-日本語.mp4"), second = join(output, "native-switch-B.mp4"), vfr = join(output, "native-VFR.mp4");
const png = join(output, "image001.png");
const movie = process.env.FRAME_NATIVE_SOURCE?.trim();
const sourceAvailable = Boolean(movie && existsSync(movie));
if (process.env.FRAME_NATIVE_SOURCE_ONLY === "1") assert.ok(sourceAvailable, "FRAME_NATIVE_SOURCE_ONLY requires an existing FRAME_NATIVE_SOURCE path.");
const ffmpeg = args => execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], { windowsHide: true });
ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=8", "-f", "lavfi", "-i", "sine=frequency=440:duration=8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", first]);
copyFileSync(first, second);
ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=1", "-vf", "select='eq(n,0)+eq(n,1)+eq(n,4)+eq(n,7)+eq(n,12)+eq(n,20)',drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='%{n}':x=10:y=10:fontsize=40:fontcolor=white", "-fps_mode", "vfr", "-c:v", "libx264", "-bf", "0", vfr]);
ffmpeg(["-f", "lavfi", "-i", "color=c=red:s=96x64", "-frames:v", "1", png]); copyFileSync(png, join(output, "image002.png"));
const endpoint = "http://127.0.0.1:9231", errors = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let child, browser, page, savedPreferences,originalSession,originalPosition,savedInputs;
const recentPath=join(process.env.APPDATA,'local.frame.reviewplayer/recent-files.json');
const recentBefore=existsSync(recentPath)?readFileSync(recentPath):null;
function processSample() {
  const result = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$p = Get-Process -Id ${child.pid}; [pscustomobject]@{cpu=$p.TotalProcessorTime.TotalMilliseconds;handles=$p.HandleCount;threads=$p.Threads.Count;private=$p.PrivateMemorySize64;working=$p.WorkingSet64} | ConvertTo-Json -Compress`], { windowsHide: true, encoding: "utf8" }));
  return { ...result, at: performance.now() };
}
async function invoke(command, args) { return page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args }); }
async function launch() {
  const existing = execFileSync("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count"], { windowsHide: true, encoding: "utf8" });
  assert.equal(Number(existing), 0, "Close FRAME before this isolated native UI acceptance.");
  child = spawn(join(root, "src-tauri", "target", "release", "frame-review-player.exe"), [], { cwd: root, windowsHide: true,
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9231" } });
  for (let attempt = 0; attempt < 150; attempt++) {
    try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {}
    if (child.exitCode !== null) throw new Error("FRAME exited during startup."); await wait(200);
  }
  browser = await chromium.connectOverCDP(endpoint); page = browser.contexts()[0].pages()[0]; page.setDefaultTimeout(30_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.waitForFunction(()=>Boolean(document.querySelector('.app')));
  savedPreferences=await invoke('get_ui_preferences');savedInputs=await resetNativeInputs(page);await invoke('patch_ui_preferences',{patch:testUiDefaults});
  await page.getByRole("button", { name: "Close", exact: true }).waitFor();
  assert.equal((await invoke("native_capabilities")).available, true, "Candidate must load the verified native engine.");
  await page.evaluate(async () => {
    window.__nativeAcceptance = { states: [], scenes: [], progress: [], latest: {} };
    for (const [event, key] of [["native-playback-state", "states"], ["native-scene-state", "scenes"], ["conversion-progress", "progress"]]) {
      const handler = window.__TAURI_INTERNALS__.transformCallback(event => {
        const item = { at: performance.now(), ...event.payload }, target = window.__nativeAcceptance;
        target[key].push(item); if (target[key].length > 10000) target[key].shift();
        if (key === "states") target.latest[item.slot] = item;
      });
      await window.__TAURI_INTERNALS__.invoke("plugin:event|listen", { event, target: { kind: "Any" }, handler });
    }
  });
  if (await page.locator(".app.is-immersive").count()) {
    await page.mouse.move(200, (await page.evaluate(() => innerHeight)) - 2);
    await page.getByRole("button", { name: "Restore window", exact: true }).click();
  }
}
async function state() { return page.evaluate(() => {
  const current = window.__nativeAcceptance.latest.primary;
  return current ? { ...current, ackId: window.__nativeAcceptance.states.filter(item => item.slot === "primary" && item.requestId === current.requestId).reduce((ack, item) => Math.max(ack, item.ackId ?? 0), 0) } : current;
}); }
async function statesAfter(at) { return page.evaluate(at => window.__nativeAcceptance.states.filter(item => item.slot === "primary" && item.at >= at), at); }
async function mark() { return page.evaluate(() => performance.now()); }
async function ready(name, previousRequest = 0, fresh=false) {
  await page.locator(".primary-slot .native-video-picture").waitFor();
  await page.waitForFunction(({ name, previousRequest }) => document.querySelector(".primary-slot .native-video-picture")?.getAttribute("aria-label") === name
    && window.__nativeAcceptance.latest.primary?.requestId > previousRequest
    && window.__nativeAcceptance.latest.primary?.ready && !window.__nativeAcceptance.latest.primary.error
    && !document.querySelector('[aria-label="Go to time"]')?.disabled, { name, previousRequest });
  if(fresh)await page.getByRole('button',{name:'Pause',exact:true}).waitFor();
  if((await state())?.playing||await page.getByRole('button',{name:'Pause',exact:true}).count())await pause();
  return state();
}
async function drop(path, kind = "native") {
  const fresh=await page.getByRole('tab',{name:basename(path),exact:true}).count()===0;
  const previousRequest = (await state())?.requestId ?? 0;
  // New documents are an explicit '+' drop; ordinary picture drops now open B.
  const box = await page.locator(".add-tab").boundingBox(), ratio = await page.evaluate(() => devicePixelRatio || 1);
  await invoke("plugin:event|emit", { event: "tauri://drag-drop", payload: { paths: [kind === "sequence" ? dirname(path) : path], position: { x: (box.x + box.width / 2) * ratio, y: (box.y + box.height / 2) * ratio } } });
  if (kind === "sequence") {
    const picker = page.getByRole("dialog", { name: "Open image sequence", exact: true });
    await picker.getByRole("button", { name: "Open", exact: true }).click();
    await page.locator('.primary-slot .sequence-picture').waitFor();const button=page.getByRole('button',{name:'Pause',exact:true});if(await button.count())await button.click();const input=page.getByRole('textbox',{name:'Go to time',exact:true});await input.fill('0');await input.press('Enter');await input.blur();await page.locator('.primary-slot .sequence-picture[data-frame-index="0"]').waitFor();
    return;
  }
  return ready(basename(path), previousRequest,fresh);
}
async function pause() {
  const button = page.getByRole("button", { name: "Pause", exact: true }); if (await button.count()) await button.click();
  await page.waitForFunction(() => !window.__nativeAcceptance.latest.primary?.playing);
}
async function shortcut(value) { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press(value); }
async function jump(time, tolerance = .04) {
  const interval=await playbackInterval(page);time=Math.max(interval.start,Math.min(interval.end-.0001,time));
  const previous = await state();
  const input = page.getByRole("textbox", { name: "Go to time", exact: true }); await input.fill(String(time)); await input.press("Enter");
  await page.waitForFunction(({ previous, time, tolerance }) => {
    return window.__nativeAcceptance.states.some(current => current.slot === "primary" && current.requestId === previous.requestId
      && current.ready && current.revision > previous.revision && (current.ackId ?? 0) > (previous.ackId ?? 0)
      && Math.abs(current.time - time) <= tolerance);
  }, { previous, time, tolerance });
  return state();
}
async function step(direction, expected, tolerance = .002) {
  const previous = await state(); await shortcut(direction > 0 ? "ArrowRight" : "ArrowLeft");
  await page.waitForFunction(({ previous, expected, tolerance }) => {
    return window.__nativeAcceptance.states.some(current => current.slot === "primary" && current.requestId === previous.requestId
      && current.ready && current.revision > previous.revision && (current.ackId ?? 0) > (previous.ackId ?? 0)
      && Math.abs(current.time - expected) <= tolerance);
  }, { previous, expected, tolerance }); return state();
}
async function setRange(locator, value) {
  await locator.evaluate((input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, String(value));
    input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}
async function uiTime() {
  const value = await page.getByRole("textbox", { name: "Go to time", exact: true }).inputValue();
  const parts = value.split(":").map(Number); return parts[0] * 3600 + parts[1] * 60 + parts[2] + parts[3] / 30;
}
function cacheSnapshot() {
  const directory = join(process.env.APPDATA, "local.frame.reviewplayer", "media-cache");
  return existsSync(directory) ? readdirSync(directory).filter(name => name.endsWith(".mp4")).map(name => ({ name, modified: statSync(join(directory, name)).mtimeMs })).sort((a, b) => a.name.localeCompare(b.name)) : [];
}
try {
  await launch();
  if (process.env.FRAME_NATIVE_SOURCE_ONLY !== "1") {
  await drop(first);
  assert.equal(await page.locator(".primary-slot video").count(), 0, "Native transport must not use a browser decoder surrogate.");
  await jump(1); const initial = await state(); assert.ok(initial.requestId > 0 && initial.revision > 0 && initial.ackId > 0);
  await drop(vfr); await jump(.16, .002); await step(1, .28); await step(-1, .16);
  await jump(.8, .002); await step(1, .8); await jump(0, .002); await step(-1, 0);
  console.log("PASS UI native VFR seek/forward/back/endpoints wait for actual presentation revision and command acknowledgement");

  await drop(first); await jump(1);
  const speed = page.getByRole("combobox", { name: "Playback speed", exact: true }); await speed.selectOption("2");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForFunction(() => window.__nativeAcceptance.latest.primary?.playing);
  const before = (await state()).time; await wait(550); const after = (await state()).time; await pause();
  assert.ok(after - before > .7 && after - before < 1.5, `2x native clock did not advance appropriately: ${before}→${after}`);
  await speed.click({ button: "middle" }); await page.waitForFunction(() => document.querySelector('[aria-label="Playback speed"]').value === "1");
  const volume = page.getByRole("slider", { name: "Volume", exact: true }); await setRange(volume, 2); assert.equal(await volume.inputValue(), "2");
  assert.equal(await page.locator('.volume-control .numeric-value').textContent(), "200%");
  await page.getByRole("button", { name: "Toggle mute", exact: true }).click(); assert.equal(await volume.inputValue(), "2");
  assert.equal(await page.locator('.volume-control .numeric-value').textContent(), "200%");
  await page.getByRole("button", { name: "Toggle mute", exact: true }).click(); await setRange(volume, 0); assert.equal(await volume.inputValue(), "0"); await setRange(volume, 1);
  console.log("PASS actual 2x native playback plus UI0–200% level/mute preference (native PCM/RMS verifies gain separately)");

  for (const [name, selected, reset] of [["Zoom", "2", "1"], ["Seek step", "15", "5"], ["Playback quality", await page.getByLabel("Playback quality", {exact:true}).locator("option").nth(1).getAttribute("value"), "0"]]) {
    const select = page.getByRole("combobox", { name, exact: true });
    await select.selectOption(selected); await select.click({ button: "middle" });
    await page.waitForFunction(({ name, reset }) => document.querySelector('select[aria-label="'+name+'"]')?.value === reset, { name, reset });
  }
  const grid = page.getByRole("button", { name: "Toggle grid", exact: true });
  await grid.click(); await grid.click({ button: "right" });
  await setRange(page.getByLabel("Grid line color", { exact: true }), "#2ae6a0");
  await page.waitForFunction(() => document.querySelector(".primary-slot .video-grid g")?.getAttribute("stroke") === "#2ae6a0");
  await grid.press("Escape"); await grid.click();
  const prevented = locator => locator.evaluate(element => !element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })));
  assert.equal(await prevented(page.getByRole("button", { name: "Loop (L)", exact: true })), true);
  assert.equal(await prevented(page.getByRole("textbox", { name: "Go to time", exact: true })), false);
  await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('.frame-context-menu'));
  console.log("PASS native integration of MMB defaults, live grid color, visible volume and chrome/editor context scopes");

  const loop = page.getByRole("button", { name: "Loop (L)", exact: true });
  await jump(1); await shortcut("i"); await jump(3); await shortcut("o"); await jump(2);
  assert.deepEqual(await playbackInterval(page),{start:1,end:3},'The actual In/Out shortcuts must establish the intended interval.');
  for (let pass = 0; pass < 2; pass++) {
    const previous = await state(), started = await mark();
    for (let count = 0; count < 4; count++) await loop.click();
    await wait(100); const records = await statesAfter(started);
    assert.ok(records.every(item => !item.buffering && Math.abs(item.time - previous.time) < .002), "Loop toggling inside its range must not seek or buffer.");
    assert.ok(records.every(item => (item.ackId ?? 0) <= (previous.ackId ?? 0)), "Loop preference changes must not create seek acknowledgements.");
  }
  await loop.click(); await page.getByRole("button", { name: "Play", exact: true }).click(); const loopStart = await mark(); await wait(1550); await pause();
  const loopStates = (await statesAfter(loopStart)).filter(item => item.ready);
  assert.ok(loopStates.every(item => item.time >= .99 && item.time < 3.04));
  assert.ok(loopStates.some((item, index) => index > 0 && item.time < loopStates[index - 1].time - .5), "In/Out loop must wrap.");
  await loop.click(); await page.locator('.io-range-slider').dblclick(); console.log("PASS repetition toggles avoid seek work inside hard IO bounds; native interval repeats and whole-range reset restores navigation");

  await jump(4); const forwardRequest = (await state()).requestId;
  await page.getByRole("button", { name: "Reverse playback (R)", exact: true }).click();
  await page.waitForFunction(previous => window.__nativeAcceptance.latest.primary?.requestId === previous
    && window.__nativeAcceptance.latest.primary?.ready && window.__nativeAcceptance.latest.primary?.playing, forwardRequest);
  const sourceBefore = await uiTime(), decoderBefore = (await state()).time; await wait(500);
  const sourceAfter = await uiTime(), decoderAfter = (await state()).time; await pause();
  assert.ok(sourceAfter < sourceBefore - .3 && decoderAfter < decoderBefore - .3);
  assert.ok(Math.abs(sourceAfter - decoderAfter) < .08, "Reverse must retain the original canonical source clock.");
  const reverseState = await state(), reverseRequest = reverseState.requestId, canonical = await uiTime(); await shortcut("ArrowRight");
  await page.waitForFunction(({request,ack}) => window.__nativeAcceptance.latest.primary?.requestId === request && window.__nativeAcceptance.latest.primary?.ready
    && window.__nativeAcceptance.states.some(item=>item.slot==="primary"&&item.requestId===request&&(item.ackId??0)>ack)
    && document.querySelector('[aria-label="Reverse playback (R)"]')?.getAttribute("aria-pressed")==="false"
    && !window.__nativeAcceptance.latest.primary?.playing && !document.querySelector('[aria-label="Go to time"]')?.disabled, {request:reverseRequest,ack:reverseState.ackId??0});
  assert.ok(Math.abs((await state()).time - canonical - 1 / 30) < .08, "Frame inspection returns to canonical original source.");
  await jump(1); await jump(3); await shortcut("Shift+Backspace");
  await page.waitForFunction(() => Math.abs(window.__nativeAcceptance.latest.primary?.time - 1) < .04);
  await jump(7.96); await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForFunction(() => window.__nativeAcceptance.latest.primary?.ended);
  await jump(2); await page.getByRole("button", { name: "Play", exact: true }).click(); await wait(250); await pause();
  assert.ok((await state()).time > 2 && (await state()).time < 3, "Seeking away from EOF must clear ended state before resume.");
  console.log("PASS direct native reverse/canonical clock, same-source exact stepping, seek return and EOF→seek→resume");

  await wait(500); const resources = processSample();
  for (let cycle = 0; cycle < 3; cycle++) {
    await drop(second); await jump(1); await drop(first); await jump(2);
    await drop(png, "sequence"); await wait(80);
    const releaseAt = await mark(); await wait(100);
    assert.equal((await statesAfter(releaseAt)).length, 0, "Released native sources must stop emitting state while sequence is active.");
    await drop(first); await jump(2);
  }
  const current = await state();
  const staleResult = await invoke("native_control", { request: { slot: "primary", requestId: current.requestId - 1, commandId: 99999, action: "seek", value: 6 } });
  assert.ok(staleResult == null); await wait(150); assert.ok(Math.abs((await state()).time - 2) < .04);
  await wait(800); const idleBefore = processSample(); await wait(2200); const idleAfter = processSample();
  const idleCpu = (idleAfter.cpu - idleBefore.cpu) / (idleAfter.at - idleBefore.at) * 100;
  assert.ok(idleCpu < 5, `Paused native engine must not poll (${idleCpu.toFixed(2)}% of one core).`);
  assert.ok(idleAfter.handles <= resources.handles + 80 && idleAfter.threads <= resources.threads + 12, `Source switches must not accumulate resources: ${JSON.stringify({ resources, idleAfter })}`);
  console.log("PASS stale-request suppression, native source release, bounded handles/threads and paused native CPU", { idleCpu, resources, idleAfter });
  }

  if (sourceAvailable) {
    originalSession=await invoke('open_path',{path:movie});originalPosition=await invoke('get_position',{id:originalSession.media.id});
    const original = statSync(movie), cache = cacheSnapshot(); const progressBefore = await page.evaluate(() => window.__nativeAcceptance.progress.length);
    const started = await mark(); await drop(movie); const displayed = await state();
    const firstPresented = (await statesAfter(started)).find(item => item.requestId === displayed.requestId && item.ready);
    assert.ok(firstPresented, "The supplied source must have an actual presented-frame event.");
    const loadMs = firstPresented.at - started;
    assert.ok(loadMs < 10000, `Native original MOV first frame took ${loadMs}ms.`);
    assert.equal(await page.evaluate(() => window.__nativeAcceptance.progress.length), progressBefore, "Original ProRes opening must not start conversion.");
    assert.deepEqual(cacheSnapshot(), cache, "Original source loading must not create/update compatibility MP4 files.");
    const interval=await playbackInterval(page);const sampleSeconds=Math.min(5,Math.max(.1,interval.end-interval.start-1));
    await jump(interval.start+.1); await page.getByRole("button", { name: "Play", exact: true }).click();
    const start = (await state()).time, at = await mark(); await wait(sampleSeconds*1000); await pause();
    const final = await state(), frames = (await statesAfter(at)).filter(item => item.ready && item.requestId === final.requestId);
    assert.ok(Math.abs(final.time-start-sampleSeconds)<.5&&frames.length>sampleSeconds*12);
    assert.ok(frames.every(item => !item.error));
    const after = statSync(movie); assert.equal(after.size, original.size); assert.equal(after.mtimeMs, original.mtimeMs);
    console.log("PASS supplied original source opens without conversion and plays inside its saved IO interval", { sizeBytes: original.size, firstFrameMs: loadMs, clockAdvance: final.time - start, sampleSeconds,stateEvents: frames.length, resources: processSample() });
    await drop(first);await invoke('save_position',{id:originalSession.media.id,time:originalPosition});await invoke('release_media',{id:originalSession.media.id});originalSession=null;
  } else console.log("SKIP optional original-source acceptance: set FRAME_NATIVE_SOURCE to an existing file.");
  const records = await page.evaluate(() => window.__nativeAcceptance);
  assert.ok(records.states.every(item => Number.isSafeInteger(item.requestId) && Number.isSafeInteger(item.revision) && !item.error));
  assert.deepEqual(errors, []); writeFileSync(join(output, "events.json"), JSON.stringify(records, null, 2));
  if (process.env.FRAME_NATIVE_KEEP_OPEN === "1") {
    console.log(`HOLD paused FRAME PID=${child.pid}; CDP9231; send close on stdin after desktop picture inspection.`);
    await new Promise(resolve => process.stdin.once("data", resolve));
  }
  if(savedPreferences){await invoke('set_ui_preferences',{preferences:savedPreferences});savedPreferences=null;}await restoreNativeInputs(page,savedInputs);savedInputs=null;
  await page.getByRole("button", { name: "Close", exact: true }).click();
  for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt++) await wait(100);
  assert.notEqual(child.exitCode, null, "Native engines must shut down with the window.");
} catch (error) {
  if (page && !page.isClosed()) {
    const records = await page.evaluate(() => window.__nativeAcceptance).catch(() => null); writeFileSync(join(output, "failure-events.json"), JSON.stringify(records, null, 2));
    await page.screenshot({ path: join(output, "ui-only-failure.png") }).catch(() => {});
  }
  throw error;
} finally {
  const cleanupErrors=[];
  if(page&&!page.isClosed()){
    if(originalSession)try{await drop(first);await invoke('save_position',{id:originalSession.media.id,time:originalPosition});await invoke('release_media',{id:originalSession.media.id});}catch(error){cleanupErrors.push(error);}
    if(savedPreferences)try{await invoke('set_ui_preferences',{preferences:savedPreferences});}catch(error){cleanupErrors.push(error);}
    if(savedInputs)try{await restoreNativeInputs(page,savedInputs);}catch(error){cleanupErrors.push(error);}
  }
  if (browser) await browser.close().catch(() => {});
  if (child?.exitCode === null){child.kill();for(let index=0;index<100&&child.exitCode===null;index++)await wait(50);}
  if(recentBefore)writeFileSync(recentPath,recentBefore);else if(existsSync(recentPath))unlinkSync(recentPath);
  if(cleanupErrors.length)throw new AggregateError(cleanupErrors,'Native playback test cleanup failed.');
}
