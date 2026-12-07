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
 await checkpoint('single-fit');
 await invoke('patch_ui_preferences',{patch:{videoInfoEnabled:true,videoInfoFields:['created','recorded','fps','resolution']}});
 const info=page.getByLabel('Video information',{exact:true});await info.waitFor();assert.match(await info.innerText(),/File created/);assert.match(await info.innerText(),/FPS/);
 assert.ok(!(await info.locator('dd').first().innerText()).includes('Unavailable'));
 const nativeLoadCount=await page.evaluate(()=>window.renderProof.loads.length),timeline=await page.locator('.timeline-strip').boundingBox();
 await page.mouse.move(timeline.x+timeline.width*.2,timeline.y+timeline.height/2);await page.waitForFunction(()=>document.querySelector('.media-tab.active')?.style.getPropertyValue('--tab-background'));assert.equal(await page.evaluate(()=>window.renderProof.loads.length),nativeLoadCount);
 await invoke('patch_ui_preferences',{patch:{videoInfoEnabled:false}});
 console.log('PASS real native source facts and decoded asset thumbnail tint without another native load');
 const stage=await page.locator('.video-stage').boundingBox(),scale=await page.evaluate(()=>devicePixelRatio||1);
 await invoke('plugin:event|emit',{event:'tauri://drag-drop',payload:{paths:[comparison],position:{x:(stage.x+stage.width/2)*scale,y:(stage.y+stage.height/2)*scale}}});
 await page.waitForFunction(()=>window.renderProof.states.some(state=>state.slot==='secondary'&&state.ready&&!state.error));
 for(const mode of ['split','vertical','pip']){await chooseNativeComparison(page,mode);await page.waitForFunction(()=>window.renderProof.scenes.at(-1)?.planes.length===2);}
 await page.waitForFunction(()=>document.querySelector('.comparison.is-pip .native-video-picture')&&getComputedStyle(document.querySelector('.comparison-picture')).backgroundColor==='rgba(0, 0, 0, 0)');
 await checkpoint('pip-from-side-stack');
 await invoke('patch_ui_preferences',{patch:{smoothZoom:true}});const fromScene=await page.evaluate(()=>window.renderProof.scenes.length),loadsBeforeZoom=await page.evaluate(()=>window.renderProof.loads.length);
 await page.getByLabel('Zoom',{exact:true}).selectOption('2');await page.waitForFunction(()=>new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.primary-slot .media-plane')).transform).a===2);
 const motion=await page.evaluate(from=>window.renderProof.scenes.slice(from).filter(scene=>scene.planes.length===2).map(scene=>scene.planes.map(plane=>({slot:plane.slot,width:plane.imageRect.width,clip:plane.clipRect.width}))),fromScene);assert.ok(motion.length>=2,JSON.stringify(motion));assert.equal(await page.evaluate(()=>window.renderProof.loads.length),loadsBeforeZoom);
 const primaryView=await page.locator('.primary-slot .preview').boundingBox();
 await page.mouse.move(primaryView.x+primaryView.width*.25,primaryView.y+primaryView.height*.4);await page.mouse.down();await page.mouse.move(primaryView.x+primaryView.width*.25+70,primaryView.y+primaryView.height*.4+40,{steps:5});await page.mouse.up();
 const panned=await page.locator('.primary-slot .media-plane').evaluate(element=>{const matrix=new DOMMatrixReadOnly(getComputedStyle(element).transform);return{x:matrix.m41,y:matrix.m42};});assert.ok(Math.abs(panned.x)>1||Math.abs(panned.y)>1,JSON.stringify(panned));
 const fitStart=await page.evaluate(()=>window.renderProof.scenes.length);
 await page.getByLabel('Zoom',{exact:true}).selectOption('1');await page.waitForFunction(()=>new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.primary-slot .media-plane')).transform).a===1);
 await page.waitForFunction(()=>window.renderProof.presentations.some(state=>state.sceneId===window.renderProof.scenes.at(-1)?.sceneId&&state.ready&&!state.error));
 const fit=await page.evaluate(start=>window.renderProof.scenes.slice(start).filter(scene=>scene.planes.length===2).map(scene=>({sceneId:scene.sceneId,planes:scene.planes.map(plane=>({slot:plane.slot,width:plane.imageRect.width}))})),fitStart),finalPlanes=fit.at(-1)?.planes;
 assert.ok(finalPlanes?.length===2&&fit.some(scene=>scene.planes.every((plane,index)=>plane.width>finalPlanes[index].width*1.001&&plane.width<finalPlanes[index].width*1.999)),JSON.stringify(fit));
 assert.equal(await page.evaluate(()=>window.renderProof.loads.length),loadsBeforeZoom);
 await invoke('patch_ui_preferences',{patch:{smoothZoom:false}});writeFileSync(join(output,'smooth-native-zoom.json'),JSON.stringify({zoomIn:motion,panned,fit},null,2));
 console.log('PASS real native A/B zoom animation presents bounded shared geometry without reloading decoders');
 const pip=await page.locator('.comparison').boundingBox(),grip=await page.getByRole('button',{name:'Move comparison view',exact:true}).boundingBox();
 await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);await page.mouse.down();await page.mouse.move(grip.x+grip.width/2-85,grip.y+grip.height/2+45,{steps:6});await page.mouse.up();
 assert.notDeepEqual(await page.locator('.comparison').boundingBox(),pip);
 const resize=await page.getByRole('button',{name:'Resize comparison view',exact:true}).boundingBox();await page.mouse.move(resize.x+resize.width/2,resize.y+resize.height/2);await page.mouse.down();await page.mouse.move(resize.x+resize.width/2+70,resize.y+resize.height/2+40,{steps:6});await page.mouse.up();
 await page.evaluate(()=>document.activeElement?.blur());await page.keyboard.down('q');await page.waitForFunction(()=>window.renderProof.scenes.at(-1)?.solo==='primary');await page.keyboard.up('q');await page.keyboard.down('w');await page.waitForFunction(()=>window.renderProof.scenes.at(-1)?.solo==='secondary');await page.keyboard.up('w');await page.waitForFunction(()=>document.querySelector('.comparison.is-pip')&&!window.renderProof.scenes.at(-1)?.solo);
 await checkpoint('pip-moved-resized-peek-restored');
 execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',join(root,'tests/native-window-helper.ps1'),String(child.pid),'100','100','760','480'],{windowsHide:true});
 await page.waitForFunction(()=>innerWidth<=760&&innerHeight<=480);
 const bounds=await page.locator('.comparison').boundingBox(),view=await page.locator('.video-stage').boundingBox();assert.ok(bounds.x>=view.x-1&&bounds.y>=view.y-1&&bounds.x+bounds.width<=view.x+view.width+1&&bounds.y+bounds.height<=view.y+view.height+1);
 await page.getByRole('button',{name:'Move comparison view',exact:true}).click({trial:true});await page.getByRole('button',{name:'Resize comparison view',exact:true}).click({trial:true});
 await checkpoint('pip-small-window');
 const records=await page.evaluate(()=>window.renderProof);writeFileSync(join(output,'events.json'),JSON.stringify(records,null,2));console.log('PASS real submitted single and PiP scenes, move/resize, peek restoration and small-window controls');
}catch(error){failure=error;}finally{
 try{if(page&&!page.isClosed())await invoke('plugin:window|close',{label:'main'});for(let i=0;i<60&&child?.exitCode===null;i++)await wait(100);}catch{}
 await browser?.close().catch(()=>{});if(child?.exitCode===null){child.kill();await wait(300)}
 for(const{path,bytes}of backup){if(bytes)writeFileSync(path,bytes);else if(existsSync(path))unlinkSync(path)}
}if(failure)throw failure;
