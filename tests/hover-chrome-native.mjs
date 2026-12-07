import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,writeFileSync,unlinkSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {observeNativeIpc} from './native-ipc-recorder.mjs';
import {chooseNativeComparison} from './native-ui-helpers.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),output=join(root,'output/playwright/render-native-'+Date.now());mkdirSync(output,{recursive:true});
const data=join(process.env.APPDATA,'local.frame.reviewplayer'),backup=['window-settings.json','recent-files.json','interaction-settings.json','source-views.json'].map(name=>{const path=join(data,name);return{path,bytes:existsSync(path)?readFileSync(path):null};});
for(const name of ['playback-positions','source-views']){const directory=join(data,name);if(existsSync(directory))for(const file of readdirSync(directory).filter(file=>file.endsWith('.json'))){const path=join(directory,file);if(statSync(path).size>4096)throw Error('Unexpected large review metadata');backup.push({path,bytes:readFileSync(path)});}}
const fixture=join(output,'uniform-'+(process.env.FRAME_RENDER_SIZE||'600x600')+'.mp4');execFileSync(join(root,'src-tauri/target/release/tools/ffmpeg.exe'),['-hide_banner','-loglevel','error','-nostdin','-y','-f','lavfi','-i',`color=red:s=${process.env.FRAME_RENDER_SIZE||'600x600'}:r=30:d=20`,'-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',fixture],{windowsHide:true});
const source=process.env.FRAME_NATIVE_SOURCE||fixture;
const comparison=join(output,'uniform-blue.mp4');execFileSync(join(root,'src-tauri/target/release/tools/ffmpeg.exe'),['-hide_banner','-loglevel','error','-nostdin','-y','-f','lavfi','-i','color=blue:s=640x360:r=24:d=20','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',comparison],{windowsHide:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms)),endpoint='http://127.0.0.1:9250';let child,browser,page,failure;
const invoke=(command,args={})=>page.evaluate(({command,args})=>window.__TAURI_INTERNALS__.invoke(command,args),{command,args});
async function checkpoint(stage){
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 await page.waitForFunction(()=>window.renderProof.presentations.some(state=>state.sceneId===window.renderProof.scenes.at(-1)?.sceneId&&state.ready&&!state.error));
 const record=await page.evaluate(()=>({scene:window.renderProof.scenes.at(-1),states:window.renderProof.states.slice(-8),size:{width:innerWidth,height:innerHeight,scale:devicePixelRatio},pip:(()=>{const box=document.querySelector('.comparison')?.getBoundingClientRect();return box?{x:box.x,y:box.y,width:box.width,height:box.height}:null})()}));
 writeFileSync(join(output,stage+'.json'),JSON.stringify(record,null,2));
 const continueFile=join(output,stage+'.continue');writeFileSync(join(output,'ready.json'),JSON.stringify({pid:child.pid,endpoint,stage,continueFile}));console.log('VISUAL READY '+stage+' '+output);
 if(process.env.VIDEOTAPE_VISUAL_CHECK&&(!process.env.VIDEOTAPE_VISUAL_CHECK_STAGE||process.env.VIDEOTAPE_VISUAL_CHECK_STAGE===stage)){for(let i=0;i<600&&!existsSync(continueFile);i++)await wait(500);assert.ok(existsSync(continueFile),'Native visual check did not continue: '+stage);}
}
try{
 assert.equal(Number(execFileSync('powershell.exe',['-NoProfile','-Command','@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'})),0,'Close player before native rendering acceptance.');
 child=spawn(join(root,'src-tauri/target/release/frame-review-player.exe'),[source],{cwd:root,windowsHide:true,env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port=9250'}});
 for(let n=0;n<150;n++){try{if((await fetch(endpoint+'/json/version')).ok)break}catch{}await wait(100)}
 browser=await chromium.connectOverCDP(endpoint);page=browser.contexts()[0].pages()[0];page.setDefaultTimeout(20000);await page.locator('.primary-slot .native-video-picture').waitFor();await page.evaluate(observeNativeIpc);
 await page.evaluate(async()=>{window.renderProof={scenes:[],states:[],presentations:[],loads:[]};window.addEventListener('frame-test-ipc',event=>{if(event.detail.command==='native_scene')window.renderProof.scenes.push(event.detail.args.request);if(event.detail.command==='native_load')window.renderProof.loads.push(event.detail.args.request);});for(const[event,key]of[['native-playback-state','states'],['native-scene-state','presentations']]){const handler=window.__TAURI_INTERNALS__.transformCallback(event=>window.renderProof[key].push(event.payload));await window.__TAURI_INTERNALS__.invoke('plugin:event|listen',{event,target:{kind:'Any'},handler});}});
 await invoke('patch_ui_preferences',{patch:{controlsStyle:'classic',fullscreenControlsStyle:'classic',chromeAnimation:'slide',smoothZoom:false,videoInfoEnabled:false,barsVisibility:'always',simpleBarsVisibility:'always',fullscreenBarsVisibility:'hover',windowOpacity:1,visualEffects:true,timeDisplay:'timecode',hudPositions:{},shortcutBindings:{}}});
 if(await invoke('plugin:window|is_fullscreen',{label:'main'}))await invoke('player_window_action',{action:'exitFullscreen'});
 if(await invoke('plugin:window|is_maximized',{label:'main'}))await invoke('player_window_action',{action:'toggleMaximize'});
 await page.getByRole('button',{name:'Pause',exact:true}).click();await page.getByRole('button',{name:'Play',exact:true}).waitFor();await page.getByLabel('Zoom',{exact:true}).selectOption('2');
 await page.waitForFunction(()=>window.renderProof.scenes.length>0);await page.getByLabel('Zoom',{exact:true}).selectOption('1');
 await page.waitForFunction(()=>window.renderProof.scenes.at(-1)?.letterbox&&document.querySelector('.video-stage.has-native-pictures'));
 const scene=await page.evaluate(()=>window.renderProof.scenes.at(-1));writeFileSync(join(output,'initial-scene.json'),JSON.stringify(scene,null,2));
 writeFileSync(join(output,'monitors.json'),JSON.stringify(await invoke('plugin:window|available_monitors'),null,2));


 await invoke('patch_ui_preferences',{patch:{barsVisibility:'hover',simpleBarsVisibility:'hover',fullscreenBarsVisibility:'hover',chromeAnimation:'slide',smoothZoom:true}});
 const entries=[];
 for(const full of [false,true])for(const mode of ['classic','floating']){
   if(full!==Boolean(await page.locator('.app.is-fullscreen').count()))await invoke('player_window_action',{action:'toggleFullscreen'});
   await invoke('patch_ui_preferences',{patch:{controlsStyle:mode,fullscreenControlsStyle:mode}});
   for(const animation of ['none','slide','fade'])for(const part of ['top','bottom']){
     await invoke('patch_ui_preferences',{patch:{chromeAnimation:animation}});
     const selector=part==='top'?'.topbar':mode==='floating'?'.floating-controls':'.bottom-chrome';
     const viewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));await page.mouse.move(viewport.width/2,viewport.height/2);await page.waitForFunction(selector=>getComputedStyle(document.querySelector(selector)).visibility==='hidden',selector);
     await page.evaluate(selector=>{window.entry=[];let n=0;const sample=()=>{const bar=document.querySelector(selector),style=getComputedStyle(bar);window.entry.push({at:performance.now(),opacity:Number(style.opacity),y:new DOMMatrixReadOnly(style.transform).m42,visibility:style.visibility,inert:bar.inert});if(++n<35)requestAnimationFrame(sample)};requestAnimationFrame(sample)},selector);
     await page.mouse.move(viewport.width/4,part==='top'?2:viewport.height-2);await page.waitForFunction(()=>window.entry.length===35);const frames=await page.evaluate(()=>window.entry),middle=frames.filter(f=>f.opacity>0&&f.opacity<1);
     if(animation==='none')assert.equal(middle.length,0);else{assert.ok(middle.length>0,JSON.stringify({full,mode,part,animation,frames}));assert.ok(middle.every(f=>f.visibility==='visible'&&!f.inert));if(animation==='fade')assert.ok(middle.every(f=>f.y===0));else assert.ok(middle.some(f=>part==='top'?f.y<0:f.y>0));}assert.equal(frames.at(-1).opacity,1,JSON.stringify({full,mode,part,animation,frames}));entries.push({full,mode,part,animation,frames});
     if(!full&&mode==='classic'&&animation==='slide'&&part==='top'){
       await page.mouse.move(viewport.width/2,viewport.height/2);await page.waitForFunction(()=>getComputedStyle(document.querySelector('.topbar')).visibility==='hidden');await page.mouse.move(viewport.width/4,2);await wait(60);await page.screenshot({path:join(output,'hover-middle-webview.png'),clip:{x:0,y:0,width:viewport.width,height:40}});await page.waitForFunction(()=>getComputedStyle(document.querySelector('.topbar')).opacity==='1');await page.screenshot({path:join(output,'hover-visible-webview.png'),clip:{x:0,y:0,width:viewport.width,height:40}});
     }

   }
 }
 writeFileSync(join(output,'hover-entries.json'),JSON.stringify(entries,null,2));console.log('PASS actual WebView2 hover entrance24 cases (Classic/Simple, window/fullscreen, top/bottom, Instant/Slide/Fade): '+output);
}catch(error){failure=error;}finally{try{if(page&&!page.isClosed())await invoke('plugin:window|close',{label:'main'});for(let i=0;i<60&&child?.exitCode===null;i++)await wait(100);}catch{}await browser?.close().catch(()=>{});if(child?.exitCode===null){child.kill();await wait(300)}for(const{path,bytes}of backup){if(bytes)writeFileSync(path,bytes);else if(existsSync(path))unlinkSync(path)}}if(failure)throw failure;
