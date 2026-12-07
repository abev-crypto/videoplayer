import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,existsSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {observeNativeIpc} from './native-ipc-recorder.mjs';

const root=fileURLToPath(new URL('..',import.meta.url)),folder=join(root,'output/playwright/media-drop-'+Date.now());mkdirSync(folder,{recursive:true});
assert.equal(Number(execFileSync('powershell.exe',['-NoProfile','-Command','@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count'],{encoding:'utf8',windowsHide:true})),0,'Close Videotape before native drop acceptance.');
const files=['A','B','C','D','E','F'].map((name,i)=>{const file=join(folder,name+'.mp4');execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-f','lavfi','-i',`color=c=${['red','blue','green','white','cyan','yellow'][i]}:s=320x180:r=30:d=8`,'-c:v','libx264','-preset','ultrafast',file],{windowsHide:true});return file;});
const broken=join(folder,'Undecodable.mp4'),bytes=readFileSync(files[1]);
for(let offset=0;offset+8<=bytes.length;){const size=bytes.readUInt32BE(offset);if(size<8)break;if(bytes.toString('ascii',offset+4,offset+8)==='mdat')bytes.fill(0,offset+8,offset+size);offset+=size;}writeFileSync(broken,bytes);
const probe=JSON.parse(execFileSync('ffprobe',['-v','quiet','-show_streams','-of','json',broken],{encoding:'utf8',windowsHide:true}));assert.ok(probe.streams.some(s=>s.codec_name==='h264'&&s.width===320));
const bad=join(folder,'Invalid.mp4');writeFileSync(bad,'controlled invalid media');
const data=join(process.env.APPDATA,'local.frame.reviewplayer'),backups=['window-settings.json','recent-files.json'].map(name=>{const path=join(data,name);return{path,bytes:existsSync(path)?readFileSync(path):null};});
const endpoint='http://127.0.0.1:9273',wait=ms=>new Promise(r=>setTimeout(r,ms)),report={checks:[]};let child,browser,page,failure,preferences;
const invoke=(command,args={})=>page.evaluate(({command,args})=>window.__TAURI_INTERNALS__.invoke(command,args),{command,args});
async function until(read,test,message){for(let i=0;i<300;i++){const value=await read();if(test(value))return value;await wait(50);}throw Error(message);}
const check=message=>{report.checks.push(message);console.log('PASS '+message);};
try {
 child=spawn(process.env.FRAME_NATIVE_EXECUTABLE||join(root,'src-tauri/target/release/frame-review-player.exe'),[files[0]],{windowsHide:true,env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port=9273'}});
 await until(async()=>{try{return(await fetch(endpoint+'/json/version')).ok;}catch{return false;}},Boolean,'Native app did not start');
 browser=await chromium.connectOverCDP(endpoint);page=browser.contexts()[0].pages()[0];page.setDefaultTimeout(20000);await page.locator('.primary-slot .native-video-picture').waitFor();
 preferences=await invoke('get_ui_preferences');await invoke('patch_ui_preferences',{patch:{controlsStyle:'classic',barsVisibility:'always',visualEffects:false,videoInfoEnabled:true,videoInfoFields:['name']}});
 const pause=page.getByRole('button',{name:'Pause',exact:true});await pause.waitFor();await pause.click();
 await page.evaluate(observeNativeIpc);await page.evaluate(async()=>{window.dropProof={states:{},loads:[],calls:[]};window.addEventListener('frame-test-ipc',e=>{window.dropProof.calls.push({command:e.detail.command,args:e.detail.args});if(e.detail.command==='native_load')window.dropProof.loads.push(e.detail.args.request);});const handler=window.__TAURI_INTERNALS__.transformCallback(e=>window.dropProof.states[e.payload.slot]=e.payload);await window.__TAURI_INTERNALS__.invoke('plugin:event|listen',{event:'native-playback-state',target:{kind:'Any'},handler});});
 await invoke('install_media_drop');
 {
 const notes=page.getByRole('button',{name:/^Notes \(/});await notes.click();
 const search=page.getByRole('textbox',{name:'Search comments'}),closeNotes=page.getByRole('button',{name:'Close notes',exact:true});
 const [searchBox,closeBox]=await Promise.all([search.boundingBox(),closeNotes.boundingBox()]);assert.ok(Math.abs(searchBox.y-closeBox.y)<5);
 await closeNotes.click();
 const toolbar=await notes.evaluate(el=>({width:el.offsetWidth,height:el.offsetHeight,border:getComputedStyle(el).borderTopWidth}));
 assert.equal(toolbar.width,toolbar.height);assert.equal(toolbar.border,'0px');
 const input=page.locator('.time-control .jump-form input');const border=await input.evaluate(el=>[getComputedStyle(el).borderTopWidth,getComputedStyle(el).borderTopColor]);assert.ok(border[0]==='0px'||border[1]==='rgba(0, 0, 0, 0)',JSON.stringify(border));
 const volume=page.getByRole('button',{name:'Enter exact Volume',exact:true}),slider=page.getByRole('slider',{name:'Volume',exact:true});
 const box=await volume.boundingBox(),startVolume=Number(await slider.inputValue()),direction=startVolume>0?-1:1;
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+24*direction,box.y+box.height/2,{steps:5});
 assert.notEqual(Number(await slider.inputValue()),startVolume);await page.keyboard.press('Escape');await page.mouse.up();assert.equal(Number(await slider.inputValue()),startVolume);
 check('native Notes row, square toolbar, borderless time and cancellable numeric drag');
 }
 const drop=async(path,x=.5,y=.5)=>page.evaluate(async({path,x,y})=>{const b=document.querySelector('.video-stage').getBoundingClientRect(),s=devicePixelRatio;await window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'native-media-drop',payload:{type:'drop',paths:[path],position:{x:(b.x+b.width*x)*s,y:(b.y+b.height*y)*s}}});},{path,x,y});
 const ready=async(slot,name)=>{
  if(slot==='primary')await page.getByRole('tab',{name,selected:true,exact:true}).waitFor();else await page.locator(`[data-comparison-slot="${slot}"] .comparison-name`).filter({hasText:name}).waitFor();
  return until(()=>page.evaluate(slot=>({state:window.dropProof.states[slot],load:window.dropProof.loads.filter(l=>l.slot===slot).at(-1)}),slot),r=>r.state?.ready&&!r.state.error&&r.state.requestId===r.load?.requestId,`${slot} did not present ${name}`);
 };
 const a=await invoke('native_diagnostics',{slot:'primary'});
 const quality=page.getByLabel('Playback quality',{exact:true}),qualityStart=await page.evaluate(()=>window.dropProof.calls.length);
 for(const height of [90,45,0]){
  const sceneStart=await page.evaluate(()=>window.dropProof.calls.length);
  await quality.selectOption(String(height));
  await until(()=>page.evaluate(({height,sceneStart})=>window.dropProof.calls.slice(sceneStart).some(call=>call.command==='native_scene'&&call.args.request?.planes?.some(plane=>plane.slot==='primary'&&plane.maxHeight===height)),{height,sceneStart}),Boolean,'Native scene did not apply source-relative quality '+height);
  assert.equal((await invoke('native_diagnostics',{slot:'primary'})).requestId,a.requestId);
 }
 assert.ok(!(await page.evaluate(start=>window.dropProof.calls.slice(start),qualityStart)).some(call=>['native_load','prepare_playback','set_quality'].includes(call.command)));
 check('Full / half / quarter update native preview without reloading or converting the source');
 await drop(files[1]);await ready('secondary','B.mp4');const b=await invoke('native_diagnostics',{slot:'secondary'});
 const loads=await page.evaluate(()=>window.dropProof.loads.length);await drop(files[1].toUpperCase());await page.getByRole('textbox',{name:'Error message',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.dropProof.loads.length),loads);assert.equal((await invoke('native_diagnostics',{slot:'secondary'})).requestId,b.requestId);await page.mouse.move(5,5);await page.getByRole('textbox',{name:'Error message',exact:true}).waitFor({state:'hidden',timeout:10000});check('native duplicate notification expires after its display interval');
 await drop(files[2],.9,.2);await ready('secondary','C.mp4');const c=await invoke('native_diagnostics',{slot:'secondary'});assert.notEqual(c.requestId,b.requestId);assert.equal((await invoke('native_diagnostics',{slot:'primary'})).requestId,a.requestId);
 await drop(bad,.9,.2);await page.locator('.comparison-error').waitFor();assert.match(await page.locator('.comparison-name').innerText(),/C.mp4/);assert.equal((await invoke('native_diagnostics',{slot:'secondary'})).requestId,c.requestId);
 check('native file drops reject duplicates before native loading and replace only B; failed probing preserves C and its decoder');
 const previousId=await page.evaluate(()=>window.dropProof.states.secondary.mediaId),previousLoads=await page.evaluate(()=>window.dropProof.loads.length);
 await drop(broken,.9,.2);await until(()=>page.evaluate(()=>window.dropProof.loads.length),n=>n>previousLoads,'Corrupt packet fixture did not reach native decoding');
 const cancel=page.locator('.comparison-status');report.cancelledDecode=await cancel.isVisible();if(report.cancelledDecode)await page.keyboard.press('Escape');
 await ready('secondary','C.mp4');assert.equal(await page.evaluate(()=>window.dropProof.states.secondary.mediaId),previousId);assert.equal((await invoke('native_diagnostics',{slot:'primary'})).requestId,a.requestId);
 check('a decode-stage failure or Escape restores the previous live comparison handle and presents C again');
 await drop(files[4],.9,.2);await ready('secondary','E.mp4');const retained=await invoke('native_diagnostics',{slot:'secondary'});
 await invoke('patch_ui_preferences',{patch:{openPosition:'byLength',shortVideoSeconds:8,loopShortVideos:true}});
 await page.waitForTimeout(150);
 await drop(files[3],.1,.2);await ready('primary','D.mp4');await page.getByRole('tab',{name:'A.mp4',exact:true}).waitFor({state:'detached'});assert.equal((await invoke('native_diagnostics',{slot:'secondary'})).requestId,retained.requestId);
 assert.equal(await page.getByRole('button',{name:'Loop (L)',exact:true}).getAttribute('aria-pressed'),'true','8s fresh open must enable short-video looping at the inclusive threshold');
 await invoke('patch_ui_preferences',{patch:{openPosition:'resume',loopShortVideos:false}});
 await drop(files[1]);await ready('tertiary','B.mp4');await drop(files[2]);await ready('quaternary','C.mp4');
 const original=await Promise.all(['primary','secondary','tertiary','quaternary'].map(slot=>invoke('native_diagnostics',{slot})));
 const fullLoads=await page.evaluate(()=>window.dropProof.loads.length);await drop(files[5]);await page.getByRole('textbox',{name:'Error message',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.dropProof.loads.length),fullLoads);await page.getByRole('button',{name:'Dismiss notification',exact:true}).click();
 await drop(files[5],.9,.8);await ready('quaternary','F.mp4');const replaced=await Promise.all(['primary','secondary','tertiary','quaternary'].map(slot=>invoke('native_diagnostics',{slot})));for(let i=0;i<3;i++)assert.equal(replaced[i].requestId,original[i].requestId);assert.notEqual(replaced[3].requestId,original[3].requestId);report.before=original;report.after=replaced;
 check('four GPU-presented videos stay admitted; full additions are rejected and D replacement leaves A/B/C native requests intact');
 const info=page.locator('.video-information');await info.getByRole('button',{name:'Minimize Video information',exact:true}).click();const box=await info.boundingBox();assert.ok(box.width<=32&&box.height<=32);assert.equal((await info.innerText()).trim(),'');await info.getByRole('button',{name:'Restore Video information',exact:true}).click();await page.screenshot({path:join(folder,'result.png')});
 check('the native Windows WebView minimizes its information HUD to one compact icon and restores it');
}catch(error){failure=error;if(page){report.failureState=await page.evaluate(()=>({text:document.body.innerText,proof:window.dropProof,error:document.querySelector('.notification-text')?.value})).catch(()=>null);await page.screenshot({path:join(folder,'failure.png')}).catch(()=>{});}}
finally{
 if(page&&!page.isClosed()){try{if(preferences)await invoke('set_ui_preferences',{preferences});await invoke('native_shutdown');}catch(error){failure??=error;}try{await invoke('plugin:window|destroy',{label:'main'});}catch{}}
 await browser?.close().catch(()=>{});if(child&&child.exitCode===null)await new Promise(resolve=>{child.once('exit',resolve);setTimeout(resolve,5000);});assert.ok(!child||child.exitCode!==null,'Test player did not close normally');
 for(const {path,bytes}of backups){if(bytes)writeFileSync(path,bytes);else if(existsSync(path))unlinkSync(path);}if(failure)report.failure=String(failure);writeFileSync(join(folder,'result.json'),JSON.stringify(report,null,2));console.log('Native drop evidence: '+folder);
}
if(failure)throw failure;
