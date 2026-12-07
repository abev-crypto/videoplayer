import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdirSync,writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {chromium} from "playwright";

const root=fileURLToPath(new URL("..",import.meta.url));
const folder=join(root,"output","thumbnail-hover");mkdirSync(folder,{recursive:true});
writeFileSync(join(folder,"index.html"),`<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body><div id="harness"></div><script type="module">
import React,{useState} from "react";import {createRoot} from "react-dom/client";
import {Timeline} from "/src/components/Timeline.tsx";import {desktop} from "/src/infrastructure/desktop.ts";import {emptyReview} from "/src/domain/review.ts";
window.pending=[];window.cancelled=[];
Object.assign(desktop,{thumbnail:(id,time,operationId)=>new Promise((resolve,reject)=>window.pending.push({id,time,operationId,resolve,reject,at:performance.now()})),cancelOperation:async id=>{window.cancelled.push(id)}});
function Harness(){const[id,setId]=useState('A');window.fixture={setId};const player={media:{id,duration:12},ready:true,busy:false,time:0,review:emptyReview(),seek(){},seekSeconds(){},moveMarker(){},deleteMarker(){},setIORange(){},clearIORange(){}};
return React.createElement('div',{style:{position:'absolute',top:300,left:50,width:900}},React.createElement(Timeline,{player}));}
createRoot(document.getElementById('harness')).render(React.createElement(Harness));
</script></body></html>`);
const origin="http://127.0.0.1:5184";let server,browser;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const image=color=>`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="${color}"/></svg>`)}`;
try {
  server=spawn(process.execPath,[join(root,"node_modules/vite/bin/vite.js"),"--host","127.0.0.1","--port","5184","--strictPort"],{cwd:root,windowsHide:true,stdio:"ignore"});
  for(let i=0;i<50;i++){try{if((await fetch(origin)).ok)break}catch{}await delay(100)}
  browser=await chromium.launch({channel:"msedge",headless:true});const page=await browser.newPage({viewport:{width:1100,height:600}});
  const errors=[];page.on("pageerror",error=>errors.push(error.message));await page.goto(`${origin}/output/thumbnail-hover/index.html`);await page.waitForFunction(()=>window.fixture);
  const track=await page.getByLabel("Timeline",{exact:true}).boundingBox();
  const hover=percent=>page.mouse.move(track.x+track.width*percent,track.y+10);
  const pending=count=>page.waitForFunction(count=>window.pending.length>=count,count);
  const resolve=async(index,src)=>{await page.evaluate(({index,src})=>window.pending[index].resolve(src),{index,src});};
  const shown=async src=>{try{await page.waitForFunction(src=>{const image=document.querySelector('.seek-preview img');return image?.getAttribute('src')===src&&image.naturalWidth>0},src)}catch(error){console.error(await page.evaluate(()=>({pending:window.pending.map(item=>({id:item.id,time:item.time,cancelled:window.cancelled.includes(item.operationId)})),preview:document.querySelector('.seek-preview')?.outerHTML})));throw error}};
  const request=async(id,time,after=0)=>{await page.waitForFunction(({id,time,after})=>window.pending.some((item,index)=>index>=after&&item.id===id&&Math.abs(item.time-time)<.001),{id,time,after});return page.evaluate(({id,time,after})=>window.pending.findIndex((item,index)=>index>=after&&item.id===id&&Math.abs(item.time-time)<.001),{id,time,after})};
  const displayed=async time=>{assert.equal(Number(await page.locator('.seek-preview img').getAttribute('data-preview-time')),time);assert.equal(await page.locator('.seek-preview>span').last().textContent(),`00:00:${String(Math.floor(time)).padStart(2,'0')}:${time%1?'15':'00'}`)};
  let started=await page.evaluate(()=>performance.now());await hover(.2);let first=await request('A',2);assert.ok(await page.evaluate(({first,started})=>window.pending[first].at-started<120,{first,started}));await resolve(first,image('lime'));await shown(image('lime'));await displayed(2);
  console.log('PASS first hover starts immediately and image/time label use the same bucket');
  await hover(.35);const middle=await request('A',4);await hover(.7);await shown(image('lime'));await displayed(2);await resolve(middle,image('red'));const latest=await request('A',8);await shown(image('red'));await displayed(4);await resolve(latest,image('blue'));await shown(image('blue'));await displayed(8);
  const requestsBefore=await page.evaluate(()=>window.pending.filter(item=>item.id==='A'&&item.time===2).length);started=await page.evaluate(()=>performance.now());await hover(.2);await shown(image('lime'));assert.ok(await page.evaluate(started=>performance.now()-started<120,started));assert.equal(await page.evaluate(()=>window.pending.filter(item=>item.id==='A'&&item.time===2).length),requestsBefore);
  console.log('PASS movement retains the previous matching picture/time, and cached re-hover displays without another native request');
  await hover(.3);const moving=await request('A',3.5),movingStart=await page.evaluate(()=>window.pending.length);await hover(.4);await hover(.5);await hover(.6);await resolve(moving,image('orange'));const final=await request('A',7,movingStart);assert.equal(await page.evaluate(start=>window.pending.slice(start).filter(item=>item.id==='A'&&[4.5,6].includes(item.time)).length,movingStart),0);await resolve(final,image('purple'));await shown(image('purple'));await displayed(7);
  console.log('PASS continuous motion cannot restart/starve a foreground decode and only its latest replacement is queued');
  await hover(.8);const oldSource=await request('A',9.5);await page.evaluate(()=>window.fixture.setId('B'));const newSource=await request('B',9.5);await resolve(oldSource,image('red'));await delay(30);assert.equal(await page.locator('.seek-preview img').count(),0);await resolve(newSource,image('gold'));await shown(image('gold'));assert.ok(await page.evaluate(index=>window.cancelled.includes(window.pending[index].operationId),oldSource));
  await hover(.01);const failed=await request('B',0);await page.evaluate(index=>window.pending[index].reject(new Error('Decoder failed')),failed);await page.getByRole('button',{name:'Retry preview',exact:true}).waitFor();await shown(image('gold'));await displayed(9.5);const retryFrom=await page.evaluate(()=>window.pending.length);await page.getByRole('button',{name:'Retry preview',exact:true}).click();const retried=await request('B',0,retryFrom);await resolve(retried,image('cyan'));await shown(image('cyan'));await displayed(0);
  console.log('PASS source changes cancel obsolete work, while decoder errors retain a truthful image/time and support retry');
  await hover(.85);const warm=await request('B',10);await resolve(warm,image('pink'));await shown(image('pink'));const promoted=await request('B',10.5);await hover(.9);assert.equal(await page.evaluate(()=>window.pending.filter(item=>item.id==='B'&&item.time===10.5).length),1);assert.equal(await page.evaluate(index=>window.cancelled.includes(window.pending[index].operationId),promoted),false);await resolve(promoted,image('magenta'));await shown(image('magenta'));await displayed(10.5);const speculative=await request('B',11);await hover(.2);const foreground=await request('B',2);assert.ok(await page.evaluate(index=>window.cancelled.includes(window.pending[index].operationId),speculative));await resolve(foreground,image('green'));await shown(image('green'));await hover(.35);const cachedSwitch=await request('B',4);await page.evaluate(()=>window.fixture.setId('A'));await shown(image('red'));assert.ok(await page.evaluate(index=>window.cancelled.includes(window.pending[index].operationId),cachedSwitch));assert.equal(await page.evaluate(()=>window.pending.filter(item=>item.id==='A'&&item.time===4).length),1);await resolve(cachedSwitch,image('black'));await shown(image('red'));await hover(.4);const late=await request('A',4.5);await page.mouse.move(5,5);await resolve(late,image('red'));await delay(30);assert.equal(await page.locator('.seek-preview').count(),0);assert.deepEqual(errors,[]);
  console.log('PASS one bounded adjacent prefetch yields immediately to foreground, and leaving discards late results');
} finally {await browser?.close();server?.kill();}
