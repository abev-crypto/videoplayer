import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
const root=fileURLToPath(new URL('..',import.meta.url)),output=join(root,'output/playwright/letterbox-browser');mkdirSync(output,{recursive:true});
execFileSync(process.env.FRAME_FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=red:s=320x180:r=30:d=2','-c:v','libx264','-pix_fmt','yuv420p',join(output,'red.mp4')],{windowsHide:true});
writeFileSync(join(output,'index.html'),`<!doctype html><html><body style="margin:0;background:#070809"><div id="root"></div><script type="module">
import React,{useRef,useState}from'react';import{createRoot}from'react-dom/client';import{LetterboxBackdrop}from'/src/components/LetterboxBackdrop.tsx';import{SequencePicture}from'/src/components/SequencePicture.tsx';
const h=React.createElement;function Harness(){const video=useRef(null),[enabled,setEnabled]=useState(false),[frame,setFrame]=useState(null),[image,setImage]=useState({x:0,y:60,width:320,height:180});window.fixture={setEnabled,setImage,video,setFrame};return h('main',{style:{position:'relative',width:320,height:300,overflow:'hidden'}},h(LetterboxBackdrop,{enabled,video,frame,view:{width:320,height:300},image}),frame?h(SequencePicture,{frame,style:{position:'absolute',left:image.x,top:image.y,width:image.width,height:image.height,background:'#070809'}}):h('video',{ref:video,src:'/output/playwright/letterbox-browser/red.mp4',muted:true,preload:'auto',style:{position:'absolute',left:image.x,top:image.y,width:image.width,height:image.height}}));}createRoot(document.getElementById('root')).render(h(Harness));
</script></body></html>`);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));let server,browser;
try{
server=spawn(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5296','--strictPort'],{cwd:root,windowsHide:true,stdio:'ignore'});for(let index=0;index<80;index++){try{if((await fetch('http://127.0.0.1:5296')).ok)break}catch{}await wait(50)}
browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:320,height:300}}),errors=[];page.on('pageerror',reason=>errors.push(reason.message));await page.goto('http://127.0.0.1:5296/output/playwright/letterbox-browser/index.html');await page.waitForFunction(()=>window.fixture?.video.current?.readyState>=2);
const screenshotPixels=async()=>{const bytes=await page.screenshot();return page.evaluate(async data=>{const image=await createImageBitmap(await(await fetch(data)).blob()),canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d');context.drawImage(image,0,0);image.close();return Array.from(context.getImageData(0,0,canvas.width,canvas.height).data)},'data:image/png;base64,'+bytes.toString('base64'));};
for(const sequence of [false,true]){
  if(sequence)await page.evaluate(async()=>{const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;const context=canvas.getContext('2d');context.fillStyle='red';context.fillRect(0,0,160,180);const bitmap=await createImageBitmap(canvas);window.fixture.setFrame({bitmap,index:0,number:1,name:'transparent.png',width:320,height:180})});
  await page.evaluate(()=>window.fixture.setEnabled(false));await page.waitForFunction(()=>!document.querySelector('.letterbox-backdrop'));const solid=await screenshotPixels();
  await page.evaluate(()=>window.fixture.setEnabled(true));await page.waitForFunction(()=>document.querySelector('.letterbox-backdrop')?.width===80);const glass=await screenshotPixels();
  for(let y=60;y<240;y++)assert.deepEqual(glass.slice(y*320*4,(y+1)*320*4),solid.slice(y*320*4,(y+1)*320*4),'Empty-area blur changed an original source/transparent image pixel.');
  assert.notDeepEqual(glass.slice(20*320*4+160*4,20*320*4+160*4+4),solid.slice(20*320*4+160*4,20*320*4+160*4+4));
  const mask=await page.locator('.letterbox-backdrop').evaluate(canvas=>{const context=canvas.getContext('2d');return Array.from(context.getImageData(40,40,1,1).data)});assert.equal(mask[3],0,'The source rectangle must remain a transparent hole in the backdrop.');
  console.log('PASS '+(sequence?'displayed transparent bitmap':'existing paused video')+' fills only letterbox margins and keeps every source pixel unchanged');
}
await page.screenshot({path:join(output,'letterbox-sequence.png')});
await page.evaluate(()=>window.fixture.setImage({x:-20,y:-20,width:360,height:340}));await page.waitForFunction(()=>!document.querySelector('.letterbox-backdrop'));
assert.deepEqual(errors,[]);console.log('PASS zoom covering the viewport removes the extra canvas; effects Off releases it without another image decoder');
}finally{await browser?.close();server?.kill()}
