import assert from "node:assert/strict";
import {observeNativeIpc} from "./native-ipc-recorder.mjs";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import {chooseNativeComparison,resetNativeInputs,restoreNativeInputs,testUiDefaults} from './native-ui-helpers.mjs';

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
  await invoke("plugin:event|emit", { event: "tauri://drag-drop", payload: { paths: [path], position: { x: (box.x + box.width / 2) * ratio, y: (box.y + box.height / 2) * ratio } } });
  if(target==='primary'&&/\.(png|jpe?g)$/i.test(path)){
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
async function setOffset(value) {
  await action("offset", value);
  const details = page.locator(".comparison-alignment");
  if (!await details.evaluate(node => node.open)) await details.locator("summary").click();
  const input = page.getByRole("textbox", { name: "Comparison time offset (seconds)", exact: true });
  if(await input.count()){await input.fill(String(value));await input.press('Enter');await input.blur();}else{await page.getByRole('button',{name:'Enter exact Comparison time offset (seconds)',exact:true}).click({button:'right'});const exact=page.getByRole('textbox',{name:'Comparison time offset (seconds) value',exact:true});await exact.fill(String(value));await exact.press('Enter');}
  await details.locator("summary").click();
}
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
  await drop(secondary,"comparison"); await ready("secondary",basename(secondary));
  await page.evaluate(observeNativeIpc);await page.evaluate(()=>{window.__comparisonAcceptance.controls=[];window.__comparisonAcceptance.sceneRequests=[];window.addEventListener('frame-test-ipc',event=>{if(event.detail.command==='native_control')window.__comparisonAcceptance.controls.push({at:event.detail.at,...event.detail.args.request});if(event.detail.command==='native_scene')window.__comparisonAcceptance.sceneRequests.push(event.detail.args.request);});});
  for(const reverse of [false,true]) for(const offset of [0,.375]) {
    if(await page.getByRole('button',{name:/Reverse playback/}).getAttribute('aria-pressed')==='true'){await page.locator('.primary-slot .preview').focus();await page.keyboard.press('r');await page.waitForFunction(()=>document.querySelector('button[aria-label^="Reverse playback"]')?.getAttribute('aria-pressed')==='false');await pause();}
    await setOffset(offset);await jump(3);await aligned(3+offset,.06);
    const direction=await page.getByRole('button',{name:/Reverse playback/}).getAttribute('aria-pressed');
    if((direction==='true')!==reverse){await page.locator('.primary-slot .preview').focus();await page.keyboard.press('r');await page.waitForFunction(reverse=>document.querySelector('button[aria-label^="Reverse playback"]')?.getAttribute('aria-pressed')===String(reverse),reverse);if(reverse)await page.waitForFunction(()=>window.__comparisonAcceptance.latest.primary?.playing);}
    if(!((await latest('primary'))?.playing))await page.getByRole('button',{name:'Play',exact:true}).click();
    await page.waitForFunction(()=>window.__comparisonAcceptance.latest.primary?.playing);await wait(850);
    const stopAt=await page.evaluate(()=>performance.now());await pause();await wait(850);
    const r=await records(),states=r.states.filter(x=>x.at>=stopAt),controls=r.controls.filter(x=>x.at>=stopAt);
    const firstStopped=states.find(x=>x.slot==='primary'&&!x.playing)?.at??stopAt;
    const sample=slot=>{const points=states.filter(x=>x.slot===slot&&x.at>=firstStopped);return points.filter((v,i)=>!i||Math.abs(v.time-points[i-1].time)>.00001||v.settling!==points[i-1].settling).map(v=>({ms:Math.round(v.at-stopAt),time:v.time,revision:v.revision,playing:v.playing,settling:v.settling,ackId:v.ackId}));};
    const finalA=r.latest.primary,finalB=r.latest.secondary;
    const bStates=states.filter(x=>x.slot==='secondary'),lastChanged=bStates.filter((v,i)=>!i||Math.abs(v.time-bStates[i-1].time)>.00001||v.playing!==bStates[i-1].playing||v.settling!==bStates[i-1].settling).at(-1);
    const result={reverse,offset,stableAfterMs:Math.round((lastChanged?.at??stopAt)-stopAt),drift:finalB.time-finalA.time-offset,primary:sample('primary'),secondary:sample('secondary'),seeks:controls.filter(c=>c.slot==='secondary'&&c.action==='seek')};measurements[reverse+'|'+offset]=result;console.log('PAUSE',JSON.stringify(result));if(!process.env.FRAME_PAUSE_BASELINE){assert.ok(Math.abs(result.drift)<=1/24+.003,JSON.stringify(result));assert.ok(result.seeks.length<=1,'Pause must align once to the final A frame: '+JSON.stringify(result));assert.ok(result.stableAfterMs<300,'Small native clips must stop and hold within 300ms: '+JSON.stringify(result));const aSettled=states.find(x=>x.slot==='primary'&&!x.playing&&!x.settling);assert.ok(aSettled);assert.equal(bStates.some(x=>x.at>aSettled.at&&x.playing),false,'B must never resume after the final primary stop picture.');const count=r.controls.length;await wait(300);assert.equal((await records()).controls.length,count,'Paused clocks cannot keep correcting.');}
  }
  // Inspect the actual single-view native clip in both source aspect ratios.
  // GPU byte/margin color checks live in the compositor acceptance test; a DOM
  // screenshot alone cannot capture this app's separate D3D child surface.
  await page.getByRole('button',{name:'Comparison',exact:true}).click();await page.locator('.comparison').waitFor({state:'detached'});
  await page.getByRole('combobox',{name:'Zoom',exact:true}).selectOption('1');
  measurements.singleViews=[];
  for(const name of [basename(primary),basename(secondary)]) {
    await page.getByRole('tab',{name,exact:true}).click();await ready('primary',name);
    for(const [effects,opacity] of [[true,1],[false,.65]]) {
      await invoke('patch_ui_preferences',{patch:{visualEffects:effects,windowOpacity:opacity}});
      await page.waitForFunction(()=>{const r=window.__comparisonAcceptance,scene=r.sceneRequests?.at(-1),clip=scene?.planes.find(p=>p.slot==='primary')?.clipRect,view=document.querySelector('.primary-slot .preview')?.getBoundingClientRect();return scene?.mode==='single'&&scene.planes.length===1&&clip&&view&&Math.abs(clip.width-view.width)<.1&&Math.abs(clip.x-view.x)<.1});
      const geometry=await page.evaluate(()=>{const scene=window.__comparisonAcceptance.sceneRequests.at(-1),plane=scene.planes[0],clip=plane.clipRect,image=plane.imageRect;return {sceneId:scene.sceneId,mode:scene.mode,clip,image,margins:{left:image.x-clip.x,right:clip.x+clip.width-image.x-image.width,top:image.y-clip.y,bottom:clip.y+clip.height-image.y-image.height},glass:scene.glass?.regions??[]};});
      assert.ok(Math.abs(geometry.margins.left-geometry.margins.right)<1,JSON.stringify(geometry));assert.ok(Math.abs(geometry.margins.top-geometry.margins.bottom)<1,JSON.stringify(geometry));measurements.singleViews.push({source:name,effects,opacity,...geometry});
    }
  }
  console.log('PASS actual native single-view and retained comparison-Off clips cover both symmetric margins, with effects on/off and whole-window opacity');
  writeFileSync(join(output,'events.json'),JSON.stringify(await records(),null,2));writeFileSync(join(output,'pause-measurements.json'),JSON.stringify(measurements,null,2));console.log('MEASUREMENTS',output);
}catch(error){if(page&&!page.isClosed())writeFileSync(join(output,'failure-events.json'),JSON.stringify(await records().catch(()=>null),null,2));throw error;
} finally {if(savedInputs&&page&&!page.isClosed())await restoreNativeInputs(page,savedInputs);if(savedPreferences&&page&&!page.isClosed())await invoke('set_ui_preferences',{preferences:savedPreferences});await browser?.close().catch(()=>{});if(child?.exitCode===null){child.kill();for(let index=0;index<100&&child.exitCode===null;index++)await wait(50)}if(recentBefore)writeFileSync(recentPath,recentBefore);else if(existsSync(recentPath))unlinkSync(recentPath)}
