import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const folder = join(root, "output", "interaction-browser");
mkdirSync(folder, { recursive: true });
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "lavfi", "-i", "testsrc2=s=160x90:r=30:d=10", "-c:v", "libx264", "-preset", "ultrafast", join(folder, "video.mp4")], { windowsHide: true });
writeFileSync(join(folder, "index.html"), `<!doctype html><html><head><link rel="stylesheet" href="/src/styles.css"><style>
body{padding:20px;background:#172027;color:white}#harness{width:1000px}.timeline{margin-top:30px}.test-controls{display:flex;gap:24px;margin-top:40px;align-items:center}.hud-shell{width:280px;height:44px;background:#38414b}video{width:160px;height:90px}button,input,select{font-size:12px}output{white-space:pre}
</style></head><body><div id="harness"></div><script type="module">
import React,{useState}from'react';import{createRoot}from'react-dom/client';
import{ScopedInteractionProvider,useScopedInteraction}from'/src/hooks/useDragTransaction.tsx';
import{usePlayer}from'/src/hooks/usePlayer.ts';import{Timeline}from'/src/components/Timeline.tsx';
import{useLoadCancellation}from'/src/hooks/useLoadCancellation.ts';
import{TimeDisplayProvider}from'/src/components/TimeDisplay.tsx';import{WheelSelect}from'/src/components/WheelSelect.tsx';
import{VolumeControl}from'/src/components/VolumeControl.tsx';import{HudShell}from'/src/components/HudShell.tsx';
import{desktop}from'/src/infrastructure/desktop.ts';import{nativePlayback}from'/src/infrastructure/nativePlayback.ts';
const h=React.createElement;window.calls={review:[],position:[],hud:[],cancel:0};
Object.assign(desktop,{saveReview:async(id,review)=>window.calls.review.push({id,review}),savePosition:async(id,time)=>window.calls.position.push({id,time}),onProgress:()=>()=>{},getPosition:async()=>0,releaseMedia:async()=>{},cancelOperation:async()=>{},thumbnail:async()=>'',waveform:async()=>({duration:10,peaks:[]})});
nativePlayback.capabilities=async()=>({available:false});nativePlayback.subscribe=()=>()=>{};
const review=()=>({version:1,markers:[{id:'M',time:4.04,text:'M',color:'amber',resolved:false}],annotations:[],loop:{start:2,end:5,enabled:false,mode:'range'}});
const media=id=>({id,path:id+'.mp4',playbackPath:id+'.mp4',name:id+'.mp4',srcUrl:location.origin+'/output/interaction-browser/video.mp4?'+id,duration:10,width:160,height:90,fps:30,codec:'h264',size:1,hasAudio:false,canProbe:true,converted:false});
function Harness(){const p=usePlayer(),scope=useScopedInteraction(),[zoom,setZoom]=useState(2),[position,setPosition]=useState({x:.5,y:1}),[enabled,setEnabled]=useState(true),[step,setStep]=useState('frame');
useLoadCancellation(p,{pendingLoad:null,cancelLoad:()=>false},()=>window.calls.cancel++);
window.player=p;window.scope=scope;window.setHud=setEnabled;window.setSnap=setStep;window.openSource=id=>p.load(async()=>({media:media(id),review:review(),position:1}));
window.startPending=()=>p.load(async()=>{await new Promise(resolve=>window.releasePending=resolve);return null});
window.testState={zoom,position,dragging:scope.isDragging,io:p.review.loop,time:p.time,canUndo:p.canUndoReview};
return h(TimeDisplayProvider,{mode:'frames',fps:30},
p.media&&h('video',{ref:p.videoRef,src:p.playbackUrl,preload:'auto'}),
h(Timeline,{player:p,snapStep:step}),
h('div',{className:'test-controls'},h(WheelSelect,{value:zoom,onValueChange:setZoom,'aria-label':'Zoom',numeric:{min:.1,max:16,scale:100,unit:'%',step:.1},onReset:()=>setZoom(1),resetLabel:'Fit'},[1,2,4].map(v=>h('option',{key:v,value:v},v*100+'%'))),h(VolumeControl,{volume:p.volume,muted:p.muted,onVolumeChange:p.setVolume,onMutedChange:p.setMuted})),
h(HudShell,{label:'test HUD',position,onPositionChange:value=>{window.calls.hud.push(value);setPosition(value)},enabled,hidden:!enabled,scopeKey:p.media?.id},h('button',{'aria-label':'HUD action'},'Action')),
h('output',{'data-testid':'state'},JSON.stringify(window.testState)))}
createRoot(document.getElementById('harness')).render(h(ScopedInteractionProvider,null,h(Harness)));
</script></body></html>`);

const origin = "http://127.0.0.1:5197";
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, browser;
try {
  server = spawn(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "5197", "--strictPort"], { cwd: root, windowsHide: true, stdio: "ignore" });
  for (let attempt = 0; attempt < 80; attempt++) { try { if ((await fetch(origin)).ok) break; } catch {} await delay(100); }
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.goto(origin + "/output/interaction-browser/index.html");
  await page.waitForFunction(() => window.openSource);
  await page.evaluate(() => window.openSource("A"));
  await page.waitForFunction(() => window.player.ready);
  const range = () => page.evaluate(() => { const loop=window.player.getSnapshot().review.loop; return { start:loop.start,end:loop.end }; });
  const near = (actual, expected, epsilon = .011) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);
  const io = page.locator(".io-range-slider");
  const drag = async (locator, dx, finish = "commit", modifiers = []) => {
    const box = await locator.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
    for (const modifier of modifiers) await page.keyboard.down(modifier);
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y, { steps: 4 });
    if (finish === "escape") await page.keyboard.press("Escape");
    if (finish === "blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    if (finish === "capture") await locator.evaluate(element => element.releasePointerCapture(1));
    await page.mouse.up();
    for (const modifier of modifiers) await page.keyboard.up(modifier);
    await page.waitForFunction(() => !window.scope.getIsDragging());
    await page.waitForFunction(() => !window.testState.dragging);
  };
  await delay(400); const saves = await page.evaluate(() => window.calls.review.length);
  await drag(page.getByRole("slider", { name: "In point", exact: true }), 100, "escape");
  assert.deepEqual(await range(), { start: 2, end: 5 });
  assert.equal(await page.evaluate(() => window.player.canUndoReview), false);
  await delay(400); assert.equal(await page.evaluate(() => window.calls.review.length), saves);
  for (const end of ["blur", "capture"]) {
    await drag(page.getByRole("slider", { name: "Move In/Out interval", exact: true }), 150, end);
    assert.deepEqual(await range(), { start: 2, end: 5 });
  }
  await drag(page.getByRole("slider", { name: "Move In/Out interval", exact: true }), 100);
  near((await range()).start, 3); near((await range()).end, 6);
  await page.evaluate(() => window.player.undoReview()); await page.waitForFunction(()=>window.player.review.loop.start===2); assert.deepEqual(await range(), { start: 2, end: 5 });
  assert.equal(await page.evaluate(() => window.player.canUndoReview), false, "One completed interval drag is exactly one Undo.");
  console.log("PASS IO drafts roll back on Escape/blur/lost capture without saves; whole drag commits one Undo");

  await page.evaluate(() => window.player.seek(4.1));
  await drag(page.getByRole("slider", { name: "In point", exact: true }), 203.3);
  near((await range()).start, 4.1, 2e-6);
  await page.evaluate(() => window.player.undoReview()); await page.waitForFunction(()=>window.player.review.loop.start===2);
  await drag(page.getByRole("slider", { name: "In point", exact: true }), 203.3, "commit", ["Shift"]);
  near((await range()).start, 4.033, .012); assert.ok(Math.abs((await range()).start - 4.1) > .04);
  await page.evaluate(() => window.player.undoReview()); await page.waitForFunction(()=>window.player.review.loop.start===2);
  assert.match(await page.getByRole("slider", { name: "In point", exact: true }).getAttribute("aria-valuetext"), /^60$/);
  console.log("PASS IO uses displayed-pixel snap priority, Shift bypass, and shared frame display");

  await io.hover({ position: { x: 350, y: 6 } }); await page.mouse.wheel(0, -120);
  await page.waitForFunction(() => window.player.review.loop.start === 3); assert.deepEqual(await range(), { start: 3, end: 6 });
  await page.keyboard.down("Shift"); await page.mouse.wheel(0, -120); await page.keyboard.up("Shift");
  await page.waitForFunction(() => window.player.review.loop.start > 3); near((await range()).start, 3 + 1 / 30, 1e-7);
  await page.keyboard.down("Control"); await page.mouse.wheel(0, -120); await page.keyboard.up("Control");
  await page.waitForFunction(() => window.player.review.loop.end === 10); near((await range()).start, 7, 1e-7);
  near(await page.evaluate(() => window.player.getCurrentTime()), 4.1, .02);
  console.log("PASS lower-bar wheel moves the interval by 1s/frame/10s, clamps width, and never seeks");

  await page.evaluate(() => window.player.setIORange(2, 5));
  await io.dblclick({ position: { x: 800, y: 6 } }); assert.deepEqual(await range(), { start: null, end: null });
  await page.evaluate(() => window.player.seek(1)); await page.getByRole("button", { name: "Zoom time axis in", exact: true }).click();
  await io.dblclick({ position: { x: 800, y: 6 } }); assert.deepEqual(await range(), { start: 2, end: 5 });
  await io.dblclick({ position: { x: 800, y: 6 } }); await page.evaluate(() => window.player.clearIORange());
  await io.dblclick({ position: { x: 800, y: 6 } }); assert.deepEqual(await range(), { start: null, end: null });
  await page.evaluate(() => window.player.setIORange(3, 6)); await io.dblclick({ position: { x: 800, y: 6 } });
  await page.evaluate(() => window.openSource("B"));
  await io.dblclick({ position: { x: 800, y: 6 } }); assert.deepEqual(await range(), { start: null, end: null });
  await io.dblclick({ position: { x: 800, y: 6 } }); assert.deepEqual(await range(), { start: 2, end: 5 });
  console.log("PASS real player reset/restore survives seek/zoom, invalidates external edits, and isolates source history");

  const marker = page.getByRole("button", { name: "Marker M", exact: true });
  await drag(marker, 80, "escape");
  assert.equal(await page.evaluate(()=>window.player.getSnapshot().review.markers[0].time),4.04);
  await page.evaluate(()=>{window.startPending()}); await page.waitForFunction(()=>window.player.getPendingLoad());
  await drag(page.getByRole("slider",{name:"In point",exact:true}),50,"escape");
  assert.ok(await page.evaluate(()=>window.player.getPendingLoad()),"The first Escape must cancel only the draft.");
  assert.deepEqual(await range(),{start:2,end:5}); assert.equal(await page.evaluate(()=>window.calls.cancel),0);
  await page.keyboard.press("Escape"); await page.waitForFunction(()=>!window.player.getPendingLoad());
  assert.equal(await page.evaluate(()=>window.calls.cancel),1); await page.evaluate(()=>window.releasePending());
  console.log("PASS marker rollback and shared drag Escape take priority over a pending media load");

  const exactZoom = page.getByRole("combobox", { name: "Zoom", exact: true });
  await exactZoom.dblclick(); let editor = page.getByRole("textbox", { name: "Zoom value", exact: true });
  await editor.fill("137%"); await editor.press("Enter");
  assert.equal(await page.getByRole("combobox", { name: "Zoom", exact: true }).inputValue(), "1.37");
  assert.equal(await page.getByRole("combobox", { name: "Zoom", exact: true }).locator("option:checked").innerText(), "137%");
  await exactZoom.dblclick(); editor = page.getByRole("textbox", { name: "Zoom value", exact: true });
  await editor.fill("NaN"); await editor.press("Enter"); assert.equal(await editor.getAttribute("aria-invalid"), "true");
  await editor.fill("250%"); await editor.press("Escape"); assert.equal(await page.evaluate(() => window.testState.zoom), 1.37);
  await page.evaluate(()=>{window.startPending()}); await page.waitForFunction(()=>window.player.getPendingLoad());
  await exactZoom.dblclick();editor=page.getByRole("textbox",{name:"Zoom value",exact:true});await editor.fill("300%");await editor.press("Escape");
  assert.ok(await page.evaluate(()=>window.player.getPendingLoad()),"Numeric Escape must not cancel unrelated loading.");
  assert.equal(await page.evaluate(()=>window.testState.zoom),1.37);
  await page.keyboard.press("Escape");await page.waitForFunction(()=>!window.player.getPendingLoad());await page.evaluate(()=>window.releasePending());
  await exactZoom.dblclick(); editor = page.getByRole("textbox", { name: "Zoom value", exact: true });
  await editor.fill("100"); await editor.press("Control+ArrowUp"); await editor.press("Enter");
  assert.equal(await page.evaluate(() => window.testState.zoom), 2);
  await exactZoom.click({ button: "middle" }); assert.equal(await page.evaluate(() => window.testState.zoom), 1);
  await page.getByRole("button", { name: "Enter exact Volume", exact: true }).dblclick();
  const volume = page.getByRole("textbox", { name: "Volume value", exact: true }); await volume.fill("137%"); await volume.press("Enter");
  assert.equal(await page.evaluate(() => window.player.volume), 1.37);
  console.log("PASS direct numeric values preserve custom options, validate units/bounds, honor arrow modifiers and Esc/MMB");

  const grip = page.getByRole("button", { name: "Move test HUD", exact: true });
  const before = await page.evaluate(() => structuredClone(window.testState.position));
  await drag(grip, 150, "escape"); assert.deepEqual(await page.evaluate(() => window.testState.position), before);
  assert.equal(await page.evaluate(() => window.calls.hud.length), 0);
  await drag(grip, 200); assert.equal(await page.evaluate(() => window.calls.hud.length), 1);
  const point = await page.getByLabel("test HUD", { exact: true }).boundingBox();
  await page.evaluate(() => window.setHud(false)); await delay(50); await page.evaluate(() => window.setHud(true)); await delay(50);
  const restored = await page.getByLabel("test HUD", { exact: true }).boundingBox(); near(restored.x, point.x, .5); near(restored.y, point.y, .5);
  await page.setViewportSize({ width: 760, height: 420 });
  await page.waitForFunction(()=>{const box=document.querySelector('.hud-shell').getBoundingClientRect();return box.x>=8&&box.right<=752&&box.bottom<=412});
  const small = await page.getByLabel("test HUD", { exact: true }).boundingBox(); assert.ok(small.x >= 8 && small.x + small.width <= 752 && small.y + small.height <= 412);
  await grip.dblclick(); assert.deepEqual(await page.evaluate(() => window.testState.position), { x: .5, y: 1 });
  const inBox=await page.getByRole("slider",{name:"In point",exact:true}).boundingBox();
  await page.mouse.move(inBox.x+inBox.width/2,inBox.y+inBox.height/2);await page.mouse.down();await page.mouse.move(inBox.x+100,inBox.y+inBox.height/2);
  await page.evaluate(()=>window.openSource("C"));await page.mouse.up();
  await page.waitForFunction(()=>!window.scope.getIsDragging());
  assert.deepEqual(await range(),{start:2,end:5});assert.equal(await page.evaluate(()=>window.player.canUndoReview),false);
  console.log("PASS common HUD commits once, Escape rolls back, hidden/resize geometry stays clamped, and source changes reject late drag commits");

  // Use the real transport: previews must not leak into return navigation or persisted resume.
  await page.evaluate(async()=>{await window.player.seek(2.5);await window.player.seek(3);window.player.updateReview(value=>({...value,loop:{start:2,end:5,enabled:true,mode:'range'}}),{history:false});});
  await delay(400);await page.evaluate(async()=>{window.calls.position=[];window.calls.review=[];await window.player.play()});
  await page.waitForFunction(()=>window.player.playing);
  const seekSlider=page.getByRole("slider",{name:"Playback position",exact:true});
  let seekBox=await seekSlider.boundingBox();
  await page.mouse.move(seekBox.x+seekBox.width*.5,seekBox.y+seekBox.height/2);await page.mouse.down();
  const scrubOrigin=await page.evaluate(()=>window.player.getSnapshot().time);
  await page.mouse.move(seekBox.x+seekBox.width*.8,seekBox.y+seekBox.height/2);
  await delay(450);
  assert.equal(await page.evaluate(()=>window.calls.position.length),0,"Draft positions must never be persisted.");
  assert.equal(await page.evaluate(()=>window.calls.review.length),0,"Draft seeks must not rewrite the loop.");
  assert.equal(await page.evaluate(()=>window.player.playing),false);
  await page.keyboard.press("Escape");
  await page.mouse.move(seekBox.x+seekBox.width*.95,seekBox.y+seekBox.height/2);await page.mouse.up();
  await page.waitForFunction(()=>window.player.playing).catch(async error=>{console.error(await page.evaluate(()=>({phase:'scrub-resume',playing:window.player.playing,clock:window.player.getCurrentTime(),snapshot:window.player.getSnapshot(),ready:window.player.ready,dragging:window.scope.getIsDragging(),hasFocus:document.hasFocus(),active:document.activeElement?.outerHTML,video:{paused:document.querySelector('video').paused,time:document.querySelector('video').currentTime,seeking:document.querySelector('video').seeking,ended:document.querySelector('video').ended},calls:window.calls})));throw error;});
  near(await page.evaluate(()=>window.player.getCurrentTime()),scrubOrigin,.15);
  assert.equal(await page.evaluate(()=>window.player.review.loop.enabled),true);
  assert.equal(await page.evaluate(()=>window.player.canUndoReview),false);
  await page.evaluate(()=>{window.player.pause();window.player.revertSeek()});
  await page.waitForFunction(()=>Math.abs(window.player.getCurrentTime()-2.5)<.01);
  console.log("PASS canceled live scrub restores time/play/loop/return anchor and suppresses draft review/resume writes, including movement after Esc");

  await delay(50);await page.evaluate(()=>{window.calls.position=[];window.calls.review=[]});
  seekBox=await seekSlider.boundingBox();
  await page.mouse.move(seekBox.x+seekBox.width*.5,seekBox.y+seekBox.height/2);await page.mouse.down();
  await page.mouse.move(seekBox.x+seekBox.width*.7,seekBox.y+seekBox.height/2);await delay(100);
  assert.equal(await page.evaluate(()=>window.calls.position.length),0);
  await page.mouse.up();await page.waitForFunction(()=>window.calls.position.length>0);
  const committed=await page.evaluate(()=>window.player.getCurrentTime());near(committed,4.1,.015);
  assert.equal(await page.evaluate(()=>window.player.playing),false);
  assert.ok(await page.evaluate(()=>window.calls.position.every(value=>Math.abs(value.time-window.player.getCurrentTime())<.01)));
  await page.evaluate(()=>window.player.revertSeek());await page.waitForFunction(()=>Math.abs(window.player.getCurrentTime()-2.5)<.01);
  assert.equal(await page.evaluate(()=>window.player.canUndoReview),false);
  console.log("PASS completed scrub commits one navigation anchor and only the final paused resume position");

  await page.evaluate(()=>{window.player.setVolume(.83);window.player.setMuted(true)});
  const volumeSlider=page.getByRole("slider",{name:"Volume",exact:true});const volumeBox=await volumeSlider.boundingBox();
  for(const ending of ['escape','blur','lost','focus']){
    await page.mouse.move(volumeBox.x+volumeBox.width*.5,volumeBox.y+volumeBox.height/2);await page.mouse.down();
    await page.mouse.move(volumeBox.x+volumeBox.width*.8,volumeBox.y+volumeBox.height/2);
    await page.waitForFunction(()=>window.player.volume>1);
    if(ending==='escape'){await page.keyboard.press('Escape');await page.keyboard.press('Escape');}
    else if(ending==='blur')await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
    else if(ending==='focus')await page.getByRole('button',{name:'HUD action',exact:true}).focus();
    else await volumeSlider.evaluate(element=>element.dispatchEvent(new PointerEvent('lostpointercapture',{bubbles:true,pointerId:1})));
    await page.mouse.move(volumeBox.x+volumeBox.width*.95,volumeBox.y+volumeBox.height/2);await page.mouse.up();
    await page.waitForFunction(()=>window.player.volume===.83&&window.player.muted===true);
  }
  await volumeSlider.focus();await page.keyboard.press('ArrowUp');await page.waitForFunction(()=>window.player.volume===.88);
  assert.equal(await page.evaluate(()=>window.player.muted),false);
  console.log("PASS live volume cancellation restores level and mute, suppresses later held-pointer native inputs, and permits a new keyboard edit");

  seekBox=await seekSlider.boundingBox();
  await page.mouse.move(seekBox.x+seekBox.width*.5,seekBox.y+seekBox.height/2);await page.mouse.down();await page.mouse.move(seekBox.x+seekBox.width*.85,seekBox.y+seekBox.height/2);
  await page.evaluate(()=>window.openSource('D'));
  await page.mouse.move(seekBox.x+seekBox.width*.95,seekBox.y+seekBox.height/2);await page.mouse.up();
  await page.waitForFunction(()=>Math.abs(window.player.getCurrentTime()-2)<.01);
  assert.equal(await page.evaluate(()=>window.player.media.id),'D');assert.equal(await page.evaluate(()=>window.player.canUndoReview),false);
  console.log("PASS changing source cancels its pending scrub before session flush and rejects late native slider input on the replacement");
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(folder, "interaction.png") });
} finally { await browser?.close(); server?.kill(); }

