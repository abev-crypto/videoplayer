import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { chromium } from "playwright";

// Browser-only fixture acceptance: never starts FRAME or processes user media.
const root = fileURLToPath(new URL("..", import.meta.url));
const folder = join(root, "output", "comparison-browser");
mkdirSync(folder, { recursive: true });
for (const [name, size, rate="30"] of [["a", "320x180"], ["b", "160x160"], ["c", "320x180"], ["fps24", "192x108", "24"], ["fps5994", "192x108", "60000/1001"]]) {
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "lavfi", "-i", `testsrc2=s=${size}:r=${rate}:d=10`, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", join(folder, `${name}.mp4`)]);
}
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "lavfi", "-i", "testsrc2=s=96x64:r=2:d=1", "-frames:v", "2", join(folder, "sequence%02d.png")]);
execFileSync("ffmpeg", ["-hide_banner","-loglevel","error","-nostdin","-y","-i",join(folder,"a.mp4"),"-vf","reverse","-c:v","libx264","-preset","ultrafast","-an",join(folder,"a-reverse.mp4")]);
const html = `<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body><div id="harness"></div><script type="module">
import React, {useCallback,useRef,useState} from "react";
import {createRoot} from "react-dom/client";
import {useComparison} from "/src/hooks/useComparison.ts";
import {usePartContextMenu} from "/src/hooks/usePartContextMenu.ts";
import {useSequenceTransport} from "/src/hooks/useSequenceTransport.ts";
import {useFileOpenQueue} from "/src/hooks/useFileOpenQueue.ts";
import {useViewport} from "/src/hooks/useViewport.ts";
import {Comparison,ComparisonModeControl} from "/src/components/Comparison.tsx";
import {SequencePicture} from "/src/components/SequencePicture.tsx";
import {desktop} from "/src/infrastructure/desktop.ts";
import {nativePlayback} from "/src/infrastructure/nativePlayback.ts";
import {useNativeScene} from "/src/hooks/useNativeScene.ts";
const h=React.createElement, base="/output/comparison-browser/";
const media=(id,width,height)=>({id,name:id+".mp4",path:id+".mp4",playbackPath:id+".mp4",srcUrl:base+id+".mp4",size:1,duration:10,width,height,fps:30,codec:"h264",converted:false,hasAudio:false,canProbe:true});
const sources={a:media("a",320,180),b:{...media("b",160,160),name:"B.MOV",path:"B.MOV",playbackPath:"B.MOV"},c:media("c",320,180)};
sources.fps24={...media("fps24",192,108),fps:24};sources.fps5994={...media("fps5994",192,108),fps:60000/1001};
sources.s={...media("s",96,64),srcUrl:base+"sequence01.png",fps:2,duration:1,sequence:{frameCount:2,fps:2,startNumber:1,endNumber:2,gapCount:0}};
window.calls={prepare:[],open:[],primary:[],release:[],seeks:0,pickers:0};window.pending={};window.progressListeners=new Set();
Object.assign(desktop,{openMedia:async()=>{window.calls.pickers++;return {media:sources.b,review:{}}},inspectSequence:async()=>null,openPath:async path=>{window.calls.open.push(path);return {media:path==="C.MOV"?sources.c:sources.b,review:{}}},takePendingFiles:async()=>[],releaseSequence:async id=>window.calls.release.push(id),sequenceFrame:async(id,index)=>({index,number:index+1,name:"sequence"+(index+1)+".png",path:"frame",srcUrl:base+"sequence"+String(index+1).padStart(2,"0")+".png",width:96,height:64}),preparePlayback:id=>{window.calls.prepare.push(id);return new Promise((resolve,reject)=>{window.pending[id]={resolve,reject}})},onProgress:fn=>{window.progressListeners.add(fn);return()=>window.progressListeners.delete(fn)}});
Object.assign(desktop,{retainMedia:async id=>Object.values(sources).find(source=>source.id===id),releaseMedia:async id=>window.calls.release.push(id),cancelOperation:async()=>{}});
window.emitProgress=(mediaId,progress)=>window.progressListeners.forEach(fn=>fn({mediaId,progress}));
window.nativeCalls={loads:[],controls:[],scenes:[]};window.nativeListeners=new Set();window.sceneListeners=new Set();window.nativeStates={};
const emitNative=state=>window.nativeListeners.forEach(fn=>fn(state));
Object.assign(nativePlayback,{subscribe:async fn=>{window.nativeListeners.add(fn);return()=>window.nativeListeners.delete(fn)},subscribeScene:async fn=>{window.sceneListeners.add(fn);return()=>window.sceneListeners.delete(fn)},load:async request=>{window.nativeCalls.loads.push(request);const state={...request,duration:4,fps:30,ready:true,playing:false,buffering:false,ended:false,revision:1,ackId:0};window.nativeStates[request.slot]=state;emitNative(state)},control:async request=>{window.nativeCalls.controls.push(request);const state=window.nativeStates[request.slot];if(!state||state.requestId!==request.requestId)return;Object.assign(state,{revision:state.revision+1,ackId:request.commandId},request.action==="seek"?{time:Math.floor(request.value*30)/30}:request.action==="pause"?{playing:!request.enabled}:{});emitNative({...state})},release:async(slot,id)=>{if(window.nativeStates[slot]?.requestId===id)delete window.nativeStates[slot]},scene:async scene=>{window.nativeCalls.scenes.push(scene)}});
window.ackScene=sceneId=>window.sceneListeners.forEach(fn=>fn({sceneId,ready:true}));
window.nativeFailure=()=>{const state=window.nativeStates.secondary;emitNative({...state,revision:++state.revision,error:"fixture native decode failure"})};
window.rafCalls=0;const raf=window.requestAnimationFrame.bind(window);window.requestAnimationFrame=fn=>{window.rafCalls++;return raf(fn)};
function Harness(){
 const [primary,setPrimary]=useState(sources.a),[time,setTime]=useState(0),[playing,setPlaying]=useState(false),[zoom,setZoom]=useState(1),[focus,setFocus]=useState({x:.5,y:.5}),[nativeMode,setNativeMode]=useState(false),[flipX,setFlipX]=useState(false),[settling,setSettling]=useState(false),[direction,setDirection]=useState("forward");
 const videoRef=useRef(null),view=useRef(null),stage=useRef(null),plane=useRef(null);const clock=useRef(time);clock.current=time;
 const contexts=usePartContextMenu(primary?.id,()=>[]);
 const noLoop={start:null,end:null,enabled:false,mode:"all"};
 const sequence=useSequenceTransport({media:primary?.sequence?primary:null,loop:noLoop,speed:1,initialTime:0,onTime:setTime,onPlaying:setPlaying,report:e=>{throw e}});
 const transport=primary?.sequence?sequence:{playing,buffering:false,ended:false,settling};
 const c=useComparison({media:primary,time,playing,speed:1,direction,videoRef,transport,nativeAvailable:nativeMode,nativeActive:nativeMode&&Boolean(primary)&&!primary?.sequence,getCurrentTime:()=>primary?.sequence?sequence.getCurrentTime():(videoRef.current?(direction==="reverse"?10-videoRef.current.currentTime:videoRef.current.currentTime):time),togglePlay:()=>playing?videoRef.current.pause():void videoRef.current.play(),play:()=>videoRef.current.play(),pause:()=>videoRef.current.pause(),report:e=>{throw e}});
 const viewport=useViewport({containerRef:view,mediaId:primary?.id,ratio:(primary?.width??16)/(primary?.height??9),zoom,setZoom,focus,setFocus,flipX,wheelEnabled:true});
 const open=useCallback((path,target)=>target==="comparison"?c.openPath(path):Promise.resolve(window.calls.primary.push(path)),[c.openPath]);
 const report=useCallback(e=>{throw e},[]);const enqueue=useFileOpenQueue(c.loading,open,report);
 const scene=useNativeScene({available:nativeMode,wanted:nativeMode&&Boolean(primary)&&(!primary?.sequence||c.nativeEnabled),stage,primary:{media:primary,requestId:101,imageIndex:sequence.frame?.index,enabled:true,element:()=>plane.current,viewport:()=>view.current},secondary:{media:c.mode!=="off"?c.source:null,requestId:c.nativeRequestId,imageIndex:c.sequenceFrame?.index,enabled:c.mode!=="off"&&(c.nativeEnabled||Boolean(c.source?.sequence)),element:()=>c.pictureRef.current?.firstElementChild??null,viewport:()=>c.pictureRef.current},mode:c.sceneMode,opacity:c.sceneOpacity,wipe:c.wipe,report});
 window.fixture={c,scene,contextMenu:contexts.menu,settling,direction,setDirection,source:sources,focus,zoom,setZoom,setFocus,setFlipX,setSettling,enqueue,setPrimary,setNativeMode,seek:async value=>{if(primary?.sequence)await sequence.seek(value);else{if(videoRef.current)videoRef.current.currentTime=direction==="reverse"?10-value:value;setTime(value)}},play:()=>primary?.sequence?sequence.play():videoRef.current.play(),pause:()=>primary?.sequence?sequence.pause():videoRef.current.pause()};
 const mainStyle={position:"absolute",left:"50%",top:"50%",width:viewport.fit.width,height:viewport.fit.height,transform:"translate(-50%,-50%) translate("+viewport.pan.x+"px,"+viewport.pan.y+"px) scale("+zoom+") scaleX("+(flipX?-1:1)+")"};
 return h("main",{ref:stage,onContextMenuCapture:contexts.capture,className:"app video-stage"+(scene.active?" has-native-pictures":""),style:{width:"100vw",height:"100dvh",display:"flex",position:"relative"}},h("div",{ref:view,className:"primary-slot preview",style:c.layout.primaryStyle,onPointerDown:e=>{e.currentTarget.setPointerCapture(e.pointerId);viewport.startPan({x:e.clientX,y:e.clientY})},onPointerMove:e=>viewport.movePan({x:e.clientX,y:e.clientY}),onPointerUp:viewport.endPan},h("div",{ref:plane,className:"media-plane",style:mainStyle},!primary?null:primary?.sequence?h(SequencePicture,{frame:sequence.frame}):nativeMode?h("div",{className:"native-video-picture"}):h("video",{ref:videoRef,src:direction==="reverse"?"/output/comparison-browser/a-reverse.mp4":primary.srcUrl,muted:true,preload:"auto",style:{width:"100%",height:"100%"},onPlay:()=>setPlaying(true),onPause:()=>setPlaying(false),onTimeUpdate:e=>setTime(direction==="reverse"?10-e.currentTarget.currentTime:e.currentTarget.currentTime)}))),h("aside",{style:{position:"fixed",top:0,left:0,zIndex:90}},h(ComparisonModeControl,{comparison:c})),c.mode!=="off"?h(Comparison,{comparison:c,tabs:[],primaryId:primary?.id,zoom,setZoom,focus,setFocus,flipX,fullView:false}):null);
}
createRoot(document.getElementById("harness")).render(h(Harness));
</script></body></html>`;
writeFileSync(join(folder, "index.html"), html);
const origin = process.env.FRAME_TEST_WEB_URL ?? "http://127.0.0.1:5181";
let server, browser;
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
try {
  if (!process.env.FRAME_TEST_WEB_URL) server = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "5181", "--strictPort"], { cwd: root, windowsHide: true, stdio: "ignore" });
  for (let attempt = 0; attempt < 50; attempt++) { try { if ((await fetch(origin)).ok) break; } catch {} await wait(100); }
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(10000);const errors = []; page.on("pageerror", error => { errors.push(error.message); console.error("BROWSER",error.message); });
  await page.goto(`${origin}/output/comparison-browser/index.html`);
  await page.waitForFunction(() => window.fixture);
  assert.equal((await page.locator('.primary-slot').boundingBox()).width,1200,'A single source must fill the whole viewport before B is opened.');
  await page.getByRole('button',{name:'Comparison',exact:true}).click();
  await page.getByRole('status',{name:'No comparison source',exact:true}).waitFor();
  await page.getByLabel('Comparison controls',{exact:true}).waitFor();
  assert.equal((await page.locator('.primary-slot').boundingBox()).width,600);
  assert.equal(await page.evaluate(()=>window.calls.pickers),0,'Enabling an empty comparison never opens a picker.');
  await page.evaluate(async()=>{const{desktop}=await import('/src/infrastructure/desktop.ts');const previous=desktop.openPath;desktop.openPath=async()=>{throw Error('fixture missing comparison')};await window.fixture.c.openPath('missing.mov');desktop.openPath=previous});
  await page.getByRole('alert').filter({hasText:'fixture missing comparison'}).waitFor();
  assert.equal(await page.getByLabel('Comparison controls',{exact:true}).count(),1);
  assert.equal(await page.evaluate(()=>window.fixture.c.mode),'split','First-source failure retains its enabled view and controls.');
  await page.getByRole('button',{name:'Comparison',exact:true}).click();await page.locator('.comparison').waitFor({state:'detached'});
  console.log('PASS enabling without B exposes its empty layout and HUD; failure remains actionable and Off removes hidden hit regions without opening a picker');
  await page.evaluate(async()=>{
    const {desktop}=await import('/src/infrastructure/desktop.ts');
    const previous=desktop.openPath;
    desktop.openPath=()=>new Promise(resolve=>window.resolveFirstComparison=()=>{desktop.openPath=previous;resolve({media:window.fixture.source.c,review:{}})});
    void window.fixture.c.openPath('deferred-first.mov');
  });
  await page.locator('.comparison-empty').waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.c.source),null);
  assert.equal(await page.evaluate(()=>window.fixture.c.loading),true);
  await page.evaluate(()=>window.resolveFirstComparison());
  await page.waitForFunction(()=>window.fixture.c.source?.id==='c'&&!window.fixture.c.loading);
  assert.deepEqual(errors,[]);
  console.log('PASS first comparison opens an empty viewport safely while metadata is deferred');
  await page.evaluate(() => { window.fixture.c.choose(window.fixture.source.b); window.fixture.setZoom(3); window.fixture.setFocus({ x: .45, y: .55 }); });
  await page.waitForFunction(() => document.querySelector(".comparison video")?.readyState >= 2,{},{timeout:10000}).catch(async error=>{console.error(await page.evaluate(()=>({body:document.body.innerText,source:window.fixture?.c.source,loading:window.fixture?.c.loading,video:[...document.querySelectorAll("video")].map(video=>({src:video.currentSrc,error:video.error?.message,ready:video.readyState}))})));throw error;});
  const imageFocus = () => page.evaluate(() => {
    const focus = (picture, view) => { const image=picture.getBoundingClientRect(),box=view.getBoundingClientRect();return {x:(box.x+box.width/2-image.x)/image.width,y:(box.y+box.height/2-image.y)/image.height}; };
    return { a:focus(document.querySelector(".primary-slot .media-plane"),document.querySelector(".primary-slot")),b:focus(document.querySelector(".comparison video, .comparison canvas"),document.querySelector(".comparison-picture")) };
  });
  const aligned = await imageFocus();
  assert.ok(Math.abs(aligned.a.x-aligned.b.x)<.001 && Math.abs(aligned.a.y-aligned.b.y)<.001);
  const picture = await page.locator(".comparison-picture").boundingBox();
  await page.mouse.move(picture.x+picture.width/2,picture.y+picture.height/2);await page.mouse.down();await page.mouse.move(picture.x+picture.width/2+40,picture.y+picture.height/2-20,{steps:4});await page.mouse.up();
  const moved = await imageFocus(); assert.ok(Math.abs(moved.a.x-moved.b.x)<.001 && Math.abs(moved.a.y-moved.b.y)<.001);
  const cursor={x:picture.x+picture.width*.4,y:picture.y+picture.height*.4};
  const underCursor=()=>page.evaluate(point=>{const box=document.querySelector(".comparison video").getBoundingClientRect();return{x:(point.x-box.left)/box.width,y:(point.y-box.top)/box.height}},cursor);
  const before=await underCursor();await page.mouse.move(cursor.x,cursor.y);await page.mouse.wheel(0,-120);await page.waitForFunction(()=>window.fixture.zoom===3.25);const after=await underCursor();
  assert.ok(Math.abs(before.x-after.x)<.001 && Math.abs(before.y-after.y)<.001);
  console.log("PASS unequal-fit linked pan and cursor-anchored comparison zoom");

  await page.evaluate(async()=>{window.fixture.c.setOffset(.375);await window.fixture.seek(1);});
  await page.waitForFunction(()=>Math.abs(document.querySelector(".comparison video").currentTime-1.375)<.01);
  const focusBefore=await page.evaluate(()=>window.fixture.focus);
  await page.evaluate(()=>{const video=document.querySelector(".comparison video");Object.defineProperty(video,"error",{configurable:true,value:{code:4}});video.dispatchEvent(new Event("error"));});
  await page.waitForFunction(()=>window.calls.prepare.length===1 && window.fixture.c.loading);
  await page.evaluate(()=>{window.emitProgress("other",.8);window.emitProgress("b",.42);});
  await page.waitForFunction(()=>window.fixture.c.progress===.42);
  await page.evaluate(()=>window.fixture.c.choose(window.fixture.source.c));
  await page.evaluate(()=>{window.emitProgress("b",.9);window.pending.b.resolve({...window.fixture.source.b,converted:true,srcUrl:window.fixture.source.b.srcUrl+"?prepared=1"});});
  await wait(100);
  assert.equal(await page.evaluate(()=>window.fixture.c.source.id),"c");
  assert.equal(await page.evaluate(()=>window.fixture.c.progress),null);
  assert.equal(await page.evaluate(()=>window.fixture.c.offset),0,"Unrelated A/C pair starts with its own zero offset.");
  assert.deepEqual(await page.evaluate(()=>window.fixture.focus),focusBefore);
  assert.equal(await page.evaluate(()=>window.fixture.source.a.id),"a");
  console.log("PASS actual decode-error auto recovery, filtered progress and stale-result isolation");

  await page.evaluate(()=>window.fixture.c.choose(window.fixture.source.b));
  await page.waitForFunction(()=>document.querySelector(".comparison video")?.readyState>=2);
  await page.evaluate(()=>{const video=document.querySelector(".comparison video");Object.defineProperty(video,"error",{configurable:true,value:{code:4}});video.dispatchEvent(new Event("error"));});
  assert.equal(await page.evaluate(()=>window.calls.prepare.length),1,"Automatic fallback is limited to one attempt per source/path.");
  const retryClick = page.getByRole("button",{name:"Retry comparison",exact:true}).click({timeout:8000});
  await page.waitForFunction(()=>window.calls.prepare.length===2);
  await page.evaluate(()=>window.pending.b.reject(new Error("fixture decoder failure"))); await retryClick;
  await page.getByRole("alert").filter({hasText:"fixture decoder failure"}).waitFor();
  await page.evaluate(()=>document.querySelector(".comparison video").dispatchEvent(new Event("error")));
  assert.ok((await page.getByRole("alert").textContent()).includes("fixture decoder failure"));
  const retryAgain = page.getByRole("button",{name:"Retry comparison",exact:true}).click({timeout:8000});
  await page.waitForFunction(()=>window.calls.prepare.length===3);
  await page.evaluate(()=>window.pending.b.resolve({...window.fixture.source.b,converted:true,srcUrl:window.fixture.source.b.srcUrl+"?prepared=2"}));
  await retryAgain; await page.waitForFunction(()=>window.fixture.c.source.converted && !window.fixture.c.loading);
  assert.equal(await page.evaluate(()=>window.fixture.c.offset),.375);
  console.log("PASS meaningful conversion failure and explicit retry preserve comparison alignment");

  await page.evaluate(()=>window.fixture.enqueue(["C.MOV"],"comparison"));
  await page.waitForFunction(()=>window.fixture.c.source.id==="c");
  assert.deepEqual(await page.evaluate(()=>window.calls.primary),[]);
  assert.deepEqual(await page.evaluate(()=>window.calls.open),["C.MOV"]);
  await page.evaluate(()=>{window.fixture.c.choose(window.fixture.source.s);window.fixture.c.setOffset(0);});
  await page.waitForFunction(()=>document.querySelector(".comparison canvas")?.dataset.frameIndex==="1");
  assert.equal(await page.locator(".comparison video").count(),0);
  await page.evaluate(async()=>{await window.fixture.seek(0);});
  await page.waitForFunction(()=>document.querySelector(".comparison canvas")?.dataset.frameIndex==="0");
  await page.evaluate(()=>{window.fixture.setPrimary(window.fixture.source.s);window.fixture.c.choose(window.fixture.source.c);});
  await page.waitForFunction(()=>document.querySelector(".primary-slot canvas")?.dataset.frameIndex==="0");
  await page.evaluate(async()=>{await window.fixture.seek(.5);});
  await page.waitForFunction(()=>Math.abs(document.querySelector(".comparison video").currentTime-.5)<.01);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));const idle=await page.evaluate(()=>window.rafCalls);await wait(250);assert.equal(await page.evaluate(()=>window.rafCalls),idle,"Paused comparison must not poll animation frames.");
  assert.deepEqual(errors,[]);
  console.log("PASS targeted file queue, genuine mixed image/video comparison and idle paused clocks");
  await page.evaluate(()=>window.fixture.setNativeMode(true));
  await page.waitForFunction(()=>window.nativeCalls.scenes.some(scene=>scene.planes.length===2));
  assert.equal(await page.locator(".comparison video").count(),0);
  assert.equal(await page.locator(".comparison .native-video-picture").count(),1);
  assert.equal(await page.locator(".primary-slot canvas").evaluate(canvas=>getComputedStyle(canvas).visibility),"visible");
  const nativeScene=await page.evaluate(()=>window.nativeCalls.scenes.at(-1));
  assert.equal(nativeScene.planes[0].image.mediaId,"s");assert.equal(nativeScene.planes[0].image.index,1);
  assert.equal(nativeScene.planes[1].slot,"secondary");assert.ok(nativeScene.planes[1].requestId>0);
  const actual=await page.locator(".comparison .native-video-picture").boundingBox();
  assert.ok(Math.abs(nativeScene.planes[1].imageRect.x-actual.x)<.01 && Math.abs(nativeScene.planes[1].imageRect.width-actual.width)<.01);
  await page.evaluate(id=>window.ackScene(id),nativeScene.sceneId);
  await page.waitForFunction(()=>window.fixture.scene.active);
  assert.equal(await page.locator(".primary-slot canvas").evaluate(canvas=>getComputedStyle(canvas).visibility),"hidden");
  await page.evaluate(()=>window.fixture.setFocus({x:.42,y:.48}));
  await page.waitForFunction(id=>window.nativeCalls.scenes.at(-1).sceneId!==id,nativeScene.sceneId);
  assert.equal(await page.locator(".primary-slot canvas").evaluate(canvas=>getComputedStyle(canvas).visibility),"hidden","Pending geometry must retain native picture ownership.");
  await page.evaluate(()=>window.nativeFailure());
  await page.getByRole("alert").filter({hasText:"fixture native decode failure"}).waitFor();
  const nativeLoads=await page.evaluate(()=>window.nativeCalls.loads.length);
  await page.getByRole("button",{name:"Retry comparison",exact:true}).click();
  await page.waitForFunction(count=>window.nativeCalls.loads.length===count+1,nativeLoads);
  assert.equal(await page.evaluate(()=>window.calls.prepare.length),3,"Native retry must never start browser-compatible conversion.");
  await page.evaluate(()=>{window.fixture.setPrimary(window.fixture.source.a);window.fixture.c.choose(window.fixture.source.b)});await page.waitForFunction(()=>window.fixture.c.source?.id==='b'&&window.fixture.c.nativeState?.mediaId==='b'&&!window.fixture.c.busy);
  await page.evaluate(()=>{window.fixture.source.b.displayAspectRatio=16/9;window.fixture.c.setMode('overlay');window.fixture.setZoom(1);window.fixture.setFocus({x:.5,y:.5})});
  await page.waitForFunction(()=>{const picture=document.querySelector('.comparison .native-video-picture')?.getBoundingClientRect();return picture&&Math.abs(picture.width/picture.height-16/9)<.001});
  await page.evaluate(()=>{window.fixture.source.b.displayAspectRatio=9/16;window.fixture.c.setMode('pip')});
  await page.waitForFunction(()=>{const picture=document.querySelector('.comparison .native-video-picture')?.getBoundingClientRect();return picture&&Math.abs(picture.width/picture.height-9/16)<.001});
  await page.evaluate(()=>{delete window.fixture.source.b.displayAspectRatio;window.fixture.c.setMode('split')});
  console.log('PASS native comparison image geometry uses presentation DAR for anamorphic and rotated media without changing source pixels');
  await page.evaluate(()=>{window.fixture.c.setMode('pip');const underlay=document.createElement('div');underlay.id='native-underlay-sentinel';Object.assign(underlay.style,{position:'absolute',inset:'0',background:'rgb(17, 93, 201)',zIndex:'0',pointerEvents:'none'});document.querySelector('main').prepend(underlay)});
  await page.locator('.comparison.is-pip').waitFor();await page.waitForFunction(()=>window.nativeCalls.scenes.at(-1)?.planes.length===2);
  assert.equal(await page.locator('.comparison-picture').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)','The native PiP must not be covered by an opaque WebView rectangle.');
  const pipPaint=await page.locator('.comparison-picture').boundingBox(),sample={x:Math.floor(pipPaint.x+pipPaint.width*.5),y:Math.floor(pipPaint.y+pipPaint.height*.6),width:1,height:1};
  const sentinel=await page.screenshot({clip:sample});const rgb=await page.evaluate(async data=>{const image=await createImageBitmap(await(await fetch(data)).blob()),canvas=document.createElement('canvas');canvas.width=canvas.height=1;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);image.close();return [...ctx.getImageData(0,0,1,1).data]},'data:image/png;base64,'+sentinel.toString('base64'));assert.deepEqual(rgb,[17,93,201,255]);
  await page.evaluate(()=>{document.querySelector('#native-underlay-sentinel').remove();window.fixture.c.setMode('split')});
  console.log('PASS native PiP DOM paint stays transparent and real screenshot pixels expose the composed underlay');
  await page.evaluate(()=>window.fixture.c.setOffset(.375));await page.waitForFunction(()=>window.fixture.c.offset===.375);
  const retainedWithoutA=await page.evaluate(()=>({id:window.fixture.c.source.id,path:window.fixture.c.source.path,kind:window.fixture.c.layout.kind,prepare:window.calls.prepare.length}));
  await page.evaluate(()=>window.fixture.setPrimary(null));await page.getByRole('status',{name:'No primary source',exact:true}).waitFor();await page.waitForFunction(()=>!window.nativeStates.secondary);
  assert.equal(await page.locator('.comparison video,.comparison canvas,.comparison .native-video-picture').count(),0,'Retained B cannot silently start a browser decoder without A.');
  assert.deepEqual(await page.evaluate(()=>({id:window.fixture.c.source.id,path:window.fixture.c.source.path,kind:window.fixture.c.layout.kind,prepare:window.calls.prepare.length})),retainedWithoutA);
  await page.getByLabel('Comparison time alignment',{exact:true}).click();assert.equal(await page.getByRole('button',{name:'Move comparison forward one frame',exact:true}).isDisabled(),true);await page.getByLabel('Comparison time alignment',{exact:true}).click();
  await page.evaluate(()=>window.fixture.setPrimary(window.fixture.source.a));await page.waitForFunction(()=>window.fixture.c.nativeState?.mediaId===window.fixture.c.source.id&&!window.fixture.c.busy);
  assert.equal(await page.evaluate(()=>window.fixture.c.source.id),retainedWithoutA.id);
  assert.equal(await page.evaluate(()=>window.fixture.c.offset),.375);
  console.log('PASS closing the final A holds retained B without browser fallback/conversion, and reopening A resumes the same reference and preferences');
  await page.evaluate(async()=>{await window.fixture.seek(1);window.fixture.c.setOffset(.375)});await page.waitForFunction(()=>Math.abs(window.fixture.c.nativeState.time-1.375)<.04).catch(async error=>{console.error('PAUSEDEBUG',await page.evaluate(()=>({time:window.fixture.c.nativeState,settling:window.fixture.settling,controls:window.nativeCalls.controls.slice(-12),source:window.fixture.c.source,busy:window.fixture.c.busy,offset:window.fixture.c.offset})));throw error;});
  await page.evaluate(()=>window.fixture.setSettling(true));await page.waitForFunction(()=>window.fixture.settling);
  const beforeFence=await page.evaluate(()=>window.nativeCalls.controls.filter(c=>c.action==='seek').length);
  await page.evaluate(async()=>{await window.fixture.seek(1.033333333);for(let i=0;i<30;i++)window.fixture.c.sync(true)});await wait(50);
  assert.equal(await page.evaluate(()=>window.nativeCalls.controls.filter(c=>c.action==='seek').length),beforeFence,'Do not seek B to an old A stop position while its final picture is pending.');
  await page.evaluate(()=>window.fixture.setSettling(false));await page.waitForFunction(()=>Math.abs(window.fixture.c.nativeState.time-1.4)<.01);await wait(30);
  assert.equal(await page.evaluate(()=>window.nativeCalls.controls.filter(c=>c.action==='seek').length),beforeFence+1);
  await page.evaluate(()=>{for(let i=0;i<50;i++)window.fixture.c.sync(true)});await wait(80);
  assert.equal(await page.evaluate(()=>window.nativeCalls.controls.filter(c=>c.action==='seek').length),beforeFence+1,'A final paused frame must hold without repeated exact seeks.');
  console.log('PASS actual comparison hook holds B through the primary pause fence, aligns once to the final offset target and ignores repeated paused syncs');
  await page.evaluate(()=>window.fixture.setPrimary(window.fixture.source.s));await page.waitForFunction(()=>document.querySelector('.primary-slot canvas'));
  await page.evaluate(()=>window.fixture.c.clear());
  await page.waitForFunction(()=>window.nativeCalls.scenes.at(-1).planes.length===0);
  assert.equal(await page.locator(".primary-slot canvas").evaluate(canvas=>getComputedStyle(canvas).visibility),"visible");
  console.log("PASS native mixed-scene geometry, actual-ready mask latch, native retry and standalone-canvas restoration");
  await page.evaluate(()=>{window.fixture.setNativeMode(false);window.fixture.setPrimary(window.fixture.source.a);window.fixture.c.choose(window.fixture.source.c);window.fixture.c.setOffset(0);window.fixture.setZoom(1);window.fixture.setFocus({x:.5,y:.5})});await page.waitForFunction(()=>document.querySelector('.primary-slot video')?.readyState>=2&&document.querySelector('.comparison video')?.readyState>=2);
  await page.evaluate(()=>{window.modeVideo=document.querySelector('.comparison video');window.modeReloads=0;window.modeVideo.addEventListener('loadstart',()=>window.modeReloads++);window.fixture.c.setOpacity(.23);window.fixture.c.setWipe(.31)});
  for(let round=0;round<3;round++)for(const mode of ['overlay','wipe','difference','split','vertical','pip']){
    await page.evaluate(mode=>window.fixture.c.setMode(mode),mode);await page.waitForFunction(mode=>document.querySelector('.comparison')?.classList.contains('is-'+mode),mode);
    const paint=await page.evaluate(()=>{const picture=document.querySelector('.comparison-picture'),video=document.querySelector('.comparison video');return{clip:picture.style.clipPath,blend:picture.style.mixBlendMode,opacity:video.style.opacity,same:video===window.modeVideo,ready:video.readyState,reloads:window.modeReloads}});
    assert.equal(paint.clip,mode==='wipe'?'inset(0px 69% 0px 0px)':'',JSON.stringify({round,mode,paint}));assert.equal(paint.blend,mode==='difference'?'difference':'');assert.equal(paint.opacity,mode==='overlay'?'0.23':'1');assert.ok(paint.same&&paint.ready>=2&&paint.reloads===0,JSON.stringify({round,mode,paint}));
  }
  await page.evaluate(()=>{window.fixture.c.setOpacity(.5);window.fixture.c.setWipe(.5)});
  console.log('PASS repeated six-mode switching clears stale clip/blend/opacity and preserves the loaded video node');
  await page.evaluate(()=>window.fixture.c.setMode('split'));const hud=page.getByLabel('Comparison controls',{exact:true}),hudBefore=await hud.boundingBox();const controlPlayBefore=await page.evaluate(()=>document.querySelector('.primary-slot video').paused);
  await page.getByRole('button',{name:'Comparison composition',exact:true}).click();await page.waitForFunction(()=>window.fixture.c.mode==='difference');assert.equal(await page.evaluate(()=>document.querySelector('.primary-slot video').paused),controlPlayBefore,'A click on visible portal controls must not reach the underlying video.');
  await page.evaluate(()=>window.fixture.c.toggle());await hud.waitFor({state:'detached'});
  assert.equal(await page.evaluate(({x,y})=>Boolean(document.elementFromPoint(x,y)?.closest('.comparison-controls,.comparison')), {x:hudBefore.x+hudBefore.width/2,y:hudBefore.y+hudBefore.height/2}),false,'The former HUD bounds cannot keep an invisible comparison hit target.');
  await page.mouse.click(hudBefore.x+hudBefore.width/2,hudBefore.y+hudBefore.height/2);assert.equal(await page.evaluate(()=>window.fixture.c.mode),'off');await page.evaluate(()=>window.fixture.c.setMode('split'));
  console.log('PASS visible portal HUD commands isolate video clicks and Off removes hit targets at the former HUD coordinates');
  for(const [mode,width,height]of[['split',1200,800],['vertical',1200,800],['pip',1200,800],['overlay',1200,800],['wipe',1200,800],['difference',1200,800],['split',760,420],['vertical',760,420],['pip',760,420]]){
    await page.setViewportSize({width,height});await page.evaluate(mode=>window.fixture.c.setMode(mode),mode);await wait(40);const geometry=await page.evaluate(()=>{const a=document.querySelector('.primary-slot').getBoundingClientRect(),b=document.querySelector('.comparison').getBoundingClientRect(),v=document.querySelector('.video-stage').getBoundingClientRect();return{a:{x:a.x,y:a.y,w:a.width,h:a.height},b:{x:b.x,y:b.y,w:b.width,h:b.height},v:{x:v.x,y:v.y,w:v.width,h:v.height}}});
    assert.ok(geometry.b.x>=-.1&&geometry.b.y>=-.1&&geometry.b.x+geometry.b.w<=width+.1&&geometry.b.y+geometry.b.h<=height+.1,JSON.stringify({mode,geometry}));if(mode==='split')assert.ok(Math.abs(geometry.a.w-width/2)<1&&Math.abs(geometry.b.w-width/2)<1);else if(mode==='vertical')assert.ok(Math.abs(geometry.a.h-height/2)<1&&Math.abs(geometry.b.h-height/2)<1);else if(mode==='pip')assert.ok(geometry.b.w<width*.4&&geometry.a.w>width*.99);else assert.ok(Math.abs(geometry.a.w-geometry.b.w)<1&&Math.abs(geometry.a.h-geometry.b.h)<1);
  }console.log('PASS responsive comparison geometry cases share one transport and remain inside the viewport');
  await page.evaluate(()=>window.fixture.c.setMode('pip'));await page.locator('.comparison.is-pip').waitFor();const grip=page.getByRole('button',{name:'Move comparison view',exact:true});await grip.click({trial:true});let gripBox=await grip.boundingBox();const pipBefore=await page.locator('.comparison').boundingBox();await page.mouse.move(gripBox.x+10,gripBox.y+10);await page.mouse.down();await page.mouse.move(10,210,{steps:5});await page.getByLabel('Dock comparison left',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.fixture.c.mode),'pip');await page.keyboard.press('Escape');await page.mouse.up();assert.equal(await page.locator('.comparison-dock-preview').count(),0);assert.deepEqual(await page.locator('.comparison').boundingBox(),pipBefore);
  gripBox=await grip.boundingBox();await page.mouse.move(gripBox.x+10,gripBox.y+10);await page.mouse.down();await page.mouse.move(380,10,{steps:5});await page.getByLabel('Dock comparison top',{exact:true}).waitFor();await page.mouse.up();await page.waitForFunction(()=>window.fixture.c.mode==='vertical');await grip.focus();await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>window.fixture.c.mode==='split');console.log('PASS dock previews do not commit until release, Escape restores PiP and keyboard docking works');
  await page.evaluate(()=>{window.fixture.c.setMode('wipe');window.fixture.c.setWipe(.5)});const wipe=page.getByRole('slider',{name:'Wipe boundary',exact:true});let handle=await wipe.boundingBox();await page.mouse.move(handle.x+handle.width/2,210);await page.mouse.down();await page.mouse.move(160,210,{steps:4});assert.ok((await page.evaluate(()=>window.fixture.c.wipe))<.4);await page.keyboard.press('Escape');await page.mouse.up();assert.equal(await page.evaluate(()=>window.fixture.c.wipe),.5);await wipe.focus();await page.keyboard.press('ArrowRight');assert.equal(await page.evaluate(()=>window.fixture.c.wipe),.51);await wipe.dblclick();assert.equal(await page.evaluate(()=>window.fixture.c.wipe),.5);console.log('PASS contrast wipe handle previews live, rolls back on Escape and supports keyboard/reset');
  await page.evaluate(()=>window.fixture.c.setMode('overlay'));const opacity=page.getByRole('slider',{name:'Comparison opacity',exact:true});await opacity.waitFor();await opacity.click({trial:true});const opacityBox=await opacity.boundingBox(),opacityOriginal=await page.evaluate(()=>window.fixture.c.opacity);await page.mouse.move(opacityBox.x+opacityBox.width/2,opacityBox.y+opacityBox.height/2);await page.mouse.down();await page.mouse.move(opacityBox.x+opacityBox.width*.85,opacityBox.y+opacityBox.height/2,{steps:4});assert.notEqual(await page.evaluate(()=>window.fixture.c.opacity),opacityOriginal);await page.keyboard.press('Escape');await page.mouse.move(opacityBox.x+opacityBox.width*.95,opacityBox.y+opacityBox.height/2);await page.mouse.up();assert.equal(await page.evaluate(()=>window.fixture.c.opacity),opacityOriginal);await opacity.focus();await page.keyboard.press('ArrowRight');assert.equal(await page.evaluate(()=>window.fixture.c.opacity),opacityOriginal+.01);console.log('PASS native opacity range previews live and Escape blocks late mouse input until a new edit');

  await page.evaluate(async()=>{window.fixture.c.setMode('split');await window.fixture.seek(1);window.peekVideos=[document.querySelector('.primary-slot video'),document.querySelector('.comparison video')];window.peekReloads=0;window.peekVideos.forEach(video=>video.addEventListener('loadstart',()=>window.peekReloads++));await window.fixture.play();document.activeElement?.blur()});await page.keyboard.down('q');await page.waitForFunction(()=>window.fixture.c.peek==='primary');await wait(2300);await page.keyboard.down('w');await page.waitForFunction(()=>window.fixture.c.peek==='secondary');await wait(2800);await page.keyboard.up('w');await page.waitForFunction(()=>window.fixture.c.peek==='primary');await page.keyboard.up('q');await page.waitForFunction(()=>window.fixture.c.peek===null);const playback=await page.evaluate(()=>({a:document.querySelector('.primary-slot video').currentTime,b:document.querySelector('.comparison video').currentTime,same:window.peekVideos[0]===document.querySelector('.primary-slot video')&&window.peekVideos[1]===document.querySelector('.comparison video'),reloads:window.peekReloads}));assert.ok(playback.a>5.5&&Math.abs(playback.a-playback.b)<.15,JSON.stringify(playback));assert.equal(playback.same,true);assert.equal(playback.reloads,0);await page.keyboard.down('q');await page.waitForFunction(()=>window.fixture.c.peek==='primary');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.waitForFunction(()=>window.fixture.c.peek===null);await page.keyboard.up('q');await page.evaluate(()=>window.fixture.pause());console.log('PASS continuous five-second Q/W peeking keeps A clock and B sync, preserves video nodes and restores on blur');assert.deepEqual(errors,[]);

  const mixedFpsMeasurements=[];
  for(const id of ['fps24','fps5994']){
    await page.evaluate(id=>{window.fixture.c.choose(window.fixture.source[id]);window.fixture.c.setMode('split')},id);
    await page.waitForFunction(id=>window.fixture.c.source?.id===id&&document.querySelector('.comparison video')?.readyState>=2,id);
    await page.evaluate(()=>{window.fixture.c.setOffset(.375);window.mixedPresented=[];const video=document.querySelector('.comparison video');window.mixedVideo=video;const frame=(_,info)=>{window.mixedPresented.push(info.mediaTime);window.mixedCallback=video.requestVideoFrameCallback(frame)};window.mixedCallback=video.requestVideoFrameCallback(frame)});
    const offsets=[];
    for(let index=0;index<32;index++){
      const time=2+(index<16?index:31-index)/30;
      await page.evaluate(time=>window.fixture.seek(time),time);
      await page.waitForFunction(()=>{const a=document.querySelector('.primary-slot video'),b=document.querySelector('.comparison video');return !a.seeking&&!b.seeking&&Math.abs(b.currentTime-a.currentTime-window.fixture.c.offset)<.003});
      offsets.push(await page.evaluate(()=>document.querySelector('.comparison video').currentTime-document.querySelector('.primary-slot video').currentTime));
      if(index===7||index===23){await page.evaluate(()=>window.fixture.play());await wait(160);await page.evaluate(()=>window.fixture.pause());await page.waitForFunction(()=>{const a=document.querySelector('.primary-slot video'),b=document.querySelector('.comparison video');return a.paused&&b.paused&&!b.seeking&&Math.abs(b.currentTime-a.currentTime-window.fixture.c.offset)<.003})}
    }
    await wait(50);
    const result=await page.evaluate(()=>{const a=document.querySelector('.primary-slot video'),b=document.querySelector('.comparison video');b.cancelVideoFrameCallback(window.mixedCallback);return{fps:window.fixture.c.source.fps,a:a.currentTime,b:b.currentTime,offset:window.fixture.c.offset,presented:window.mixedPresented.at(-1),frameCount:window.mixedPresented.length}});
    assert.ok(offsets.every(offset=>Math.abs(offset-.375)<.003),JSON.stringify({id,offsets}));assert.ok(result.frameCount>=16&&Math.abs(result.presented-(result.a+result.offset))<=1/result.fps+.002,JSON.stringify(result));mixedFpsMeasurements.push(result);
  }
  await page.evaluate(()=>{window.fixture.c.choose(window.fixture.source.c);window.fixture.c.setOffset(0)});await page.waitForFunction(()=>window.fixture.c.source?.id==='c'&&document.querySelector('.comparison video')?.readyState>=2);
  writeFileSync(join(folder,'mixed-fps-measurements.json'),JSON.stringify(mixedFpsMeasurements,null,2));
  console.log('PASS actual 30fps A and 24/59.94fps B keep canonical offsets through repeated paused forward/back steps and play/pause without cumulative drift',mixedFpsMeasurements);

  // Use genuinely independent handles for the ownership/pair-state acceptance.
  await page.evaluate(async()=>{
    const {desktop}=await import('/src/infrastructure/desktop.ts');
    window.leases=new Map();window.leaseSerial=0;
    desktop.retainMedia=async id=>{const source=Object.values(window.fixture.source).find(value=>value.id===id);const lease={...source,id:id+'-lease-'+(++window.leaseSerial)};window.leases.set(lease.id,lease);return lease};
    desktop.releaseMedia=async id=>{window.calls.release.push(id);window.leases.delete(id)};
    window.fixture.c.choose(window.fixture.source.b);window.fixture.setZoom(1);
  });
  await page.waitForFunction(()=>window.fixture.c.source?.id.startsWith('b-lease-')&&!window.fixture.c.loading);
  const retained=await page.evaluate(()=>window.fixture.c.source.id);
  await page.evaluate(()=>{window.fixture.c.setOffset(1.25);window.fixture.c.layout.setKind('stack');window.fixture.c.setCompositionMethod('wipe')});
  const composition=page.getByRole('button',{name:'Comparison composition',exact:true}),top=page.getByRole('button',{name:'Comparison',exact:true});
  await composition.click();await page.waitForFunction(()=>window.fixture.c.mode==='wipe');
  await composition.click();await page.waitForFunction(()=>window.fixture.c.mode==='off');
  assert.equal((await page.locator('.primary-slot').boundingBox()).width,await page.evaluate(()=>innerWidth),'Disabling B restores A full width.');
  assert.deepEqual(await page.evaluate(()=>({id:window.fixture.c.source.id,offset:window.fixture.c.offset,method:window.fixture.c.composition.method,layout:window.fixture.c.layout.kind})),{id:retained,offset:1.25,method:'wipe',layout:'stack'});
  await top.click({button:'right'});await page.getByRole('menuitemcheckbox',{name:'Difference',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.fixture.c.mode),'off','Right-click method changes preserve global Off.');
  await top.click();await page.waitForFunction(()=>window.fixture.c.mode==='difference');
  await page.getByRole('button',{name:'Comparison layout',exact:true}).click();await page.waitForFunction(()=>window.fixture.c.mode==='vertical');
  await page.getByRole('button',{name:'Comparison layout',exact:true}).click();await page.waitForFunction(()=>window.fixture.c.mode==='off');
  await top.click();await page.waitForFunction(()=>window.fixture.c.mode==='vertical');
  await page.getByRole('button',{name:'Comparison layout',exact:true}).click({button:'right'});await page.getByRole('menuitemcheckbox',{name:'Side by side',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.fixture.contextMenu),null,'The App capture must delegate owned comparison layout menus.');
  await page.waitForFunction(()=>window.fixture.c.mode==='split');
  assert.equal(await page.evaluate(()=>window.fixture.c.source.id),retained);
  console.log('PASS pure global/layout/composition toggles preserve retained source, pair offset and saved presentation; right-click changes options without enabling');

  const surface=await page.locator('.comparison-picture').boundingBox(),start={x:surface.x+surface.width*.55,y:surface.y+surface.height*.55};
  const oldPlaying=await page.evaluate(()=>window.fixture.c.playing);
  await page.mouse.move(start.x,start.y);await page.mouse.down();assert.equal(await page.locator('.comparison-dock-preview').count(),0);
  await page.mouse.move(start.x+2,start.y+1);assert.equal(await page.locator('.comparison-dock-preview').count(),0);
  await page.mouse.move(10,210,{steps:5});await page.getByLabel('Dock comparison left',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.c.layout.dock),'right');
  await page.keyboard.press('Escape');await page.mouse.up();assert.equal(await page.evaluate(()=>window.fixture.c.layout.dock),'right');
  assert.equal(await page.evaluate(()=>window.fixture.c.playing),oldPlaying,'Cancelling layout does not toggle transport.');
  await page.mouse.move(start.x,start.y);await page.mouse.down();await page.mouse.move(10,210,{steps:5});await page.mouse.up();await page.waitForFunction(()=>window.fixture.c.layout.dock==='left');
  assert.equal(await page.evaluate(()=>String(window.getSelection())), '');
  console.log('PASS Fit picture drag uses threshold, predicts placement, commits once, rolls back on Esc and suppresses click/text selection');

  await page.locator('aside').evaluate(element=>element.hidden=true);
  for(const mode of ['split','vertical','pip','overlay','wipe','difference']){
    await page.setViewportSize({width:760,height:420});await page.evaluate(mode=>window.fixture.c.setMode(mode),mode);
    await page.getByRole('button',{name:'Move comparison view',exact:true}).click({trial:true});
  }
  await page.evaluate(()=>window.fixture.c.setMode('pip'));await page.locator('.comparison.is-pip').waitFor();
  const resizeHandle=page.getByRole('button',{name:'Resize comparison view',exact:true});let resizeBox=await resizeHandle.boundingBox(),pipOriginal=await page.locator('.comparison').boundingBox();
  await page.mouse.move(resizeBox.x+9,resizeBox.y+9);await page.mouse.down();await page.mouse.move(resizeBox.x-30,resizeBox.y-20,{steps:4});assert.ok((await page.locator('.comparison').boundingBox()).width<pipOriginal.width,'PiP resize preview is visible before commit.');await page.keyboard.press('Escape');await page.mouse.up();assert.deepEqual(await page.locator('.comparison').boundingBox(),pipOriginal);
  resizeBox=await resizeHandle.boundingBox();await page.mouse.move(resizeBox.x+9,resizeBox.y+9);await page.mouse.down();await page.mouse.move(resizeBox.x-30,resizeBox.y-20,{steps:4});await page.mouse.up();assert.ok((await page.locator('.comparison').boundingBox()).width<pipOriginal.width);
  await resizeHandle.focus();await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowDown');
  for(const size of[{width:1200,height:800},{width:760,height:420}]){await page.setViewportSize(size);await page.getByRole('button',{name:'Move comparison view',exact:true}).click({trial:true});await resizeHandle.click({trial:true});const box=await page.locator('.comparison').boundingBox();assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=size.width+.1&&box.y+box.height<=size.height+.1);}
  console.log('PASS PiP corner resize previews, Escape rolls back, keyboard resizing works and shrinking the window preserves reachable controls');
  await page.evaluate(()=>{window.fixture.c.setMode('split');window.fixture.setZoom(2)});await page.locator('.comparison.is-split').waitFor();
  const target=await page.locator('.comparison-picture').boundingBox();
  await page.mouse.dblclick(target.x+target.width*.5,target.y+target.height*.6);
  await page.waitForFunction(()=>window.fixture.zoom===1);assert.equal(await page.evaluate(()=>document.querySelector('.primary-slot video').paused),true);
  await page.mouse.click(target.x+target.width*.5,target.y+target.height*.6);await page.waitForFunction(()=>!document.querySelector('.primary-slot video').paused);
  await page.evaluate(()=>window.fixture.pause());
  await page.screenshot({path:join(folder,'classic-comparison.png')});
  console.log('PASS Classic grips stay reachable in all six modes; B click toggles playback and double-click Fits without changing play state');

  const pauseMeasurements=[];
  for(const reverse of [false,true])for(const offset of [0,.375]){
    await page.evaluate(({reverse,offset})=>{window.fixture.setDirection(reverse?'reverse':'forward');window.fixture.c.setOffset(offset)}, {reverse,offset});
    await page.waitForFunction(reverse=>document.querySelector('.primary-slot video')?.readyState>=2&&document.querySelector('.primary-slot video').currentSrc.includes(reverse?'a-reverse.mp4':'a.mp4'),reverse);
    await page.evaluate(()=>window.fixture.seek(3));await page.waitForFunction(()=>Math.abs(document.querySelector('.comparison video').currentTime-(3+window.fixture.c.offset))<.01);
    await page.evaluate(()=>window.fixture.play());await wait(450);
    const result=await page.evaluate(async()=>{
      const a=document.querySelector('.primary-slot video'),b=document.querySelector('.comparison video'),seeks=[],points=[];
      const record=()=>{seeks.push(b.currentTime)},frame=(_,info)=>{points.push(info.mediaTime);id=b.requestVideoFrameCallback(frame)};
      let id=b.requestVideoFrameCallback(frame);b.addEventListener('seeking',record);window.fixture.pause();
      await new Promise(resolve=>setTimeout(resolve,300));b.removeEventListener('seeking',record);b.cancelVideoFrameCallback(id);
      return {reverse:window.fixture.direction,offset:window.fixture.c.offset,a:window.fixture.direction==='reverse'?10-a.currentTime:a.currentTime,b:b.currentTime,seeks,presented:points};
    });pauseMeasurements.push(result);assert.ok(Math.abs(result.b-result.a-offset)<.005,JSON.stringify(result));assert.ok(result.seeks.length<=1,'Browser stop must not seek B to an old React time before the canonical A stop: '+JSON.stringify(result));
  }
  writeFileSync(join(folder,'pause-measurements.json'),JSON.stringify(pauseMeasurements,null,2));
  console.log('PASS genuine browser A/B forward/reverse proxy pause matrix: final source clock+offset, at most one B correction and stable presented frames',pauseMeasurements);
  await page.evaluate(()=>{window.fixture.setDirection('forward');window.fixture.c.setOffset(1.25)});await page.waitForFunction(()=>document.querySelector('.primary-slot video')?.readyState>=2&&document.querySelector('.primary-slot video').currentSrc.endsWith('/a.mp4'));
  await page.evaluate(async()=>{const {desktop}=await import('/src/infrastructure/desktop.ts');await desktop.releaseMedia('b');window.fixture.setPrimary(window.fixture.source.b)});
  await page.waitForFunction(()=>window.fixture.c.offset===0);
  assert.equal(await page.evaluate(()=>window.fixture.c.source.id),retained);
  await page.evaluate(()=>window.fixture.setPrimary(window.fixture.source.a));await page.waitForFunction(()=>window.fixture.c.offset===1.25);
  assert.equal(await page.evaluate(()=>window.leases.size),1);
  await page.evaluate(()=>window.fixture.c.choose(window.fixture.source.c));await page.waitForFunction(()=>window.fixture.c.source?.id.startsWith('c-lease-')&&!window.fixture.c.loading);
  assert.ok(await page.evaluate(id=>window.calls.release.includes(id),retained));assert.equal(await page.evaluate(()=>window.leases.size),1);
  await page.evaluate(()=>window.fixture.c.clear());await page.waitForFunction(()=>window.leases.size===0&&window.fixture.c.source===null);
  assert.equal((await page.locator('.primary-slot').boundingBox()).width,760,'Removing B must restore the full primary viewport.');
  await page.evaluate(async()=>{const {desktop}=await import('/src/infrastructure/desktop.ts');desktop.retainMedia=()=>new Promise(resolve=>window.resolveRetain=()=>{const lease={...window.fixture.source.b,id:'late-lease'};window.leases.set(lease.id,lease);resolve(lease)});window.fixture.c.choose(window.fixture.source.b)});
  await page.waitForFunction(()=>window.resolveRetain);await page.evaluate(()=>{window.fixture.c.clear();window.resolveRetain()});await wait(60);
  assert.equal(await page.evaluate(()=>window.leases.size),0);assert.equal(await page.evaluate(()=>window.fixture.c.source),null);
  assert.deepEqual(errors,[]);
  console.log('PASS retained B survives original release/same-file A, pair offsets restore and replacement/cancel release every alias');
} finally { await browser?.close();server?.kill(); }





