import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {chromium} from 'playwright';
const root=fileURLToPath(new URL('..',import.meta.url)),folder=join(root,'output/playwright/notification-browser');
mkdirSync(folder,{recursive:true});
writeFileSync(join(folder,'index.html'),`<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body><div id="root"></div><script type="module">
import React from 'react';import{createRoot}from'react-dom/client';import{NotificationText}from'/src/components/NotificationText.tsx';
import{ControlFocusProvider}from'/src/components/Controls.tsx';
const h=React.createElement;window.message='Could not fetch this URL.\n'+Array.from({length:35},(_,i)=>'ERROR '+i+': detailed failure reason').join('\n');
createRoot(document.getElementById('root')).render(h(ControlFocusProvider,{playback:true},h('main',null,h('div',{id:'outside'},'Video title and controls must stay unselected'),h('div',{className:'notification is-error',role:'alert'},h(NotificationText,{text:window.message,error:true}),h('button',null,'Dismiss')))));
</script></body></html>`.replace("this URL.\n'","this URL.\\n'").replace(".join('\n')",".join('\\n')"));
const origin='http://127.0.0.1:5311',wait=ms=>new Promise(r=>setTimeout(r,ms));
let browser;
const server=spawn(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5311','--strictPort'],{cwd:root,stdio:'ignore',windowsHide:true});
try{
  for(let i=0;i<50;i++){try{if((await fetch(origin)).ok)break;}catch{}await wait(100);}
  browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:760,height:480}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/output/playwright/notification-browser/index.html');
  const text=page.getByRole('textbox',{name:'Error message',exact:true});await text.waitFor();
  const box=await text.boundingBox();assert.ok(box.height<=120&&box.y>=0&&box.y+box.height<=480);
  await text.click();await page.keyboard.press('Control+a');
  assert.equal(await text.evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),await page.evaluate(()=>window.message));
  await page.keyboard.type('must not edit');assert.equal(await text.inputValue(),await page.evaluate(()=>window.message));
  await page.mouse.move(box.x+35,box.y+10);await page.mouse.down();await page.mouse.move(12,12,{steps:20});await page.mouse.up();
  const selection=await page.evaluate(()=>String(window.getSelection()));assert.ok(!selection.includes('Video title'));
  assert.equal(await page.locator('#outside').evaluate(e=>window.getSelection()?.containsNode(e,true)),false);
  const state=await text.evaluate(e=>({start:e.selectionStart,end:e.selectionEnd,scroll:e.scrollHeight,height:e.clientHeight,readOnly:e.readOnly}));assert.ok(state.end>state.start);assert.ok(state.scroll>state.height);assert.ok(state.readOnly);
  await page.screenshot({path:join(folder,'selection.png')});assert.deepEqual(errors,[]);
  writeFileSync(join(folder,'result.json'),JSON.stringify({selectionContained:true,selectAllContained:true,readOnly:true,independentScrolling:true,state},null,2));
  console.log('PASS error drag/Select All stay inside the read-only, independently scrolling message');
}finally{await browser?.close();server.kill();}
