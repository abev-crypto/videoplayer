import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { observeNativeIpc } from "./native-ipc-recorder.mjs";
import {chooseNativeChrome,chooseNativeComparison,revealNativeHeader,setNativeEffects,resetNativeInputs,restoreNativeInputs,testUiDefaults} from './native-ui-helpers.mjs';

// Run only in the parent's exclusive native acceptance slot. Generated media
// only; no installer, user-media edits, clipboard, or external UI automation.
const root=fileURLToPath(new URL("..",import.meta.url));
const output=join(root,"output/playwright",`backlog-native-${Date.now()}`);mkdirSync(output,{recursive:true});
const a=join(output,"A-wide.mp4"),b=join(output,"B-square.mp4");
for(const [file,size,rate]of[[a,"384x216",30],[b,"240x240",24]])execFileSync(process.env.FRAME_FFMPEG_PATH||join(root,"src-tauri/target/release/tools/ffmpeg.exe"),["-hide_banner","-loglevel","error","-nostdin","-y","-f","lavfi","-i",`testsrc2=s=${size}:r=${rate}:d=14`,"-c:v","libx264","-pix_fmt","yuv420p",file],{windowsHide:true});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),endpoint="http://127.0.0.1:9240";
let child,browser,page,preferences,wasMaximized=false,recentBefore;const errors=[],measurements={};
const recentPath=join(process.env.APPDATA,"local.frame.reviewplayer/recent-files.json");
let savedInputs;
const invoke=(command,args={})=>page.evaluate(({command,args})=>window.__TAURI_INTERNALS__.invoke(command,args),{command,args});
const state=()=>page.evaluate(()=>window.__backlog);
async function reveal(){await revealNativeHeader(page);}
async function more(group,label){if(label==='Visual effects')return setNativeEffects(page,browser,!(await invoke('get_ui_preferences')).visualEffects);return chooseNativeChrome(page,label==='Reset HUD positions'?'Reset overlay positions':label);}
async function mode(value){await chooseNativeComparison(page,value);await presented(['vertical','pip'].includes(value)?'split':value);}
async function presented(expectedMode){await page.waitForFunction(expectedMode=>{
  const r=window.__backlog,s=r.sent.at(-1);if(!s||(expectedMode&&s.mode!==expectedMode)||!r.scenes.some(event=>event.sceneId===s.sceneId&&event.ready&&!event.error))return false;
  const app=document.querySelector('.app').getBoundingClientRect();
  return s.planes.every(plane=>{
    const image=document.querySelector(plane.slot==='primary'?'.primary-slot .media-plane':'.comparison-picture > .native-video-picture')?.getBoundingClientRect();
    const view=document.querySelector(plane.slot==='primary'?'.primary-slot .preview':'.comparison-picture')?.getBoundingClientRect();
    if(!image||!view)return false;
    const x=Math.max(view.x,app.x),y=Math.max(view.y,app.y),clip={x,y,width:Math.max(0,Math.min(view.right,app.right)-x),height:Math.max(0,Math.min(view.bottom,app.bottom)-y)};
    return ['x','y','width','height'].every(key=>Math.abs(plane.imageRect[key]-image[key])<1&&Math.abs(plane.clipRect[key]-clip[key])<1);
  });
},expectedMode);}
async function drop(path,primary=false){await reveal();const target=page.locator(primary?'.add-tab':'.video-stage'),box=await target.boundingBox(),ratio=await page.evaluate(()=>devicePixelRatio||1);await invoke('plugin:event|emit',{event:'tauri://drag-drop',payload:{paths:[path],position:{x:(box.x+box.width/2)*ratio,y:(box.y+box.height/2)*ratio}}});}
async function ready(slot,name){await page.waitForFunction(({slot,name})=>{const s=window.__backlog.latest[slot],element=document.querySelector(slot==='primary'?'.primary-slot .native-video-picture':'.comparison .native-video-picture');return s?.ready&&!s.error&&element?.getAttribute('aria-label')===(slot==='primary'?name:`Comparison: ${name}`)}, {slot,name});await presented();if(slot==='primary')await page.getByRole('button',{name:'Pause',exact:true}).waitFor();if(slot==='primary'&&(await state()).latest.primary.playing){await page.keyboard.press('Space');await page.waitForFunction(()=>!window.__backlog.latest.primary.playing);}}
try{
  assert.equal(Number(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count'],{encoding:'utf8',windowsHide:true})),0,'Close FRAME before this acceptance slot.');
  recentBefore=existsSync(recentPath)?readFileSync(recentPath):null;
  child=spawn(join(root,'src-tauri/target/release/frame-review-player.exe'),[],{cwd:root,windowsHide:true,env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port=9240'}});
  for(let i=0;i<150;i++){try{if((await fetch(endpoint+'/json/version')).ok)break}catch{}if(child.exitCode!==null)throw Error('FRAME exited before CDP became available.');await wait(100)}
  browser=await chromium.connectOverCDP(endpoint);page=browser.contexts()[0].pages()[0];page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
  await page.waitForFunction(()=>Boolean(document.querySelector('.app'))&&typeof window.__TAURI_INTERNALS__?.invoke==='function');preferences=await invoke('get_ui_preferences');wasMaximized=await invoke('plugin:window|is_maximized',{label:'main'});await invoke('player_window_action',{action:'exitFullscreen'});if(wasMaximized)await invoke('player_window_action',{action:'toggleMaximize'});
  await page.evaluate(observeNativeIpc);
  await page.evaluate(async()=>{
    const r=window.__backlog={latest:{},states:[],scenes:[],sent:[],loads:[],controls:[],hudGeometry:[],hudNotifications:0,pendingPrefs:0,lastPrefsAt:performance.now()};
    window.addEventListener('videotape-glass-geometry',()=>r.hudNotifications++);
    const observer=new MutationObserver(changes=>{for(const change of changes){const element=change.target;if(!(element instanceof HTMLElement)||element.getAttribute('aria-label')!=='Comparison controls')continue;const box=element.getBoundingClientRect(),style=getComputedStyle(element);r.hudGeometry.push({at:performance.now(),rect:{x:box.x,y:box.y,width:box.width,height:box.height},paint:style.backgroundColor,blur:style.backdropFilter,border:style.borderTopWidth});}});observer.observe(document.querySelector('.app'),{subtree:true,attributes:true,attributeFilter:['style']});
    window.addEventListener('frame-test-ipc',event=>{
      const {command,args,at,promise}=event.detail;
      if(command==='native_load')r.loads.push(args.request);
      if(command==='native_control')r.controls.push({...args.request,at});
      if(command==='native_scene'){const record={...args.request,submittedAt:at,queuedAt:null};r.sent.push(record);Promise.resolve(promise).then(()=>record.queuedAt=performance.now(),()=>{});}
      if(['set_ui_preferences','patch_ui_preferences'].includes(command)){
        r.pendingPrefs++;r.lastPrefsAt=at;
        const settled=()=>{r.pendingPrefs--;r.lastPrefsAt=performance.now()};
        Promise.resolve(promise).then(settled,settled);
      }
    });
    for(const [event,key]of[['native-playback-state','states'],['native-scene-state','scenes']]){const handler=window.__TAURI_INTERNALS__.transformCallback(event=>{const item={at:performance.now(),...event.payload};r[key].push(item);if(key==='states')r.latest[item.slot]=item;});await window.__TAURI_INTERNALS__.invoke('plugin:event|listen',{event,target:{kind:'Any'},handler});}
  });
  savedInputs=await resetNativeInputs(page);await invoke('patch_ui_preferences',{patch:testUiDefaults});await more('Interface','Classic controls');await more('Interface','Always show bars');await more('View','Reset HUD positions');await drop(a,true);await ready('primary',basename(a));await drop(b);await ready('secondary',basename(b));
  const timeMode=page.getByRole('button',{name:'Switch time display',exact:true});if(await timeMode.getAttribute('aria-pressed')==='true')await timeMode.click();
  for(const [value,label,native]of[['split','Side by side','split'],['vertical','Stacked','split'],['pip','Picture in picture','split'],['overlay','Overlay','overlay'],['wipe','Wipe','wipe'],['difference','Difference','difference']]){await mode(value,label);const r=await state();assert.equal(r.sent.at(-1).mode,native);assert.equal(r.sent.at(-1).planes.length,2);assert.equal(r.loads.length,2,'Changing layout must reuse both native decoders.');}
  console.log('PASS shared comparison picker exposes all six layouts with native presentation and no decoder reload');
  await mode('split','Side by side');
  const menuHasPatch=async(box,present)=>{
    await page.waitForFunction(({box,present})=>Boolean(window.__backlog.sent.at(-1)?.glass?.regions.some(region=>['x','y','width','height'].every(key=>Math.abs(region[key]-box[key])<1)))===present,{box,present});await presented();
  };
  await page.getByLabel('Export & more',{exact:true}).click();const moreBox=await page.locator('.more-panel').boundingBox();await menuHasPatch(moreBox,true);
  await page.getByLabel('Export & more',{exact:true}).click();await menuHasPatch(moreBox,false);
  await page.locator('.primary-slot .preview').click({button:'right'});const context=page.getByRole('menu',{name:'Video actions',exact:true});await context.waitFor();
  assert.equal(await page.locator('.app .frame-context-menu').count(),1);const contextBox=await context.boundingBox();await menuHasPatch(contextBox,true);
  await page.keyboard.press('Escape');await menuHasPatch(contextBox,false);
  assert.equal(await page.evaluate(()=>{
    const regions=window.__backlog.sent.at(-1)?.glass?.regions??[];
    return Array.from(document.querySelectorAll('details:not([open]) .popover')).some(element=>{const box=element.getBoundingClientRect();return box.width>0&&box.height>0&&regions.some(region=>['x','y','width','height'].every(key=>Math.abs(region[key]-box[key])<1));});
  }),false);
  console.log('PASS native glass follows visible menus and App portals, leaving no closed-menu patches');
  await mode('split','Side by side');await page.getByRole('button',{name:'Toggle grid',exact:true}).click();assert.equal(await page.locator('.video-grid').count(),2);await page.getByRole('button',{name:'Toggle grid',exact:true}).click({button:'right'});await page.getByRole('button',{name:'Enter exact Grid line width',exact:true}).click({button:'right'});await page.getByRole('textbox',{name:'Grid line width value',exact:true}).fill('2.5');await page.keyboard.press('Enter');await page.keyboard.press('Escape');assert.deepEqual(await page.locator('.video-grid g').evaluateAll(nodes=>[...new Set(nodes.map(node=>node.getAttribute('stroke-width')))]),['2.5']);
  await page.getByRole('button',{name:'Flip horizontally',exact:true}).click();await page.waitForFunction(()=>window.__backlog.sent.at(-1)?.flipX===true);await presented();const identities=(await state()).latest;measurements.flip={requests:[identities.primary.requestId,identities.secondary.requestId],scene:(await state()).sent.at(-1)};
  await mode('overlay','Overlay');assert.equal(await page.locator('.video-grid').count(),1);await mode('wipe','Wipe');assert.equal(await page.locator('.video-grid').count(),1);
  const wipe=page.getByRole('slider',{name:'Wipe boundary',exact:true}),box=await wipe.boundingBox(),prior=Number(await wipe.getAttribute('aria-valuenow'));await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x-70,box.y+box.height/2,{steps:5});await page.keyboard.press('Escape');await page.mouse.up();assert.equal(Number(await wipe.getAttribute('aria-valuenow')),prior);
  console.log('PASS shared flip/grid geometry reaches native scenes, overlays draw one grid and wipe Escape restores its boundary');
  await mode('split','Side by side');const jump=page.getByRole('textbox',{name:'Go to time',exact:true});await jump.fill('1');await jump.press('Enter');await jump.blur();await page.waitForFunction(()=>Math.abs(window.__backlog.latest.primary?.time-1)<.05);
  await page.locator('button[aria-label="Play"]:visible').first().click();await page.waitForFunction(()=>window.__backlog.latest.primary?.playing&&window.__backlog.latest.secondary?.playing);const start=await page.evaluate(()=>({at:performance.now(),a:window.__backlog.latest.primary.time,b:window.__backlog.latest.secondary.time,loads:window.__backlog.loads.length}));
  await page.evaluate(()=>document.activeElement?.blur());await page.keyboard.down('q');await page.waitForFunction(()=>window.__backlog.sent.at(-1)?.mode==='overlay'&&window.__backlog.sent.at(-1).solo==='primary');await wait(2400);await page.keyboard.down('w');await page.waitForFunction(()=>window.__backlog.sent.at(-1)?.solo==='secondary');await wait(2800);await page.keyboard.up('w');await page.waitForFunction(()=>window.__backlog.sent.at(-1)?.solo==='primary');await page.keyboard.up('q');await page.waitForFunction(()=>window.__backlog.sent.at(-1)?.mode==='split'&&!window.__backlog.sent.at(-1).solo);const end=await page.evaluate(()=>({at:performance.now(),a:window.__backlog.latest.primary.time,b:window.__backlog.latest.secondary.time,loads:window.__backlog.loads.length}));
  measurements.peek={...end,seconds:(end.at-start.at)/1000,aAdvance:end.a-start.a,bAdvance:end.b-start.b,drift:end.b-end.a};assert.ok(measurements.peek.aAdvance>4.8&&measurements.peek.bAdvance>4.8&&Math.abs(measurements.peek.drift)<.15,JSON.stringify(measurements.peek));assert.equal(end.loads,start.loads);await page.locator('button[aria-label="Pause"]:visible').first().click();
  console.log('PASS five-second native Q/W peek keeps both presented clocks running and restores the prior layout without reload');
  await more('Interface','Simple controls');await page.locator('.app.is-floating').waitFor();await mode('pip','Picture in picture');await page.keyboard.press('Escape');const grip=page.getByRole('button',{name:'Move comparison view',exact:true});await grip.click({trial:true});const original=await page.locator('.comparison').boundingBox(),stage=await page.locator('.video-stage').boundingBox(),handle=await grip.boundingBox();await page.mouse.move(handle.x+10,handle.y+10);await page.mouse.down();await page.mouse.move(stage.x+5,stage.y+stage.height/2,{steps:6});await page.getByLabel('Dock comparison left',{exact:true}).waitFor();await page.keyboard.press('Escape');await page.mouse.up();assert.equal(await page.locator('.comparison-dock-preview').count(),0);assert.deepEqual(await page.locator('.comparison').boundingBox(),original);
  console.log('PASS Full-view placement previews a dock and Escape leaves the PiP layout unchanged');
  const hudGrip=page.getByRole('button',{name:'Move Comparison controls',exact:true});await hudGrip.click({trial:true});
  const hudHandle=await hudGrip.boundingBox();await presented();const nativeBefore=await page.evaluate(()=>{window.__backlog.hudGeometry=[];window.__backlog.hudNotifications=0;return window.__backlog.sent.length});
  await page.mouse.move(hudHandle.x+hudHandle.width/2,hudHandle.y+hudHandle.height/2);await page.mouse.down();
  await page.mouse.move(hudHandle.x+hudHandle.width/2-180,hudHandle.y+hudHandle.height/2+60,{steps:24});await page.mouse.up();await presented();
  measurements.hud=await page.evaluate(before=>{const r=window.__backlog;return{moves:r.hudGeometry.length,nativeSceneSubmissions:r.sent.length-before,nativeGeometryNotifications:r.hudNotifications,records:r.hudGeometry}},nativeBefore);
  assert.ok(measurements.hud.moves>=15,JSON.stringify(measurements.hud));assert.equal(measurements.hud.nativeSceneSubmissions,0,'HUD placement must not redraw an independent native background.');assert.equal(measurements.hud.nativeGeometryNotifications,0);
  for(const sample of measurements.hud.records){assert.equal(sample.blur,'none');assert.match(sample.paint,/rgba/);assert.notEqual(sample.border,'0px');}
  console.log('PASS 24 actual HUD moves keep DOM paint/border together with zero native geometry notifications or scene submissions',measurements.hud);
  await more('Interface','Visual effects');await page.locator('.app.effects-off').waitFor();await page.waitForFunction(()=>!window.__backlog.sent.at(-1)?.glass&&!window.__backlog.sent.at(-1)?.letterbox);await presented();await more('Interface','Visual effects');await page.locator('.app.has-effects').waitFor();await page.waitForFunction(()=>window.__backlog.sent.at(-1)?.glass?.regions.length>0&&window.__backlog.sent.at(-1)?.letterbox);await presented();assert.deepEqual(errors,[]);console.log('PASS native video-backed glass switches off/on through actual scene commands');
  writeFileSync(join(output,'events.json'),JSON.stringify(await state(),null,2));writeFileSync(join(output,'measurements.json'),JSON.stringify(measurements,null,2));
}catch(error){if(page&&!page.isClosed())writeFileSync(join(output,'failure.json'),JSON.stringify({error:String(error),records:await state().catch(()=>null)},null,2));throw error}
finally{
  if(page&&!page.isClosed()){
    try{await page.waitForFunction(()=>window.__backlog?.pendingPrefs===0&&performance.now()-window.__backlog.lastPrefsAt>=200);if(preferences)await invoke('set_ui_preferences',{preferences});await restoreNativeInputs(page,savedInputs);savedInputs=null;if(Boolean(await invoke('plugin:window|is_maximized',{label:'main'}))!==Boolean(wasMaximized))await invoke('player_window_action',{action:'toggleMaximize'});await invoke('plugin:window|close',{label:'main'});for(let i=0;i<100&&child?.exitCode===null;i++)await wait(100)}catch{}
  }
  await browser?.close().catch(()=>{});if(child?.exitCode===null){child.kill();for(let i=0;i<100&&child.exitCode===null;i++)await wait(25);}
  if(recentBefore!==undefined){if(recentBefore)writeFileSync(recentPath,recentBefore);else if(existsSync(recentPath))unlinkSync(recentPath);}
}
