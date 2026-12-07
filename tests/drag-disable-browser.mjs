import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {chromium} from 'playwright';
const root=fileURLToPath(new URL('..',import.meta.url)),folder=join(root,'output/drag-disable-browser');mkdirSync(folder,{recursive:true});
writeFileSync(join(folder,'index.html'),`<!doctype html><html><body><div id="root"></div><script type="module">
import React,{useState}from'react';import{createRoot}from'react-dom/client';import{ScopedInteractionProvider,useDragTransaction}from'/src/hooks/useDragTransaction.tsx';
const h=React.createElement;window.rollbacks=[];window.commits=[];function Fixture(){const[source,setSource]=useState('A'),[enabled,setEnabled]=useState(true),[views,setViews]=useState({A:10,B:20});const drag=useDragTransaction({value:views[source],scopeKey:source,enabled,onPreview:value=>{if(value!==null)setViews(values=>({...values,[source]:value}))},onCommit:value=>window.commits.push({source,value}),onCancel:value=>{window.rollbacks.push({source,value});setViews(values=>({...values,[source]:value}))}});window.fixture={source,enabled,views,setSource,setEnabled,dragging:drag.dragging};return h('button',{style:{width:200,height:60},onPointerDown:drag.begin,onPointerMove:event=>{if(drag.current!==null)drag.update(event.clientX)},onPointerUp:drag.finish,onPointerCancel:drag.cancel,onLostPointerCapture:drag.cancel},'Drag');}createRoot(document.getElementById('root')).render(h(ScopedInteractionProvider,null,h(Fixture)));
</script></body></html>`);
const origin='http://127.0.0.1:5205',wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));let server,browser,page;
try{
  server=spawn(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5205','--strictPort'],{cwd:root,windowsHide:true,stdio:'ignore'});for(let i=0;i<70;i++){try{if((await fetch(origin)).ok)break;}catch{}await wait(100);}
  browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage();await page.goto(origin+'/output/drag-disable-browser/index.html');await page.waitForFunction(()=>window.fixture);
  await page.mouse.move(40,30);await page.mouse.down();await page.mouse.move(100,30);await page.waitForFunction(()=>window.fixture.views.A===100);await page.evaluate(()=>window.fixture.setEnabled(false));await page.waitForFunction(()=>window.fixture.views.A===10&&!window.fixture.dragging);await page.mouse.up();assert.deepEqual(await page.evaluate(()=>window.rollbacks),[{source:'A',value:10}]);assert.deepEqual(await page.evaluate(()=>window.commits),[]);
  console.log('PASS disabling a live same-source drag rolls back exactly once and rejects its late release');
  await page.evaluate(()=>window.fixture.setEnabled(true));await page.waitForFunction(()=>window.fixture.enabled);await page.mouse.move(40,30);await page.mouse.down();await page.mouse.move(100,30);await page.waitForFunction(()=>window.fixture.views.A===100);await page.evaluate(()=>window.fixture.setSource('B'));await page.waitForFunction(()=>window.fixture.source==='B'&&!window.fixture.dragging);await page.mouse.up();assert.equal(await page.evaluate(()=>window.fixture.views.B),20);assert.deepEqual(await page.evaluate(()=>window.rollbacks),[{source:'A',value:10}]);assert.deepEqual(await page.evaluate(()=>window.commits),[]);
  console.log('PASS replacing source during a drag never applies the old rollback or commit to its replacement');
}finally{await browser?.close();server?.kill();}
