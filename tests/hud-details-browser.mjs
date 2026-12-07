import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url)),folder=join(root,'output/hud-details-browser');mkdirSync(folder,{recursive:true});
const mediaFolder=join(root,'output/review-presentation-browser');mkdirSync(mediaFolder,{recursive:true});
execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=s=320x180:r=30:d=10','-c:v','libx264','-preset','ultrafast',join(mediaFolder,'video.mp4')],{windowsHide:true});
writeFileSync(join(folder,'index.html'),'<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/browser-fixtures/reviewPresentation.js"></script></body></html>');
const origin='http://127.0.0.1:5303',wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),checks=[],errors=[];
let server,browser,page;
const check=message=>{checks.push(message);console.log('PASS '+message)};
const patch=value=>page.evaluate(value=>window.__fixturePreferences.patch(value),value);
const opacity=locator=>locator.evaluate(element=>Number(getComputedStyle(element).opacity));
const box=locator=>locator.boundingBox();
const drag=async(locator,dx,dy,cancel=false)=>{const rect=await box(locator);await page.mouse.move(rect.x+Math.min(15,rect.width/2),rect.y+rect.height/2);await page.mouse.down();await page.mouse.move(rect.x+15+dx,rect.y+rect.height/2+dy,{steps:5});if(cancel)await page.keyboard.press('Escape');await page.mouse.up();};
try{
 server=spawn(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5303','--strictPort'],{cwd:root,windowsHide:true,stdio:'ignore'});
 for(let n=0;n<80;n++){try{if((await fetch(origin)).ok)break}catch{}await wait(100)}
 browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
 await page.goto(origin+'/output/hud-details-browser/index.html');await page.getByRole('button',{name:'Pause',exact:true}).click();
 await patch({videoInfoEnabled:true,videoInfoFields:['name','created','recorded','fps','resolution','codec','duration','size'],hudIdleOpacity:.35,barsVisibility:'always'});
 const info=page.locator('.video-information');await info.waitFor();await page.mouse.move(700,350);await wait(140);assert.equal(await opacity(info),.35);
 const filename=info.locator('dd').first(),label=info.locator('dt').first();assert.equal(await filename.evaluate(element=>getComputedStyle(element).userSelect),'none');
 const original=await box(info);await drag(filename,120,65);assert.ok((await box(info)).x>original.x+100);assert.equal(await page.evaluate(()=>getSelection().toString()),'');
 const moved=await box(info);await drag(label,70,40);assert.ok((await box(info)).x>moved.x+50);const afterLabel=await box(info);await drag(label,50,30,true);assert.deepEqual(await box(info),afterLabel);
 check('filename and labels drag file HUD without selecting text; Escape rolls the move back');

 const value=info.locator('[data-hud-selectable]').first(),valueBox=await box(value),beforeSelection=await box(info);
 await page.mouse.move(valueBox.x+2,valueBox.y+valueBox.height/2);await page.mouse.down();await page.mouse.move(valueBox.x+valueBox.width-2,valueBox.y+valueBox.height/2,{steps:5});
 assert.equal(await opacity(info),1);await page.mouse.up();assert.ok((await page.evaluate(()=>getSelection().toString())).length>0);assert.deepEqual(await box(info),beforeSelection);
 check('explicitly copyable values retain real pointer text selection and do not move their HUD');await page.evaluate(()=>getSelection().removeAllRanges());

 const contents=await info.locator('dl').innerText(),position=await page.evaluate(()=>structuredClone(window.prefs.hudPositions['video-info']));
 await info.getByRole('button',{name:'Minimize Video information',exact:true}).click();assert.equal(await info.locator('dl').isVisible(),false);assert.ok((await box(info)).height<40);assert.equal(await info.getByRole('button',{name:'Restore Video information',exact:true}).getAttribute('aria-expanded'),'false');
 await page.mouse.move(700,350);await wait(140);assert.equal(await opacity(info),.35);await info.getByRole('button',{name:'Restore Video information',exact:true}).click();assert.equal(await info.locator('dl').innerText(),contents);assert.deepEqual(await page.evaluate(()=>window.prefs.hudPositions['video-info']),position);
 check('shared minimize/restore keeps content, preferences and normalized position, including idle opacity');

 await page.getByRole('button',{name:/^Add video tab \(/}).click();await page.getByRole('tab').nth(1).waitFor();const pause=page.getByRole('button',{name:'Pause',exact:true});if(await pause.count())await pause.click();
 await page.getByRole('button',{name:'Comparison',exact:true}).click();await page.getByRole('combobox',{name:'Comparison video',exact:true}).selectOption({index:1});
 assert.equal(await page.getByRole('button',{name:'Comparison source details',exact:true}).count(),0);
 const controls=page.locator('.comparison-controls');await page.mouse.move(700,300);await wait(140);assert.equal(await opacity(controls),.35);
 await page.getByRole('button',{name:'Comparison layout',exact:true}).click({button:'right'});const menu=page.getByRole('menu',{name:'Comparison layouts',exact:true});const menuBox=await menu.boundingBox();await page.mouse.move(menuBox.x+20,menuBox.y+20);await wait(140);assert.equal(await opacity(controls),1);await page.keyboard.press('Escape');await page.getByLabel('Comparison time alignment',{exact:true}).click();await page.mouse.move(700,300);await wait(140);assert.equal(await opacity(controls),1);await page.keyboard.press('Escape');
 await page.mouse.move(700,300);await wait(140);assert.equal(await opacity(controls),.35);
 await page.getByRole('button',{name:'Minimize Comparison controls',exact:true}).click();assert.equal(await page.getByRole('combobox',{name:'Comparison video',exact:true}).isVisible(),false);await page.getByRole('button',{name:'Restore Comparison controls',exact:true}).click();
 check('open HUD menus pin full opacity; close returns to the chosen idle opacity and collapsed controls stay restorable');

 await page.getByRole('button',{name:'Comparison composition',exact:true}).click();
 const blend=page.getByRole('slider',{name:'Comparison opacity',exact:true});
 // Enabling composition adds controls and repositions this normalized HUD.
 // Actionability waits for the real slider to settle before using its geometry.
 await blend.hover();const blendBox=await box(blend);
 const blendHit=await blend.evaluate((element,point)=>{const hit=document.elementFromPoint(point.x,point.y);return{rangeHit:hit===element,hit:hit?.outerHTML.slice(0,500),controls:element.closest('.hud-shell').getBoundingClientRect().toJSON(),details:document.querySelector('.comparison-source-panel')?.getBoundingClientRect().toJSON(),point}}, {x:blendBox.x+blendBox.width/2,y:blendBox.y+blendBox.height/2});
 assert.equal(blendHit.rangeHit,true,'The HUD drag acceptance must press the real slider: '+JSON.stringify(blendHit));
 writeFileSync(join(folder,'blend-pointer-check.json'),JSON.stringify(blendHit,null,2));
 await page.mouse.move(blendBox.x+blendBox.width/2,blendBox.y+blendBox.height/2);await page.mouse.down();await page.waitForFunction(()=>document.querySelector('.comparison-controls').classList.contains('is-interacting'));await page.mouse.move(blendBox.x+blendBox.width*.6,blendBox.y-80,{steps:4});await wait(140);assert.equal(await opacity(controls),1);await page.mouse.up();await wait(140);assert.equal(await opacity(controls),.35);
 await page.getByRole('button',{name:'Enter exact Comparison opacity',exact:true}).click({button:'right'});await page.getByRole('textbox',{name:'Comparison opacity value',exact:true}).waitFor();await page.mouse.move(700,300);await wait(140);assert.equal(await opacity(controls),1);await page.keyboard.press('Escape');await wait(140);assert.equal(await opacity(controls),.35);
 check('dragging a HUD slider outside its bounds and editing an exact value both keep the owning HUD fully visible');

 await page.evaluate(()=>document.querySelector('.preview').focus());const popup=page.waitForEvent('popup');await page.keyboard.press('Control+,');const settings=await popup;await settings.locator('.settings-window').waitFor();
 const slider=settings.locator('input[type=range][aria-label="HUD idle opacity"]'),sliderBox=await box(slider);await settings.mouse.click(sliderBox.x+sliderBox.width*.5,sliderBox.y+sliderBox.height/2);await page.waitForFunction(()=>window.prefs.hudIdleOpacity>.5&&window.prefs.hudIdleOpacity<.65);
 assert.equal(await page.evaluate(()=>window.prefs.windowOpacity??1),1);await settings.getByRole('button',{name:'Close settings',exact:true}).click();
 await page.mouse.move(700,300);await wait(140);assert.ok(Math.abs(await opacity(info)-await page.evaluate(()=>window.prefs.hudIdleOpacity))<.001);
 assert.equal(await page.evaluate(()=>document.activeElement?.matches('button,select,input[type=range],summary')),false);
 check('actual separate Settings slider synchronizes HUD opacity without changing whole-window opacity or playback focus');
 assert.deepEqual(errors,[]);await page.screenshot({path:join(folder,'final.png')});writeFileSync(join(folder,'result.json'),JSON.stringify({checks:checks.length,cases:checks},null,2));
}catch(error){if(page){console.error(await page.evaluate(()=>({active:document.activeElement?.tagName,classes:document.querySelector('.app')?.className})));await page.screenshot({path:join(folder,'failure.png')});}throw error;}
finally{await browser?.close();server?.kill();}
