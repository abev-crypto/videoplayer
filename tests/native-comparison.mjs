import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import {confirmNativeSequence,chooseNativeComparison,setNativeComparisonOffset,resetNativeInputs,restoreNativeInputs,testUiDefaults} from './native-ui-helpers.mjs';

// Actual native presentation/state acceptance. DOM rectangles verify UI geometry,
// not GPU pixels; native-scene-state acknowledges successful native Present.
const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output", "playwright", `native-comparison-${Date.now()}`);
mkdirSync(output, { recursive: true });
const primary = join(output, "A-wide-30fps.mp4"), secondary = join(output, "B-square-24fps.mp4");
const image = join(output, "sequence.0001.png");
const original = process.env.FRAME_NATIVE_SOURCE?.trim();
const ffmpeg = args => execFileSync(process.env.FRAME_FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], { windowsHide: true });
ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=384x216:r=30:d=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", primary]);
ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=240x240:r=24:d=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", secondary]);
ffmpeg(["-f", "lavfi", "-i", "testsrc=s=96x64:r=24:d=1", "-frames:v", "24", join(output, "sequence.%04d.png")]);
if (original) assert.ok(existsSync(original), "FRAME_NATIVE_SOURCE must identify an existing read-only source.");
const endpoint = "http://127.0.0.1:9235";
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let child, browser, page, savedPreferences;
const recentPath=join(process.env.APPDATA,'local.frame.reviewplayer/recent-files.json'),recentBefore=existsSync(recentPath)?readFileSync(recentPath):null;
const errors = [], measurements = {}, failures = [];
let savedInputs;
const invoke = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
const records = () => page.evaluate(() => window.__comparisonAcceptance);
const action = (name, value) => page.evaluate(({ name, value }) => window.__comparisonAcceptance.actions.push({ at: performance.now(), name, value }), { name, value });
const latest = slot => page.evaluate(slot => window.__comparisonAcceptance.latest[slot], slot);
async function presentedScene(after = -1) {
  await page.waitForFunction(after => {
    const r = window.__comparisonAcceptance, scene = r.scenes.at(-1);
    return r.scenes.length > after && scene?.ready && !scene.error;
  }, after);
  return page.evaluate(() => window.__comparisonAcceptance.scenes.at(-1));
}
async function ready(slot, name,fresh=false) {
  const selector = slot === "primary" ? ".primary-slot .native-video-picture" : ".comparison .native-video-picture";
  const label = slot === "primary" ? name : `Comparison: ${name}`;
  await page.waitForFunction(({ slot, selector, label }) => {
    const r = window.__comparisonAcceptance;
    const state = r.latest[slot];
    return document.querySelector(selector)?.getAttribute("aria-label") === label && state?.requestId > 0
      && state.ready && !state.error && !document.querySelector(slot === "primary" ? '.busy-indicator' : '.comparison-status');
  }, { slot, selector, label });
  await presentedScene();if(fresh)await page.getByRole('button',{name:'Pause',exact:true}).waitFor();if(slot==='primary'&&((await latest('primary'))?.playing||await page.getByRole('button',{name:'Pause',exact:true}).count()))await pause();return latest(slot);
}
async function drop(path, target = "primary") {
  const fresh=target==='primary'&&await page.getByRole('tab',{name:basename(path),exact:true}).count()===0;
  await action("drop", { path, target });
  const view = page.locator(target === "primary" ? ".add-tab" : ".video-stage");
  const box = await view.boundingBox(), ratio = await page.evaluate(() => devicePixelRatio || 1);
  const isSequence = /\.(png|jpe?g)$/i.test(path);
  await invoke("plugin:event|emit", { event: "tauri://drag-drop", payload: { paths: [isSequence ? dirname(path) : path], position: { x: (box.x + box.width / 2) * ratio, y: (box.y + box.height / 2) * ratio } } });
  if (isSequence) await confirmNativeSequence(page);
  if(target==='primary'&&isSequence){
    await page.locator('.primary-slot .sequence-picture').waitFor();
    // First-frame presentation precedes the document's autoplay effect. Even a
    // short sequence may finish before the test observes the Pause button.
    if(fresh)await page.waitForFunction(()=>Boolean(document.querySelector('button[aria-label="Pause"]'))||Number(document.querySelector('.primary-slot .sequence-picture')?.dataset.frameIndex)>=23);
    await page.evaluate(()=>document.querySelector('button[aria-label="Pause"]')?.click());await jump(0);await page.waitForFunction(()=>document.querySelector('.primary-slot .sequence-picture')?.dataset.frameIndex==='0');
  }
  else if(target==='primary')await ready('primary',basename(path),fresh);
}
async function jump(time) {
  await action("jump", time);
  const input = page.getByRole("textbox", { name: "Go to time", exact: true });
  await input.fill(String(time)); await input.press("Enter"); await input.blur();
}
async function aligned(target, tolerance = .045) {
  await page.waitForFunction(({ target, tolerance }) => {
    const r = window.__comparisonAcceptance, state = r.latest.secondary;
    return state?.ready && !state.error && Math.abs(state.time - target) <= tolerance && !state.playing;
  }, { target, tolerance });
}
async function setOffset(value) { await action('offset',value);await setNativeComparisonOffset(page,value); }
async function pause() {
  await action("pause");
  // An EOF can change this same button into Play between locator resolution and
  // pointer dispatch. Check the action atomically so setup never resumes a clip.
  await page.evaluate(()=>document.querySelector('button[aria-label="Pause"]')?.click());
  await page.waitForFunction(() => !window.__comparisonAcceptance.latest.primary?.playing && !window.__comparisonAcceptance.latest.secondary?.playing);
}
async function imageFocus() {
  return page.evaluate(() => {
    const point = (image, viewport) => {
      const r = image.getBoundingClientRect(), v = viewport.getBoundingClientRect();
      return { x: (v.x + v.width / 2 - r.x) / r.width, y: (v.y + v.height / 2 - r.y) / r.height };
    };
    return { primary: point(document.querySelector(".primary-slot .media-plane"), document.querySelector(".preview")),
      secondary: point(document.querySelector(".comparison .native-video-picture, .comparison .sequence-picture"), document.querySelector(".comparison-picture")) };
  });
}
function assertSharedFocus(value) {
  assert.ok(Math.abs(value.primary.x - value.secondary.x) < .002 && Math.abs(value.primary.y - value.secondary.y) < .002, JSON.stringify(value));
}
function cacheSnapshot() {
  const folder = join(process.env.APPDATA, "local.frame.reviewplayer", "media-cache");
  return existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith(".mp4")).map(name => ({ name, modified: statSync(join(folder, name)).mtimeMs })).sort((a,b)=>a.name.localeCompare(b.name)) : [];
}
try {
  const count = Number(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count"], { encoding: "utf8", windowsHide: true }));
  assert.equal(count, 0, "Close FRAME before its isolated native comparison acceptance slot.");
  child = spawn(join(root, "src-tauri", "target", "release", "frame-review-player.exe"), [], { cwd: root, windowsHide: true,
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9235" } });
  for (let attempt=0; attempt<150; attempt++) {
    try { if ((await fetch(`${endpoint}/json/version`)).ok) break; } catch {}
    if (child.exitCode !== null) throw new Error("FRAME exited during startup."); await wait(150);
  }
  browser = await chromium.connectOverCDP(endpoint); page = browser.contexts()[0].pages()[0]; page.setDefaultTimeout(30_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.waitForFunction(()=>Boolean(document.querySelector('.app')));savedPreferences=await invoke('get_ui_preferences');savedInputs=await resetNativeInputs(page);await invoke('patch_ui_preferences',{patch:testUiDefaults});
  await page.getByRole("button", { name: "Close", exact: true }).waitFor();
  assert.equal((await invoke("native_capabilities")).available, true);
  await page.evaluate(async () => {
    const r = window.__comparisonAcceptance = { latest: {}, states: [], scenes: [], progress: [], inputs: [], actions: [] };
    for (const name of ["keydown", "pointerdown", "wheel", "change"]) window.addEventListener(name, event => {
      const target = event.target;
      r.inputs.push({ at: performance.now(), name, key: event.key, button: event.button, x: event.clientX, y: event.clientY,
        label: target instanceof Element ? target.getAttribute("aria-label") : null,
        value: target instanceof HTMLInputElement || target instanceof HTMLSelectElement ? target.value : undefined, trusted: event.isTrusted });
      if (r.inputs.length > 2000) r.inputs.shift();
    }, { capture: true, passive: true });
    for (const name of ["focus", "blur", "resize", "visibilitychange"]) window.addEventListener(name, () => r.inputs.push({ at: performance.now(), name, visible: document.visibilityState, focused: document.hasFocus(), width: innerWidth, height: innerHeight }), { capture: true, passive: true });
    for (const [event,key] of [["native-playback-state","states"],["native-scene-state","scenes"],["conversion-progress","progress"]]) {
      const handler = window.__TAURI_INTERNALS__.transformCallback(event => {
        const item = { at: performance.now(), ...event.payload }; r[key].push(item); if(r[key].length>10000)r[key].shift();
        if (key === "states") r.latest[item.slot] = item;
      });
      await window.__TAURI_INTERNALS__.invoke("plugin:event|listen", { event, target: { kind: "Any" }, handler });
    }
  });
  if (await page.locator(".app.is-immersive").count()) {
    await page.mouse.move(200, (await page.evaluate(() => innerHeight)) - 2); await page.getByRole("button", { name: "Restore window", exact: true }).click();
  }
  await drop(primary); await ready("primary", basename(primary));
  // Make B a real document first; opening comparison can then select it without an OS dialog.
  await drop(secondary); await ready("primary", basename(secondary));
  await action("select A tab");await page.getByRole("tab", { name: basename(primary), exact: true }).click(); await ready("primary", basename(primary));
  await action("open split comparison");
  await drop(secondary,"comparison"); await ready("secondary",basename(secondary));await chooseNativeComparison(page,'split');
  const originalB=await page.getByRole('tab',{name:basename(secondary),exact:true}).evaluate(element=>element.closest('[data-tab-id]').dataset.tabId);
  const retainedB=await latest('secondary');assert.notEqual(retainedB.mediaId,originalB,'B must own a media handle independently of its source tab.');
  await page.getByRole('button',{name:'Close '+basename(secondary),exact:true}).click();
  await page.getByRole('tab',{name:basename(secondary),exact:true}).waitFor({state:'detached'});
  await jump(1);await aligned(1);assert.equal((await latest('secondary')).requestId,retainedB.requestId);
  await drop(secondary);await jump(1);await aligned(1);assert.equal((await latest('secondary')).mediaId,retainedB.mediaId);
  await page.getByRole('tab',{name:basename(primary),exact:true}).click();await ready('primary',basename(primary));
  assert.equal((await latest('secondary')).requestId,retainedB.requestId);
  console.log('PASS closing B tab preserves its retained decoder; selecting the same file as A keeps independent source clocks and pair offsets');
  assert.equal(await page.locator(".primary-slot video,.comparison video").count(), 0);
  await action("zoom",3);await page.getByRole("combobox", { name: "Zoom", exact: true }).selectOption("3");
  const box = await page.locator(".comparison-picture").boundingBox();
  await action("pan B",{x:35,y:-22});await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down(); await page.mouse.move(box.x+box.width/2+35,box.y+box.height/2-22,{steps:4}); await page.mouse.up();
  assertSharedFocus(await imageFocus());
  const before = await imageFocus(), sceneCount = (await records()).scenes.length;await action("wheel zoom B",-120); await page.mouse.move(box.x+box.width*.4,box.y+box.height*.4); await page.mouse.wheel(0,-120);
  await page.waitForFunction(()=>document.querySelector('select[aria-label="Zoom"]').value==='3.25'); assertSharedFocus(await imageFocus());
  await presentedScene(sceneCount);
  measurements.focus={before,after:await imageFocus()};
  console.log("PASS two actual native videos share normalized pan/zoom across unequal fits; final DOM geometry reaches native Present");

  await setOffset(.25); await jump(1); await aligned(1.25);
  await action("next A frame");await page.getByRole("button",{name:"Next frame (→)",exact:true}).click(); await aligned(1.25+1/30);
  await wait(250); const ackCount = r => new Set(r.states.filter(item=>item.slot==='secondary'&&item.ackId>0).map(item=>item.ackId)).size;
  const idleStart=ackCount(await records());
  await wait(400); assert.equal(ackCount(await records()),idleStart,"Paused fractional target must not repeatedly seek its preceding actual PTS.");
  await action("play A"); await page.getByRole("button",{name:"Play",exact:true}).click();
  await page.waitForFunction(()=>window.__comparisonAcceptance.latest.primary?.playing&&window.__comparisonAcceptance.latest.secondary?.playing);
  const start=await page.evaluate(()=>({at:performance.now(),a:window.__comparisonAcceptance.latest.primary.time,b:window.__comparisonAcceptance.latest.secondary.time,
    aRevision:window.__comparisonAcceptance.latest.primary.revision,bRevision:window.__comparisonAcceptance.latest.secondary.revision}));
  await wait(5000);
  const end=await page.evaluate(()=>({at:performance.now(),a:window.__comparisonAcceptance.latest.primary.time,b:window.__comparisonAcceptance.latest.secondary.time}));
  await pause();
  const active=(await records()).states.filter(item=>item.at>=start.at&&item.at<=end.at&&item.ready), seekCount=new Set(active.filter(item=>item.slot==='secondary'&&item.ackId>0).map(item=>item.ackId)).size;
  const largestPresentationGap=slot=>{
    let revision=slot==='primary'?start.aRevision:start.bRevision;
    const frames=active.filter(item=>item.slot===slot&&item.playing).filter(item=>{if(item.revision<=revision)return false;revision=item.revision;return true});
    const times=[start.at,...frames.map(item=>item.at),end.at];
    return Math.max(...times.slice(1).map((time,index)=>time-times[index]));
  };
  const b=await latest('secondary'),a=await latest('primary'); measurements.sync={a:a.time,b:b.time,drift:b.time-a.time-.25,
    wallSeconds:(end.at-start.at)/1000,primaryAdvance:end.a-start.a,secondaryAdvance:end.b-start.b,
    primaryMaxGapMs:largestPresentationGap('primary'),secondaryMaxGapMs:largestPresentationGap('secondary'),seekCount,states:active.length};
  for(const slot of ['primary','secondary']){
    const advance=measurements.sync[slot+'Advance'],gap=measurements.sync[slot+'MaxGapMs'];
    if(Math.abs(advance-measurements.sync.wallSeconds)>.25||gap>250)failures.push(`Native ${slot} cadence stalled: ${JSON.stringify(measurements.sync)}`);
  }
  assert.ok(Math.abs(b.time-a.time-.25)<.12,JSON.stringify(measurements.sync));assert.ok(seekCount<10,`Continuous comparison performed ${seekCount} seeks.`);
  console.log(failures.length?"FAIL native continuous timing (continuing independent mixed-source checks)":"PASS actual24/30fps offset/step alignment, bounded continuous correction and event-driven paused synchronization",measurements.sync);

  if (original) {
    const source=statSync(original), cache=cacheSnapshot(), previous=await records(), focus=await imageFocus();
    const started=performance.now(); await drop(original,"comparison"); const presented=await ready("secondary",basename(original));
    measurements.original={firstFrameMs:performance.now()-started,size:source.size,requestId:presented.requestId};
    assert.ok(measurements.original.firstFrameMs<15000);assert.equal(await page.locator(".primary-slot .native-video-picture").getAttribute("aria-label"),basename(primary));
    const current=await records();assert.equal(current.progress.length,previous.progress.length);assert.deepEqual(cacheSnapshot(),cache);
    assert.equal((await page.locator(".comparison-name").textContent()).trim(),basename(original));assertSharedFocus(await imageFocus());
    assert.ok(Math.abs((await imageFocus()).primary.x-focus.primary.x)<.002);assert.equal(await page.getByRole("textbox",{name:"Go to time",exact:true}).isEnabled(),true);
    await setOffset(.25);await jump(2);await aligned(2.25,.055);const after=statSync(original);assert.equal(after.size,source.size);assert.equal(after.mtimeMs,source.mtimeMs);
    console.log("PASS supplied original ProRes drops into B without conversion, main-source replacement or viewport reset",measurements.original);
  } else console.log("SKIP original ProRes B-drop: set FRAME_NATIVE_SOURCE.");

  await setOffset(0);await jump(0);await drop(image,"comparison");await page.locator(".comparison .sequence-picture").waitFor({state:"attached"});
  await page.waitForFunction(()=>document.querySelector('.comparison .sequence-picture')?.dataset.frameIndex==='0');
  await presentedScene();assert.ok((await latest('primary')).requestId>0);
  assert.equal(await page.locator(".comparison .sequence-picture").evaluate(canvas=>getComputedStyle(canvas).visibility),"hidden");
  const wicBefore=(await records()).scenes.length;await jump(.09);await page.waitForFunction(()=>document.querySelector('.comparison .sequence-picture')?.dataset.frameIndex==='2');await presentedScene(wicBefore);
  console.log("PASS actual video A plus genuine sequence B uses lazy ordinal WIC planes and matching native presentation acknowledgements");

  await page.getByRole("button",{name:"Remove comparison",exact:true}).click();await drop(image);await page.locator(".primary-slot .sequence-picture").waitFor();
  await page.waitForFunction(()=>!document.querySelector('.video-stage.has-native-pictures'));
  assert.equal(await page.locator(".primary-slot .sequence-picture").evaluate(canvas=>getComputedStyle(canvas).visibility),"visible");
  await drop(secondary,"comparison");await ready("secondary",basename(secondary));await chooseNativeComparison(page,'split');
  await jump(.09);await page.waitForFunction(()=>document.querySelector('.primary-slot .sequence-picture')?.dataset.frameIndex==='2');await aligned(2/24,.045);
  await presentedScene();assert.ok((await latest('secondary')).requestId>0);
  assert.equal(await page.locator(".primary-slot .sequence-picture").evaluate(canvas=>getComputedStyle(canvas).visibility),"hidden");
  await page.getByRole("button",{name:"Remove comparison",exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('.video-stage.has-native-pictures'));await wait(200);
  const releasedAt=await page.evaluate(()=>performance.now());await wait(350);
  assert.equal((await records()).states.filter(item=>item.slot==='secondary'&&item.at>releasedAt).length,0,'Closed native follower must stop emitting state.');
  await page.locator('.media-tab.active button[aria-label^="Close "]').click();await ready('primary',basename(secondary));
  console.log("PASS sequence A plus actual video B, standalone canvas restoration and exact native slot release on source/tab transitions");
  assert.deepEqual(errors,[]);writeFileSync(join(output,"events.json"),JSON.stringify(await records(),null,2));writeFileSync(join(output,"measurements.json"),JSON.stringify(measurements,null,2));
  await invoke('set_ui_preferences',{preferences:savedPreferences});savedPreferences=null;await restoreNativeInputs(page,savedInputs);savedInputs=null;
  await page.getByRole("button",{name:"Close",exact:true}).click();for(let i=0;i<100&&child.exitCode===null;i++)await wait(100);assert.notEqual(child.exitCode,null);
  assert.deepEqual(failures,[]);
} catch(error) {
  if(page&&!page.isClosed())writeFileSync(join(output,"failure-events.json"),JSON.stringify(await records().catch(()=>null),null,2));
  throw error;
} finally {if(savedInputs&&page&&!page.isClosed())await restoreNativeInputs(page,savedInputs);if(savedPreferences&&page&&!page.isClosed())await invoke('set_ui_preferences',{preferences:savedPreferences});await browser?.close().catch(()=>{});if(child?.exitCode===null){child.kill();for(let index=0;index<100&&child.exitCode===null;index++)await wait(50)}if(recentBefore)writeFileSync(recentPath,recentBefore);else if(existsSync(recentPath))unlinkSync(recentPath)}
