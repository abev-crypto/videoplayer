import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdirSync,existsSync,readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {observeNativeIpc} from './native-ipc-recorder.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),output=join(root,'output/playwright/native-settings-'+Date.now());mkdirSync(output,{recursive:true});
const fixture=join(output,'Settings-test.mp4'),directory=join(process.env.APPDATA,'local.frame.reviewplayer');
const backups=['window-settings.json','recent-files.json','interaction-settings.json'].map(name=>{const path=join(directory,name);return{path,bytes:existsSync(path)?readFileSync(path):null};});
assert.equal(Number(execFileSync('powershell.exe',['-NoProfile','-Command','@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count'],{encoding:'utf8',windowsHide:true})),0,'Close the player before this native test.');
execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-f','lavfi','-i','testsrc2=s=640x360:r=30:d=30','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',fixture],{windowsHide:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms)),endpoint='http://127.0.0.1:9246',errors=[],report={checks:[]};let child,browser,main,settings,failure;
const invoke=(page,command,args={})=>page.evaluate(({command,args})=>window.__TAURI_INTERNALS__.invoke(command,args),{command,args});
const check=message=>{report.checks.push(message);console.log('PASS '+message);};
const appearance=()=>JSON.parse(execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',join(root,'tests/native-window-appearance.ps1'),String(child.pid)],{encoding:'utf8',windowsHide:true}));
async function until(read,predicate,message){for(let i=0;i<120;i++){const result=await read();if(predicate(result))return result;await wait(50);}throw Error(message);}
async function attach(page){page.on('pageerror',e=>errors.push(e.message));await page.evaluate(observeNativeIpc);await page.evaluate(()=>{
  window.__settingsCheck={calls:[],pending:new Set(),scene:null,latest:null};
  window.addEventListener('frame-test-ipc',event=>{const{command,args,promise}=event.detail;window.__settingsCheck.calls.push(command);
    if(command==='native_scene')window.__settingsCheck.scene=args.request;
    if(['patch_ui_preferences','set_ui_preferences','patch_interaction_preferences','set_screenshot_preferences'].includes(command)&&promise){window.__settingsCheck.pending.add(promise);const done=()=>window.__settingsCheck.pending.delete(promise);promise.then(done,done);}
  });
  const handler=window.__TAURI_INTERNALS__.transformCallback(event=>{if(event.payload.slot==='primary')window.__settingsCheck.latest=event.payload;});
  return window.__TAURI_INTERNALS__.invoke('plugin:event|listen',{event:'native-playback-state',target:{kind:'Any'},handler});
});}
async function settingsPage(){return until(async()=>{for(const context of browser.contexts())for(const page of context.pages())try{if(await page.evaluate(()=>window.__TAURI_INTERNALS__?.metadata.currentWindow.label==='settings'))return page;}catch{}return null;},Boolean,'Settings WebView did not appear.');}
async function openSettings(){await main.evaluate(()=>document.activeElement?.blur());await main.keyboard.press('Control+,');settings=await settingsPage();await settings.locator('.settings-window').waitFor();await attach(settings);}
async function closeSettings(){if(!settings||settings.isClosed())return;await settings.getByRole('button',{name:'Close settings',exact:true}).click();await until(()=>invoke(main,'settings_window_is_open'),value=>!value,'Settings did not flush and close.');settings=undefined;}
async function visualCheckpoint(stage){
 if(!process.env.VIDEOTAPE_VISUAL_CHECK)return;
 const continueFile=join(output,stage==='effects-on'?'continue.flag':`continue-${stage}.flag`);
 const surface=await settings.locator('.settings-window').evaluate(element=>({background:getComputedStyle(element).backgroundColor,opacity:getComputedStyle(element).opacity}));
 const checkpoint={stage,pid:child.pid,endpoint,continueFile,surface,reducedMotion:await main.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches)};
 report.visualCheckpoints??=[];report.visualCheckpoints.push(checkpoint);
 writeFileSync(join(output,`visual-${stage}-ready.json`),JSON.stringify(checkpoint));
 writeFileSync(join(output,'visual-ready.json'),JSON.stringify(checkpoint));console.log('VISUAL READY '+stage+' '+output);
 for(let i=0;i<240&&!existsSync(continueFile);i++)await wait(500);
 assert.ok(existsSync(continueFile),'Visual check did not resume: '+stage);
}
async function jump(time){await main.evaluate(()=>document.activeElement?.blur());await main.keyboard.press('g');const input=main.getByRole('textbox',{name:'Go to time',exact:true});await input.fill(String(time));await input.press('Enter');await input.blur();await main.waitForFunction(time=>Math.abs(window.__settingsCheck.latest?.time-time)<.08,time);}
try{
 child=spawn(join(root,'src-tauri/target/release/frame-review-player.exe'),[fixture],{cwd:root,windowsHide:true,env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port=9246'}});
 for(let i=0;i<160;i++){try{if((await fetch(endpoint+'/json/version')).ok)break;}catch{}if(child.exitCode!==null)throw Error('The player exited at startup.');await wait(100);}
 browser=await chromium.connectOverCDP(endpoint);main=browser.contexts()[0].pages()[0];main.setDefaultTimeout(15000);await main.locator('.primary-slot .native-video-picture').waitFor();await attach(main);
 await invoke(main,'patch_ui_preferences',{patch:{controlsStyle:'classic',barsVisibility:'always',simpleBarsVisibility:'hover',fullscreenBarsVisibility:'hover',visualEffects:true,windowOpacity:1,hudIdleOpacity:1,videoInfoEnabled:true,videoInfoFields:['name'],timeDisplay:'timecode',shortcutBindings:{},hudPositions:{}}});
 await main.getByRole('button',{name:'Pause',exact:true}).waitFor();await main.getByRole('button',{name:'Pause',exact:true}).click();await jump(2);const originalMedia=(await main.evaluate(()=>window.__settingsCheck.latest)).mediaId;
 const mainBounds=await invoke(main,'plugin:window|outer_size',{label:'main'});const loads=await main.evaluate(()=>window.__settingsCheck.calls.filter(x=>x==='native_load').length);
 await main.keyboard.press('m');await main.locator('.seek-marker').waitFor();const markerCount=await main.locator('.seek-marker').count();
 await main.getByLabel('Zoom',{exact:true}).selectOption('2');await main.getByRole('button',{name:'Flip horizontally',exact:true}).click();
 await openSettings();assert.equal(await settings.locator('.app,.primary-slot,video').count(),0);assert.deepEqual(await invoke(main,'plugin:window|outer_size',{label:'main'}),mainBounds);
 await main.waitForFunction(()=>window.__settingsCheck.scene?.monochrome===true);assert.equal(await main.evaluate(()=>window.__settingsCheck.calls.filter(x=>x==='native_load').length),loads);
 check('real independent Settings window shades the existing native picture without loading another decoder or changing main geometry');
 const stoppedTime=(await main.evaluate(()=>window.__settingsCheck.latest)).time,controlsBefore=await main.evaluate(()=>window.__settingsCheck.calls.filter(command=>command==='native_control').length);
 await settings.evaluate(()=>document.activeElement?.blur());
 for(const key of ['Space','ArrowRight','ArrowLeft'])await settings.keyboard.press(key);
 await settings.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal(await main.evaluate(()=>window.__settingsCheck.calls.filter(command=>command==='native_control').length),controlsBefore);
 assert.equal((await main.evaluate(()=>window.__settingsCheck.latest)).playing,false);assert.ok(Math.abs((await main.evaluate(()=>window.__settingsCheck.latest)).time-stoppedTime)<.001);
 check('Space and arrow input in the real Settings WebView never dispatches to the paused main player');
 await settings.getByRole('button',{name:'Enter exact HUD idle opacity',exact:true}).dblclick();const idle= settings.getByRole('textbox',{name:'HUD idle opacity value',exact:true});await idle.fill('35');await idle.press('Enter');
 await until(()=>invoke(main,'get_ui_preferences_snapshot'),value=>value.preferences.hudIdleOpacity===.35,'HUD opacity did not reach the main snapshot.');
 await main.waitForFunction(()=>getComputedStyle(document.querySelector('.video-information')).getPropertyValue('--hud-idle-opacity')==='0.35');
 await closeSettings();await openSettings();assert.equal(await settings.getByRole('button',{name:'Enter exact HUD idle opacity',exact:true}).innerText(),'35%');
 assert.equal((await invoke(main,'get_ui_preferences_snapshot')).preferences.hudIdleOpacity,.35);
 check('Settings HUD opacity edits reach the main snapshot and HUD presentation, then survive Settings close/reopen');
 await main.getByRole('button',{name:'Enter exact Window opacity',exact:true}).dblclick();const opacity=main.getByRole('textbox',{name:'Window opacity value',exact:true});await opacity.fill('70');await opacity.press('Enter');
 await until(()=>invoke(main,'get_ui_preferences'),value=>Math.abs(value.windowOpacity-.7)<.001,'Opacity setting did not reach canonical state.');
 const windows=appearance(),player=windows.find(w=>w.title.includes('Video Review')),config=windows.find(w=>w.title.includes('Settings'));assert.ok(player,JSON.stringify(windows));assert.equal(player.alpha,179);assert.ok(config);assert.equal(config.alpha,255);
 await assert.rejects(invoke(main,'patch_ui_preferences',{patch:{windowOpacity:.1}}));
 const settingsSurface=await settings.locator('.settings-window').evaluate(element=>({background:getComputedStyle(element).backgroundColor,opacity:getComputedStyle(element).opacity}));
 assert.match(settingsSurface.background,/rgba\(.+, 0\./);assert.equal(settingsSurface.opacity,'1');
 check('whole native player HWND is70% while Settings keeps full text opacity above its translucent surface; invalid opacity is rejected');
 await visualCheckpoint('effects-on');
 await settings.getByLabel('Player interface',{exact:true}).selectOption('floating');await main.locator('.app.is-floating').waitFor();
 await settings.getByLabel('Visual effects',{exact:true}).uncheck();await main.waitForFunction(()=>window.__settingsCheck.scene&&!window.__settingsCheck.scene.monochrome&&!window.__settingsCheck.scene.glass);
 await settings.locator('.settings-window.effects-off').waitFor();assert.equal(await settings.locator('.settings-window').evaluate(element=>getComputedStyle(element).backgroundColor),'rgb(20, 25, 30)');
 await visualCheckpoint('effects-off');
 await settings.getByLabel('Visual effects',{exact:true}).check();await main.waitForFunction(()=>window.__settingsCheck.scene?.monochrome===true);
 await settings.locator('.settings-window.has-effects').waitFor();assert.equal(appearance().find(w=>w.title.includes('Settings')).alpha,255);
 await settings.getByRole('button',{name:'Shortcuts',exact:true}).click();await settings.getByRole('button',{name:'Change Play / pause shortcut',exact:true}).click();await settings.keyboard.press('p');await main.waitForFunction(()=>document.querySelector('.play-control')?.title.includes('(P)'));
 await main.evaluate(()=>document.activeElement?.blur());await main.keyboard.press('p');await main.waitForFunction(()=>window.__settingsCheck.latest?.playing);await main.keyboard.press('p');await main.waitForFunction(()=>window.__settingsCheck.latest&&!window.__settingsCheck.latest.playing);
 assert.equal((await main.evaluate(()=>window.__settingsCheck.latest)).mediaId,originalMedia);
 check('cross-window style, effect and shortcut edits update the live native player and preserve its media session');
 await settings.keyboard.press('Control+0');await main.locator('.app.header-visible.controls-visible:not(.is-floating)').waitFor();await until(()=>invoke(main,'get_ui_preferences'),value=>value.windowOpacity===1&&value.hudIdleOpacity===1,'Recovery window/HUD opacity failed.');assert.equal(appearance().find(w=>w.title.includes('Video Review')).alpha,255);assert.equal(await main.locator('.seek-marker').count(),markerCount);await main.waitForFunction(()=>document.querySelector('[aria-label="Zoom"]').value==='1'&&document.querySelector('[aria-label="Flip horizontally"]').getAttribute('aria-pressed')!=='true');
 await main.waitForFunction(()=>getComputedStyle(document.querySelector('.video-information')).getPropertyValue('--hud-idle-opacity')==='1');
 await closeSettings();await main.waitForFunction(()=>window.__settingsCheck.scene?.monochrome===false);assert.equal(await main.evaluate(()=>window.__settingsCheck.calls.includes('native_shutdown')),false);
 await openSettings();assert.equal((await invoke(main,'get_ui_preferences_snapshot')).preferences.hudIdleOpacity,1);assert.equal(await settings.getByRole('button',{name:'Enter exact HUD idle opacity',exact:true}).innerText(),'100%');await visualCheckpoint('reopened');await settings.getByRole('button',{name:'Shortcuts',exact:true}).click();assert.match(await settings.getByRole('button',{name:'Change Play / pause shortcut',exact:true}).innerText(),/^P$/);await closeSettings();
 check('display recovery preserves review; closing and reopening Settings flushes preferences and leaves native playback alive');
 const pinBefore=await invoke(main,'get_always_on_top');
 await main.evaluate(()=>document.activeElement?.blur());await main.keyboard.press('Control+w');await main.getByRole('tab').waitFor({state:'detached'});
 const handle=appearance().find(w=>w.title.includes('Video Review')).handle;
 report.pin={before:pinBefore,windowBefore:appearance().find(w=>w.handle===handle)};
 await invoke(main,'plugin:window|minimize',{label:'main'});await until(()=>invoke(main,'plugin:window|is_minimized',{label:'main'}),Boolean,'Player did not finish minimizing.');await until(()=>invoke(main,'plugin:window|is_focused',{label:'main'}),value=>!value,'Minimized player retained focus.');
 execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',join(root,'tests/native-taskbar-action.ps1'),String(handle)],{windowsHide:true});
 await until(()=>invoke(main,'get_always_on_top'),value=>value===!pinBefore,'Fourth taskbar command did not update native pin.');
 await main.waitForFunction(value=>document.querySelector('[aria-label="Always on top"]')?.getAttribute('aria-pressed')===String(value),!pinBefore);
 assert.equal(await invoke(main,'plugin:window|is_focused',{label:'main'}),false);
 report.pin.windowMinimized=appearance().find(w=>w.handle===handle);
 // A minimized HWND has no visible Z order. Check the retained intent above,
 // then its effective native Z order after restoring the window.
 execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',join(root,'tests/native-window-restore.ps1'),String(handle)],{windowsHide:true});await until(()=>invoke(main,'plugin:window|is_minimized',{label:'main'}),value=>!value,'Player did not restore.');
 await until(()=>{const window=appearance().find(w=>w.handle===handle);report.pin.windowAfter=window;return Boolean(window.style&8);},value=>value===!pinBefore,'Restored native topmost style did not match its preference.');
 await invoke(main,'set_always_on_top',{enabled:pinBefore});
 check('actual fourth thumbnail-toolbar command toggles retained pin without media or activation, synchronizes the icon and restores the native topmost style');
 assert.deepEqual(errors,[]);
} catch(reason){failure=reason;console.error(reason);} finally{
 try{await closeSettings();if(main&&!main.isClosed()){await main.evaluate(async()=>{for(let i=0;i<8;i++){const pending=Array.from(window.__settingsCheck?.pending??[]);if(!pending.length)break;await Promise.allSettled(pending);}});await invoke(main,'plugin:window|close',{label:'main'});await until(()=>child.exitCode,value=>value!==null,'Player close did not finish.');}}catch(reason){failure??=reason;}
 await browser?.close().catch(()=>{});if(child&&child.exitCode===null){child.kill();await wait(300);}
 for(const{path,bytes}of backups){if(bytes)writeFileSync(path,bytes);else if(existsSync(path))unlinkSync(path);}
 writeFileSync(join(output,'report.json'),JSON.stringify({...report,error:failure?.stack??null},null,2));
}
if(failure)throw failure;
