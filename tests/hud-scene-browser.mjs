import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url)),output=join(root,'output/playwright/hud-scene-browser');mkdirSync(output,{recursive:true});
writeFileSync(join(output,'index.html'),`<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body><div id="root"></div><script type="module">
import React,{useRef,useState}from'react';import{createRoot}from'react-dom/client';import{HudShell}from'/src/components/HudShell.tsx';import{useNativeScene}from'/src/hooks/useNativeScene.ts';import{nativePlayback}from'/src/infrastructure/nativePlayback.ts';import{ScopedInteractionProvider}from'/src/hooks/useDragTransaction.tsx';
const h=React.createElement;window.scenes=[];window.moves=[];
Object.assign(nativePlayback,{subscribeScene:async()=>()=>{},scene:async scene=>{window.scenes.push({scene,at:performance.now()})}});
function Harness(){const app=useRef(null),stage=useRef(null),image=useRef(null),[position,setPosition]=useState({x:.3,y:.4}),[effects,setEffects]=useState(true);
useNativeScene({available:true,wanted:true,root:app,stage,effectsEnabled:effects,glassRegions:()=>Array.from(document.querySelectorAll('[data-glass]')),primary:{media:{id:'A'},requestId:1,enabled:true,element:()=>image.current,viewport:()=>stage.current},secondary:{media:null,requestId:0,enabled:false,element:()=>null,viewport:()=>null},mode:'single',opacity:1,wipe:.5,report:reason=>{throw reason}});
window.fixture={setEffects};return h('main',{ref:app,className:'app '+(effects?'has-effects':'effects-off'),style:{width:'100vw',height:'100vh',position:'relative',display:'block'}},h('section',{ref:stage,style:{position:'absolute',inset:0}},h('div',{ref:image,style:{width:'100%',height:'100%'}})),h(HudShell,{label:'Fixture HUD',position,onPositionChange:setPosition,insets:{top:8,bottom:8},style:{width:160,height:45}},'Fixture HUD'));}
createRoot(document.getElementById('root')).render(h(ScopedInteractionProvider,null,h(Harness)));
const observer=new MutationObserver(changes=>{if(!changes.some(change=>change.type==='attributes'&&change.attributeName==='style'&&change.target.matches('.hud-shell')))return;const box=document.querySelector('.hud-shell').getBoundingClientRect();window.moves.push({at:performance.now(),rect:{x:box.x,y:box.y,width:box.width,height:box.height}})});observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:['style']});
</script></body></html>`);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));let server,browser;
try{
server=spawn(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5295','--strictPort'],{cwd:root,windowsHide:true,stdio:'ignore'});
for(let index=0;index<80;index++){try{if((await fetch('http://127.0.0.1:5295')).ok)break}catch{}await wait(50)}
browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:960,height:600}}),errors=[];page.on('pageerror',reason=>errors.push(reason.message));
await page.goto('http://127.0.0.1:5295/output/playwright/hud-scene-browser/index.html');await page.waitForFunction(()=>window.scenes.length>0);
const handle=await page.getByRole('button',{name:'Move Fixture HUD',exact:true}).boundingBox();await page.evaluate(()=>{window.scenes=[];window.moves=[]});
await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();
for(let index=1;index<=24;index++){await page.mouse.move(handle.x+handle.width/2+index*8,handle.y+handle.height/2+index*3);await wait(12)}
await page.mouse.up();await wait(60);
const result=await page.evaluate(()=>({moves:window.moves,scenes:window.scenes,paint:getComputedStyle(document.querySelector('.hud-shell')).backgroundColor,blur:getComputedStyle(document.querySelector('.hud-shell')).backdropFilter}));
assert.ok(result.moves.length>=15,JSON.stringify(result));assert.equal(result.scenes.length,0,'HUD movement must not notify or redraw a separate native background.');assert.equal(result.blur,'none');assert.match(result.paint,/rgba/);assert.deepEqual(errors,[]);
writeFileSync(join(output,'after.json'),JSON.stringify(result,null,2));console.log('PASS translucent HUD paints its own surface; 24 placement samples generate no native geometry/background work');
await page.evaluate(()=>window.fixture.setEffects(false));await page.waitForFunction(()=>!window.scenes.at(-1)?.scene.glass);const count=await page.evaluate(()=>window.scenes.length);await wait(100);assert.equal(await page.evaluate(()=>window.scenes.length),count,'Paused HUD scenes must settle without polling.');
}finally{await browser?.close();server?.kill()}
