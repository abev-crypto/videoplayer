import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url)), output = join(root, "output/playwright/source-view-browser");
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "index.html"), `<!doctype html><html><body><div id="root"></div><script type="module">
import React from'react';import{createRoot}from'react-dom/client';
import{usePlayer}from'/src/hooks/usePlayer.ts';import{useTabs}from'/src/hooks/useTabs.ts';import{useSourceView}from'/src/hooks/useSourceView.ts';
import{ScopedInteractionProvider,useScopedInteraction}from'/src/hooks/useDragTransaction.tsx';import{useSequenceSessions}from'/src/hooks/useSequenceSessions.ts';
import{desktop}from'/src/infrastructure/desktop.ts';import{nativePlayback}from'/src/infrastructure/nativePlayback.ts';
const h=React.createElement,clone=value=>JSON.parse(JSON.stringify(value)),normal={zoom:1,focus:{x:.5,y:.5},flipX:false};let serial=0;
window.calls={reads:[],saves:[],releases:[],cancelled:0};window.registry={};window.held={};window.slow=new Set();window.views=JSON.parse(localStorage.getItem('views')??'{}');window.nativeListeners=new Set();window.currentNative=null;
const review=()=>({version:1,markers:[],annotations:[],loop:{start:null,end:null,enabled:false,mode:'all'}});
const media=path=>({id:'source-'+(++serial),path,playbackPath:path,name:path,srcUrl:'asset://'+path,size:1,duration:10,width:160,height:90,fps:30,codec:'h264',hasAudio:false,canProbe:true,converted:false});
Object.assign(desktop,{inspectSequence:async()=>null,openPath:async path=>{const source=media(path);window.registry[source.id]=source;return{media:source,review:review(),position:0}},getPosition:async()=>0,savePosition:async()=>{},saveReview:async()=>{},onProgress:()=>()=>{},cancelOperation:async()=>{},listSiblingVideos:async()=>[],getRecentFiles:async()=>[],rememberRecent:async()=>[],clearRecentFiles:async()=>{},
releaseMedia:async id=>{window.calls.releases.push(id);delete window.registry[id]},getSourceView:async id=>{const source=window.registry[id];if(!source)throw Error('Released source used for view read');const key=source.path.toLowerCase(),snapshot={key,view:clone(window.views[key]??normal)};window.calls.reads.push({id,key});if(window.slow.has(key))await new Promise(resolve=>window.held[key]=resolve);return snapshot},
saveSourceView:async(key,view)=>{window.calls.saves.push({key,view:clone(view)});if(window.failNextSave){window.failNextSave=false;throw Error('Temporary view save failure.')}window.views[key]=clone(view);localStorage.setItem('views',JSON.stringify(window.views))}});
const emit=state=>{window.currentNative=state;for(const listener of window.nativeListeners)listener(state)};
Object.assign(nativePlayback,{capabilities:async()=>({available:true}),subscribe:async listener=>{window.nativeListeners.add(listener);return()=>window.nativeListeners.delete(listener)},load:async request=>setTimeout(()=>emit({...request,duration:10,fps:30,playing:false,buffering:false,ended:false,ready:true,revision:1}),0),control:async request=>{const previous=window.currentNative;if(!previous||previous.requestId!==request.requestId)return;const next={...previous};if(request.action==='seek')next.time=request.value;if(request.action==='pause')next.playing=!request.enabled;if(request.action==='seek'||request.action==='step'){next.revision++;next.ackId=request.commandId;}setTimeout(()=>emit(next),0)},release:async()=>{}});
function Harness(){const scope=useScopedInteraction(),p=usePlayer(),view=useSourceView(p.media,p.report,scope.cancelDrag),tabs=useTabs(p,view.beforeSourceChange);useSequenceSessions([p.media,...tabs.tabs.map(tab=>tab.media)],p.report);
window.fixture={p,view,tabs,gesture(){const origin=view.value,restore=view.setFocus;scope.registerDrag(()=>{window.calls.cancelled++;restore(origin.focus)});view.setFocus({x:.9,y:.9})}};
return h('output',null,JSON.stringify({source:p.media?.path,view:view.value,error:p.error}));}
createRoot(document.getElementById('root')).render(h(ScopedInteractionProvider,null,h(Harness)));
</script></body></html>`);

let server, browser;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  server = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "5272", "--strictPort"], { cwd: root, windowsHide: true, stdio: "ignore" });
  const url = "http://127.0.0.1:5272/output/playwright/source-view-browser/index.html";
  for (let attempt = 0; attempt < 100; attempt++) { try { if ((await fetch(url)).ok) break; } catch {} await wait(100); }
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage(), errors = []; page.on("pageerror", error => errors.push(error.message)); page.setDefaultTimeout(10000);
  await page.goto(url); await page.waitForFunction(() => window.fixture);
  const open = async path => { await page.evaluate(path => window.fixture.tabs.openPath(path), path); await page.waitForFunction(path => window.fixture.p.ready && window.fixture.p.media?.path === path, path); };
  const view = () => page.evaluate(() => window.fixture.view.value);
  const expectedA = { zoom: 2.5, focus: { x: .23, y: .71 }, flipX: true }, normal = { zoom: 1, focus: { x: .5, y: .5 }, flipX: false };
  await open("A.mov");
  await page.evaluate(value => { window.fixture.view.setZoom(value.zoom); window.fixture.view.setFocus(value.focus); window.fixture.view.setFlipX(previous => !previous); }, expectedA);
  await page.waitForFunction(() => window.calls.saves.length === 1); assert.deepEqual(await view(), expectedA);
  await open("B.mov"); assert.deepEqual(await view(), normal);
  await page.evaluate(() => window.fixture.view.update({ zoom: 1.75, focus: { x: .6, y: .4 } }));
  await page.evaluate(() => window.fixture.tabs.select(window.fixture.tabs.tabs.find(tab => tab.name === "A.mov").id));
  await page.waitForFunction(() => window.fixture.p.ready && window.fixture.p.media?.path === "A.mov"); assert.deepEqual(await view(), expectedA);
  console.log("PASS source views debounce together and restore independent Zoom/XY/Flip across actual tab switching");

  await page.evaluate(() => window.fixture.gesture()); await page.waitForFunction(() => window.fixture.view.focus.x === .9);
  await page.evaluate(() => window.fixture.tabs.select(window.fixture.tabs.tabs.find(tab => tab.name === "B.mov").id));
  await page.waitForFunction(() => window.fixture.p.ready && window.fixture.p.media?.path === "B.mov");
  assert.equal(await page.evaluate(() => window.calls.cancelled), 1); assert.deepEqual(await view(), { zoom: 1.75, focus: { x: .6, y: .4 }, flipX: false });
  await page.evaluate(() => window.fixture.tabs.select(window.fixture.tabs.tabs.find(tab => tab.name === "A.mov").id));
  await page.waitForFunction(() => window.fixture.p.media?.path === "A.mov" && window.fixture.p.ready); assert.deepEqual(await view(), expectedA);
  console.log("PASS source transition cancels the old view gesture before activation, without moving the next video's view");

  const closedId = await page.evaluate(() => window.fixture.p.media.id);
  await page.evaluate(() => window.fixture.tabs.close(window.fixture.p.media.id)); await page.waitForFunction(id => window.calls.releases.includes(id), closedId);
  await page.evaluate(() => window.fixture.tabs.restoreClosed()); await page.waitForFunction(id => window.fixture.p.media?.path === "A.mov" && window.fixture.p.media.id !== id && window.fixture.view.zoom === 2.5, closedId);
  assert.deepEqual(await view(), expectedA); assert.equal(await page.evaluate(id => Boolean(window.registry[id]), closedId), false);
  await page.evaluate(() => window.fixture.tabs.close(window.fixture.p.media.id)); await open("A.mov"); await page.waitForFunction(() => window.fixture.view.zoom === 2.5); assert.deepEqual(await view(), expectedA);
  await page.reload(); await page.waitForFunction(() => window.fixture); await open("A.mov"); await page.waitForFunction(() => window.fixture.view.zoom === 2.5); assert.deepEqual(await view(), expectedA);
  console.log("PASS closed-tab restore, recent-style reopen and a fresh workspace restore by fingerprint after decoder IDs are released");

  await open("B.mov"); await open("A.mov");
  await page.evaluate(() => { window.failNextSave = true; window.fixture.view.setZoom(3); });
  const failed = await page.evaluate(() => window.fixture.tabs.select(window.fixture.tabs.tabs.find(tab => tab.name === "B.mov").id));
  assert.equal(failed, false); assert.equal(await page.evaluate(() => window.fixture.p.media.path), "A.mov"); assert.match(await page.evaluate(() => window.fixture.p.error), /Temporary view save failure/);
  await page.evaluate(() => window.fixture.view.flush());
  await page.evaluate(() => window.fixture.tabs.select(window.fixture.tabs.tabs.find(tab => tab.name === "B.mov").id)); await page.waitForFunction(() => window.fixture.p.media?.path === "B.mov" && window.fixture.p.ready);
  assert.equal(await page.evaluate(() => window.views['a.mov'].zoom), 3);
  console.log("PASS failed transition persistence retains the active source and a retry flush saves the view before switching");

  await page.evaluate(() => { window.views['slow.mov'] = { zoom: 2.25, focus: { x: .3, y: .7 }, flipX: false }; window.slow.add('slow.mov'); });
  await open("slow.mov"); await page.waitForFunction(() => window.held['slow.mov']);
  await page.evaluate(() => { window.fixture.view.setFlipX(true); window.held['slow.mov'](); });
  await page.waitForFunction(() => window.fixture.view.zoom === 2.25); assert.deepEqual(await view(), { zoom: 2.25, focus: { x: .3, y: .7 }, flipX: true });
  await page.evaluate(() => window.fixture.view.flush());
  await page.evaluate(() => { window.views['late.mov'] = { zoom: 4, focus: { x: .1, y: .1 }, flipX: true }; window.slow.add('late.mov'); });
  await open("late.mov"); await page.waitForFunction(() => window.held['late.mov']);
  await page.evaluate(() => window.fixture.tabs.select(window.fixture.tabs.tabs.find(tab => tab.name === "B.mov").id)); await page.waitForFunction(() => window.fixture.p.media?.path === "B.mov" && window.fixture.p.ready);
  const beforeLate = await view(); await page.evaluate(() => window.held['late.mov']()); await wait(50); assert.deepEqual(await view(), beforeLate);
  assert.deepEqual(errors, []);
  console.log("PASS delayed restore merges only locally edited fields, and an old source's late response cannot replace the current view");
} finally { await browser?.close(); server?.kill(); }
