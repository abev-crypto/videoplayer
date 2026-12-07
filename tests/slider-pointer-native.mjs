import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,writeFileSync,unlinkSync,copyFileSync} from 'node:fs';
import {join,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {testUiDefaults} from './native-ui-helpers.mjs';

// Exclusive actual-built-player acceptance. Native time is acknowledged after
// GPU presentation; this test does not claim a DOM screenshot contains GPU pixels.
const root=fileURLToPath(new URL('..',import.meta.url)),output=join(root,'output/playwright/slider-pointer-native-'+Date.now());mkdirSync(output,{recursive:true});
const primary=join(output,'Slider-A.mp4'),secondary=join(output,'Slider-B.mp4');
const directory=join(process.env.APPDATA,'local.frame.reviewplayer');
const backups=['window-settings.json','recent-files.json','interaction-settings.json'].map(name=>{const path=join(directory,name);return{path,bytes:existsSync(path)?readFileSync(path):null}});
assert.equal(Number(execFileSync('powershell.exe',['-NoProfile','-Command','@(Get-Process frame-review-player -ErrorAction SilentlyContinue).Count'],{encoding:'utf8',windowsHide:true})),0,'Close the player before this exclusive native test.');
execFileSync(process.env.FRAME_FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-f','lavfi','-i',"nullsrc=s=320x180:r=30:d=10,geq=lum='16+200*N/299':cb=128:cr=128",'-c:v','libx264','-preset','ultrafast','-crf','0',primary],{windowsHide:true});copyFileSync(primary,secondary);
const endpoint='http://127.0.0.1:9254',wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),report={checks:[],observations:[]},errors=[];
let child,browser,page,failure;
const invoke=(command,args={})=>page.evaluate(({command,args})=>window.__TAURI_INTERNALS__.invoke(command,args),{command,args});
const check=message=>{report.checks.push(message);console.log('PASS '+message)};
const near=(actual,expected,epsilon)=>assert.ok(Math.abs(actual-expected)<=epsilon,`${actual} != ${expected} ± ${epsilon}`);
async function drop(path,comparison=false){const box=await page.locator(comparison?'.video-stage':'.add-tab').boundingBox(),ratio=await page.evaluate(()=>devicePixelRatio);await invoke('plugin:event|emit',{event:'tauri://drag-drop',payload:{paths:[path],position:{x:(box.x+box.width/2)*ratio,y:(box.y+box.height/2)*ratio}}});}
async function ready(slot){await page.waitForFunction(slot=>{const s=window.__sliderCheck.latest[slot];return s?.ready&&!s.error&&!s.settling},slot);if(slot==='primary'){await page.getByRole('button',{name:'Pause',exact:true}).waitFor();await page.getByRole('button',{name:'Pause',exact:true}).click();await page.waitForFunction(()=>window.__sliderCheck.latest.primary?.playing===false)}}
async function click(locator,fraction){const box=await locator.boundingBox(),inset=await locator.evaluate(e=>(parseFloat(getComputedStyle(e).getPropertyValue('--range-thumb-width'))||0)/2),seek=await locator.getAttribute('aria-label')==='Playback position',p={x:box.x+inset+(box.width-2*inset)*fraction,y:box.y+box.height-(seek?2:box.height/2)};assert.equal(await page.evaluate(p=>document.elementFromPoint(p.x,p.y)?.getAttribute('aria-label'),p),await locator.getAttribute('aria-label'));await page.mouse.click(p.x,p.y)}
try{
 child=spawn(join(root,'src-tauri/target/release/frame-review-player.exe'),[],{cwd:root,windowsHide:true,env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port=9254'}});
 for(let i=0;i<160;i++){try{if((await fetch(endpoint+'/json/version')).ok)break}catch{}if(child.exitCode!==null)throw Error('The player exited at startup.');await wait(100)}
 browser=await chromium.connectOverCDP(endpoint);page=browser.contexts()[0].pages()[0];page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));await page.locator('.app').waitFor();await invoke('patch_ui_preferences',{patch:{...testUiDefaults,snapStep:'frame'}});
 await page.evaluate(async()=>{window.__sliderCheck={latest:{},states:[],focus:[]};document.addEventListener('focusin',event=>{if(event.target instanceof Element&&event.target.closest('.app')&&event.target.matches('button,summary,select,input[type="range"],[role="slider"]'))window.__sliderCheck.focus.push(event.target.getAttribute('aria-label'))},true);const handler=window.__TAURI_INTERNALS__.transformCallback(event=>{window.__sliderCheck.latest[event.payload.slot]=event.payload;window.__sliderCheck.states.push(event.payload)});await window.__TAURI_INTERNALS__.invoke('plugin:event|listen',{event:'native-playback-state',target:{kind:'Any'},handler})});
 await drop(primary);await ready('primary');await drop(secondary,true);await ready('secondary');
 await page.getByRole('button',{name:'Comparison',exact:true}).click();await page.locator('.comparison').waitFor({state:'detached'});
 const seek=page.getByRole('slider',{name:'Playback position',exact:true});
 for(const restricted of [false,true]){
  if(restricted){const box=await page.getByRole('group',{name:'In/Out interval',exact:true}).boundingBox();for(const[label,delta]of[['In point',box.width*.2],['Out point',-box.width*.2]]){const handle=await page.getByRole('slider',{name:label,exact:true}).boundingBox();await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();await page.mouse.move(handle.x+handle.width/2+delta,handle.y+handle.height/2,{steps:8});await page.mouse.up()}await page.waitForFunction(()=>Number(document.querySelector('.io-range-slider').dataset.start)>1.8&&Number(document.querySelector('.io-range-slider').dataset.end)<8.2)}
  for(const controlsStyle of ['classic','floating']){
   await invoke('patch_ui_preferences',{patch:{controlsStyle}});await page.locator('.view-controls:visible').waitFor();
   for(const comparison of [false,true]){
    const enabled=await page.getByRole('button',{name:'Comparison',exact:true}).getAttribute('aria-pressed');if((enabled==='true')!==comparison)await page.getByRole('button',{name:'Comparison',exact:true}).click();
    if(comparison)await page.locator('.comparison .native-video-picture').waitFor();else await page.locator('.comparison').waitFor({state:'detached'});
    const min=Number(await seek.getAttribute('min')),max=Number(await seek.getAttribute('max'));
    for(const fraction of [.5,.02,.1,.25,.75,.9,.98]){
     const expected=Math.max(min,Math.min(max-.0001,Math.round((min+fraction*(max-min))*30)/30));await click(seek,fraction);
     await page.waitForFunction(expected=>{const s=window.__sliderCheck.latest.primary;return s?.ready&&!s.playing&&!s.settling&&Math.abs(s.time-expected)<1/30+.003},expected);
     const actual=await page.evaluate(()=>window.__sliderCheck.latest.primary);near(actual.time,expected,1/30+.003);report.observations.push({restricted,controlsStyle,comparison,fraction,min,max,expected,actual});
    }
    const volume=page.getByRole('slider',{name:'Volume',exact:true});for(const fraction of [.1,.25,.5,.75,.9]){await click(volume,fraction);near(Number(await volume.inputValue()),fraction*2,.04)}
   }
  }
 }
 assert.deepEqual(await page.evaluate(()=>window.__sliderCheck.focus),[]);assert.deepEqual(errors,[]);check('actual WebView2 volume and56 native-presented seeks map intermediate clicks across Classic/Simple, comparison and restricted I/O with zero control focus');
 writeFileSync(join(output,'events.json'),JSON.stringify(await page.evaluate(()=>window.__sliderCheck),null,2));
}catch(error){failure=error;console.error(error)}finally{
 try{if(page&&!page.isClosed())await invoke('plugin:window|close',{label:'main'});for(let i=0;i<100&&child?.exitCode===null;i++)await wait(50)}catch(error){failure??=error}
 await browser?.close().catch(()=>{});if(child?.exitCode===null){child.kill();for(let i=0;i<100&&child.exitCode===null;i++)await wait(50)}
 for(const{path,bytes}of backups){if(bytes)writeFileSync(path,bytes);else if(existsSync(path))unlinkSync(path)}
 writeFileSync(join(output,'report.json'),JSON.stringify({...report,error:failure?.stack??null},null,2));console.log('RESULT '+output);
}
if(failure)throw failure;
