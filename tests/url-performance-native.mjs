import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {existsSync,mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {observeNativeIpc} from './native-ipc-recorder.mjs';
import {testUiDefaults} from './native-ui-helpers.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),output=join(root,'output/playwright',`url-performance-${Date.now()}`);
mkdirSync(output,{recursive:true});
assert.equal(Number(execFileSync('powershell.exe',['-NoProfile','-Command','@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count'],{encoding:'utf8',windowsHide:true})),0,'Close Videotape before native URL acceptance.');
const fixture=join(output,'Local.mp4');
execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-f','lavfi','-i','testsrc2=s=640x360:r=30:d=12','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-movflags','+faststart',fixture],{windowsHide:true});
const bytes=readFileSync(fixture),requests=[],timers=new Set();
const recentPath=join(process.env.APPDATA,'local.frame.reviewplayer/recent-files.json'),recentBefore=existsSync(recentPath)?readFileSync(recentPath):null;
const server=createServer((req,res)=>{
  requests.push({path:req.url,method:req.method});
  if(req.url==='/missing.mp4'){res.writeHead(404);res.end();return;}
  const slow=req.url==='/slow.mp4',size=slow?bytes.length*100:bytes.length;
  const range=/bytes=(\d+)-(\d*)/.exec(req.headers.range??'');const start=range?Number(range[1]):0,end=range?.[2]?Math.min(size-1,Number(range[2])):size-1;
  res.writeHead(range?206:200,{'Content-Type':'video/mp4','Content-Length':end-start+1,'Accept-Ranges':'bytes',...(range?{'Content-Range':`bytes ${start}-${end}/${size}`}:{})});
  if(req.method==='HEAD'){res.end();return;}
  if(!slow){res.end(bytes.subarray(start,end+1));return;}
  let sent=0;const timer=setInterval(()=>{if(sent>=end-start+1){clearInterval(timer);timers.delete(timer);res.end();return;}const chunk=bytes.subarray(0,Math.min(16384,end-start+1-sent));res.write(chunk);sent+=chunk.length;},100);timers.add(timer);res.on('close',()=>{clearInterval(timer);timers.delete(timer);});
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
const wait=ms=>new Promise(r=>setTimeout(r,ms)),endpoint='http://127.0.0.1:9264',report={checks:[],requests},errors=[];
const reviewBackups=new Map();
const externalCaches=[process.env.FRAME_NETWORK_URL,process.env.FRAME_DROPBOX_URL].filter(Boolean).map(input=>{const url=new URL(input);url.hash='';if(['dropbox.com','www.dropbox.com'].includes(url.hostname)){url.searchParams.delete('dl');url.searchParams.delete('raw');}const key=createHash('sha256').update(url.href).digest('hex');return{identity:url.href,existed:existsSync(join(process.env.APPDATA,'local.frame.reviewplayer/remote-sources',key,'download.json'))};});
let child,browser,page,settings,priorUi,priorPerformance,failure;
const invoke=(command,args={})=>page.evaluate(({command,args})=>window.__TAURI_INTERNALS__.invoke(command,args),{command,args});
const windowLoads=()=>page.evaluate(()=>window.__urlCheck.loads.length);
const check=message=>{report.checks.push(message);console.log('PASS '+message);};
async function until(read,predicate,message){for(let i=0;i<200;i++){const value=await read();if(predicate(value))return value;await wait(100);}throw Error(message);}
async function drop(url,selector,type='text/uri-list'){
  const box=await page.locator(selector).first().boundingBox();assert.ok(box);
  await page.evaluate(({url,x,y,type})=>{const data=new DataTransfer();data.setData(type,url);const target=document.elementFromPoint(x,y);for(const name of ['dragover','drop'])target.dispatchEvent(new DragEvent(name,{bubbles:true,cancelable:true,clientX:x,clientY:y,dataTransfer:data}));},{url,x:box.x+box.width/2,y:box.y+box.height/2,type});
}
try{
  child=spawn(join(root,'src-tauri/target/release/frame-review-player.exe'),[fixture],{windowsHide:true,env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port=9264'}});
  await until(async()=>{try{return(await fetch(endpoint+'/json/version')).ok;}catch{return false;}},Boolean,'Native app CDP did not start');
  browser=await chromium.connectOverCDP(endpoint);page=browser.contexts()[0].pages()[0];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
  await page.locator('.primary-slot .native-video-picture').waitFor();
  await invoke('install_media_drop');
  priorUi=await invoke('get_ui_preferences');priorPerformance=(await invoke('get_performance_preferences')).preferences;
  await invoke('patch_ui_preferences',{patch:testUiDefaults});
  await page.evaluate(observeNativeIpc);await page.evaluate(async()=>{
    window.__urlCheck={loads:[],states:{},progress:[]};
    window.addEventListener('frame-test-ipc',event=>{if(event.detail.command==='native_load')window.__urlCheck.loads.push(event.detail.args.request);});
    for(const [event,accept]of [['native-playback-state',s=>window.__urlCheck.states[s.slot]=s],['conversion-progress',p=>window.__urlCheck.progress.push(p)]]){
      const handler=window.__TAURI_INTERNALS__.transformCallback(message=>accept(message.payload));await window.__TAURI_INTERNALS__.invoke('plugin:event|listen',{event,target:{kind:'Any'},handler});
    }
  });
  await invoke('open_settings',{section:'controls'});
  settings=await until(async()=>browser.contexts()[0].pages().find(p=>p!==page),Boolean,'Settings did not open');settings.setDefaultTimeout(20000);settings.on('pageerror',e=>errors.push(e.message));
  await settings.getByRole('heading',{name:'Playback performance',exact:true}).waitFor();
  await settings.getByRole('combobox',{name:'Cache mode',exact:true}).selectOption('manual');
  await settings.getByRole('slider',{name:'Cache budget',exact:true}).press('Home');
  await settings.getByRole('slider',{name:'Read ahead',exact:true}).press('End');
  await settings.getByRole('slider',{name:'Decoder threads',exact:true}).press('Home');
  await settings.getByRole('slider',{name:'Decoder threads',exact:true}).press('ArrowRight');
  report.preferences=await until(()=>invoke('get_performance_preferences'),s=>s.preferences.mode==='manual'&&s.preferences.cacheMiB===512&&s.preferences.aheadSeconds===30&&s.preferences.decoderThreads===1,'Settings did not persist');
  assert.ok(4*(report.preferences.allocation.packetMiB+report.preferences.allocation.reverseMiB+report.preferences.allocation.sequenceMiB)+report.preferences.allocation.thumbnailMiB<=512);
  check('actual Settings controls persist manual decoding/read-ahead and a shared bounded budget');
  await settings.getByRole('button',{name:'Close settings',exact:true}).click();await settings.waitForEvent('close').catch(()=>{});settings=null;
  const originalTabs=await page.getByRole('tab').count();
  await drop(base+'/a.mp4','[aria-label="Add video tab (Ctrl+T)"]');
  await page.waitForFunction(()=>{const load=window.__urlCheck.loads.at(-1),state=window.__urlCheck.states.primary;return load&&state?.ready&&state.requestId===load.requestId&&state.mediaId===load.mediaId&&!document.querySelector('.busy-indicator');});
  await until(()=>page.getByRole('tab').count(),n=>n===originalTabs+1,'URL tab was not inserted');
  const first=(await page.evaluate(()=>window.__urlCheck.loads)).at(-1);
  const media=await invoke('retain_media',{id:first.mediaId});await invoke('release_media',{id:media.id});
  assert.equal(media.path,base+'/a.mp4');assert.ok(existsSync(media.playbackPath));assert.equal(media.converted,false);
  await wait(250);const pause=page.getByRole('button',{name:'Pause',exact:true});if(await pause.count())await pause.click();
  const jump=page.getByRole('textbox',{name:'Go to time',exact:true});await jump.fill('0');await jump.press('Enter');await jump.blur();
  await page.waitForFunction(()=>Math.abs(window.__urlCheck.states.primary?.time)<.05);
  const buffered=await until(()=>page.evaluate(()=>window.__urlCheck.states.primary),s=>s?.buffered?.ranges?.length>0,'No actual packet ranges were reported');
  report.buffered=buffered.buffered;assert.equal(buffered.buffered.kind,'packets');assert.ok(buffered.buffered.ranges.every(r=>r.end<=12.1));
  await page.locator('.seek-buffered.source-A span').first().waitFor();
  check('URI-list drop inserts a playable URL tab; actual packet ranges do not fabricate the30s read-ahead goal');
  const thumbnail=await invoke('thumbnail',{id:first.mediaId,time:1});assert.ok(existsSync(thumbnail));
  const review={version:1,markers:[{id:'remote-test',time:1,text:'URL review',color:'amber',resolved:false}],loop:{start:null,end:null,enabled:false},annotations:[]};
  await invoke('save_review',{id:first.mediaId,review});const again=await invoke('open_path',{path:base+'/a.mp4'});assert.equal(again.review.markers[0].text,'URL review');await invoke('release_media',{id:again.media.id});
  await jump.fill('3');await jump.press('Enter');await jump.blur();
  await page.waitForFunction(()=>Math.abs(window.__urlCheck.states.primary?.time-3)<.05);
  check('downloaded originals support source thumbnails, exact seeks and content-scoped review restoration');
  await drop(base+'/b.mp4','.primary-slot','text/plain');
  await page.waitForFunction(()=>window.__urlCheck.states.secondary?.ready);
  await page.locator('.seek-buffered.source-B span').first().waitFor();
  assert.equal((await page.evaluate(()=>window.__urlCheck.states.primary)).mediaId,first.mediaId);
  check('plain URL drop on video opens comparison B and preserves A, with separate A/B buffer lanes');
  const count=await page.getByRole('tab').count();await drop(base+'/slow.mp4','[aria-label="Add video tab (Ctrl+T)"]');
  await page.locator('.busy-indicator').waitFor();
  await until(async()=>requests.some(r=>r.path==='/slow.mp4'&&r.method==='GET'),Boolean,'Slow download did not start');
  await page.keyboard.press('Escape');await page.locator('.busy-indicator').waitFor({state:'detached'});
  assert.equal(await page.getByRole('tab').count(),count);assert.equal((await page.evaluate(()=>window.__urlCheck.states.primary)).mediaId,first.mediaId);
  await page.getByRole('slider',{name:'Playback position',exact:true}).press('ArrowRight');
  check('Esc cancels an actual slow URL download without closing A or blocking transport controls');
  await invoke('patch_performance_preferences',{patch:{showBuffered:false}});await page.locator('.seek-buffered').waitFor({state:'detached'});
  await invoke('patch_performance_preferences',{patch:{showBuffered:true}});await page.locator('.seek-buffered.source-A').waitFor();
  check('buffer visibility propagates immediately without reloading a source');
  const tabsBeforeError=await page.getByRole('tab').count();
  await drop(base+'/missing.mp4','[aria-label="Add video tab (Ctrl+T)"]');
  await page.getByRole('textbox',{name:'Error message',exact:true}).waitFor();
  assert.match(await page.getByRole('textbox',{name:'Error message',exact:true}).inputValue(),/Could not fetch this URL/);
  await page.locator('.busy-indicator').waitFor({state:'detached'});
  assert.equal(await page.getByRole('tab').count(),tabsBeforeError);
  check('HTTP failure reports a reason, removes partial work and preserves the active documents');
  const nativeBox=await page.getByRole('button',{name:'Add video tab (Ctrl+T)',exact:true}).boundingBox();const scale=await page.evaluate(()=>devicePixelRatio||1),beforeNative=(await page.evaluate(()=>window.__urlCheck.loads)).length;
  await invoke('plugin:event|emit',{event:'native-media-drop',payload:{type:'drop',paths:[base+'/native.mp4'],position:{x:(nativeBox.x+nativeBox.width/2)*scale,y:(nativeBox.y+nativeBox.height/2)*scale}}});
  await page.waitForFunction(before=>{const load=window.__urlCheck.loads.at(-1),state=window.__urlCheck.states.primary;return window.__urlCheck.loads.length>before&&state?.ready&&state.requestId===load.requestId&&!document.querySelector('.busy-indicator');},beforeNative);
  check('Windows adapter events map physical URL drop coordinates into the same tab insertion queue');
  for(const [provider,url]of [['youtube',process.env.FRAME_NETWORK_URL],['dropbox',process.env.FRAME_DROPBOX_URL]]){if(!url)continue;
    const before=await windowLoads();
    const dismiss=page.getByRole('button',{name:'Dismiss notification',exact:true});if(await dismiss.count())await dismiss.click();
    const started=Date.now();
    await drop(url,'[aria-label="Add video tab (Ctrl+T)"]');
    await page.waitForFunction(before=>{const load=window.__urlCheck.loads.at(-1),state=window.__urlCheck.states.primary;return document.querySelector('[aria-label="Error message"]')||window.__urlCheck.loads.length>before&&state?.ready&&state.requestId===load.requestId&&!document.querySelector('.busy-indicator');},before,{timeout:120000});
    const networkError=page.getByRole('textbox',{name:'Error message',exact:true});
    if(await networkError.count())throw Error(provider+': '+await networkError.inputValue());
    const firstFrameMs=Date.now()-started,load=(await page.evaluate(()=>window.__urlCheck.loads)).at(-1);
    const media=await invoke('retain_media',{id:load.mediaId});await invoke('release_media',{id:media.id});
    const identity=new URL(url);identity.hash='';if(provider==='dropbox'){identity.searchParams.delete('dl');identity.searchParams.delete('raw');}
    const cache=join(process.env.APPDATA,'local.frame.reviewplayer/remote-sources',createHash('sha256').update(identity.href).digest('hex'),'download.json');
    report[provider]={name:media.name,duration:media.duration,codec:media.codec,hasAudio:media.hasAudio,firstFrameMs,originalCompleteAtFirstFrame:existsSync(cache)};
    assert.ok(media.duration>0);assert.equal(media.converted,false);
    if(provider==='dropbox'&&process.env.FRAME_EXPECT_EARLY_DROPBOX==='1')assert.equal(report.dropbox.originalCompleteAtFirstFrame,false,'Dropbox must present before its original finishes downloading');
    const key=(await invoke('get_source_view',{id:load.mediaId})).key;
    const reviewPath=join(process.env.APPDATA,'local.frame.reviewplayer/reviews',key+'.json');reviewBackups.set(reviewPath,existsSync(reviewPath)?readFileSync(reviewPath):null);
    const markersBefore=await page.locator('.seek-marker').count();
    await page.locator('.primary-slot').click({position:{x:8,y:8}});await page.keyboard.press('m');await until(()=>page.locator('.seek-marker').count(),n=>n>markersBefore,'UI marker was not added');
    const saved=await until(async()=>{try{return JSON.parse(readFileSync(reviewPath));}catch{return null;}},r=>r?.markers?.length>0,'UI marker did not save');
    assert.ok(existsSync(await invoke('thumbnail',{id:load.mediaId,time:0})));
    await until(async()=>existsSync(cache),Boolean,'Background original did not finish');report[provider].originalReadyMs=Date.now()-started;
    assert.ok(existsSync(cache));assert.ok(!existsSync(join(dirname(cache),'resolver.json')));
    const again=await invoke('open_path',{path:url});assert.equal((await invoke('get_source_view',{id:again.media.id})).key,key);assert.equal(again.review.markers[0].id,saved.markers[0].id);assert.ok(existsSync(again.media.playbackPath));await invoke('release_media',{id:again.media.id});
    check(provider+' resolves, presents a native picture and preserves reviews when the completed original replaces streaming on reopen');
  }

  assert.deepEqual(errors,[]);
  await page.screenshot({path:join(output,'timeline-ui.png')});
}catch(error){failure=error;if(page&&!page.isClosed()){report.diagnostic=await page.evaluate(()=>({text:document.body.innerText,error:document.querySelector('[aria-label="Error message"]')?.value,state:window.__urlCheck})).catch(()=>null);await page.screenshot({path:join(output,'failure.png')}).catch(()=>{});}}
finally{
  if(page&&!page.isClosed()){
    try{if(priorPerformance)await invoke('patch_performance_preferences',{patch:priorPerformance});if(priorUi)await invoke('set_ui_preferences',{preferences:priorUi});await invoke('native_shutdown');}catch(error){failure??=error;}
    try{await invoke('plugin:window|destroy',{label:'main'});}catch(error){if(!/closed|Target page/i.test(String(error)))failure??=error;}
  }
  await browser?.close().catch(()=>{});if(child&&child.exitCode===null)await new Promise(r=>{child.once('exit',r);setTimeout(r,5000);});
  for(const [path,before]of reviewBackups){if(before)writeFileSync(path,before);else if(existsSync(path))rmSync(path);}
  if(recentBefore)writeFileSync(recentPath,recentBefore);else if(existsSync(recentPath))rmSync(recentPath);
  for(const timer of timers)clearInterval(timer);server.closeAllConnections();await new Promise(r=>server.close(r));
  // Delete only this test's own hashed URL cache entries after its decoder exits.
  const cacheRoot=resolve(process.env.APPDATA,'local.frame.reviewplayer/remote-sources');
  for(const url of [...['a.mp4','b.mp4','slow.mp4','native.mp4'].map(name=>base+'/'+name),...externalCaches.filter(e=>!e.existed).map(e=>e.identity)]){const key=createHash('sha256').update(url).digest('hex'),target=resolve(cacheRoot,key);assert.equal(dirname(target),cacheRoot);if(existsSync(target))rmSync(target,{recursive:true});}
  report.errors=errors;if(failure)report.failure=String(failure);writeFileSync(join(output,'result.json'),JSON.stringify(report,null,2)+'\n');console.log('URL/performance evidence: '+output);
}
if(failure)throw failure;
