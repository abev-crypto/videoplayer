import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {observeNativeIpc} from './native-ipc-recorder.mjs';

// Exclusive acceptance of the built application. No installer or registration writes.
const root=fileURLToPath(new URL('..',import.meta.url)),output=join(root,'output/playwright/fullscreen-window-'+Date.now());
mkdirSync(output,{recursive:true});
const data=join(process.env.APPDATA,'local.frame.reviewplayer');
const backups=['window-settings.json','recent-files.json','interaction-settings.json'].map(name=>{const path=join(data,name);return{path,bytes:existsSync(path)?readFileSync(path):null}});
const fixture=join(output,'Fullscreen-test.mp4');
execFileSync(process.env.FRAME_FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-f','lavfi','-i','testsrc2=s=640x360:r=30:d=20','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',fixture],{windowsHide:true});
assert.equal(Number(execFileSync('powershell.exe',['-NoProfile','-Command','@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'})),0,'Close the player before native window acceptance.');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),endpoint='http://127.0.0.1:9252',report={checks:[],states:[]};
let child,browser,page,failure;const errors=[];
const invoke=(command,args={})=>page.evaluate(({command,args})=>window.__TAURI_INTERNALS__.invoke(command,args),{command,args});
const windowCall=(command,args={})=>invoke('plugin:window|'+command,{label:'main',...args});
async function actual(){return{maximized:await windowCall('is_maximized'),fullscreen:await windowCall('is_fullscreen')}}
async function until(read,predicate,message){for(let n=0;n<100;n++){const value=await read();if(predicate(value))return value;await wait(25)}throw Error(message)}
async function action(action){const returned=await invoke('player_window_action',{action});report.states.push({action,returned,actual:await actual()});return returned}
async function matching(maximized,fullscreen){const settled=await until(actual,state=>(maximized===null||state.maximized===maximized)&&state.fullscreen===fullscreen,'Native window mode did not settle.');await page.waitForFunction(({maximized,fullscreen})=>{const app=document.querySelector('.app');return app?.classList.contains('is-maximized')===maximized&&app.classList.contains('is-fullscreen')===fullscreen},settled)}
async function center(){await page.mouse.move(await page.evaluate(()=>innerWidth/2),await page.evaluate(()=>innerHeight/2));}
const check=message=>{report.checks.push(message);console.log('PASS '+message)};
try{
 child=spawn(join(root,'src-tauri/target/release/frame-review-player.exe'),[fixture],{cwd:root,windowsHide:true,env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port=9252'}});
 for(let n=0;n<180;n++){try{if((await fetch(endpoint+'/json/version')).ok)break}catch{}await wait(100)}
 browser=await chromium.connectOverCDP(endpoint);page=browser.contexts()[0].pages()[0];page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
 await page.locator('.primary-slot .native-video-picture').waitFor();await page.getByRole('button',{name:'Pause',exact:true}).click();
 await page.evaluate(observeNativeIpc);await page.evaluate(()=>{window.windowProof=[];window.addEventListener('frame-test-ipc',event=>window.windowProof.push({command:event.detail.command,args:event.detail.args}));});
 await invoke('patch_ui_preferences',{patch:{controlsStyle:'classic',fullscreenControlsStyle:'classic',barsVisibility:'always',simpleBarsVisibility:'hover',fullscreenBarsVisibility:'hover',chromeAnimation:'none',visualEffects:false,windowOpacity:1,shortcutBindings:{},hudPositions:{}}});
 await action('restore');await matching(false,false);const normal=await windowCall('outer_size');
 await action('toggleFullscreen');await matching(null,true);await center();await page.locator('.app:not(.header-visible):not(.controls-visible)').waitFor();
 assert.equal(await page.locator('.topbar').evaluate(header=>header.inert),true);assert.equal(await page.locator('.bottom-chrome').evaluate(bottom=>bottom.inert),true);
 await action('exitFullscreen');await matching(false,false);assert.deepEqual(await windowCall('outer_size'),normal);
 await action('toggleMaximize');await matching(true,false);await action('toggleFullscreen');await matching(null,true);await action('exitFullscreen');await matching(true,false);
 check('actual normal/maximized fullscreen roundtrips restore OS mode and normal geometry, with Classic hover chrome inert while hidden');

 await action('restore');await matching(false,false);await action('toggleFullscreen');await matching(null,true);
 await page.mouse.move(15,2);await page.locator('.app.header-visible').waitFor();assert.equal(await page.locator('.topbar').getAttribute('data-tauri-drag-region'),null);
 const position=await windowCall('outer_position');assert.equal(await invoke('drag_player_window'),false);
 const point=await page.locator('.topbar').evaluate(header=>{const box=header.getBoundingClientRect();for(let x=box.left+5;x<box.right-5;x+=5){const target=document.elementFromPoint(x,box.top+box.height/2);if(target&&header.contains(target)&&!target.closest('button,input,select,summary,[role="tab"]'))return{x,y:box.top+box.height/2};}return null});
 assert.ok(point,'The header must retain a non-control area for the fullscreen drag regression.');
 const dragRequests=await page.evaluate(()=>window.windowProof.filter(call=>call.command==='drag_player_window'||call.command==='plugin:window|start_dragging').length);
 await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x+80,point.y+40,{steps:5});await page.mouse.up();
 assert.equal(await page.evaluate(()=>window.windowProof.filter(call=>call.command==='drag_player_window'||call.command==='plugin:window|start_dragging').length),dragRequests);
 assert.deepEqual(await windowCall('outer_position'),position);await matching(null,true);
 await action('toggleMaximize');await matching(true,false);await action('toggleFullscreen');await matching(null,true);await action('toggleMaximize');await matching(false,false);
 await action('toggleFullscreen');await matching(null,true);await action('restore');await matching(false,false);
 check('fullscreen rejects top-header and native drag, and maximize/restore exits fullscreen before changing the actual window mode');

 await action('toggleFullscreen');await matching(null,true);const mainPosition=await windowCall('outer_position');await invoke('open_settings',{section:'appearance'});
 const settings=await until(async()=>{for(const candidate of browser.contexts().flatMap(context=>context.pages()))try{if(await candidate.evaluate(()=>window.__TAURI_INTERNALS__?.metadata.currentWindow.label==='settings'))return candidate}catch{}return null},Boolean,'The Settings window did not appear.');
 settings.on('pageerror',error=>errors.push(error.message));await settings.locator('.settings-window').waitFor();await settings.evaluate(observeNativeIpc);
 await settings.evaluate(()=>{window.dragProof={label:window.__TAURI_INTERNALS__.metadata.currentWindow.label,requested:0,accepted:null};window.addEventListener('frame-test-ipc',event=>{if(event.detail.command!=='drag_player_window')return;window.dragProof.requested++;event.detail.promise.then(async response=>{window.dragProof.accepted=response.ok?await response.clone().json():false;});});});
 await settings.locator('.settings-title').click({position:{x:120,y:15}});await settings.waitForFunction(()=>window.dragProof.accepted===true);assert.deepEqual(await settings.evaluate(()=>window.dragProof),{label:'settings',requested:1,accepted:true});
 assert.deepEqual(await windowCall('outer_position'),mainPosition);await matching(null,true);
 await settings.getByRole('button',{name:'Close settings',exact:true}).click();await until(()=>invoke('settings_window_is_open'),value=>!value,'Settings did not close.');await action('exitFullscreen');await matching(false,false);
 check('a Settings header drag is accepted by its own WebView while the fullscreen player position and presentation remain unchanged');

 await invoke('patch_ui_preferences',{patch:{controlsStyle:'floating',fullscreenControlsStyle:'classic'}});await page.locator('.app.is-floating').waitFor();
 await action('toggleFullscreen');await matching(null,true);await page.locator('.app:not(.is-floating)').waitFor();
 await page.mouse.move(15,2);await page.locator('.app.header-visible').waitFor();await page.getByRole('button',{name:'Random accent color',exact:true}).click({button:'right'});await page.getByRole('menuitemcheckbox',{name:'Simple controls',exact:true}).click();await page.locator('.app.is-floating').waitFor();await center();await page.locator('.app:not(.header-visible):not(.controls-visible)').waitFor();
 await action('exitFullscreen');await matching(false,false);await page.locator('.app.is-floating').waitFor();
 const preferences=await invoke('get_ui_preferences');assert.equal(preferences.controlsStyle,'floating');assert.equal(preferences.fullscreenControlsStyle,'floating');
 await invoke('patch_ui_preferences',{patch:{controlsStyle:'classic'}});await page.locator('.app:not(.is-floating)').waitFor();await action('toggleFullscreen');await matching(null,true);await page.locator('.app.is-floating').waitFor();
 await page.evaluate(()=>document.activeElement?.blur());await page.keyboard.press('Escape');await matching(false,false);await page.locator('.app:not(.is-floating)').waitFor();
 check('independent fullscreen styles persist through live changes and Escape returns to the unchanged window style');

 const repeated=await page.evaluate(()=>Promise.all(Array.from({length:6},()=>window.__TAURI_INTERNALS__.invoke('player_window_action',{action:'toggleFullscreen'}))));
 assert.deepEqual(repeated.map(state=>state.fullscreen),[true,false,true,false,true,false]);await matching(false,false);
 await page.getByRole('button',{name:'Fullscreen (F)',exact:true}).click();await matching(null,true);await center();await page.locator('.app:not(.header-visible):not(.controls-visible)').waitFor();
 const size=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));await page.mouse.move(size.width/2,size.height-2);await page.getByRole('button',{name:'Exit fullscreen (F)',exact:true}).click();await matching(false,false);
 assert.equal(await page.locator('.topbar').getAttribute('data-tauri-drag-region'),null);
 check('six overlapping fullscreen requests serialize deterministically; real fullscreen buttons still enter and leave after edge reveal');
 assert.deepEqual(errors,[]);
}catch(error){failure=error;console.error(error)}finally{
 try{if(page&&!page.isClosed()){await invoke('player_window_action',{action:'restore'});await invoke('plugin:window|close',{label:'main'});for(let n=0;n<100&&child?.exitCode===null;n++)await wait(100)}}catch{}
 await browser?.close().catch(()=>{});if(child?.exitCode===null){child.kill();await wait(300)}
 for(const{path,bytes}of backups){if(bytes)writeFileSync(path,bytes);else if(existsSync(path))unlinkSync(path)}
 writeFileSync(join(output,'result.json'),JSON.stringify({...report,error:failure?.stack??null},null,2));
}
if(failure)throw failure;
