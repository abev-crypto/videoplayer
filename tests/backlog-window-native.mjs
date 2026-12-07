import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { observeNativeIpc } from "./native-ipc-recorder.mjs";
import {chooseNativeChrome,setNativeEffects,resetNativeInputs,restoreNativeInputs,testUiDefaults,playbackInterval} from './native-ui-helpers.mjs';

// Exercises the shipped Tauri/native engine. No registry or Windows UI automation.
const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output/playwright", `backlog-window-${Date.now()}`);
mkdirSync(output, { recursive: true });
const fixture = join(output, "Window-test.mp4"), source = process.env.FRAME_NATIVE_SOURCE?.trim();
const recentPath = join(process.env.APPDATA, "local.frame.reviewplayer/recent-files.json");
const recentBefore = existsSync(recentPath) ? readFileSync(recentPath) : null;
const sourceBefore = source ? statSync(source) : null;
execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=30", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", fixture], { windowsHide: true });
assert.equal(Number(execFileSync("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count"], { encoding: "utf8", windowsHide: true })), 0, "Close FRAME before native acceptance.");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const endpoint = "http://127.0.0.1:9241", report = { measurements: {}, checks: [] }, errors = [];
let child, browser, page, savedPrefs, originalMaximized, originalSession, originalPosition, failure;
const cleanupErrors = [];
let savedInputs;
const invoke = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
const windowCall = (command, args = {}) => invoke(`plugin:window|${command}`, { label: "main", ...args });
const current = () => page.evaluate(() => window.__backlog.latest.primary);
const check = message => { report.checks.push(message); console.log(`PASS ${message}`); };
async function shortcut(key) { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press(key); }
async function interfaceChoice(label) {
  if(label==='Visual effects')return setNativeEffects(page,browser,!(await invoke('get_ui_preferences')).visualEffects);
  return chooseNativeChrome(page,label);
}
async function ready(name, previousRequest = 0,fresh=false) {
  await page.waitForFunction(({ name, previousRequest }) => {
    const state = window.__backlog.latest.primary, active = window.__backlog.active.primary;
    return document.querySelector(".primary-slot .native-video-picture")?.getAttribute("aria-label") === name
      && state?.requestId > previousRequest && state.ready && !state.error
      && (!active || state.requestId === active.requestId && state.mediaId === active.mediaId)
      && !document.querySelector('.busy-indicator');
  }, { name, previousRequest });
  const pause=page.getByRole('button',{name:'Pause',exact:true});if(fresh)await pause.waitFor();if(await pause.count())await pause.click();
}
async function jump(time) {
  const interval=await playbackInterval(page);time=Math.max(interval.start,Math.min(interval.end-.0001,time));
  await shortcut("g"); const input = page.getByRole("textbox", { name: /Go to (time|frame)/ });
  const frames = await input.getAttribute("aria-label") === "Go to frame";
  await input.fill(String(frames ? Math.floor(time * (await current()).fps) : time)); await input.press("Enter"); await input.blur();
  await page.waitForFunction(time => Math.abs(window.__backlog.latest.primary?.time - time) < .06, time);
}
function processSample() {
  const command = `$taskRows = @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId); $taskIds = [System.Collections.Generic.HashSet[int]]::new(); [void]$taskIds.Add(${child.pid}); do { $taskChanged = $false; foreach ($taskRow in $taskRows) { if ($taskIds.Contains([int]$taskRow.ParentProcessId) -and $taskIds.Add([int]$taskRow.ProcessId)) { $taskChanged = $true } } } while ($taskChanged); $taskItems = @(foreach ($taskProcessId in $taskIds) { $taskProcess = Get-Process -Id $taskProcessId -ErrorAction SilentlyContinue; if ($taskProcess) { [pscustomobject]@{cpu=$taskProcess.TotalProcessorTime.TotalMilliseconds; private=$taskProcess.PrivateMemorySize64} } }); ConvertTo-Json -InputObject $taskItems -Compress`;
  const items = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { encoding: "utf8", windowsHide: true }));
  return { at: performance.now(), cpu: items.reduce((sum, item) => sum + item.cpu, 0), private: items.reduce((sum, item) => sum + item.private, 0), processes: items.length };
}
async function samplePlayback(effects) {
  await setNativeEffects(page,browser,effects);
  if (await page.locator(".app.tools-open").count()) await shortcut("Escape");
  const interval=await playbackInterval(page);await jump(interval.start+.1); if (await page.locator(".app.tools-open").count()) await shortcut("Escape");
  await page.waitForFunction(effects => effects ? Boolean(window.__backlog.scene?.glass?.regions.length) : !window.__backlog.scene?.glass, effects);
  await shortcut("Space"); await page.waitForFunction(() => window.__backlog.latest.primary?.playing);
  const before = processSample(), time = (await current()).time, clockStarted = performance.now();
  await wait(3000); const after = processSample(), end = await current(), clockElapsed = performance.now() - clockStarted;
  await shortcut("Space"); await page.waitForFunction(() => !window.__backlog.latest.primary?.playing);
  assert.ok(end.time - time > 2.5, "Native playback must advance during sampling."); assert.ok(!end.error);
  assert.ok(Math.abs(end.time - time - clockElapsed / 1000) < .25, "Native clock must follow elapsed time during sampling.");
  return { elapsedMs: Math.round(after.at - before.at), clockElapsedMs: Math.round(clockElapsed), timeAdvance: end.time - time, oneLogicalCorePercent: Number(((after.cpu - before.cpu) / (after.at - before.at) * 100).toFixed(2)), privateMiB: Number((after.private / 1048576).toFixed(1)), processes: after.processes };
}
try {
  child = spawn(join(root, "src-tauri/target/release/frame-review-player.exe"), [fixture], { cwd: root, windowsHide: true, env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9241" } });
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {} await wait(100); }
  browser = await chromium.connectOverCDP(endpoint); page = browser.contexts()[0].pages()[0]; page.setDefaultTimeout(20000); page.on("pageerror", error => errors.push(error.message));
  await page.waitForFunction(() => window.__TAURI_INTERNALS__ && document.querySelector(".app"));
  savedPrefs = await invoke("get_ui_preferences"); originalMaximized = await windowCall("is_maximized");
  savedInputs=await resetNativeInputs(page);await invoke('patch_ui_preferences',{patch:testUiDefaults});
  await page.evaluate(observeNativeIpc);
  await page.evaluate(async () => {
    window.__backlog = { latest: {}, active: {}, firstPresented: {}, scene: null, calls: [], pendingPreferences: new Set() };
    window.addEventListener("frame-test-ipc", event => {
      const { command, args, at, promise } = event.detail;
      if (["native_load", "prepare_playback", "set_quality"].includes(command)) window.__backlog.calls.push({ command, args, at });
      if (command === "native_load") window.__backlog.active[args.request.slot] = { requestId: args.request.requestId, mediaId: args.request.mediaId };
      if (command === "native_scene") window.__backlog.scene = args.request;
      if (["set_ui_preferences","patch_ui_preferences"].includes(command) && promise) {
        window.__backlog.pendingPreferences.add(promise);
        const settled = () => window.__backlog.pendingPreferences.delete(promise);
        promise.then(settled, settled);
      }
    });
    const handler = window.__TAURI_INTERNALS__.transformCallback(event => {
      const state = event.payload, active = window.__backlog.active[state.slot];
      if (state.ready && !state.error) window.__backlog.firstPresented[state.requestId] ??= { at: performance.now(), time: state.time };
      if (!active || state.requestId === active.requestId && state.mediaId === active.mediaId)
        window.__backlog.latest[state.slot] = state;
    });
    await window.__TAURI_INTERNALS__.invoke("plugin:event|listen", { event: "native-playback-state", target: { kind: "Any" }, handler });
  });
  await page.locator(".primary-slot .native-video-picture").waitFor();
  await ready(basename(fixture),0,true); await shortcut("g"); await page.evaluate(() => document.activeElement?.blur());
  await interfaceChoice("Classic controls"); await interfaceChoice("Always show bars");
  await jump(2);
  const scrubber = page.getByRole("slider", { name: "Playback position", exact: true }), scrubBounds = await scrubber.boundingBox();
  await page.mouse.move(scrubBounds.x + scrubBounds.width * .2, scrubBounds.y + scrubBounds.height / 2); await page.mouse.down();
  await page.mouse.move(scrubBounds.x + scrubBounds.width * .6, scrubBounds.y + scrubBounds.height / 2, { steps: 5 });
  await page.waitForFunction(() => window.__backlog.latest.primary?.time > 10);
  await page.keyboard.press("Escape"); await page.mouse.move(scrubBounds.x + scrubBounds.width * .7, scrubBounds.y + scrubBounds.height / 2); await page.mouse.up();
  await page.waitForFunction(() => Math.abs(window.__backlog.latest.primary?.time - 2) < .05 && !window.__backlog.latest.primary.playing);
  check("actual native scrub Escape restores the presented frame and ignores late range input");
  if (await windowCall("is_fullscreen")) await shortcut("f");
  if (await windowCall("is_maximized")) await invoke("player_window_action",{action:"toggleMaximize"});
  await page.waitForFunction(() => !document.querySelector(".app").classList.contains("is-maximized"));
  const normal = await windowCall("outer_size");
  await shortcut("f"); await page.waitForFunction(() => document.querySelector(".app").classList.contains("is-fullscreen"));
  assert.equal(await windowCall("is_fullscreen"), true); assert.equal(await page.locator(".app.is-floating").count(), 0);
  await shortcut("f"); await page.waitForFunction(() => !document.querySelector(".app").classList.contains("is-fullscreen"));
  assert.equal(await windowCall("is_maximized"), false); const restored = await windowCall("outer_size");
  assert.ok(Math.abs(restored.width - normal.width) <= 2 && Math.abs(restored.height - normal.height) <= 2);
  await invoke("player_window_action",{action:"toggleMaximize"}); await page.waitForFunction(() => document.querySelector(".app").classList.contains("is-maximized"));
  assert.equal(await page.locator(".app.is-floating").count(), 0); assert.equal(await page.locator(".app.controls-visible").count(), 1);
  await shortcut("f"); await page.waitForFunction(() => document.querySelector(".app").classList.contains("is-fullscreen"));
  await shortcut("f"); await page.waitForFunction(() => !document.querySelector(".app").classList.contains("is-fullscreen"));
  assert.equal(await windowCall("is_maximized"), true); check("native fullscreen returns to preceding normal/maximized state without changing style or bar policy");
  await invoke("player_window_action",{action:"toggleMaximize"}); await page.waitForFunction(() => !document.querySelector(".app").classList.contains("is-maximized"));
  await interfaceChoice("Simple controls");await interfaceChoice("Always show bars"); if (await page.locator(".app.tools-open").count()) await shortcut("Escape");
  assert.equal(await page.locator(".app.is-floating.is-overlay.controls-visible").count(), 1); check("simple always-visible capsule works in a normal native window");

  if (source) {
    originalSession = await invoke("open_path", { path: source });
    // Video sessions intentionally omit position; only image sequences include it.
    originalPosition = await invoke("get_position", { id: originalSession.media.id });
    writeFileSync(join(output, "original-source-session.json"), JSON.stringify({ path: source, review: originalSession.review, position: originalPosition }, null, 2));
    await shortcut("g"); await page.evaluate(() => document.activeElement?.blur());
    const plus = await page.getByRole("button", { name: "Add video tab (Ctrl+T)", exact: true }).boundingBox();
    const previousRequest = (await current())?.requestId ?? 0, callStart = await page.evaluate(() => window.__backlog.calls.length);
    const ratio = await page.evaluate(() => devicePixelRatio || 1), started = performance.now();
    await invoke("plugin:event|emit", { event: "tauri://drag-drop", payload: { paths: [source], position: { x: (plus.x + plus.width / 2) * ratio, y: (plus.y + plus.height / 2) * ratio } } });
    await ready(basename(source), previousRequest,true); report.measurements.directProResReadyMs = Math.round(performance.now() - started);
    const state = await current(), calls = await page.evaluate(start => window.__backlog.calls.slice(start), callStart);
    assert.ok(calls.some(call => call.command === "native_load" && call.args.request.slot === "primary"
      && call.args.request.requestId === state.requestId && call.args.request.mediaId === state.mediaId));
    const load = calls.find(call => call.command === "native_load" && call.args.request.requestId === state.requestId);
    const first = await page.evaluate(id => window.__backlog.firstPresented[id], state.requestId);
    report.measurements.nativeLoadToPresentedMs = Number((first.at - load.at).toFixed(1));
    assert.ok(!calls.some(call => call.command === "prepare_playback" || call.command === "set_quality"));
    check("original ProRes loads through native engine without proxy conversion");
    const selected=await playbackInterval(page);
    if(selected.start>0){await jump(0);assert.ok(Math.abs((await current()).time-selected.start)<.06);check('original source seek outside saved IO clamps to its selected start');}
    if(selected.end-selected.start<6){
      const previous=(await current()).requestId;await shortcut('g');await page.evaluate(()=>document.activeElement?.blur());await page.getByRole('tab',{name:basename(fixture),exact:true}).click();await ready(basename(fixture),previous);
      report.measurements.effectsSampleSource='generated fixture (original saved IO shorter than six seconds)';
    }else report.measurements.effectsSampleSource=source;
  }
  report.measurements.effectsOn = await samplePlayback(true); report.measurements.effectsOff = await samplePlayback(false);
  check("real playback advances with effects on/off; disabled native scenes contain no blur regions");
  assert.deepEqual(errors, []);
} catch (error) {
  failure = error;
} finally {
  const cleanup = async (label, action) => {
    try { await action(); return true; }
    catch (error) { cleanupErrors.push(new Error(`${label}: ${error?.message ?? error}`)); return false; }
  };
  if (page && !page.isClosed()) {
    if (originalSession) {
      const fixtureActive = await cleanup("Reactivate fixture before restoring source metadata", async () => {
        const alreadyActive = await page.locator(".primary-slot .native-video-picture").getAttribute("aria-label") === basename(fixture);
        const previousRequest = alreadyActive ? 0 : (await current())?.requestId ?? 0;
        await shortcut("g"); await page.evaluate(() => document.activeElement?.blur());
        await page.getByRole("tab", { name: basename(fixture), exact: true }).click();
        await ready(basename(fixture), previousRequest);
      });
      if (fixtureActive) {
        await cleanup("Restore original source position", () => invoke("save_position", { id: originalSession.media.id, time: originalPosition }));
        await cleanup("Restore original source review", () => invoke("save_review", { id: originalSession.media.id, review: originalSession.review }));
        await cleanup("Verify original source review and position", async () => {
          const after = await invoke("open_path", { path: source });
          try {
            assert.deepEqual(after.review, originalSession.review);
            assert.equal(await invoke("get_position", { id: after.media.id }), originalPosition);
          } finally { await invoke("release_media", { id: after.media.id }); }
        });
        await cleanup("Release original source backup session", () => invoke("release_media", { id: originalSession.media.id }));
      }
    }
    if (savedPrefs) await cleanup("Restore interface preferences", async () => {
      await page.evaluate(() => Promise.allSettled([...(window.__backlog?.pendingPreferences ?? [])]));
      await invoke("set_ui_preferences", { preferences: savedPrefs });
    });
    if(savedInputs)await cleanup('Restore input steps',()=>restoreNativeInputs(page,savedInputs));
    await cleanup("Exit fullscreen", async () => { if (await windowCall("is_fullscreen")) await invoke("player_window_action",{action:"exitFullscreen"}); });
    await cleanup("Restore maximized state", async () => {
      if (originalMaximized !== undefined && await windowCall("is_maximized") !== originalMaximized) await invoke("player_window_action",{action:"toggleMaximize"});
    });
    // Closing must be attempted even if a restoration step failed.
    await cleanup("Close FRAME", async () => {
      try { await windowCall("close"); }
      catch (error) { if (!page.isClosed()) throw error; }
    });
    for (let i = 0; child?.exitCode === null && i < 100; i++) await wait(100);
  }
  await cleanup("Close debugging connection", async () => { await browser?.close(); });
  await cleanup("Stop remaining test process", async () => {
    if (child?.exitCode === null) {
      child.kill();
      for (let i = 0; child.exitCode === null && i < 50; i++) await wait(100);
      assert.notEqual(child.exitCode, null, "Test process must stop before restoring recent history.");
    }
  });
  await cleanup("Restore recent history", async () => { if (recentBefore) writeFileSync(recentPath, recentBefore); else if (existsSync(recentPath)) unlinkSync(recentPath); });
  await cleanup("Verify source file unchanged", async () => { if (sourceBefore) { const after = statSync(source); assert.equal(after.size, sourceBefore.size); assert.equal(after.mtimeMs, sourceBefore.mtimeMs); } });
  report.errors = [failure, ...cleanupErrors].filter(Boolean).map(error => error?.stack ?? String(error));
  writeFileSync(join(output, "result.json"), JSON.stringify(report, null, 2)); console.log(`Native evidence: ${output}`);
}
if (failure || cleanupErrors.length) throw new AggregateError([failure, ...cleanupErrors].filter(Boolean), "Native window acceptance or cleanup failed.");
