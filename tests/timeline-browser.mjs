import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url)), folder = join(root, "output/playwright/timeline-browser");
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, "index.html"), `<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body style="background:#0b1014"><div id="harness"></div><script type="module">
import React,{useState}from'react';import{createRoot}from'react-dom/client';import{Timeline}from'/src/components/Timeline.tsx';import{emptyReview}from'/src/domain/review.ts';import{desktop}from'/src/infrastructure/desktop.ts';
const h=React.createElement;window.calls={seek:[],io:[],wave:[],thumb:[]};window.resolveWave=null;
Object.assign(desktop,{waveform:id=>{window.calls.wave.push(id);return new Promise(resolve=>window.resolveWave=resolve)},thumbnail:async(id,time)=>{window.calls.thumb.push({id,time});return 'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="gray"/></svg>')},cancelOperation:async()=>{}});
function Harness(){const[time,setTime]=useState(5),[audio,setAudio]=useState(true),[review,setReview]=useState({...emptyReview(),loop:{start:null,end:null,enabled:true,mode:'all'},markers:[{id:'m',time:30,text:'Marker30',color:'amber',resolved:false}],annotations:[{id:'a',time:25,duration:10,text:'Check edge',color:'#f2abff',x:.5,y:.5,fontSize:.035},{id:'p',kind:'pen',points:[{x:0,y:0},{x:1,y:1}],strokeWidth:.003,time:60,duration:2,text:'',color:'#ffffff',x:0,y:0,fontSize:.035}]});
const [direction,setDirection]=useState(null),[autoScroll,setAutoScroll]=useState('page');
const p={media:{id:audio?'A':'B',duration:100,fps:30,hasAudio:audio},ready:true,busy:'Probing another source',time,playing:direction!==null,direction,review,seek:v=>{window.calls.seek.push(v);setTime(v)},seekSeconds(){},beginScrub:()=>false,annotationJumpTime:note=>note.time,canNavigateTo:()=>true,moveMarker(){},deleteMarker(){},setIORange:(start,end)=>{window.calls.io.push({start,end});setReview(r=>({...r,loop:{...r.loop,start,end}}))},toggleIORange:()=>setReview(r=>({...r,loop:{...r.loop,start:null,end:null,mode:'all'}}))};window.fixture={p,setAudio,setReview,setAutoScroll,setDirection,setTime};return h('div',{style:{position:'absolute',top:300,left:50,width:900}},h(Timeline,{player:p,autoScroll}));}
createRoot(document.getElementById('harness')).render(h(Harness));</script></body></html>`);
let server, browser;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  server = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "5186", "--strictPort"], { cwd: root, windowsHide: true, stdio: "ignore" });
  for (let n = 0; n < 80; n++) { try { if ((await fetch("http://127.0.0.1:5186/")).ok) break; } catch {} await wait(100); }
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1100, height: 650 } }), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("http://127.0.0.1:5186/output/playwright/timeline-browser/index.html");
  const main = page.getByLabel("Timeline", { exact: true }), lower = page.getByRole("group", { name: "In/Out interval", exact: true });
  await main.waitFor(); const box = await main.boundingBox(), slider = await lower.boundingBox();
  const drag = async (name, fraction) => { const handle = await page.getByRole("slider", { name, exact: true }).boundingBox(); await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down(); await page.mouse.move(slider.x + slider.width * fraction, slider.y + slider.height / 2, { steps: 8 }); await page.mouse.up(); };
  await drag("In point", .2); await drag("Out point", .4);
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('.timeline-strip').dataset.viewStart) - 20) < .01 && Math.abs(Number(document.querySelector('.timeline-strip').dataset.viewEnd) - 40) < .01);
  const state = await page.evaluate(() => ({ time: window.fixture.p.time, loop: window.fixture.p.review.loop, seeks: window.calls.seek.length, edits: window.calls.io.length, progress: document.querySelector('.seek-progress').style.width, value: document.querySelector('.seek-input').value }));
  assert.equal(state.time, 5); assert.equal(state.seeks, 0); assert.equal(state.edits, 2); assert.equal(state.loop.enabled, true); assert.equal(state.loop.mode, "all"); assert.equal(state.progress, "0%"); assert.equal(Number(state.value), 20);
  assert.equal(await page.locator('[data-marker-id="m"]').evaluate(el => el.style.left), "50%");
  assert.equal(await page.locator('[data-annotation-id="a"]').evaluate(el => el.style.left), "25%");
  assert.equal(await page.locator('[data-annotation-id="a"]').evaluate(el => el.style.width), "50%");
  assert.equal(await page.locator('[data-marker-id="__in"],[data-marker-id="__out"]').count(), 0);
  console.log("PASS lower whole-source IO drag remaps the main strip without seek/play/loop changes and commits once per drag");

  await page.mouse.move(box.x + box.width * .6, box.y + 9); await page.mouse.move(5, 5); await wait(200);
  assert.equal(await page.evaluate(() => window.calls.wave.length), 0, "Crossing the strip briefly must not start audio analysis.");
  await page.mouse.move(box.x + box.width * .6, box.y + 9); await page.waitForFunction(() => window.calls.wave.length === 1);
  await page.mouse.move(5, 5); await page.evaluate(() => window.resolveWave({ duration: 100, peaks: [.1,.4,.2,.8,.3,1,.2,.5] }));
  await page.mouse.move(box.x + box.width * .6, box.y + 9);
  await page.getByRole("img", { name: "Audio waveform", exact: true }).waitFor();
  assert.equal(await page.locator('.audio-waveform svg').getAttribute('viewBox'), '200 0 200 20');
  assert.match(await page.locator('.audio-waveform path').last().getAttribute('d'), /Q/);
  assert.equal(await page.locator('.audio-waveform .waveform-fill').count(), 1);
  await page.waitForFunction(() => window.calls.thumb.some(value => Math.abs(value.time - 32) < .05));
  await page.waitForFunction(() => document.querySelector('.seek-preview img')?.naturalWidth > 0);
  await page.screenshot({ path: join(folder, 'hover-waveform.png') });
  await page.mouse.move(5, 5); assert.equal(await page.locator('.audio-waveform').isVisible(), false);
  await page.mouse.move(box.x + box.width * .6, box.y + 9); assert.equal(await page.evaluate(() => window.calls.wave.length), 1);
  assert.equal((await page.locator('.timeline').boundingBox()).height, 32);
  console.log("PASS hover-only smooth waveform retains its request/cache while hidden, shares IO coordinates and adds no waveform row");

  await page.getByRole("button", { name: "Annotation Check edge", exact: true }).click();
  assert.equal(await page.evaluate(() => window.calls.seek.at(-1)), 25);
  await page.mouse.move(box.x + box.width * .5, box.y + 9); await page.keyboard.down('Alt'); await page.mouse.wheel(0, -120); await page.keyboard.up('Alt');
  await page.waitForFunction(() => Number(document.querySelector('.timeline-strip').dataset.viewEnd) - Number(document.querySelector('.timeline-strip').dataset.viewStart) < 11);
  const zoom = await main.evaluate(el => ({ start: Number(el.dataset.viewStart), end: Number(el.dataset.viewEnd) })); assert.ok(zoom.start >= 20 && zoom.end <= 40);
  await main.dblclick({ position: { x: box.width * .65, y: 8 } });
  await page.waitForFunction(() => document.querySelector('.timeline-strip').dataset.viewStart === '20' && document.querySelector('.timeline-strip').dataset.viewEnd === '40');
  const beforeReset = await page.evaluate(() => window.calls.seek.length);
  await page.evaluate(() => window.fixture.setReview(r => ({ ...r, loop: { ...r.loop, mode: 'range' } })));
  await lower.dblclick({ position: { x: slider.width * .7, y: 5 } });
  await page.waitForFunction(() => document.querySelector('.timeline-strip').dataset.viewStart === '0' && document.querySelector('.timeline-strip').dataset.viewEnd === '100');
  const reset = await page.evaluate(() => ({ loop: window.fixture.p.review.loop, seeks: window.calls.seek.length }));
  assert.equal(reset.loop.start, null); assert.equal(reset.loop.end, null); assert.equal(reset.loop.mode, 'all'); assert.equal(reset.loop.enabled, true); assert.equal(reset.seeks, beforeReset);
  await page.getByRole('button', { name: 'Annotation Pen annotation', exact: true }).waitFor();
  console.log("PASS annotation duration/tick jumps and local zoom share source coordinates; only lower double-click clears IO and preserves whole-loop enablement");

  await page.evaluate(() => window.fixture.p.setIORange(20, 40));
  await page.waitForFunction(() => document.querySelector('.timeline-strip').dataset.viewStart === '20' && document.querySelector('.timeline-strip').dataset.viewEnd === '40');
  await drag('In point', .9);
  const interval = await page.evaluate(() => window.fixture.p.review.loop.end - window.fixture.p.review.loop.start);
  assert.ok(Math.abs(interval - 1 / 30) < 1e-8);
  await drag('In point', .1);
  assert.ok(Math.abs(await page.evaluate(() => window.fixture.p.review.loop.start) - 10) < .01, 'Overlapping handles must still allow expanding either endpoint.');
  await page.evaluate(() => window.fixture.setAudio(false)); await page.mouse.move(box.x + box.width * .5, box.y + 9);
  await wait(80); assert.equal(await page.evaluate(() => window.calls.wave.length), 1); assert.equal(await page.locator('.audio-waveform').count(), 0);
  await page.screenshot({ path: join(folder, 'timeline.png') });
  console.log("PASS IO crossing clamps at one frame and audio-less media never requests a waveform");

  await page.mouse.move(5, 5);
  const waitForRange = (start, end) => page.waitForFunction(([start, end]) => {
    const strip = document.querySelector('.timeline-strip');
    return Number(strip.dataset.viewStart) === start && Number(strip.dataset.viewEnd) === end;
  }, [start, end]);
  await page.evaluate(() => { window.fixture.p.setIORange(20, 60); window.fixture.setTime(20); });
  await waitForRange(20, 60);
  await page.getByRole('button', { name: /Zoom time axis in/ }).click();
  await waitForRange(20, 40);
  await page.evaluate(() => { window.fixture.setDirection('forward'); window.fixture.setTime(40); });
  await waitForRange(40, 60);
  await page.evaluate(() => window.fixture.setDirection('reverse'));
  await waitForRange(20, 40);
  await page.evaluate(() => { window.fixture.setAutoScroll('follow'); window.fixture.setTime(35); });
  await waitForRange(25, 45);
  await page.evaluate(() => window.fixture.setTime(34));
  await waitForRange(24, 44);
  assert.equal(await main.locator('.seek-playhead').evaluate(el => el.style.left), '50%');
  assert.deepEqual(errors, []);
  console.log('PASS zoomed timeline pages by its full width and follows the playhead when selected');
} finally { await browser?.close(); server?.kill(); }


