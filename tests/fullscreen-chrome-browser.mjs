import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url)),output=join(root,'output/fullscreen-chrome-browser');
mkdirSync(output,{recursive:true});
writeFileSync(join(output,'index.html'),`<!doctype html><html><body><div id="root"></div><script type="module">
import React,{useState,useRef}from'react';import{createRoot}from'react-dom/client';
import{usePlayerChrome}from'/src/hooks/usePlayerChrome.ts';
import{toggleWindowFullscreen,exitWindowFullscreen,togglePlayerMaximized,restorePlayerWindow,dragPlayerWindow}from'/src/infrastructure/windowPresentation.ts';
import'/src/styles.css';import'/src/components/chrome-motion.css';
window.isTauri=true;const callbacks={},listeners={};let serial=0;
window.native={maximized:false,fullscreen:false};window.calls=[];window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
window.emit=(event,payload)=>{for(const id of listeners[event]??[])callbacks[id]?.({event,id,payload})};
window.present=state=>{window.native={...window.native,...state};window.emit('player-window-presentation',window.native)};
window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback:callback=>{callbacks[++serial]=callback;return serial},unregisterCallback:id=>delete callbacks[id],invoke:async(command,args)=>{
 window.calls.push({command,args});
 if(command==='plugin:event|listen'){(listeners[args.event]??=[]).push(args.handler);return args.handler;}
 if(command==='plugin:event|unlisten'){listeners[args.event]=listeners[args.event]?.filter(id=>id!==args.eventId);return;}
 if(command==='plugin:window|is_fullscreen')return window.native.fullscreen;
 if(command==='plugin:window|is_maximized')return window.native.maximized;
 if(command==='player_window_action'){
   if(args.action==='toggleFullscreen'){if(!window.native.fullscreen)window.beforeMax=window.native.maximized;window.present({fullscreen:!window.native.fullscreen,maximized:window.native.fullscreen?window.beforeMax:false});}
   if(args.action==='exitFullscreen')window.present({fullscreen:false,maximized:window.beforeMax??false});
   if(args.action==='toggleMaximize')window.present({fullscreen:false,maximized:!window.native.maximized});
   if(args.action==='restore')window.present({fullscreen:false,maximized:false});
   return window.native;
 }
 if(command==='drag_player_window')return true;
 return null;
}};
function Fixture(){
 const[settings,setSettings]=useState({controlsStyle:'classic',fullscreenControlsStyle:'classic',barsVisibility:'always',simpleBarsVisibility:'hover',fullscreenBarsVisibility:'hover',animation:'slide',locked:false}),viewer=useRef(null),floating=useRef(null);
 const c=usePlayerChrome({...settings,floatingRef:floating,focusViewer:()=>viewer.current?.focus({preventScroll:true})});
 window.fixture={c,setSettings:patch=>setSettings(previous=>({...previous,...patch})),toggleWindowFullscreen,exitWindowFullscreen,togglePlayerMaximized,restorePlayerWindow,dragPlayerWindow};
 const classes='app '+(c.overlay?'is-overlay ':'')+(c.fullscreen?'is-fullscreen ':'')+(c.controlsStyle==='floating'?'is-floating ':'')+(c.headerVisible?'header-visible ':'')+(c.controlsVisible?'controls-visible ':'');
 return React.createElement('div',{className:classes,'data-chrome-animation':settings.animation},
  React.createElement('header',{ref:c.headerRef,className:'topbar',inert:!c.headerVisible},
   React.createElement('button',{onClick:()=>void toggleWindowFullscreen(),'aria-label':'Fullscreen'},'Fullscreen'),
   React.createElement('details',null,React.createElement('summary',null,'Menu'),React.createElement('div',null,'Menu content'))),
  React.createElement('main',{className:'video-stage'},React.createElement('div',{ref:viewer,tabIndex:0,id:'viewer',style:{width:'100%',height:'100%'}})),
  React.createElement('footer',{ref:c.bottomRef,className:'bottom-chrome',inert:!c.controlsVisible},React.createElement('input',{'aria-label':'Edit time'})),
  c.controlsStyle==='floating'&&React.createElement('div',{ref:floating,className:'floating-controls',inert:!c.controlsVisible,style:{left:12,top:200}},React.createElement('button',null,'Simple transport')));
}
createRoot(document.getElementById('root')).render(React.createElement(Fixture));
</script></body></html>`);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),origin='http://127.0.0.1:5297';
let server,browser,page;const errors=[],checks=[];
const check=message=>{checks.push(message);console.log('PASS '+message)};
try{
 server=spawn(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5297','--strictPort'],{cwd:root,windowsHide:true,stdio:'ignore'});
 for(let n=0;n<80;n++){try{if((await fetch(origin)).ok)break}catch{}await wait(100)}
 browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage({viewport:{width:1000,height:700}});page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
 await page.goto(origin+'/output/fullscreen-chrome-browser/index.html');await page.waitForFunction(()=>window.fixture?.c.headerVisible);
 await page.getByRole('button',{name:'Fullscreen',exact:true}).click();await page.waitForFunction(()=>window.fixture.c.fullscreen);await page.mouse.move(500,350);
 await page.waitForFunction(()=>!window.fixture.c.headerVisible&&!window.fixture.c.controlsVisible);
 assert.equal(await page.locator('.topbar').evaluate(element=>element.inert),true);assert.equal(await page.locator('.bottom-chrome').evaluate(element=>element.inert),true);
 assert.equal(await page.locator('.topbar').evaluate(element=>getComputedStyle(element).pointerEvents),'none');
 check('Classic fullscreen hides both bars after activation and outside motion; hidden regions are inert and reject pointer input');

 await page.mouse.move(500,2);await page.waitForFunction(()=>window.fixture.c.headerVisible&&window.fixture.c.controlsVisible);
 await page.locator('summary').click();await page.mouse.move(500,350);await wait(420);assert.equal(await page.locator('details').evaluate(element=>element.open),true);assert.equal(await page.evaluate(()=>window.fixture.c.headerVisible),true);
 await page.locator('details').evaluate(element=>element.open=false);await page.waitForFunction(()=>!window.fixture.c.headerVisible&&!window.fixture.c.controlsVisible);
 await page.evaluate(()=>window.fixture.setSettings({locked:true}));await page.waitForFunction(()=>window.fixture.c.headerVisible);await page.evaluate(()=>window.fixture.setSettings({locked:false}));await page.waitForFunction(()=>!window.fixture.c.headerVisible);
 check('menu and active gesture pin fullscreen bars only while open/active, then restore hover hiding');

 await page.evaluate(()=>window.fixture.setSettings({controlsStyle:'floating',fullscreenControlsStyle:'classic'}));assert.equal(await page.evaluate(()=>window.fixture.c.controlsStyle),'classic');
 await page.evaluate(()=>window.fixture.exitWindowFullscreen());await page.waitForFunction(()=>!window.fixture.c.fullscreen&&window.fixture.c.controlsStyle==='floating');
 await page.evaluate(()=>window.fixture.toggleWindowFullscreen());await page.waitForFunction(()=>window.fixture.c.fullscreen&&window.fixture.c.controlsStyle==='classic');
 await page.evaluate(()=>window.fixture.setSettings({fullscreenControlsStyle:'floating'}));await page.waitForFunction(()=>window.fixture.c.controlsStyle==='floating');await page.mouse.move(500,350);await page.waitForFunction(()=>!window.fixture.c.headerVisible&&!window.fixture.c.controlsVisible);
 await page.evaluate(()=>window.fixture.exitWindowFullscreen());await page.waitForFunction(()=>!window.fixture.c.fullscreen&&window.fixture.c.controlsStyle==='floating');
 assert.equal(await page.evaluate(()=>window.fixture.c.controlsStyle),'floating');
 check('fullscreen uses its independent saved Classic/Simple style and returns to the unchanged window style on exit');

 await page.evaluate(()=>window.fixture.setSettings({controlsStyle:'classic',barsVisibility:'hover',fullscreenControlsStyle:'classic'}));await page.mouse.move(500,350);await page.waitForFunction(()=>!window.fixture.c.headerVisible);
 await page.evaluate(()=>window.fixture.toggleWindowFullscreen());await page.waitForFunction(()=>window.fixture.c.fullscreen);await page.waitForFunction(()=>!window.fixture.c.headerVisible&&!window.fixture.c.controlsVisible);
 await page.evaluate(()=>window.fixture.exitWindowFullscreen());await page.waitForFunction(()=>!window.fixture.c.fullscreen);await page.waitForFunction(()=>!window.fixture.c.headerVisible&&!window.fixture.c.controlsVisible);
 await page.keyboard.press('Tab');await page.waitForFunction(()=>window.fixture.c.controlsVisible&&document.activeElement?.id==='viewer');
 await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement?.id),'viewer');await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement?.id),'viewer');
 await page.getByRole('textbox',{name:'Edit time',exact:true}).focus();await page.evaluate(()=>document.addEventListener('keydown',event=>{if(event.key==='Tab')window.editorTabPrevented=event.defaultPrevented},{once:true}));await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>window.editorTabPrevented),false);
 await page.evaluate(()=>document.activeElement?.blur());
 check('hover-to-hover fullscreen transitions hide again; visible/hidden Tab focuses only the viewer while explicit editor Tab remains native');

 await page.evaluate(()=>window.fixture.toggleWindowFullscreen());await page.waitForFunction(()=>window.fixture.c.fullscreen);const beforeDrag=await page.evaluate(()=>window.calls.filter(call=>call.command==='drag_player_window').length);await page.evaluate(()=>window.fixture.dragPlayerWindow());assert.equal(await page.evaluate(()=>window.calls.filter(call=>call.command==='drag_player_window').length),beforeDrag);
 await page.evaluate(()=>window.fixture.togglePlayerMaximized());await page.waitForFunction(()=>!window.fixture.c.fullscreen&&window.fixture.c.maximized);await page.evaluate(()=>window.fixture.restorePlayerWindow());await page.waitForFunction(()=>!window.fixture.c.maximized);
 await page.evaluate(()=>window.fixture.dragPlayerWindow());assert.equal(await page.evaluate(()=>window.calls.filter(call=>call.command==='drag_player_window').length),beforeDrag+1);
 assert.equal(await page.evaluate(()=>window.calls.some(call=>call.command==='plugin:window|set_fullscreen'||call.command==='plugin:window|toggle_maximize'||call.command==='plugin:window|start_dragging')),false);
 check('window actions use the serialized native boundary and fullscreen drag is rejected before dispatch');

 await page.evaluate(()=>window.fixture.c.hideSoon());await page.mouse.move(500,350);await page.waitForFunction(()=>!window.fixture.c.headerVisible);
 for(const animation of ['none','fade','slide']){
  await page.evaluate(animation=>window.fixture.setSettings({animation}),animation);
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.topbar')).visibility==='hidden');
  const hidden=await page.locator('.topbar').evaluate(element=>({transition:getComputedStyle(element).transitionDuration,transform:getComputedStyle(element).transform,visibility:getComputedStyle(element).visibility,pointer:getComputedStyle(element).pointerEvents}));
  assert.equal(hidden.visibility,'hidden');assert.equal(hidden.pointer,'none');
  if(animation==='none'){assert.equal(hidden.transition,'0s');assert.equal(hidden.transform,'none');}
  if(animation==='fade'){assert.equal(hidden.transition,'0s');assert.equal(hidden.transform,'none');}
  if(animation==='slide')assert.notEqual(hidden.transform,'none');
  for(let n=0;n<4;n++){await page.mouse.move(500,2);await page.mouse.move(500,350);}
  await page.waitForFunction(()=>!window.fixture.c.headerVisible);
 }
 await page.evaluate(()=>window.fixture.setSettings({controlsStyle:'floating',animation:'slide'}));await page.mouse.move(500,350);await page.waitForFunction(()=>!window.fixture.c.controlsVisible);
 assert.equal(await page.locator('.floating-controls').evaluate(element=>element.inert),true);await page.waitForFunction(()=>Math.round(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.floating-controls')).transform).m42)===12);
 await page.mouse.move(500,699);await page.waitForFunction(()=>window.fixture.c.controlsVisible);await page.waitForFunction(()=>getComputedStyle(document.querySelector('.floating-controls')).transform==='none');
 await page.mouse.move(500,350);await page.waitForFunction(()=>!window.fixture.c.controlsVisible);await page.evaluate(()=>window.fixture.setSettings({animation:'fade'}));assert.equal(await page.locator('.floating-controls').evaluate(element=>getComputedStyle(element).transform),'none');
 await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await page.locator('.topbar').evaluate(element=>getComputedStyle(element).transitionDuration),'0s');assert.equal(await page.locator('.floating-controls').evaluate(element=>getComputedStyle(element).transitionDuration),'0s');
 check('None/Fade/Slide change presentation only, rapid edge motion settles hidden, and reduced motion disables transitions');
 assert.deepEqual(errors,[]);writeFileSync(join(output,'results.json'),JSON.stringify({checks:checks.length,results:checks,nativeOSWindowChanged:false},null,2));
}finally{await browser?.close();server?.kill()}
