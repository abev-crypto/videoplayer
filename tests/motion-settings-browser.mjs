import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url)),output=join(root,'output/motion-settings-browser');
mkdirSync(output,{recursive:true});
writeFileSync(join(output,'index.html'),'<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/browser-fixtures/reviewPresentation.js"></script></body></html>');
const video=join(output,'video.mp4');
execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=s=320x180:r=30:d=10','-c:v','libx264','-preset','ultrafast',video],{windowsHide:true});
const origin='http://127.0.0.1:5304',wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),checks=[];
let server,browser,page;
const check=message=>{checks.push(message);console.log('PASS '+message);};
const patch=value=>page.evaluate(value=>window.__fixturePreferences.patch(value),value);
const transforms=()=>page.evaluate(()=>[...document.querySelectorAll('.primary-slot .media-plane,.comparison-picture video')].map(element=>({scale:new DOMMatrixReadOnly(getComputedStyle(element).transform).a,transform:getComputedStyle(element).transform})));
async function sampleZoom(value){
  await page.evaluate(()=>{window.motionFrames=[];let n=0;const frame=()=>{window.motionFrames.push([...document.querySelectorAll('.primary-slot .media-plane,.comparison-picture video')].map(element=>new DOMMatrixReadOnly(getComputedStyle(element).transform).a));if(++n<65)requestAnimationFrame(frame);};requestAnimationFrame(frame);});
  await page.getByLabel('Zoom',{exact:true}).selectOption(String(value));
  await page.waitForFunction(()=>window.motionFrames.length===65);
  return page.evaluate(()=>window.motionFrames);
}
async function sampleChrome(animation,mode,selector='.topbar'){
  await patch({chromeAnimation:animation,controlsStyle:mode,fullscreenControlsStyle:mode,barsVisibility:'hover',simpleBarsVisibility:'hover',fullscreenBarsVisibility:'hover'});
  const header=selector==='.topbar';await page.mouse.move(500,350);await page.waitForFunction(selector=>getComputedStyle(document.querySelector(selector)).visibility==='hidden',selector);
  await page.evaluate(({selector,header})=>{window.chromeFrames=[];let n=0;const frame=()=>{const app=document.querySelector('.app'),bar=document.querySelector(selector),style=getComputedStyle(bar);window.chromeFrames.push({shown:app.classList.contains(header?'header-visible':'controls-visible'),opacity:Number(style.opacity),visibility:style.visibility,y:new DOMMatrixReadOnly(style.transform).m42,inert:bar.inert,pointer:style.pointerEvents});if(++n<45)requestAnimationFrame(frame);};requestAnimationFrame(frame);},{selector,header});
  await page.mouse.move(500,header?2:799);await page.waitForFunction(()=>window.chromeFrames.length===45);
  return page.evaluate(()=>window.chromeFrames);
}
try{
  server=spawn(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5304','--strictPort'],{cwd:root,windowsHide:true,stdio:'ignore'});
  for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break;}catch{}await wait(100);}
  browser=await chromium.launch({channel:'msedge',headless:true});const context=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'no-preference'});
  await context.route('**/output/review-presentation-browser/video.mp4?*',route=>route.fulfill({path:video,contentType:'video/mp4'}));
  page=await context.newPage();page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',reason=>errors.push(reason.message));
  await page.goto(origin+'/output/motion-settings-browser/index.html');await page.getByRole('button',{name:'Pause',exact:true}).click();
  await patch({controlsStyle:'classic',barsVisibility:'always'});
  const popup=page.waitForEvent('popup');await page.evaluate(()=>document.querySelector('.preview').focus());await page.keyboard.press('Control+,');const settings=await popup;
  await settings.getByLabel('Smooth zoom',{exact:true}).check();
  await settings.getByLabel('Bar animation',{exact:true}).selectOption('fade');
  await page.waitForFunction(()=>window.prefs.smoothZoom===true&&document.querySelector('.app')?.dataset.chromeAnimation==='fade');
  const effects=await settings.locator('.settings-window').evaluate(element=>({background:getComputedStyle(element).backgroundColor,opacity:getComputedStyle(element).opacity,text:getComputedStyle(element).color}));
  await settings.getByLabel('Visual effects',{exact:true}).uncheck();
  await settings.locator('.settings-window.effects-off').waitFor();const solid=await settings.locator('.settings-window').evaluate(element=>getComputedStyle(element).backgroundColor);
  await settings.getByLabel('Visual effects',{exact:true}).check();
  await settings.getByRole('button',{name:'Close settings',exact:true}).click();
  check('separate actual Settings window publishes animation and smooth zoom to the actual App');

  await page.getByRole('button',{name:'Add video tab (Ctrl+T)',exact:true}).click();await page.getByRole('tab').nth(1).waitFor();const activePause=page.getByRole('button',{name:'Pause',exact:true});if(await activePause.count())await activePause.click();
  await page.getByRole('button',{name:'Comparison',exact:true}).click();await page.locator('select[aria-label="Comparison video"]').selectOption({index:1});await page.locator('.comparison-picture video').waitFor();
  let samples=await sampleZoom(2);assert.ok(samples.some(row=>row[0]>1&&row[0]<2),JSON.stringify(samples));
  // Pan before Fit: the source owner normalizes focus in a subsequent layout commit.
  const preview=await page.locator('.primary-slot .preview').boundingBox();await page.mouse.move(preview.x+preview.width*.55,preview.y+preview.height*.5);await page.mouse.down();await page.mouse.move(preview.x+preview.width*.55+100,preview.y+preview.height*.5+50,{steps:5});await page.mouse.up();
  const panned=await transforms();assert.notEqual(panned[0].transform,'matrix(2, 0, 0, 2, 0, 0)');
  samples=await sampleZoom(1);writeFileSync(join(output,'fit-after-pan.json'),JSON.stringify(samples));
  assert.ok(samples.some(row=>row[0]>1&&row[0]<2),'Fit after pan must retain intermediate rendered zoom frames: '+JSON.stringify(samples));
  assert.ok(samples.every(row=>row.length===2&&Math.abs(row[0]-row[1])<.00001));assert.equal((await transforms())[0].scale,1);
  check('Fit after panning retains visible interpolation through focus normalization and keeps A/B on one clock');

  await patch({smoothZoom:false});samples=await sampleZoom(2);assert.ok(samples.every(row=>row[0]===1||row[0]===2));
  await patch({smoothZoom:true});await page.emulateMedia({reducedMotion:'reduce'});samples=await sampleZoom(4);assert.ok(samples.every(row=>row[0]===2||row[0]===4));await page.emulateMedia({reducedMotion:'no-preference'});
  await page.getByLabel('Zoom',{exact:true}).selectOption('2');await page.getByLabel('Zoom',{exact:true}).selectOption('4');await page.getByLabel('Zoom',{exact:true}).selectOption('1');await page.waitForFunction(()=>new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.primary-slot .media-plane')).transform).a===1);
  check('disabled/reduced motion zoom stays immediate and interrupted input finishes at the latest canonical target');
  await page.getByLabel('Zoom',{exact:true}).selectOption('1');await page.waitForFunction(()=>new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.primary-slot .media-plane')).transform).a===1);
  await page.evaluate(()=>{window.wheelFrames=[];let n=0;const sample=()=>{window.wheelFrames.push([...document.querySelectorAll('.primary-slot .media-plane,.comparison-picture video')].map(el=>new DOMMatrixReadOnly(getComputedStyle(el).transform).a));if(++n<35)requestAnimationFrame(sample)};requestAnimationFrame(sample)});
  const wheelBox=await page.locator('.primary-slot .preview').boundingBox();await page.mouse.move(wheelBox.x+wheelBox.width*.4,wheelBox.y+wheelBox.height*.4);await page.mouse.wheel(0,-120);await page.waitForFunction(()=>window.wheelFrames.length===35);
  const wheel=await page.evaluate(()=>window.wheelFrames);assert.ok(wheel.some(row=>row[0]>1&&row[0]<1.25),JSON.stringify(wheel));assert.ok(wheel.every(row=>Math.abs(row[0]-row[1])<.00001));writeFileSync(join(output,'wheel-frames.json'),JSON.stringify(wheel));
  check('real video-surface mouse wheel paints intermediate zoom in linked A/B');
  await page.getByLabel('Zoom',{exact:true}).selectOption('1');await page.waitForFunction(()=>new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.primary-slot .media-plane')).transform).a===1);
  await page.evaluate(()=>{window.followFrames=[];let n=0;const sample=()=>{window.followFrames.push({at:performance.now(),target:Number(document.querySelector('[aria-label="Zoom"]').value),shown:[...document.querySelectorAll('.primary-slot .media-plane,.comparison-picture video')].map(el=>new DOMMatrixReadOnly(getComputedStyle(el).transform).a)});if(++n<85)requestAnimationFrame(sample)};requestAnimationFrame(sample)});
  for(let n=0;n<3;n++){await page.mouse.wheel(0,-120);await wait(45)}await page.waitForFunction(()=>window.followFrames.length===85);const following=await page.evaluate(()=>window.followFrames);
  assert.ok(new Set(following.map(row=>row.target)).size>=3);assert.ok(following.filter(row=>row.shown[0]<row.target-.001).length>=8);assert.ok(following.every(row=>Math.abs(row.shown[0]-row.shown[1])<.00001));assert.equal(following.at(-1).shown[0],following.at(-1).target);writeFileSync(join(output,'continuous-wheel.json'),JSON.stringify(following));
  check('continuous video wheel advances intent while displayed A/B zoom follows behind and settles at the latest target');

  for(const fullscreen of [false,true])for(const mode of ['classic','floating']){
    if(fullscreen!==Boolean(await page.locator('.app.is-fullscreen').count()))await page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('player_window_action',{action:'toggleFullscreen'}));
    for(const animation of ['none','fade','slide']){
      const frames=await sampleChrome(animation,mode);writeFileSync(join(output,'hover-'+fullscreen+'-'+mode+'-'+animation+'-top.json'),JSON.stringify(frames));const entry=frames.filter(frame=>frame.shown&&frame.opacity>0&&frame.opacity<1);
      if(animation==='none')assert.equal(entry.length,0);
      else{assert.ok(entry.some(frame=>frame.visibility==='visible'),'Hover entry must paint during '+animation+': '+JSON.stringify(frames));assert.ok(entry.every(frame=>!frame.inert&&frame.pointer==='auto'));if(animation==='fade')assert.ok(entry.every(frame=>frame.y===0));else assert.ok(entry.some(frame=>frame.y<0));}
      assert.equal(frames.at(-1).visibility,'visible');
      const lower=await sampleChrome(animation,mode,mode==='floating'?'.floating-controls':'.bottom-chrome');writeFileSync(join(output,'hover-'+fullscreen+'-'+mode+'-'+animation+'-bottom.json'),JSON.stringify(lower));const lowerEntry=lower.filter(frame=>frame.shown&&frame.opacity>0&&frame.opacity<1);
      if(animation==='none')assert.equal(lowerEntry.length,0);else{assert.ok(lowerEntry.some(frame=>frame.visibility==='visible'));assert.ok(lowerEntry.every(frame=>!frame.inert&&frame.pointer==='auto'));if(animation==='fade')assert.ok(lowerEntry.every(frame=>frame.y===0));else assert.ok(lowerEntry.some(frame=>frame.y>0));}
      assert.equal(lower.at(-1).visibility,'visible');
    }
  }
  check('Classic/Simple and both fullscreen styles paint distinct Instant/Slide/Fade hover entrances');
  await page.emulateMedia({reducedMotion:'reduce'});
  const reduced=await sampleChrome('slide','classic');assert.ok(reduced.every(frame=>frame.opacity===0||frame.opacity===1));

  await page.evaluate(()=>window.__TAURI_INTERNALS__.invoke('player_window_action',{action:'toggleFullscreen'}));
  await patch({barsVisibility:'always'});
  const motionPopup=page.waitForEvent('popup');await page.locator('.preview').first().focus();await page.keyboard.press('Control+,');
  const motionSettings=await motionPopup;
  await motionSettings.emulateMedia({reducedMotion:'reduce'});
  const motionPreference=motionSettings.getByLabel('Motion preference',{exact:true});
  await motionSettings.getByText('System animation effects are off',{exact:true}).waitFor();
  assert.equal(await motionPreference.inputValue(),'system');
  await motionPreference.selectOption('allow');
  await page.waitForFunction(()=>window.prefs.allowMotion===true&&document.querySelector('.app').hasAttribute('data-allow-motion'));
  assert.ok(await page.evaluate(()=>matchMedia('(prefers-reduced-motion: reduce)').matches));
  await motionSettings.getByRole('button',{name:'Close settings',exact:true}).click();
  samples=await sampleZoom(2);assert.ok(samples.some(row=>row[0]>1&&row[0]<2));
  const allowed=await sampleChrome('slide','classic');assert.ok(allowed.some(frame=>frame.shown&&frame.opacity>0&&frame.opacity<1&&frame.y<0));

  await patch({allowMotion:false});
  await page.locator('.app[data-allow-motion]').waitFor({state:'detached'});
  const restored=await sampleChrome('slide','classic');assert.ok(restored.every(frame=>frame.opacity===0||frame.opacity===1));
  check('Allow animations restores slide and smooth zoom while the system reduces motion, and Follow system restores reduced motion');
  assert.match(effects.background,/rgba\(.+, 0\./);assert.equal(effects.opacity,'1');assert.equal(solid,'rgb(20, 25, 30)');
  check('Settings uses a translucent background with full-opacity readable text; effects Off restores a solid surface');
  assert.deepEqual(errors,[]);writeFileSync(join(output,'results.json'),JSON.stringify({checks:checks.length,cases:checks},null,2));
}catch(reason){if(page){await page.screenshot({path:join(output,'failure.png')});}throw reason;}finally{await browser?.close();server?.kill();}
