import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { chromium } from "playwright";

// Deferred native/desktop fixture: never launches FRAME or accesses user media.
const root = fileURLToPath(new URL("..", import.meta.url));
const folder = join(root, "output", "loading-browser");
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, "index.html"), `<!doctype html><html><body><div id="harness"></div><script type="module">
import React,{useCallback,useEffect,useRef} from 'react';import{createRoot}from'react-dom/client';
import{usePlayer}from'/src/hooks/usePlayer.ts';import{useTabs}from'/src/hooks/useTabs.ts';import{useComparison}from'/src/hooks/useComparison.ts';
import{useFileOpenQueue}from'/src/hooks/useFileOpenQueue.ts';import{useLoadCancellation}from'/src/hooks/useLoadCancellation.ts';
import{desktop}from'/src/infrastructure/desktop.ts';import{nativePlayback}from'/src/infrastructure/nativePlayback.ts';
const h=React.createElement;window.calls={open:[],cancel:[],release:[],native:[],nativeRelease:[],saved:[]};window.pending={};window.listeners=new Set();window.finished={};window.escapeView=0;
window.testDesktop=desktop;
const review=()=>({version:1,markers:[],loop:{start:null,end:null,enabled:false,mode:'all'}});
window.session=(id)=>({media:{id,name:id+'.mov',path:id+'.mov',playbackPath:id+'.mov',srcUrl:'fixture:'+id,size:1,duration:10,width:320,height:180,fps:30,codec:'prores',converted:false,hasAudio:false,canProbe:true},review:review()});
Object.assign(desktop,{inspectSequence:async()=>null,openPath:(path,operationId)=>{window.calls.open.push({path,operationId});return path==='initial'?Promise.resolve(window.session('initial')):new Promise(resolve=>window.pending[path]=resolve)},getPosition:async()=>0,savePosition:async()=>{},saveReview:async(id,review)=>window.calls.saved.push({id,review:structuredClone(review)}),listSiblingVideos:async()=>[],onProgress:()=>()=>{},takePendingFiles:async()=>[],cancelOperation:async id=>{window.calls.cancel.push(id);await new Promise(()=>{})},releaseMedia:async id=>window.calls.release.push(id)});
Object.assign(nativePlayback,{capabilities:async()=>({available:true}),subscribe:async fn=>{window.listeners.add(fn);return()=>window.listeners.delete(fn)},load:request=>{window.calls.native.push(request);return request.mediaId==='hung'?new Promise(()=>{}):Promise.resolve()},control:async()=>{},release:async(slot,requestId)=>window.calls.nativeRelease.push({slot,requestId})});
window.present=(request)=>{const state={...request,duration:10,fps:30,playing:false,buffering:false,ended:false,ready:true,revision:1};for(const fn of window.listeners)fn(state)};
window.addEventListener('keydown',event=>{if(event.key==='Escape')window.escapeView++});
function Harness(){const p=usePlayer(),tabs=useTabs(p),c=useComparison(p);const open=useCallback((path,target)=>target==='comparison'?c.openPath(path):tabs.openPath(path),[c.openPath,tabs.openPath]);const enqueue=useFileOpenQueue(tabs.busy,open,p.report);useLoadCancellation(p,c,enqueue.cancel);
const initialized=useRef(false);useEffect(()=>{if(!initialized.current){initialized.current=true;void tabs.openPath('initial').then(value=>window.initialFinished=value)}},[tabs.openPath]);
window.fixture={p,tabs,c,enqueue,begin:path=>{window.finished[path]=null;void tabs.openPath(path).then(result=>window.finished[path]=result)},select:id=>{void tabs.select(id)},compare:path=>{void c.openPath(path)},resolve:(path,id=path)=>window.pending[path](window.session(id))};
return h('div',null,h('span',{id:'current'},p.media?.id??''),h('span',{id:'busy'},p.busy??''),h('span',{id:'markers'},p.review.markers.length),h('div',{className:'comparison'},h('button',{id:'b-focus'},'B')),h('button',{id:'fullscreen',onClick:()=>document.body.dataset.fullscreen='yes'},'Fullscreen'),tabs.tabs.map(tab=>h('button',{key:tab.id,'data-tab':tab.id,onClick:()=>void tabs.select(tab.id)},tab.name)));}
createRoot(document.getElementById('harness')).render(h(React.StrictMode,null,h(Harness)));
</script></body></html>`);
const origin = "http://127.0.0.1:5183";
const server = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "5183", "--strictPort"], { cwd: root, windowsHide: true, stdio: "ignore" });
let browser, diagnosticPage;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  for(let attempt=0;attempt<50;attempt++){try{if((await fetch(origin)).ok)break}catch{}await wait(100)}
  browser=await chromium.launch({channel:"msedge",headless:true});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('BROWSER',e.message)});
  diagnosticPage=page;
  await page.goto(origin+'/output/loading-browser/index.html');await page.waitForFunction(()=>window.fixture?.p.nativeAvailable);
  const begin=path=>page.evaluate(path=>window.fixture.begin(path),path);
  const resolve=path=>page.evaluate(path=>window.fixture.resolve(path),path);
  const present=async id=>{await page.waitForFunction(id=>window.calls.native.some(r=>r.mediaId===id&&!window.calls.nativeRelease.some(released=>released.requestId===r.requestId)),id);await page.evaluate(id=>window.present(window.calls.native.filter(r=>r.mediaId===id&&!window.calls.nativeRelease.some(released=>released.requestId===r.requestId)).at(-1)),id);};
  await present('initial');await page.waitForFunction(()=>window.initialFinished===true);assert.equal(await page.evaluate(()=>window.calls.cancel.length),0);
  console.log('PASS StrictMode effect replay preserves the one startup load and its scoped ownership');
  await begin('A');await page.waitForFunction(()=>window.pending.A);await resolve('A');await present('A');await page.waitForFunction(()=>window.finished.A===true);
  await begin('slow');await page.waitForFunction(()=>window.pending.slow);await page.evaluate(()=>window.fixture.p.addMarker('edit while loading','amber'));
  assert.equal(await page.locator('#current').textContent(),'A');assert.equal(await page.locator('#markers').textContent(),'1');
  await page.locator('#fullscreen').click();assert.equal(await page.locator('body').getAttribute('data-fullscreen'),'yes');
  await page.keyboard.press('Escape');await page.waitForFunction(()=>window.finished.slow===false&&!window.fixture.p.pendingLoad);
  assert.equal(await page.evaluate(()=>window.escapeView),0);assert.equal(await page.locator('#current').textContent(),'A');
  await resolve('slow');await page.waitForFunction(()=>window.calls.release.includes('slow'));assert.equal(await page.locator('#current').textContent(),'A');
  console.log('PASS Escape cancels deferred probe immediately, retains live review and ignores/releases late result');

  await begin('C');await page.waitForFunction(()=>window.pending.C);await resolve('C');await present('C');await page.waitForFunction(()=>window.finished.C===true);
  await begin('late');await page.waitForFunction(()=>window.pending.late);await page.evaluate(()=>window.fixture.p.addMarker('C latest edit','amber'));
  await page.getByRole('button',{name:'A.mov',exact:true}).click();await page.waitForFunction(()=>window.fixture.p.media?.id==='A');await present('A');await page.waitForFunction(()=>!window.fixture.p.pendingLoad);
  await resolve('late');await page.waitForFunction(()=>window.calls.release.includes('late'));
  assert.equal(await page.locator('#current').textContent(),'A');assert.equal(await page.locator('#markers').textContent(),'1');
  assert.equal(await page.evaluate(()=>window.fixture.tabs.tabs.find(t=>t.id==='C').review.markers[0].text),'C latest edit');
  console.log('PASS tab switching supersedes pending load and snapshots edits made during probing');

  await begin('hung');await page.waitForFunction(()=>window.pending.hung);await resolve('hung');await page.waitForFunction(()=>window.calls.native.some(r=>r.mediaId==='hung'));
  await page.keyboard.press('Escape');await page.waitForFunction(()=>window.finished.hung===false&&!window.fixture.p.pendingLoad);
  assert.equal(await page.locator('#current').textContent(),'hung');assert.ok(await page.evaluate(()=>window.fixture.p.playbackCancelled&&window.fixture.p.playbackError));
  const old=await page.evaluate(()=>window.calls.native.filter(r=>r.mediaId==='hung').at(-1));
  assert.ok(await page.evaluate(id=>window.calls.nativeRelease.some(r=>r.requestId===id),old.requestId));
  await page.evaluate(request=>window.present(request),old);await wait(20);assert.equal(await page.evaluate(()=>window.fixture.p.ready),false);
  assert.ok(await page.evaluate(()=>window.fixture.tabs.tabs.some(t=>t.id==='A')));
  console.log('PASS decoder cancellation frees hung native invocation, retains previous tabs and rejects stale presentation');

  await begin('primarySlow');await page.waitForFunction(()=>window.pending.primarySlow);await page.evaluate(()=>window.fixture.compare('secondarySlow'));await page.waitForFunction(()=>window.pending.secondarySlow);
  await page.locator('#b-focus').focus();await page.keyboard.press('Escape');await page.waitForFunction(()=>!window.fixture.c.pendingLoad);
  assert.ok(await page.evaluate(()=>window.fixture.p.pendingLoad));await page.locator('#fullscreen').focus();await page.keyboard.press('Escape');await page.waitForFunction(()=>!window.fixture.p.pendingLoad);
  assert.equal(await page.evaluate(()=>window.escapeView),0);assert.deepEqual(errors,[]);
  console.log('PASS independent comparison cancellation and Escape priority preserve unrelated primary work');

  await begin('unrelated');await page.waitForFunction(()=>window.pending.unrelated);
  await page.waitForFunction(()=>window.fixture.p.pendingLoad);
  await page.evaluate(()=>window.fixture.tabs.close('initial'));
  assert.ok(await page.evaluate(()=>window.fixture.p.pendingLoad),'Closing an unrelated inactive tab must keep the current probe.');
  await page.keyboard.press('Escape');await page.waitForFunction(()=>window.finished.unrelated===false);
  await page.getByRole('button',{name:'A.mov',exact:true}).click();await present('A');await page.waitForFunction(()=>!window.fixture.p.pendingLoad);
  await page.evaluate(()=>{
    window.saveWaiters=[];const save=window.testDesktop.saveReview;
    window.testDesktop.saveReview=(...args)=>new Promise(resolve=>window.saveWaiters.push(()=>resolve(save(...args))));
    window.closedA=false;window.closedC=false;
    void window.fixture.tabs.close('A').then(()=>window.closedA=true);
    void window.fixture.tabs.close('C').then(()=>window.closedC=true);
  });
  for(let i=0;i<30;i++){await page.evaluate(()=>window.saveWaiters.splice(0).forEach(resolve=>resolve()));await wait(20);}
  await page.waitForFunction(()=>window.closedA&&window.closedC&&!['A','C'].includes(window.fixture.p.media?.id));
  assert.equal(await page.evaluate(()=>window.fixture.tabs.tabs.some(tab=>['A','C'].includes(tab.id))),false);
  console.log('PASS deferred concurrent closes never reactivate a closed tab; unrelated tab closes preserve pending work');
} catch(reason) {
  if(diagnosticPage) console.error(await diagnosticPage.evaluate(()=>({media:window.fixture?.p.media?.id,error:window.fixture?.p.error,pending:window.fixture?.p.pendingLoad?.mediaId,tabs:window.fixture?.tabs.tabs.map(tab=>({id:tab.id,path:tab.media.path})),native:window.calls.native,released:window.calls.nativeRelease,saved:window.calls.saved.map(item=>item.id)})));
  throw reason;
} finally {await browser?.close();server.kill()}
