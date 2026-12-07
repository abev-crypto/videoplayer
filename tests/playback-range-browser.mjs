import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url)),folder=join(root,'output/playback-range-browser');mkdirSync(folder,{recursive:true});
execFileSync(process.env.FRAME_FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=s=160x90:r=30:d=10','-c:v','libx264','-preset','ultrafast',join(folder,'video.mp4')],{windowsHide:true});
writeFileSync(join(folder,'index.html'),`<!doctype html><html><body><div id="root"></div><script type="module">
import React,{useEffect,useRef}from'react';import{createRoot}from'react-dom/client';
import{usePlayer}from'/src/hooks/usePlayer.ts';import{useTabs}from'/src/hooks/useTabs.ts';import{useReviewIO}from'/src/hooks/useReviewIO.ts';import{useMediaDropRouting}from'/src/hooks/useMediaDropRouting.ts';
import{ScopedInteractionProvider}from'/src/hooks/useDragTransaction.tsx';import{desktop}from'/src/infrastructure/desktop.ts';import{nativePlayback}from'/src/infrastructure/nativePlayback.ts';
const h=React.createElement;window.isTauri=true;window.listeners={};window.callbacks={};let serial=0;
window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback:fn=>{window.callbacks[++serial]=fn;return serial},unregisterCallback:id=>delete window.callbacks[id],invoke:async(command,args)=>{if(command==='plugin:event|listen'){(window.listeners[args.event]??=[]).push(args.handler);return args.handler}if(command==='plugin:event|unlisten')window.listeners[args.event]=window.listeners[args.event].filter(id=>id!==args.eventId);return null}};
window.emit=(event,payload)=>{for(const id of window.listeners[event]??[])window.callbacks[id]?.({event,id,payload})};
const review=()=>({version:1,markers:[{id:'outside',time:1,text:'outside',color:'amber',resolved:false},{id:'inside',time:3,text:'inside',color:'amber',resolved:false},{id:'after',time:6,text:'after',color:'amber',resolved:false}],annotations:[{id:'ann-overlap',time:1,duration:2,x:.2,y:.2,text:'overlap',color:'#ffffff',fontSize:.03},{id:'ann',time:3.5,duration:1,x:.2,y:.2,text:'ann',color:'#ffffff',fontSize:.03},{id:'ann-after',time:6,duration:1,x:.2,y:.2,text:'after',color:'#ffffff',fontSize:.03}],loop:{start:2,end:4,enabled:false,mode:'all'}});
const media=path=>({id:path+'-'+(++serial),path,playbackPath:path,name:path,srcUrl:location.origin+'/output/playback-range-browser/video.mp4?'+serial,duration:10,width:160,height:90,fps:30,codec:'h264',size:1,hasAudio:false,canProbe:true,converted:false});
window.calls={open:[],imports:[],comparison:[],review:[],position:[],plays:[],playRequests:[],seeking:0};window.times=[];const originalPlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){window.calls.playRequests.push({source:window.player?.media?.path,time:this.currentTime,ready:this.readyState,seeking:this.seeking});return originalPlay.call(this)};
Object.assign(desktop,{inspectSequence:async()=>null,openPath:async path=>{window.calls.open.push(path);if(path==='slow.mp4')await new Promise(resolve=>window.releaseSlow=resolve);return{media:media(path),review:review(),position:9}},getPosition:async()=>9,savePosition:async(id,time)=>window.calls.position.push({id,time}),saveReview:async(id,value)=>window.calls.review.push({id,value}),onProgress:()=>()=>{},releaseMedia:async()=>{},cancelOperation:async()=>{},listSiblingVideos:async()=>[],getRecentFiles:async()=>[],rememberRecent:async()=>[],clearRecentFiles:async()=>{},takePendingFiles:async()=>[],stepFrame:async(id,time,direction)=>time+direction/30,
importReview:async(id,path)=>{window.calls.imports.push({id,path});if(path==='late.json')await new Promise(resolve=>window.releaseImport=resolve);if(path==='bad.json')throw Error('The review file format is invalid.');return{version:1,markers:[{id:'imported',time:6.5,text:'imported',color:'blue',resolved:false}],annotations:[],loop:{start:6,end:8,enabled:false,mode:'all'}}}});
nativePlayback.capabilities=async()=>({available:false});
function Harness(){const p=usePlayer(),tabs=useTabs(p),io=useReviewIO(p,null),strip=useRef(null),plus=useRef(null);const comparison={followers:[],views:[],enabled:false,canAddNew:true,cancelAddition:()=>{},openPath:async path=>{window.calls.comparison.push(path);return true},cancelLoad:()=>false};useMediaDropRouting(p,tabs,comparison,strip,plus,()=>{},io.importReview);
window.player=p;window.io=io;window.tabs=tabs;window.open=path=>tabs.openPath(path);
useEffect(()=>{if(p.playing)window.times.push(p.time)},[p.time,p.playing]);
return h('div',null,h('div',{ref:strip,style:{width:100,height:30}}),h('span',{ref:plus}),h('main',{className:'video-stage',style:{width:'100%',height:400}},h('div',{className:'primary-slot',style:{width:'100%',height:'100%'}},p.media&&h('video',{ref:p.videoRef,src:p.playbackUrl,preload:'auto',onPlay:()=>window.calls.plays.push({source:p.media.path,time:p.getCurrentTime(),range:p.playbackRange,ready:p.videoRef.current.readyState}),onSeeking:()=>window.calls.seeking++}))),h('output',null,JSON.stringify({time:p.time,playing:p.playing,range:p.playbackRange,error:p.error})));}
createRoot(document.getElementById('root')).render(h(ScopedInteractionProvider,null,h(Harness)));
</script></body></html>`);
const origin='http://127.0.0.1:5270',wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));let server,browser;
try{
server=spawn(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5270','--strictPort'],{cwd:root,windowsHide:true,stdio:'ignore'});for(let i=0;i<60;i++){try{if((await fetch(origin)).ok)break}catch{}await wait(100)}
browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(10000);
await page.goto(origin+'/output/playback-range-browser/index.html');await page.waitForFunction(()=>window.open&&window.listeners['tauri://drag-drop']?.length);await page.evaluate(()=>window.open('A.mp4'));await page.waitForFunction(()=>window.player.ready);
// The play event is asynchronous: its live clock may pass the IO end after the restored request.
await page.waitForFunction(()=>window.calls.plays.length===1);const firstPlay=await page.evaluate(()=>window.calls.plays[0]);assert.equal(firstPlay.source,'A.mp4');const firstRequest=await page.evaluate(()=>window.calls.playRequests[0]);assert.ok(firstRequest.ready>=2,JSON.stringify(firstRequest));assert.ok(firstRequest.time>=2&&firstRequest.time<4,JSON.stringify({firstPlay,firstRequest}));assert.deepEqual(firstPlay.range,{start:2,end:4,restricted:true});await page.evaluate(()=>window.player.pause());
const near=(actual,expected,epsilon=.011)=>assert.ok(Math.abs(actual-expected)<epsilon,actual+' != '+expected);
near(await page.evaluate(()=>window.player.getCurrentTime()),3.9999);
await page.evaluate(()=>window.player.seek(-10));await page.waitForFunction(()=>Math.abs(window.player.getCurrentTime()-2)<.01);
assert.deepEqual(await page.evaluate(()=>[window.player.canNavigateTo(1),window.player.canNavigateTo(2),window.player.canNavigateTo(4),window.player.hasPreviousMarker,window.player.hasNextMarker]),[false,true,false,false,true]);
await page.evaluate(()=>window.player.jumpMarker(1));await page.waitForFunction(()=>Math.abs(window.player.getCurrentTime()-3)<.01);assert.equal(await page.evaluate(()=>window.player.hasNextMarker),false);
await page.evaluate(()=>window.player.jumpAnnotation(1));await page.waitForFunction(()=>Math.abs(window.player.getCurrentTime()-3.5)<.01);assert.equal(await page.evaluate(()=>window.player.hasNextAnnotation),false);
assert.equal(await page.evaluate(()=>window.player.annotationJumpTime(window.player.review.annotations[0])),2);await page.evaluate(()=>window.player.jumpAnnotation(-1));await page.waitForFunction(()=>Math.abs(window.player.getCurrentTime()-2)<.01);assert.equal(await page.evaluate(()=>window.player.review.annotations[0].time),1);
await page.evaluate(()=>window.player.seek(99));await page.waitForFunction(()=>window.player.getCurrentTime()<4&&window.player.getCurrentTime()>3.99);
await page.evaluate(()=>window.player.step(1));await wait(150);assert.ok(await page.evaluate(()=>window.player.getCurrentTime()<4));assert.equal(await page.evaluate(()=>window.player.review.loop.enabled),false);
console.log('PASS real player clamps resume/direct/frame navigation and skips outside marker/annotation targets without changing loop');

await page.evaluate(()=>window.player.seek(2.5));await wait(80);const seeks=await page.evaluate(()=>window.calls.seeking);await page.evaluate(()=>window.player.setIORange(6,8));await page.waitForFunction(()=>Math.abs(window.player.getCurrentTime()-6)<.01);await wait(80);
assert.equal(await page.evaluate(()=>window.calls.seeking),seeks+1);await page.evaluate(()=>window.player.undoReview());await page.waitForFunction(()=>window.player.getCurrentTime()<4);await page.evaluate(()=>window.player.redoReview());await page.waitForFunction(()=>Math.abs(window.player.getCurrentTime()-6)<.01);
console.log('PASS committed IO, Undo and Redo correct playback once; selection edits preserve repetition state');

await page.evaluate(()=>{window.player.setIORange(1,1.3);window.player.seek(1.2)});await wait(80);await page.evaluate(()=>window.player.play());await page.waitForFunction(()=>!window.player.playing&&window.player.getCurrentTime()>1.29);assert.equal(await page.evaluate(()=>window.player.ended),false);
await page.evaluate(()=>{window.times=[];window.player.toggleLoop()});await page.evaluate(()=>window.player.play());await wait(900);await page.evaluate(()=>window.player.pause());const times=await page.evaluate(()=>window.times);assert.ok(times.length>5);assert.ok(times.every(time=>time>=1&&time<1.3),JSON.stringify(times));assert.equal(await page.evaluate(()=>window.player.review.loop.mode),'all');
console.log('PASS loop-off stops at the selected end and all-mode repetition stays inside the same IO interval');

const drop=paths=>page.evaluate(paths=>window.emit('tauri://drag-drop',{paths,position:{x:600,y:300}}),paths);
const before=await page.evaluate(()=>({review:window.player.review,opens:window.calls.open.length,comp:window.calls.comparison.length}));await drop(['notes.json']);await page.waitForFunction(()=>window.player.review.markers[0]?.id==='imported');
assert.equal(await page.evaluate(()=>window.calls.open.length),before.opens);assert.equal(await page.evaluate(()=>window.calls.comparison.length),before.comp);await page.evaluate(()=>window.player.undoReview());assert.deepEqual(await page.evaluate(()=>window.player.review),before.review);
await drop(['B.mp4','notes.json']);await page.waitForFunction(()=>window.player.media?.path==='B.mp4'&&window.player.review.markers[0]?.id==='imported');assert.equal(await page.evaluate(()=>window.calls.comparison.length),before.comp);
console.log('PASS JSON-only replaces current review as one Undo; video+JSON opens one primary target before import');

const state=await page.evaluate(()=>({review:window.player.review,opens:window.calls.open.length}));await drop(['bad.json']);await page.waitForFunction(()=>window.player.error?.includes('invalid'));assert.deepEqual(await page.evaluate(()=>window.player.review),state.review);assert.match(await page.evaluate(()=>window.player.error),/A · B.mp4/);
await drop(['C.mp4','D.mp4','notes.json']);await page.waitForFunction(()=>window.player.error?.includes('unambiguously'));assert.equal(await page.evaluate(()=>window.calls.open.length),state.opens);
await drop(['late.json']);await page.waitForFunction(()=>window.releaseImport);assert.match(await page.evaluate(()=>window.player.busy),/A · B.mp4/);assert.match(await page.evaluate(()=>window.player.notice),/replaces.*A · B.mp4/);await page.evaluate(()=>window.open('C.mp4'));await page.waitForFunction(()=>window.player.media?.path==='C.mp4'&&window.player.ready);await page.evaluate(()=>window.releaseImport());await wait(100);assert.equal(await page.evaluate(()=>window.player.review.markers[0]?.id),'outside');
await page.evaluate(()=>window.player.unload());await drop(['notes.json']);await page.waitForFunction(()=>window.player.error?.includes('Open a video'));assert.equal(await page.evaluate(()=>window.player.media),null);
console.log('PASS invalid/ambiguous/no-source JSON and late imports never replace another document or open a video');
await page.evaluate(()=>window.open('E.mp4'));await page.waitForFunction(()=>window.player.ready&&window.player.media.path==='E.mp4');await page.evaluate(()=>window.player.pause());const playCount=await page.evaluate(()=>window.calls.plays.length);
await page.evaluate(()=>window.open('C.mp4'));assert.equal(await page.evaluate(()=>window.player.playing),false);assert.equal(await page.evaluate(()=>window.calls.plays.length),playCount,'Opening an already-open path selects a paused tab');
await page.evaluate(()=>{window.cancelledOpen=window.open('slow.mp4')});await page.waitForFunction(()=>window.releaseSlow);await page.evaluate(()=>window.player.cancelLoad());await page.evaluate(()=>window.releaseSlow());assert.equal(await page.evaluate(()=>window.cancelledOpen),false);assert.equal(await page.evaluate(()=>window.calls.plays.length),playCount);
console.log('PASS new opens autoplay after first frame/resume/IO, existing-tab selection stays paused, and cancelled probes cannot autoplay later');
assert.deepEqual(errors,[]);
}finally{await browser?.close();server?.kill()}
