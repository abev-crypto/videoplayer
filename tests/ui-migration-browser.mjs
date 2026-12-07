import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
const root=fileURLToPath(new URL('..',import.meta.url)),folder=join(root,'output/ui-migration-browser');mkdirSync(folder,{recursive:true});
const fixture=readFileSync(join(root,'output/workspace-browser/index.html'),'utf8');
writeFileSync(join(folder,'index.html'),fixture.replace('const settings=installInterfaceNative',`const originalOpen=desktop.openPath;desktop.openPath=async(path,...args)=>{if(path.includes('Fail'))throw Error('Controlled replacement failure');return originalOpen(path,...args)};const settings=installInterfaceNative`));
const origin='http://127.0.0.1:5319',wait=ms=>new Promise(r=>setTimeout(r,ms));let browser,page;
const server=spawn(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5319','--strictPort'],{cwd:root,windowsHide:true,stdio:'ignore'});
const checks=[],check=s=>{checks.push(s);console.log('PASS '+s)};
try{
 for(let i=0;i<50;i++){try{if((await fetch(origin)).ok)break}catch{}await wait(100)}
 browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage({viewport:{width:1280,height:800}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/output/ui-migration-browser/index.html');await page.waitForFunction(()=>window.listeners['tauri://drag-drop']?.length);
 const emit=(event,payload)=>page.evaluate(({event,payload})=>window.emit(event,payload),{event,payload});
 const drop=(path,x,y)=>emit('tauri://drag-drop',{paths:[path],position:{x,y}});
 const stage=()=>page.locator('.video-stage').boundingBox();
 const center=async()=>{const r=await stage();return{x:r.x+r.width/2,y:r.y+r.height/2}};
 await drop('C:/clips/A.mp4',500,300);await page.locator('.primary-slot video').waitFor();const pause=page.getByRole('button',{name:'Pause',exact:true});if(await pause.count())await pause.click();
 await page.getByRole('button',{name:/^Notes \(/}).click();
 const search=page.getByRole('textbox',{name:'Search comments'}),move=page.getByRole('button',{name:'Move Notes'}),close=page.getByRole('button',{name:'Close notes',exact:true});
 const [a,b,c]=await Promise.all([search.boundingBox(),move.boundingBox(),close.boundingBox()]);assert.ok(Math.abs(a.y-b.y)<5&&Math.abs(c.y-b.y)<5);
 await page.screenshot({path:join(folder,'notes.png')});
 await page.getByRole('button',{name:'Minimize Notes'}).click();const restored=page.getByRole('button',{name:'Restore Notes'});assert.equal(await restored.textContent(),'');assert.ok((await page.locator('.notes-drawer').boundingBox()).width<=32);await restored.click();await close.click();check('Notes search shares the control row; minimized HUD is a single compact icon and restores');
 const volume=page.getByRole('button',{name:'Enter exact Volume',exact:true});const v=await volume.boundingBox(),value=()=>page.getByRole('slider',{name:'Volume',exact:true}).inputValue(),original=Number(await value());
 await page.mouse.move(v.x+v.width/2,v.y+v.height/2);await page.mouse.down();await page.mouse.move(v.x+v.width/2+18,v.y+v.height/2,{steps:3});await page.mouse.up();assert.ok(Number(await value())>original);
 const after=await value();await page.mouse.move(v.x+v.width/2,v.y+v.height/2);await page.mouse.down();await page.mouse.move(v.x-24,v.y+v.height/2);await page.keyboard.press('Escape');await page.mouse.up();assert.equal(await value(),after);check('numeric drag adjusts value live and Escape restores the exact starting value');

 await page.screenshot({path:join(folder,'ui.png')});
 writeFileSync(join(folder,'notification.html'),`<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body><div id="root"></div><script type="module">import React,{useState}from'react';import{createRoot}from'react-dom/client';import{Notification}from'/src/components/Notification.tsx';function Fixture(){const[revision,setRevision]=useState(0);window.repeat=()=>setRevision(v=>v+1);return React.createElement(Notification,{text:'Controlled failure',error:true,revision,delay:650,onDismiss:()=>{}})}createRoot(document.getElementById('root')).render(React.createElement(Fixture));</script></body></html>`);
 await page.goto(origin+'/output/ui-migration-browser/notification.html');const error=page.getByRole('textbox',{name:'Error message'});await error.hover();await wait(950);assert.equal(await error.isVisible(),true);
 await page.mouse.move(10,10);await page.locator('.notification.is-fading').waitFor();await error.hover({force:true});await page.waitForFunction(()=>getComputedStyle(document.querySelector('.notification')).opacity==='1');await wait(900);assert.equal(await error.isVisible(),true);
 await page.mouse.move(10,10);await page.locator('.notification').waitFor({state:'hidden'});await page.evaluate(()=>window.repeat());await error.waitFor();check('hover cancels even an active fade; leaving expires the toast and repeating the same error reopens it');
 assert.deepEqual(errors,[]);writeFileSync(join(folder,'results.json'),JSON.stringify({checks},null,2));
}catch(error){if(page){await page.screenshot({path:join(folder,'failure.png')});console.error(await page.evaluate(()=>({alerts:[...document.querySelectorAll('.notification')].map(e=>e.textContent),calls:window.calls,html:document.querySelector('.notes-drawer')?.outerHTML})));}throw error;}finally{await browser?.close();server.kill()}
