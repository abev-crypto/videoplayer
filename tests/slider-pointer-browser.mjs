import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=fileURLToPath(new URL('..',import.meta.url)),folder=join(root,'output/slider-pointer-browser');mkdirSync(folder,{recursive:true});
writeFileSync(join(folder,'index.html'),'<!doctype html><html><body><div id="root"></div><script type="module" src="/tests/browser-fixtures/sliderPointer.js"></script></body></html>');
// Every source frame has a different brightness, allowing decoded pixels to
// verify the seek rather than trusting a time label or input value.
execFileSync(process.env.FRAME_FFMPEG_PATH||'ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i',"nullsrc=s=160x90:r=30:d=10,geq=lum='16+200*N/299':cb=128:cr=128",'-c:v','libx264','-preset','ultrafast','-crf','0',join(folder,'frames.mp4')],{windowsHide:true});
writeFileSync(join(folder,'components.html'),`<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"></head><body><div id="root"></div><script type="module">
import React,{useState}from'react';import{createRoot}from'react-dom/client';import{ControlFocusProvider}from'/src/components/Controls.tsx';import{NumericSlider}from'/src/components/NumericSlider.tsx';import{ScopedInteractionProvider}from'/src/hooks/useDragTransaction.tsx';
const h=React.createElement;window.values={};window.commits={};window.controlFocus=[];document.addEventListener('focusin',e=>{if(e.target.matches('input[type=range],button'))window.controlFocus.push(e.target.getAttribute('aria-label'))},true);
function Slider({name,width,playback,spec}){const[value,set]=useState(spec.min),[preview,show]=useState(null);window.values[name]=preview??value;const change=v=>{window.commits[name]=(window.commits[name]??0)+1;show(null);set(v)};return h(ControlFocusProvider,{playback,target:()=>document.getElementById('viewer')},h('div',{style:{height:36}},h(NumericSlider,{label:name,value,spec,onChange:change,onPreview:show,onCancel:()=>show(null)})),h('style',null,'input[aria-label="'+name+'"]{width:'+width+'px;flex:none}'))}
createRoot(document.getElementById('root')).render(h(ScopedInteractionProvider,null,h('div',{id:'viewer',tabIndex:0},'Viewer'),...[42,62,110,340].map(width=>h(Slider,{key:width,name:'Continuous '+width,width,playback:true,spec:{min:-2,max:6,step:3,displayDecimals:0,inputDecimals:0}})),h(Slider,{name:'Integer',width:340,playback:true,spec:{min:2,max:32,integer:true,step:8}}),h(Slider,{name:'Settings',width:340,playback:false,spec:{min:.001,max:.025,step:.01,scale:100,displayDecimals:1,inputDecimals:1}})));
</script></body></html>`);

const origin='http://127.0.0.1:5304',wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),results=[],observations=[];
let server,browser,page;
const check=message=>{results.push(message);console.log('PASS '+message)};
const near=(actual,expected,epsilon=1e-6)=>assert.ok(Math.abs(actual-expected)<=epsilon,`${actual} != ${expected} ± ${epsilon}`);
const point=async(locator,fraction)=>{const box=await locator.boundingBox(),inset=await locator.evaluate(e=>(parseFloat(getComputedStyle(e).getPropertyValue('--range-thumb-width'))||0)/2),seek=await locator.getAttribute('aria-label')==='Playback position';return{x:box.x+inset+(box.width-2*inset)*fraction,y:box.y+box.height-(seek?2:box.height/2)}};
const click=async(locator,fraction)=>{const p=await point(locator,fraction);assert.equal(await page.evaluate(p=>document.elementFromPoint(p.x,p.y)?.getAttribute('aria-label'),p),await locator.getAttribute('aria-label'));await page.mouse.click(p.x,p.y)};
const drag=async(locator,from,to,cancel=false)=>{const a=await point(locator,from),b=await point(locator,to);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:8});if(cancel)await page.keyboard.press('Escape');await page.mouse.up()};
try{
 server=spawn(process.execPath,[join(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5304','--strictPort'],{cwd:root,windowsHide:true,stdio:'ignore'});for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await wait(100)}
 browser=await chromium.launch({channel:'msedge',headless:true});page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.goto(origin+'/output/slider-pointer-browser/components.html');await page.getByRole('slider',{name:'Continuous 42',exact:true}).waitFor();
 for(const width of [42,62,110,340]){
  const name='Continuous '+width,slider=page.getByRole('slider',{name,exact:true});
  for(const fraction of [.001,.1,.25,.5,.75,.9,.999]){await click(slider,fraction);near(await page.evaluate(name=>window.values[name],name),-2+fraction*8,8/(width-2));}
  await drag(slider,.41,.43);near(await page.evaluate(name=>window.values[name],name),-2+.43*8,8/(width-2));
  const before=await page.evaluate(name=>({value:window.values[name],commits:window.commits[name]}),name);await drag(slider,.2,.8,true);near(await page.evaluate(name=>window.values[name],name),before.value);assert.equal(await page.evaluate(name=>window.commits[name],name),before.commits);
 }
 check('42/62/110/340px sliders map seven click positions and small drags continuously, independent of coarse wheel step/display rounding; Escape never commits');
 const continuous=page.getByRole('slider',{name:'Continuous 340',exact:true});await click(continuous,.4);const previous=await page.evaluate(()=>window.values['Continuous 340']);await continuous.hover();await page.mouse.wheel(0,-120);await page.waitForFunction(previous=>Math.abs(window.values['Continuous 340']-previous-3)<1e-6,previous);near(await page.evaluate(()=>window.values['Continuous 340']),previous+3);
 const integer=page.getByRole('slider',{name:'Integer',exact:true});await click(integer,.43);assert.equal(await page.evaluate(()=>window.values.Integer),15);
 assert.deepEqual(await page.evaluate(()=>window.controlFocus),[]);
 const setting=page.getByRole('slider',{name:'Settings',exact:true});for(const fraction of [.1,.25,.5,.75,.9]){await click(setting,fraction);near(await page.evaluate(()=>window.values.Settings),.001+fraction*.024,.024/338)}
 check('wheel increments and integer snapping retain their own rules; playback controls never focus and ordinary Settings ranges remain accurate');

 await page.goto(origin+'/output/slider-pointer-browser/index.html');await page.getByRole('button',{name:'Pause',exact:true}).waitFor();await page.getByRole('button',{name:'Pause',exact:true}).click();
 await page.getByRole('button',{name:/^Add video tab \(/}).click();await page.getByRole('tab',{name:'B.mp4',exact:true}).waitFor();await page.getByRole('button',{name:'Pause',exact:true}).waitFor();await page.getByRole('button',{name:'Pause',exact:true}).click();
 await page.getByRole('button',{name:'Comparison',exact:true}).click();await page.getByRole('combobox',{name:'Comparison video',exact:true}).selectOption({index:1});await page.locator('.comparison-picture video').waitFor();await page.getByRole('button',{name:'Comparison',exact:true}).click();await page.locator('.comparison').waitFor({state:'detached'});await page.waitForFunction(()=>document.querySelector('.primary-slot video')?.readyState>=2);
 const seek=page.getByRole('slider',{name:'Playback position',exact:true});
 const sample=async()=>page.locator('.primary-slot video').evaluate(video=>{const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const context=canvas.getContext('2d');context.drawImage(video,0,0,1,1);return{time:video.currentTime,pixel:context.getImageData(0,0,1,1).data[0],seeking:video.seeking}});
 for(const restricted of [false,true]){
  if(restricted){const io=page.getByRole('group',{name:'In/Out interval',exact:true}),box=await io.boundingBox();for(const [label,delta]of [['In point',box.width*.2],['Out point',-box.width*.2]]){const handle=await page.getByRole('slider',{name:label,exact:true}).boundingBox();await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();await page.mouse.move(handle.x+handle.width/2+delta,handle.y+handle.height/2,{steps:6});await page.mouse.up()}await page.waitForFunction(()=>Number(document.querySelector('.io-range-slider').dataset.start)>1.9&&Number(document.querySelector('.io-range-slider').dataset.end)<8.1);}
  for(const controlsStyle of ['classic','floating']){
   await page.evaluate(controlsStyle=>window.__fixturePreferences.patch({controlsStyle}),controlsStyle);await page.locator('.view-controls:visible').waitFor();
   for(const comparison of [false,true]){
    const enabled=await page.getByRole('button',{name:'Comparison',exact:true}).getAttribute('aria-pressed');if((enabled==='true')!==comparison)await page.getByRole('button',{name:'Comparison',exact:true}).click();
    const min=Number(await seek.getAttribute('min')),max=Number(await seek.getAttribute('max'));
    // Stay inside the window's intentional outer resize hit areas.
    // Start away from the initial playhead so its intentional8px magnet does
    // not attract the first near-boundary seek to the restored source time.
    for(const fraction of [.5,.01,.1,.25,.75,.9,.99]){
     const expected=Math.max(min,Math.min(max-.0001,Math.round((min+fraction*(max-min))*30)/30));await click(seek,fraction);
     await page.waitForFunction(expected=>{const video=document.querySelector('.primary-slot video');return video&&!video.seeking&&Math.abs(video.currentTime-expected)<.003},expected);
     const actual=await sample(),frame=Math.min(299,Math.floor((expected+.00001)*30)),expectedPixel=Math.round((Math.floor(16+200*frame/299)-16)*255/219);near(actual.time,expected,.003);near(actual.pixel,expectedPixel,3);observations.push({restricted,controlsStyle,comparison,fraction,min,max,expected,...actual});
    }
   }
  }
 }
 assert.deepEqual(await page.evaluate(()=>window.controlFocus),[]);assert.deepEqual(errors,[]);
 check('actual App Classic/Simple × comparison on/off × whole/restricted I/O seeks seven positions to matching decoded source pixels without control focus');
 await page.screenshot({path:join(folder,'final.png')});writeFileSync(join(folder,'result.json'),JSON.stringify({checks:results.length,cases:results,observations},null,2));
}catch(error){if(page){console.error(await page.evaluate(()=>({body:document.body.innerText.slice(-1000),focus:window.controlFocus,videos:[...document.querySelectorAll('video')].map(v=>({time:v.currentTime,seeking:v.seeking,ready:v.readyState,primary:!!v.closest('.primary-slot')})),seek:document.querySelector('[aria-label="Playback position"]')?.value})));console.error('Last observation',observations.at(-1));await page.screenshot({path:join(folder,'failure.png')})}throw error}finally{await browser?.close();server?.kill()}

