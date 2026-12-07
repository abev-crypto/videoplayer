import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

// Two actual hook instances share one controlled canonical native boundary.
// Commit, acknowledgement and publication are independent to model window races.
const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output/playwright/preferences-browser");
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "index.html"), `<!doctype html><html><body><div id="root"></div><script type="module">
import React,{useState}from'react';import{createRoot}from'react-dom/client';
import{useUiPreferences}from'/src/hooks/useUiPreferences.ts';import{desktop}from'/src/infrastructure/desktop.ts';
import{defaultUiPreferences}from'/src/domain/chromePreferences.ts';import{applyUiPatch}from'/src/domain/uiPreferences.ts';
const h=React.createElement,clone=value=>JSON.parse(JSON.stringify(value)),listeners=new Set();
const server=window.server={state:clone(defaultUiPreferences),persisted:clone(defaultUiPreferences),revision:0,requests:[],reports:[],snapshots:[],reads:0,
  snapshot(){return clone({revision:this.revision,preferences:this.state})},
  publish(snapshot=this.snapshot()){for(const listener of listeners)listener(clone(snapshot))},
  external(patch){this.state=applyUiPatch(this.state,patch);this.persisted=clone(this.state);this.revision++;const snapshot=this.snapshot();this.snapshots.push(snapshot);this.publish(snapshot);return snapshot},
  commit(index,{publish=true,ack=true}={}){const request=this.requests[index];if(!request||request.committed)throw Error('Invalid commit '+index);request.committed=true;this.state=applyUiPatch(this.state,request.patch);this.persisted=clone(this.state);this.revision++;const snapshot=this.snapshot();request.snapshot=snapshot;this.snapshots.push(snapshot);if(publish)this.publish(snapshot);if(ack)request.resolve(snapshot);return snapshot},
  acknowledge(index){const request=this.requests[index];request.resolve(clone(request.snapshot))},
  reject(index){this.requests[index].reject(Error('Temporary preferences write failure.'))},
  listenerCount:()=>listeners.size};
Object.assign(desktop,{onUiPreferences:async callback=>{listeners.add(callback);return()=>listeners.delete(callback)},getUiPreferencesSnapshot:async()=>{server.reads++;return server.snapshot()},patchUiPreferences:patch=>new Promise((resolve,reject)=>server.requests.push({patch:clone(patch),resolve,reject})),getUiPreferences:async()=>{throw Error('Unexpected legacy read')},setUiPreferences:async()=>{throw Error('Unexpected legacy write')}});
const report=error=>server.reports.push(String(error));
function View({name}){const prefs=useUiPreferences(report);window[name]=prefs;return h('output',{id:name},JSON.stringify(prefs.value))}
function Harness(){const[settings,setSettings]=useState(true);window.setSettings=setSettings;return h('div',null,h(View,{name:'main'}),settings&&h(View,{name:'settings'}))}
createRoot(document.getElementById('root')).render(h(Harness));
</script></body></html>`);

let serverProcess, browser;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  serverProcess = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "5271", "--strictPort"], { cwd: root, windowsHide: true, stdio: "ignore" });
  const url = "http://127.0.0.1:5271/output/playwright/preferences-browser/index.html";
  for (let attempt = 0; attempt < 100; attempt++) { try { if ((await fetch(url)).ok) break; } catch {} await wait(100); }
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage(), errors = [];
  page.setDefaultTimeout(10000); page.on("pageerror", error => errors.push(error.message));
  await page.goto(url); await page.waitForFunction(() => window.main && window.settings && window.server.reads === 2);
  const views = () => page.evaluate(() => ({ main: window.main.value, settings: window.settings.value, canonical: window.server.state, persisted: window.server.persisted }));
  const settled = async () => {
    await page.evaluate(() => Promise.all([window.main.flush(), window.settings.flush()]));
    await page.waitForFunction(() => JSON.stringify(window.main.value) === JSON.stringify(window.settings.value) && JSON.stringify(window.main.value) === JSON.stringify(window.server.state));
    const value = await views(); assert.deepEqual(value.main, value.canonical); assert.deepEqual(value.persisted, value.canonical); return value.canonical;
  };

  assert.deepEqual(await page.evaluate(() => [window.main.value.barsVisibility, window.main.value.simpleBarsVisibility, window.main.value.fullscreenBarsVisibility]), ["always", "hover", "hover"]);
  await page.evaluate(() => { window.main.update({ accent: "#69baff" }); window.settings.update({ windowOpacity: .55, simpleBarsVisibility: "always" }); });
  await page.waitForFunction(() => window.server.requests.length === 2);
  await page.evaluate(() => {
    window.server.commit(0, { publish: false, ack: false }); window.server.commit(1, { publish: false, ack: false });
    window.server.publish(window.server.snapshots[1]); window.server.publish(window.server.snapshots[0]);
    window.server.acknowledge(1); window.server.acknowledge(0);
  });
  let value = await settled(); assert.equal(value.accent, "#69baff"); assert.equal(value.windowOpacity, .55); assert.equal(value.simpleBarsVisibility, "always"); assert.equal(value.barsVisibility, "always");
  console.log("PASS simultaneous edits from main and Settings preserve both fields despite reversed events and acknowledgements");

  await page.evaluate(() => { window.main.setHudPosition("annotations", { x: .15, y: .25 }); window.settings.setHudPosition("comparison", { x: .8, y: .6 }); });
  await page.waitForFunction(() => window.server.requests.length === 4);
  await page.evaluate(() => { window.server.commit(3, { ack: false }); window.server.commit(2); window.server.acknowledge(3); });
  value = await settled(); assert.deepEqual(value.hudPositions, { comparison: { x: .8, y: .6 }, annotations: { x: .15, y: .25 } });
  console.log("PASS independent HUD IDs merge across windows without overwriting an existing position");

  await page.evaluate(() => { window.main.update({ accent: "#ffc56e" }); });
  await page.waitForFunction(() => window.server.requests.length === 5);
  await page.evaluate(() => { window.server.external({ barsVisibility: "hover", fullscreenBarsVisibility: "always" }); window.server.publish(window.server.snapshots[0]); });
  await page.waitForFunction(() => window.main.value.barsVisibility === "hover" && window.settings.value.barsVisibility === "hover");
  assert.equal(await page.evaluate(() => window.main.value.accent), "#ffc56e", "local pending edit overlays a newer external snapshot");
  assert.equal(await page.evaluate(() => window.settings.value.accent), "#69baff", "uncommitted local edit does not leak to another window");
  await page.evaluate(() => window.server.commit(4)); value = await settled(); assert.equal(value.accent, "#ffc56e"); assert.equal(value.fullscreenBarsVisibility, "always");
  console.log("PASS newer external fields survive a pending local edit, and stale publications cannot roll state back");

  await page.evaluate(() => window.main.update({ timeDisplay: "frames", snapStep: "tenth" }));
  await page.waitForFunction(() => window.server.requests.length === 6);
  await page.evaluate(() => window.server.reject(5)); await page.waitForFunction(() => window.server.reports.length === 1);
  assert.equal(await page.evaluate(() => window.main.value.timeDisplay), "frames"); assert.equal(await page.evaluate(() => window.server.state.timeDisplay), "timecode");
  const flushing = page.evaluate(() => window.main.flush());
  await page.waitForFunction(() => window.server.requests.length === 7);
  await page.evaluate(() => window.server.commit(6)); await flushing; value = await settled(); assert.equal(value.timeDisplay, "frames"); assert.equal(value.snapStep, "tenth");
  console.log("PASS transient save failure preserves the pending patch and flush retries it durably");

  await page.evaluate(() => { window.settings.update({ visualEffects: false }); window.closingSettings = window.settings; window.setSettings(false); });
  await page.waitForFunction(() => window.server.requests.length === 8 && window.server.listenerCount() === 1);
  await page.evaluate(() => window.server.commit(7)); await page.evaluate(() => window.closingSettings.flush());
  await page.waitForFunction(() => window.main.value.visualEffects === false);
  await page.evaluate(() => window.setSettings(true)); await page.waitForFunction(() => window.server.reads === 3 && window.server.listenerCount() === 2 && window.settings.value.visualEffects === false);
  value = await settled(); assert.equal(value.visualEffects, false); assert.equal(value.windowOpacity, .55); assert.equal(value.timeDisplay, "frames");
  await page.evaluate(() => window.setSettings(false)); await page.waitForFunction(() => window.server.listenerCount() === 1);
  await page.evaluate(() => window.setSettings(true)); await page.waitForFunction(() => window.server.reads === 4 && window.server.listenerCount() === 2);
  await settled(); assert.deepEqual(errors, []); assert.equal(await page.evaluate(() => window.server.reports.length), 1);
  console.log("PASS Settings close during save finishes safely, reopening reads canonical state, and listeners do not leak");
} finally { await browser?.close(); serverProcess?.kill(); }
