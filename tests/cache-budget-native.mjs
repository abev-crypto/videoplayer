import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,existsSync,mkdirSync,copyFileSync,unlinkSync,readdirSync,statSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {chromium} from 'playwright';
import {observeNativeIpc} from './native-ipc-recorder.mjs';
const original=process.env.FRAME_CACHE_SOURCE;
assert.ok(original?.trim(),'Set FRAME_CACHE_SOURCE to a short, high-bitrate local MOV fixture.');
const root=resolve('.'),folder=join(root,'output/playwright','cache-budget-'+Date.now());mkdirSync(folder,{recursive:true});
assert.equal(Number(execFileSync('powershell.exe',['-NoProfile','-Command','@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count'],{encoding:'utf8',windowsHide:true})),0,'Close Videotape before native cache acceptance.');
const originalBefore=statSync(original),source=join(folder,'A.mov');copyFileSync(original,source);
const peers=['B','C','D'].map((name,index)=>{const path=join(folder,name+'.mp4');execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-f','lavfi','-i',`color=c=${['red','green','blue'][index]}:s=320x180:r=30:d=5`,'-c:v','libx264','-preset','ultrafast',path],{windowsHide:true});return path;});
const data=join(process.env.APPDATA,'local.frame.reviewplayer'),backups=new Map();
for(const name of ['window-settings.json','performance-settings.json','recent-files.json']){const path=join(data,name);backups.set(path,existsSync(path)?readFileSync(path):null);}
for(const name of ['playback-positions','source-views'])if(existsSync(join(data,name)))for(const file of readdirSync(join(data,name))){const path=join(data,name,file);if(statSync(path).isFile())backups.set(path,readFileSync(path));}
writeFileSync(join(data,'performance-settings.json'),JSON.stringify({mode:'auto',cacheMiB:1024,aheadSeconds:2,decoderThreads:0,showBuffered:true}));
let child,browser,page,failure;const touched=new Set(),report={stages:[]},wait=ms=>new Promise(r=>setTimeout(r,ms));
const invoke=(command,args={})=>page.evaluate(({command,args})=>window.__TAURI_INTERNALS__.invoke(command,args),{command,args});
async function until(read,test,message){for(let i=0;i<350;i++){const result=await read();if(test(result))return result;await wait(50);}throw Error(message);}
try{
 child=spawn(join(root,'src-tauri/target/release/frame-review-player.exe'),[source],{windowsHide:true,env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port=9271'}});
 await until(async()=>{try{return(await fetch('http://127.0.0.1:9271/json/version')).ok;}catch{return false;}},Boolean,'Player did not start');
 browser=await chromium.connectOverCDP('http://127.0.0.1:9271');page=browser.contexts()[0].pages()[0];page.setDefaultTimeout(22000);
 await page.locator('.primary-slot .native-video-picture').waitFor();await invoke('patch_ui_preferences',{patch:{controlsStyle:'classic',barsVisibility:'always',timeDisplay:'timecode',visualEffects:false}});
 await page.evaluate(observeNativeIpc);await page.evaluate(async()=>{window.cacheCheck={states:{},loads:[]};window.addEventListener('frame-test-ipc',event=>{if(event.detail.command==='native_load')window.cacheCheck.loads.push(event.detail.args.request);});const handler=window.__TAURI_INTERNALS__.transformCallback(event=>window.cacheCheck.states[event.payload.slot]=event.payload);await window.__TAURI_INTERNALS__.invoke('plugin:event|listen',{event:'native-playback-state',target:{kind:'Any'},handler});});
 const jump=page.getByRole('textbox',{name:'Go to time',exact:true});await jump.fill('0');await jump.press('Enter');await jump.blur();
 const play=page.getByRole('button',{name:'Play',exact:true});if(await play.count())await play.click();
 await until(()=>page.evaluate(()=>window.cacheCheck.states.primary),state=>state?.ended&&!state.playing,'Short MOV did not reach EOF');
 const initial=await invoke('native_diagnostics',{slot:'primary'}),requestId=initial.requestId;
 assert.equal(initial.cacheReservationMiB,768);assert.ok(initial.cachedPacketBytes>192*1024*1024,'Fixture must hold more than one fixed slot to exercise real reclaim');report.stages.push({videos:1,primary:initial});
 await invoke('install_media_drop');
 for(let index=0;index<peers.length;index++){
  await page.evaluate(async path=>{const b=document.querySelector('.video-stage').getBoundingClientRect(),s=devicePixelRatio;await window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'native-media-drop',payload:{type:'drop',paths:[path],position:{x:(b.x+b.width*.5)*s,y:(b.y+b.height*.5)*s}}});},peers[index]);
  const slots=['primary','secondary','tertiary','quaternary'].slice(0,index+2);
  await until(()=>page.evaluate(()=>window.cacheCheck.states),states=>slots.every(slot=>states[slot]?.ready&&!states[slot]?.error),'Comparison did not present after cache reclaim');
  const diagnostics=await Promise.all(slots.map(slot=>invoke('native_diagnostics',{slot})));const primary=diagnostics[0];
  assert.equal(primary.requestId,requestId);assert.ok(Math.abs(primary.time-initial.time)<.04,'Repartition changed the paused source time');
  assert.equal(primary.cacheReservationMiB,768-192*(index+1));assert.ok(primary.cachedPacketBytes<=primary.cacheReservationMiB*1024*1024+16*1024*1024);
  assert.equal(diagnostics.reduce((sum,d)=>sum+d.cacheReservationMiB,0),768);report.stages.push({videos:index+2,diagnostics});
  for(const state of Object.values(await page.evaluate(()=>window.cacheCheck.states))){const view=await invoke('get_source_view',{id:state.mediaId});for(const name of ['source-views','playback-positions'])touched.add(join(data,name,view.key+'.json'));}
 }
 for(const slot of ['secondary','tertiary','quaternary'])await page.locator(`[data-comparison-slot="${slot}"]`).getByRole('button',{name:'Remove comparison',exact:true}).evaluate(element=>element.click());
 const final=await until(()=>invoke('native_diagnostics',{slot:'primary'}),value=>value.cacheReservationMiB===768,'Closing comparisons did not restore unused history');
 assert.equal(final.requestId,requestId);assert.equal(final.time,initial.time);report.restored=final;
 assert.equal(await page.evaluate(()=>window.cacheCheck.loads.filter(load=>load.slot==='primary').length),0,'Main source was reloaded');
 console.log('PASS real borrowed MOV history is reclaimed before one-to-four admission and restored after closing peers without reloading/seeking A');
}catch(error){failure=error;report.failure=String(error);if(page){report.state=await page.evaluate(()=>({states:window.cacheCheck?.states,error:document.querySelector('.notification-text')?.value})).catch(()=>null);await page.screenshot({path:join(folder,'failure.png')}).catch(()=>{});}}
finally{
 if(page&&!page.isClosed()){for(const state of Object.values(await page.evaluate(()=>window.cacheCheck?.states??{}))){const view=await invoke('get_source_view',{id:state.mediaId}).catch(()=>null);if(view)for(const name of ['source-views','playback-positions'])touched.add(join(data,name,view.key+'.json'));}try{await invoke('native_shutdown');}catch{}try{await invoke('plugin:window|destroy',{label:'main'});}catch{}}
 await browser?.close().catch(()=>{});if(child&&child.exitCode===null)await new Promise(resolve=>{child.once('exit',resolve);setTimeout(resolve,5000);});
 assert.ok(!child||child.exitCode!==null,'Test app did not close normally');
 for(const name of ['window-settings.json','performance-settings.json','recent-files.json']){const path=join(data,name),before=backups.get(path);if(before)writeFileSync(path,before);else if(existsSync(path))unlinkSync(path);}
 for(const path of touched){const before=backups.get(path);if(before)writeFileSync(path,before);else if(existsSync(path))unlinkSync(path);}
 assert.equal(statSync(original).size,originalBefore.size);assert.equal(statSync(original).mtimeMs,originalBefore.mtimeMs);
 writeFileSync(join(folder,'result.json'),JSON.stringify(report,null,2));console.log('Cache budget evidence: '+folder);
}
if(failure)throw failure;
