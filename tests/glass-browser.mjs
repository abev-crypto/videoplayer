import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

// Actual DOM visibility and scene collection, with only the native boundary mocked.
const root = fileURLToPath(new URL("..", import.meta.url));
const output = join(root, "output/playwright/glass-browser");
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "index.html"), `<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body><div id="harness"></div><script type="module">
import React,{useRef,useState} from 'react';import{createRoot}from'react-dom/client';
import{ContextMenu}from'/src/components/ContextMenu.tsx';import{MoreMenu}from'/src/components/MoreMenu.tsx';
import{nativePlayback}from'/src/infrastructure/nativePlayback.ts';import{useNativeScene}from'/src/hooks/useNativeScene.ts';
import{isVisibleGlassRegion}from'/src/hooks/nativeGlassVisibility.ts';
const h=React.createElement,media={id:'fixture',duration:10,width:640,height:360};window.scenes=[];
Object.assign(nativePlayback,{subscribeScene:async()=>()=>{},scene:async scene=>{window.scenes.push(scene)}});
const regions=()=>Array.from(document.querySelectorAll('.popover,.more-subpanel,.frame-context-menu,[data-glass]'));
function Harness(){const app=useRef(null),stage=useRef(null),picture=useRef(null),[effects,setEffects]=useState(true),[menu,setMenu]=useState(false);
useNativeScene({available:true,wanted:true,stage,root:app,effectsEnabled:effects,glassRegions:regions,
primary:{media,requestId:1,enabled:true,element:()=>picture.current,viewport:()=>stage.current},secondary:{media:null,requestId:0,enabled:false,element:()=>null,viewport:()=>null},mode:'single',opacity:1,wipe:.5,report:error=>{throw error}});
window.fixture={setEffects,setMenu,has(selector){const element=document.querySelector(selector);if(!element)return false;const b=element.getBoundingClientRect();return window.scenes.at(-1)?.glass?.regions.some(r=>['x','y','width','height'].every(k=>Math.abs(r[k]-b[k])<.1))??false},visible:selector=>isVisibleGlassRegion(document.querySelector(selector))};
return h('main',{ref:app,className:'app '+(effects?'has-effects':'effects-off'),style:{'--glass-panel':'rgb(12, 34, 56)',display:'block',position:'relative',width:'100vw',height:'100vh'}},
h('section',{ref:stage,style:{position:'absolute',left:0,top:36,width:1000,height:600}},h('div',{ref:picture,style:{width:1000,height:600}})),
h('div',{style:{position:'absolute',top:0,right:10,display:'flex',gap:16}},h('details',{className:'comparison-mode-picker'},h('summary',null,'Layout'),h('div',{className:'popover comparison-mode-options'},'Layout choices')),h(MoreMenu,{items:[{label:'View',icon:'zoom',children:[{label:'Fit',icon:'zoom',action:()=>{}}]}]})),
h('div',{id:'hud-parent',style:{position:'absolute',top:350,left:20,opacity:1}},h('div',{id:'hud','data-glass':true,style:{width:160,height:60}},'HUD')),
menu&&h(ContextMenu,{at:{x:300,y:180},portalRoot:app.current,items:[{label:'Fixture action',icon:'zoom',action:()=>{}}],onClose:()=>setMenu(false)}),h('details',{id:'nested',style:{position:'absolute',top:480,left:20}},h('summary',{'data-glass':true,id:'summary'},'Visible summary'),h('div',{'data-glass':true,id:'closed-content',style:{width:160,height:60}},'Closed content')))}
createRoot(document.getElementById('harness')).render(h(Harness));
</script></body></html>`);
let server, browser;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  server = spawn(process.execPath, [join(root,"node_modules/vite/bin/vite.js"),"--host","127.0.0.1","--port","5193","--strictPort"], { cwd:root,windowsHide:true,stdio:"ignore" });
  const url="http://127.0.0.1:5193/output/playwright/glass-browser/index.html";
  for(let i=0;i<100;i++){try{if((await fetch(url)).ok)break}catch{}await wait(100)}
  browser=await chromium.launch({channel:"msedge",headless:true});
  const page=await browser.newPage({viewport:{width:1000,height:700}}),errors=[];
  page.on("pageerror",error=>errors.push(error.message));await page.goto(url);
  await page.waitForFunction(()=>window.scenes?.length>0);
  assert.equal(await page.evaluate(()=>window.fixture.has('.more-panel')),false);
  assert.equal(await page.evaluate(()=>window.fixture.has('.comparison-mode-options')),false);
  assert.equal(await page.evaluate(()=>window.fixture.has('#closed-content')),false);
  assert.equal(await page.evaluate(()=>window.fixture.has('#summary')),true);
  console.log('PASS closed details exclude popup content while their visible summaries remain eligible for glass');

  for(const [details,panel]of[['.export-menu','.more-panel'],['.comparison-mode-picker','.comparison-mode-options']]){
    await page.locator(details).evaluate(element=>{element.open=true});
    await page.waitForFunction(panel=>window.fixture.has(panel),panel);
    await page.locator(details).evaluate(element=>{element.open=false});
    await page.waitForFunction(panel=>!window.fixture.has(panel),panel);
  }
  console.log('PASS actual More and comparison menus add and remove glass on open changes without outside gestures');

  await page.evaluate(()=>window.fixture.setMenu(true));
  await page.waitForFunction(()=>window.fixture.has('.frame-context-menu'));
  assert.equal(await page.locator('.frame-context-menu').evaluate(element=>element.parentElement.classList.contains('app')),true);
  assert.equal(await page.locator('.frame-context-menu').evaluate(element=>getComputedStyle(element).getPropertyValue('--glass-panel').trim()),'rgb(12, 34, 56)');
  const contextRect=await page.locator('.frame-context-menu').boundingBox();
  await page.getByRole('menu',{name:'Video actions',exact:true}).press('Escape');
  await page.waitForFunction(rect=>!window.scenes.at(-1).glass?.regions.some(region=>['x','y','width','height'].every(key=>Math.abs(region[key]-rect[key])<.1)),contextRect);
  console.log('PASS actual context menu inherits its App portal theme and removes its native glass when dismissed');

  for(const [property,value]of[['opacity','0'],['visibility','hidden'],['contentVisibility','hidden']]){
    await page.locator('#hud-parent').evaluate((element,{property,value})=>{element.style[property]=value},{property,value});
    await page.waitForFunction(()=>!window.fixture.has('#hud'));
    await page.locator('#hud-parent').evaluate((element,property)=>{element.style[property]=''},property);
    await page.waitForFunction(()=>window.fixture.has('#hud'));
  }
  for(const attribute of ['hidden','inert']){
    await page.locator('#hud-parent').evaluate((element,attribute)=>element.setAttribute(attribute,''),attribute);
    await page.waitForFunction(()=>!window.fixture.has('#hud'));
    await page.locator('#hud-parent').evaluate((element,attribute)=>element.removeAttribute(attribute),attribute);
    await page.waitForFunction(()=>window.fixture.has('#hud'));
  }
  console.log('PASS hidden, inert, content-hidden and transparent ancestors remove only their HUD glass');

  await page.locator('#hud-parent').evaluate(element=>{element.style.transition='opacity 120ms linear';element.addEventListener('transitionend',()=>window.fadeEnded=true,{once:true});element.style.opacity='0'});
  await page.waitForFunction(()=>window.fadeEnded&&getComputedStyle(document.querySelector('#hud-parent')).opacity==='0');
  await page.waitForFunction(()=>!window.fixture.has('#hud'));
  const stable=await page.evaluate(()=>window.scenes.length);await wait(160);
  assert.equal(await page.evaluate(()=>window.scenes.length),stable,'A completed fade must settle without scene polling.');
  console.log('PASS opacity transition completion removes the final blur patch without polling or a later gesture');

  await page.evaluate(()=>window.fixture.setEffects(false));await page.waitForFunction(()=>!window.scenes.at(-1).glass);
  const disabled=await page.evaluate(()=>window.scenes.length);
  await page.locator('.export-menu').evaluate(element=>{element.open=true});
  await page.locator('#hud-parent').evaluate(element=>{element.style.transition='none';element.style.opacity='1'});await wait(100);
  assert.equal(await page.evaluate(()=>window.scenes.length),disabled,'Effects off must detach glass visibility observers.');
  await page.evaluate(()=>window.fixture.setEffects(true));await page.waitForFunction(()=>window.fixture.has('.more-panel')&&window.fixture.has('#hud'));
  assert.deepEqual(errors,[]);writeFileSync(join(output,'scenes.json'),JSON.stringify(await page.evaluate(()=>window.scenes),null,2));
  console.log('PASS effects off detaches glass observers and re-enabling collects only currently visible chrome');
} finally {if(browser)await browser.close();if(server)server.kill();}
