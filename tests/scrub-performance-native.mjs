import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,writeFileSync,readdirSync,unlinkSync,statSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {chromium} from 'playwright';
import {observeNativeIpc} from './native-ipc-recorder.mjs';
const sources=JSON.parse(process.env.FRAME_SCRUB_SOURCES||'[]');
assert.ok(Array.isArray(sources)&&sources.length&&sources.every(path=>typeof path==='string'&&path.trim()),'Set FRAME_SCRUB_SOURCES to a JSON array of local video paths.');
const root=resolve('.'),output=join(root,'output/playwright','scrub-performance-'+Date.now());mkdirSync(output,{recursive:true});
const executable=process.env.FRAME_NATIVE_EXECUTABLE||join(root,'src-tauri/target/release/frame-review-player.exe');
assert.equal(Number(execFileSync('powershell.exe',['-NoProfile','-Command','@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count'],{encoding:'utf8',windowsHide:true})),0,'Close Videotape before native source acceptance.');
const data=join(process.env.APPDATA,'local.frame.reviewplayer'),backups=new Map(),touched=new Set();
for(const name of ['window-settings.json','performance-settings.json','recent-files.json']){const file=join(data,name);backups.set(file,existsSync(file)?readFileSync(file):null);touched.add(file);}
for(const name of ['playback-positions','source-views'])if(existsSync(join(data,name)))for(const file of readdirSync(join(data,name))){const path=join(data,name,file);if(statSync(path).isFile())backups.set(path,readFileSync(path));}
if(process.env.FRAME_PERF_PREFERENCES)writeFileSync(join(data,'performance-settings.json'),process.env.FRAME_PERF_PREFERENCES);
const report={executable,baseline:process.env.FRAME_PERF_BASELINE==='1',sources:[]},wait=ms=>new Promise(r=>setTimeout(r,ms));
let child,browser,page;
const invoke=(command,args={})=>page.evaluate(({command,args})=>window.__TAURI_INTERNALS__.invoke(command,args),{command,args});
async function until(read,test,message,ms=20000){const start=Date.now();while(Date.now()-start<ms){const value=await read();if(test(value))return value;await wait(50);}throw Error(message);}
const current=()=>page.evaluate(()=>window.scrubCheck.latest);
const cpu=()=>JSON.parse(execFileSync('powershell.exe',['-NoProfile','-Command',`Get-Process -Id ${child.pid} | Select-Object CPU,WorkingSet64 | ConvertTo-Json -Compress`],{encoding:'utf8',windowsHide:true}));
try{for(const path of sources){
 const before=statSync(path),item={path,metadata:JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format=duration,size,bit_rate:stream=codec_name,width,height,avg_frame_rate','-of','json',path],{encoding:'utf8',windowsHide:true})),scrubs:[]};report.sources.push(item);
 try{
  child=spawn(executable,[path],{windowsHide:true,env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port=9266'}});
  await until(async()=>{try{return(await fetch('http://127.0.0.1:9266/json/version')).ok;}catch{return false;}},Boolean,'Player did not start');
  browser=await chromium.connectOverCDP('http://127.0.0.1:9266');page=browser.contexts()[0].pages()[0];page.setDefaultTimeout(22000);
  await page.locator('.primary-slot .native-video-picture').waitFor();await page.evaluate(observeNativeIpc);await page.evaluate(async()=>{
   window.scrubCheck={latest:null,loads:[],controls:[],samples:[]};window.addEventListener('frame-test-ipc',event=>{const {command,args}=event.detail;if(command==='native_load')window.scrubCheck.loads.push(args.request);if(command==='native_control')window.scrubCheck.controls.push(args.request);});
   const handler=window.__TAURI_INTERNALS__.transformCallback(e=>{if(e.payload.slot==='primary'){window.scrubCheck.latest=e.payload;window.scrubCheck.samples.push({at:performance.now(),...e.payload});}});await window.__TAURI_INTERNALS__.invoke('plugin:event|listen',{event:'native-playback-state',target:{kind:'Any'},handler});
  });
  await invoke('patch_ui_preferences',{patch:{controlsStyle:'classic',barsVisibility:'always',visualEffects:process.env.FRAME_PERF_EFFECTS==='on',timeDisplay:'timecode'}});
  // Pausing generates a fresh state even if the first-frame event preceded attachment.
  await page.waitForFunction(()=>!document.querySelector('.busy-indicator'));
  // Initial autoplay may already have reached a saved EOF. Resolve the pause
  // atomically so an EOF caption change cannot accidentally start it again.
  await page.waitForFunction(()=>window.scrubCheck.latest?.ended||document.querySelector('button[aria-label="Pause"]'));
  await page.evaluate(()=>document.querySelector('button[aria-label="Pause"]')?.click());
  await until(current,s=>s?.ready&&!s.playing&&!s.settling,'First paused picture did not settle');
  const state=await current(),view=await invoke('get_source_view',{id:state.mediaId});
  for(const folder of ['playback-positions','source-views'])touched.add(join(data,folder,view.key+'.json'));
  const jump=page.getByRole('textbox',{name:'Go to time',exact:true});await jump.fill('0.5');await jump.press('Enter');await jump.blur();await until(current,s=>Math.abs(s.time-.5)<.1,'Initial seek did not present');
  if(process.env.FRAME_PERF_RETAIN_CACHE){
   // Use a short source which fits the bounded packet budget. An operation
   // completing is not proof that previously read packets survived playback.
   await wait(2000);const before=await current();
   await page.getByRole('button',{name:'Play',exact:true}).click();
   await until(current,s=>s.time>1.25,'Retention playback did not advance');
   await page.evaluate(()=>document.querySelector('button[aria-label="Pause"]')?.click());
   await until(current,s=>!s.playing&&!s.settling,'Retention pause did not settle');
   await wait(400);const after=await current();
   item.retention={before:before.buffered,after:after.buffered,time:after.time,
    keptEarlierPosition:Boolean(after.buffered?.ranges.some(range=>range.start<=.5&&range.end>.6))};
   if(!report.baseline)assert.ok(item.retention.keptEarlierPosition,'Consumed packets were discarded before a backwards seek');
   await jump.fill('0.5');await jump.press('Enter');await jump.blur();
   await until(current,s=>Math.abs(s.time-.5)<.1&&!s.settling,'Backwards seek did not present');
   item.retention.afterBackwardsSeek=(await current()).buffered;
   console.log('MEASURE retained packets: '+JSON.stringify(item.retention));
  }
  const initialDiagnostics=await invoke('native_diagnostics',{slot:'primary'}).catch(()=>null);
  const sampleIndex=await page.evaluate(()=>window.scrubCheck.samples.length);
  const cpuBefore=cpu(),sample=await current(),started=Date.now();await page.getByRole('button',{name:'Play',exact:true}).click();await wait(Math.min(6000,Math.max(300,state.duration*400)));const last=await current(),elapsed=(Date.now()-started)/1000;
  item.visualEffects=process.env.FRAME_PERF_EFFECTS==='on';item.diagnostics=await invoke('native_diagnostics',{slot:'primary'}).catch(()=>null);const cpuAfter=cpu();item.preferences=await invoke('get_performance_preferences');
  if(initialDiagnostics && item.diagnostics){
   item.playbackDrops=Object.fromEntries(['decoderDrops','outputDrops'].map(key=>[key,Number.isFinite(initialDiagnostics[key]) && Number.isFinite(item.diagnostics[key]) ? item.diagnostics[key]-initialDiagnostics[key] : null]));
  }
  item.playback={elapsedSeconds:elapsed,clockAdvance:last.time-sample.time,presentedRevisions:last.revision-sample.revision,averageGpuPresentationsPerSecond:(last.revision-sample.revision)/elapsed,cpuSeconds:cpuAfter.CPU-cpuBefore.CPU,workingSetBytes:cpuAfter.WorkingSet64,notificationSamples:await page.evaluate(start=>window.scrubCheck.samples.length-start,sampleIndex),bufferingStarts:await page.evaluate(start=>{const samples=window.scrubCheck.samples.slice(start);return samples.filter((s,i)=>s.buffering && !samples[i-1]?.buffering).length;},sampleIndex),note:'Revision counts actual GPU-presented renders; notification intervals may be batched and are not per-frame pacing.'};
  await page.getByRole('button',{name:'Pause',exact:true}).click();await until(current,s=>!s.playing&&!s.settling,'Playback pause did not settle');
  for(const playing of [false,true,false]){
   if(playing)await page.getByRole('button',{name:'Play',exact:true}).click();
   const slider=page.getByRole('slider',{name:'Playback position',exact:true}),box=await slider.boundingBox(),count=await page.evaluate(()=>window.scrubCheck.controls.length),target=.62*state.duration;
   await page.mouse.move(box.x+box.width*.1,box.y+box.height/2);await page.mouse.down();
   for(const fraction of [.8,.15,.7,.2,.62])await page.mouse.move(box.x+box.width*fraction,box.y+box.height/2,{steps:6});
   const held=Number(await slider.inputValue());await wait(450);const displayedAfterPause=Number(await slider.inputValue());
   assert.ok(Math.abs(held-displayedAfterPause)<.001,'An asynchronous presentation overwrote the pointer draft');
   await page.mouse.up();await until(current,s=>Math.abs(s.time-held)<(playing?1.5:.12)&&s.playing===playing&&!s.settling,'Final scrub target/play intent did not settle');
   let resumeAdvanceMs=null;
   if(playing){const time=(await current()).time,started=Date.now();await until(current,s=>s.time>time+.1,'Playback did not resume after release',5000);resumeAdvanceMs=Date.now()-started;await page.evaluate(()=>document.querySelector('button[aria-label="Pause"]')?.click());await until(current,s=>!s.playing&&!s.settling,'Pause after scrub did not settle');}
   const controls=await page.evaluate(n=>window.scrubCheck.controls.slice(n),count);item.scrubs.push({playing,pointerTarget:target,target:held,held,displayedAfterPause,resumeAdvanceMs,seekCommands:controls.filter(c=>c?.action==='seek').length,state:await current()});
   assert.equal(await page.getByRole('textbox',{name:'Error message',exact:true}).count(),0);
  }
  // Successful scrub assertions do not establish smooth playback. Keep the
  // measured clock/render rate visible even when all interaction checks pass.
  console.log('MEASURE playback: '+JSON.stringify({path,...item.playback,diagnostics:item.diagnostics}));
  console.log('PASS repeated paused/playing scrubs: '+path);
 }catch(error){item.error=String(error);console.log("SOURCE DIAGNOSTIC "+path+" "+item.error.split("\n")[0]);if(page&&!page.isClosed()){item.state=await current().catch(()=>null);item.controls=await page.evaluate(()=>window.scrubCheck?.controls);item.message=await page.locator('.notification-text').inputValue().catch(()=>null);await page.screenshot({path:join(output,'failure-'+report.sources.length+'.png')}).catch(()=>{});}if(!report.baseline)throw error;}
 finally{
  if(page&&!page.isClosed()){try{await invoke('native_shutdown');await invoke('plugin:window|destroy',{label:'main'});}catch{}}
  await browser?.close().catch(()=>{});browser=null;page=null;if(child&&child.exitCode===null)await new Promise(r=>{child.once('exit',r);setTimeout(r,5000);});assert.ok(!child||child.exitCode!==null,'Test player did not close normally');child=null;
  assert.equal(statSync(path).size,before.size);assert.equal(statSync(path).mtimeMs,before.mtimeMs);
 }
}}
finally{for(const path of touched){const before=backups.get(path);if(before)writeFileSync(path,before);else if(existsSync(path))unlinkSync(path);}writeFileSync(join(output,'result.json'),JSON.stringify(report,null,2));console.log('Source performance evidence: '+output);}
