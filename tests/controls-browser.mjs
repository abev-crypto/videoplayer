import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

// Real browser component acceptance. Never launches FRAME or opens user files.
const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output/playwright/controls-browser");
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "index.html"), `<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body><div id="harness"></div><script type="module">
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import{GridControl}from'/src/components/GridControl.tsx';import{VideoGrid}from'/src/components/VideoGrid.tsx';
import{VolumeControl}from'/src/components/VolumeControl.tsx';import{WheelSelect}from'/src/components/WheelSelect.tsx';
import{useChromeContextMenu}from'/src/hooks/useChromeContextMenu.ts';
const h=React.createElement;window.counts={resets:0,parentMiddle:0,marker:0,video:0};
function Harness(){const[enabled,setEnabled]=useState(true),[divisions,setDivisions]=useState(3),[color,setColor]=useState('#ffffff'),[volume,setVolume]=useState(1),[muted,setMuted]=useState(false),[zoom,setZoom]=useState(2),[speed,setSpeed]=useState(2),[skip,setSkip]=useState(15),[quality,setQuality]=useState(720);const context=useChromeContextMenu();
const select=(name,value,change,reset,label,values)=>h(WheelSelect,{'aria-label':name,value,onValueChange:change,onReset:reset?()=>{window.counts.resets++;reset()}:undefined,resetLabel:label},values.map(v=>h('option',{key:v,value:v},String(v))));
return h('div',{className:'app',onContextMenu:context,style:{display:'block',padding:12}},
h('div',{className:'controlbar',onPointerDown:e=>{if(e.button===1)window.counts.parentMiddle++}},
h(GridControl,{enabled,divisions,color,onEnabledChange:setEnabled,onDivisionsChange:setDivisions,onColorChange:setColor}),
select('Zoom',zoom,setZoom,()=>setZoom(1),'Fit',[1,1.25,2,2.25,4]),select('Playback speed',speed,setSpeed,()=>setSpeed(1),'1×',[.5,1,2,4]),select('Skip seconds',skip,setSkip,()=>setSkip(5),'5 seconds',[1,5,15,60]),select('Playback quality',quality,setQuality,()=>setQuality(0),'Original',[0,1080,720,480]),
select('Unconfigured setting',1,()=>{},null,null,[1,2]),h(VolumeControl,{volume,muted,onVolumeChange:setVolume,onMutedChange:setMuted})),
h('div',{style:{position:'relative',width:320,height:180,background:'#000',marginTop:40}},enabled&&h(VideoGrid,{divisions,color})),
h('button',{'data-testid':'chrome'},'Chrome'),h('input',{'aria-label':'Text editor',defaultValue:'editable'}),h('textarea',{'aria-label':'Notes',defaultValue:'notes'}),h('div',{contentEditable:true,suppressContentEditableWarning:true,'aria-label':'Rich editor'},h('span',null,'rich text')),
h('button',{'data-testid':'marker',onContextMenu:e=>{e.preventDefault();window.counts.marker++}},'Marker'),h('div',{'data-testid':'video',onContextMenu:e=>{e.preventDefault();e.stopPropagation();window.counts.video++}},'Video'),h('div',{'data-testid':'timeline',onPointerDown:e=>{if(e.button===1)window.counts.parentMiddle++}},'Timeline'))}
createRoot(document.getElementById('harness')).render(h(Harness));
</script></body></html>`);
let server, browser;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  server = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "5183", "--strictPort"], { cwd: root, windowsHide: true, stdio: "ignore" });
  const url = "http://127.0.0.1:5183/output/playwright/controls-browser/index.html";
  for (let attempt = 0; attempt < 100; attempt++) { try { if ((await fetch(url)).ok) break; } catch {} await wait(100); }
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.goto(url); await page.getByRole("button", { name: "Toggle grid", exact: true }).waitFor();
  await page.getByRole("button", { name: "Toggle grid", exact: true }).click({ button: "right" });
  const picker = page.getByLabel("Grid line color", { exact: true });
  await picker.evaluate(input => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "#e6753a"); input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); });
  await page.waitForFunction(() => document.querySelector(".video-grid g")?.getAttribute("stroke") === "#e6753a");
  assert.equal(await page.locator(".video-grid g").count(), 2);
  await page.getByRole("button", { name: "Toggle grid", exact: true }).press("Escape");
  await page.getByRole("button", { name: "Toggle grid", exact: true }).click(); assert.equal(await page.locator(".video-grid").count(), 0);
  await page.getByRole("button", { name: "Toggle grid", exact: true }).click(); assert.equal(await page.locator(".video-grid g").first().getAttribute("stroke"), "#e6753a");
  console.log("PASS arbitrary grid color updates live and persists through grid visibility changes");

  const level = page.getByRole("button", { name: "Enter exact Volume", exact: true });
  const width = (await level.boundingBox()).width;
  const slider = page.getByRole("slider", { name: "Volume", exact: true });
  await slider.fill("1.37"); await page.waitForFunction(() => document.querySelector(".volume-control .numeric-value button")?.textContent === "137%");
  await page.getByRole("button", { name: "Toggle mute", exact: true }).click(); assert.equal(await level.textContent(), "137%");
  await slider.fill("0"); assert.equal(await level.textContent(), "0%"); assert.equal((await level.boundingBox()).width, width);
  await slider.fill("2"); assert.equal(await level.textContent(), "200%"); assert.equal((await level.boundingBox()).width, width);
  console.log("PASS fixed-width common volume value follows slider and preserves the selected muted level");

  for (const [name, expected] of [["Zoom", "1"], ["Playback speed", "1"], ["Skip seconds", "5"], ["Playback quality", "0"]]) {
    const input = page.getByRole("combobox", { name, exact: true });
    assert.equal(await input.getAttribute("title"), null);
    await input.click({ button: "middle" }); await page.waitForFunction(({ name, expected }) => document.querySelector('select[aria-label="'+name+'"]')?.value === expected, { name, expected });
  }
  assert.equal(await page.evaluate(() => window.counts.resets), 4);
  assert.equal(await page.evaluate(() => window.counts.parentMiddle), 0);
  const zoom = page.getByRole("combobox", { name: "Zoom", exact: true }); await zoom.hover(); await page.mouse.wheel(0, -120);
  await page.waitForFunction(() => document.querySelector('[aria-label="Zoom"]').value === "1.25");
  await page.getByTestId("timeline").click({ button: "middle" }); assert.equal(await page.evaluate(() => window.counts.parentMiddle), 1);
  await page.getByRole("combobox", { name: "Unconfigured setting", exact: true }).click({ button: "middle" }); assert.equal(await page.evaluate(() => window.counts.resets), 4);
  console.log("PASS opt-in MMB reset fires once, retains wheel stepping and leaves other MMB scopes unchanged");

  const prevented = locator => locator.evaluate(element => !element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })));
  assert.equal(await prevented(page.getByTestId("chrome")), true);
  assert.equal(await prevented(slider), true);
  for (const label of ["Text editor", "Notes", "Rich editor"]) assert.equal(await prevented(page.getByLabel(label, { exact: true })), false);
  assert.equal(await prevented(page.getByTestId("marker")), true); assert.equal(await page.evaluate(() => window.counts.marker), 1);
  assert.equal(await prevented(page.getByTestId("video")), true); assert.equal(await page.evaluate(() => window.counts.video), 1);
  await page.getByRole("button", { name: "Toggle grid", exact: true }).click({ button: "right" }); assert.equal(await page.getByRole("dialog", { name: "Grid options" }).isVisible(), true);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(output, "controls.png") });
  console.log("PASS chrome suppresses WebView menu while native editors and dedicated video/grid/marker menus remain intact");

  await page.goto("http://127.0.0.1:5183/");
  await page.locator(".controlbar").waitFor();
  for (const width of [1000, 760]) {
    await page.setViewportSize({ width, height: 700 });
    const layout = await page.locator(".controlbar").evaluate(bar => {
      const row = bar.getBoundingClientRect(), number = bar.querySelector(".volume-control .numeric-value").getBoundingClientRect();
      return { rowHeight: row.height, scrollWidth: bar.scrollWidth, clientWidth: bar.clientWidth, numberLeft: number.left, numberRight: number.right,numberTop:number.top,numberBottom:number.bottom,rowTop:row.top,rowBottom:row.bottom, width: innerWidth };
    });
    assert.ok(layout.rowHeight <= 40 && layout.numberLeft >= 0 && layout.numberRight <= width, JSON.stringify(layout));
    assert.ok(layout.scrollWidth <= layout.clientWidth + 1, JSON.stringify(layout));
    assert.ok(layout.numberTop>=layout.rowTop&&layout.numberBottom<=layout.rowBottom,JSON.stringify(layout));
  }
  await page.waitForTimeout(150);await page.screenshot({ path: join(output, "app-minimum-width.png") });
  assert.deepEqual(errors, []);
  console.log("PASS actual App controls stay on one visible row at 1000px and the native 760px minimum width");
} finally { if (browser) await browser.close(); if (server) server.kill(); }





