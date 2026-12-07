import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

// Real App/layout with a native-window mock. Never launches FRAME or opens user media.
const root=fileURLToPath(new URL("..",import.meta.url)),folder=join(root,"output","annotation-chrome-browser");mkdirSync(folder,{recursive:true});
execFileSync("ffmpeg",["-hide_banner","-loglevel","error","-nostdin","-y","-f","lavfi","-i","color=c=gray:s=320x180:r=30:d=4","-c:v","libx264","-pix_fmt","yuv420p",join(folder,"video.mp4")],{windowsHide:true});
writeFileSync(join(folder,"index.html"),`<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body><div id="root"></div><script type="module">
import React from'react';import{createRoot}from'react-dom/client';import{App}from'/src/App.tsx';import{installInterfaceNative}from'/tests/browser-fixtures/interfaceNative.js';import{desktop}from'/src/infrastructure/desktop.ts';import{nativePlayback}from'/src/infrastructure/nativePlayback.ts';
window.isTauri=true;window.callbacks={};window.listeners={};window.maximized=false;let serial=0;
const media={id:'A',name:'A.mp4',path:'A.mp4',playbackPath:'A.mp4',srcUrl:location.origin+'/output/annotation-chrome-browser/video.mp4',duration:4,fps:30,width:320,height:180,codec:'h264',size:1,hasAudio:false,canProbe:false,converted:false};
window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},convertFileSrc:()=>media.srcUrl,transformCallback:fn=>{window.callbacks[++serial]=fn;return serial},unregisterCallback:id=>delete window.callbacks[id],invoke:async(cmd,args)=>{if(cmd==='plugin:event|listen'){(window.listeners[args.event]??=[]).push(args.handler);return args.handler}if(cmd==='plugin:window|is_maximized')return window.maximized;if(cmd==='initial_media')return{media,review:{version:1,markers:[],annotations:[],loop:{start:null,end:null,mode:'all',enabled:false}}};return null}};
window.emit=(name,payload)=>{for(const id of window.listeners[name]??[])window.callbacks[id]?.({event:name,id,payload})};
window.prefs={controlsStyle:new URLSearchParams(location.search).get('style')??'classic',floatingPosition:{x:.5,y:1},accent:'#bddeb0'};
Object.assign(desktop,{getUiPreferences:async()=>window.prefs,setUiPreferences:async value=>(window.prefs=value),getAlwaysOnTop:async()=>false,takePendingFiles:async()=>[],getPosition:async()=>0,savePosition:async()=>{},saveReview:async()=>{},listSiblingVideos:async()=>[],releaseMedia:async()=>{},onProgress:()=>()=>{},cancelOperation:async()=>{}});nativePlayback.capabilities=async()=>({available:false});
window.sourceViews={};Object.assign(desktop,{getSourceView:async id=>({key:id,view:window.sourceViews[id]??{zoom:1,focus:{x:.5,y:.5},flipX:false}}),saveSourceView:async(key,view)=>{window.sourceViews[key]=structuredClone(view)},retainMedia:async()=>({...media,id:'lease-'+(++serial)})});
Object.assign(desktop,{getRecentFiles:async()=>[],rememberRecent:async()=>[],clearRecentFiles:async()=>{}});window.calls={};installInterfaceNative(desktop);createRoot(document.getElementById('root')).render(React.createElement(App));
</script></body></html>`);
const origin="http://127.0.0.1:5189",server=spawn(process.execPath,[join(root,"node_modules/vite/bin/vite.js"),"--host","127.0.0.1","--port","5189","--strictPort"],{cwd:root,windowsHide:true,stdio:"ignore"});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),diagnose=process.argv.includes("--diagnose"),results=[];let browser;
try{
  for(let i=0;i<50;i++){try{if((await fetch(origin)).ok)break}catch{}await wait(100)}
  browser=await chromium.launch({channel:"msedge",headless:true});
  for(const [width,height]of[[760,420],[1280,800]])for(const style of ['classic','floating'])for(const tools of[false,true]){
    const page=await browser.newPage({viewport:{width,height}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/output/annotation-chrome-browser/index.html?style='+style);
    await page.waitForFunction(()=>document.querySelector('.primary-slot video')?.readyState>=2&&!document.querySelector('.busy-indicator'));
    await page.mouse.move(width/2,2);
    await page.getByRole('button',{name:'Add or edit video annotations',exact:true}).click();
    await page.getByRole('button',{name:'Draw pen annotation tool',exact:true}).click();
    await page.evaluate(()=>{window.maximized=true;window.emit('tauri://resize',{})});await page.locator('.app.is-maximized.controls-visible').waitFor();
    if(tools){await page.evaluate(()=>document.activeElement?.blur());await page.keyboard.press('g');await page.getByRole('textbox',{name:'Go to time',exact:true}).waitFor();}
    const measurement=await page.evaluate(()=>{
      const box=element=>{const r=element.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom}};
      const toolbar=document.querySelector('.annotation-tools'),rect=box(toolbar),chrome=[...document.querySelectorAll('.bottom-chrome,.floating-controls,.topbar')].filter(element=>getComputedStyle(element).display!=='none').map(element=>({name:element.className,...box(element)}));
      const hits=['Annotation color','Pen stroke width','Annotation duration'].map(label=>{const input=document.querySelector('[aria-label="'+label+'"]'),r=box(input),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{label,...r,clickable:hit===input||input.contains(hit),obstruction:hit?.className}});
      return{toolbar:rect,chrome,hits};
    });results.push({width,height,style,tools,...measurement});
    if(!diagnose){
      assert.ok(measurement.hits.every(input=>input.clickable),JSON.stringify(results.at(-1)));
      for(const label of['Annotation color','Pen stroke width','Annotation duration'])await page.getByLabel(label,{exact:true}).click({trial:true});
      const widthInput=page.getByLabel('Pen stroke width',{exact:true});await widthInput.focus();await widthInput.press('Home');for(let i=0;i<11;i++)await widthInput.press('ArrowRight');await page.getByRole('button',{name:'Enter exact Annotation duration',exact:true}).click({button:'right'});await page.getByRole('textbox',{name:'Annotation duration value',exact:true}).fill('1.25');await page.getByRole('textbox',{name:'Annotation duration value',exact:true}).press('Enter');
      assert.equal(await page.getByLabel('Pen stroke width',{exact:true}).inputValue(),'.012'.replace(/^\./,'0.'));
      assert.equal(await page.getByLabel('Annotation duration',{exact:true}).inputValue(),'1.25');
    }
    assert.deepEqual(errors,[]);await page.close();
  }
  writeFileSync(join(folder,diagnose?'before.json':'after.json'),JSON.stringify(results,null,2));
  console.log(JSON.stringify(results.map(({width,height,style,tools,toolbar,hits})=>({width,height,style,tools,toolbar,hits})),null,2));
  if(!diagnose)console.log('PASS all8 maximized annotation-toolbar layouts expose clickable color/width/duration controls');
}finally{await browser?.close();server.kill()}
