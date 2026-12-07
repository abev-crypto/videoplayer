import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeComparisonFollower } from "../src/hooks/nativeComparison.ts";
import { NativeSceneController } from "../src/hooks/nativeSceneController.ts";
import type { NativeControl, NativeLoad, NativePictureScene, NativePlaybackAPI, NativePlaybackState, NativeSceneState } from "../src/shared/nativePlayback.ts";

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

test("unequal 24/30fps native PTS phases produce no rate churn; real drift uses stable hysteresis", async () => {
  for(const reverse of [false,true]){
    let listener:(state:NativePlaybackState)=>void=()=>{},state:NativePlaybackState,requestId=0;
    const controls:NativeControl[]=[];
    const emit=(change:Partial<NativePlaybackState>)=>{state={...state,...change,revision:state.revision+1};listener(state);};
    const api:NativePlaybackAPI={capabilities:async()=>({available:true}),subscribe:async next=>{listener=next;return()=>{};},
      load:async request=>{state={...request,duration:10,fps:24,playing:false,buffering:false,ended:false,ready:true,revision:1};listener(state);},
      control:async control=>{controls.push(control);emit({ackId:control.commandId,...control.action==='seek'?{time:control.value}:control.action==='pause'?{playing:!control.enabled}:{}});},
      release:async()=>{},scene:async()=>{},subscribeScene:async()=>()=>{}};
    const follower=new NativeComparisonFollower(api,()=>{},reason=>{throw reason;},()=>++requestId);
    const clock={target:reverse?8:0,fps:24,speed:1,playing:true,buffering:false,ended:false,reverse,hold:null} as const;
    follower.update(clock);await follower.load('B',clock.target);await flush();
    for(let frame=1;frame<=180;frame++){
      const a=frame/30,b=Math.floor(a*24+1e-7)/24;
      emit({time:reverse?8-b:b});follower.update({...clock,target:reverse?8-a:a});
    }
    await flush();assert.equal(controls.filter(c=>c.action==='speed').length,0,'Frame quantization alone must never reset the native rate.');
    const current=state.time,target=current+(reverse?-.08:.08);
    follower.update({...clock,target});await flush();assert.equal(controls.filter(c=>c.action==='speed').length,1);
    follower.update({...clock,target:target+(reverse?.003:-.003)});await flush();assert.equal(controls.filter(c=>c.action==='speed').length,1,'Small drift noise keeps the current correction quantum.');
    follower.update({...clock,target:current+(reverse?-.025:.025)});await flush();assert.notEqual(controls.at(-1)?.value,1,'Correction persists inside the entry threshold until its half-frame exit.');
    follower.update({...clock,target:current+(reverse?-.015:.015)});await flush();assert.equal(controls.at(-1)?.value,1);
    const count=controls.length;follower.update({...clock,target:current+(reverse?-.03:.03)});await flush();assert.equal(controls.length,count,'Returning to ordinary PTS uncertainty cannot restart correction.');
    follower.update({...clock,target:state.time,speed:.05});await flush();assert.equal(controls.at(-1)?.value,.05,'The native follower keeps the exact advertised .05 speed.');
    await follower.dispose();
  }
});

test("native backwards corrections stay paused until their presented picture, including newer clocks during a pending seek", async () => {
  let listener:(state:NativePlaybackState)=>void=()=>{},state:NativePlaybackState,requestId=0;
  let finishSeek:(()=>void)|undefined,finishPause:(()=>void)|undefined;
  const controls:NativeControl[]=[];
  const emit=(change:Partial<NativePlaybackState>)=>{state={...state,...change,revision:state.revision+1};listener(state);};
  const api:NativePlaybackAPI={capabilities:async()=>({available:true}),subscribe:async next=>{listener=next;return()=>{};},
    load:async request=>{state={...request,duration:10,fps:24,playing:false,buffering:false,ended:false,ready:true,revision:1};listener(state);},
    control:async control=>{controls.push(control);if(control.action==='seek'){assert.equal(state.playing,false,'Do not seek the active backwards decode stream.');finishSeek=()=>emit({time:control.value,ackId:control.commandId});}else if(control.action==='pause'&&control.enabled){emit({playing:false,settling:true});finishPause=()=>emit({settling:false});}else emit({ackId:control.commandId,...control.action==='pause'?{playing:!control.enabled}:{}});},
    release:async()=>{},scene:async()=>{},subscribeScene:async()=>()=>{}};
  const follower=new NativeComparisonFollower(api,()=>{},reason=>{throw reason;},()=>++requestId);
  const clock={target:3,fps:24,speed:1,playing:true,buffering:false,ended:false,reverse:true,hold:null} as const;
  follower.update(clock);await follower.load('B',3);await flush();
  follower.update({...clock,target:2.75});await flush();
  assert.equal(controls.at(-1)?.action,'pause');assert.equal(controls.filter(c=>c.action==='seek').length,0,'Accepted pause commands alone do not cross the presentation fence.');
  finishPause!();await flush();assert.equal(controls.at(-1)?.action,'seek');assert.equal(state.playing,false);
  follower.update({...clock,target:2.72});await flush();assert.equal(state.playing,false,'A newer A clock cannot resume B before the correction picture.');
  finishSeek!();await flush();assert.equal(state.playing,true);assert.equal(controls.filter(c=>c.action==='seek').length,1);
  await follower.dispose();
});

test("native reverse startup does not force a redundant fractional-frame seek after its direction picture", async () => {
  let listener:(state:NativePlaybackState)=>void=()=>{},state:NativePlaybackState,requestId=0;
  const controls:NativeControl[]=[];
  const emit=(change:Partial<NativePlaybackState>)=>{state={...state,...change,revision:state.revision+1};listener(state);};
  const api:NativePlaybackAPI={capabilities:async()=>({available:true}),subscribe:async next=>{listener=next;return()=>{};},
    load:async request=>{state={...request,duration:10,fps:24,playing:false,buffering:false,ended:false,ready:true,revision:1};listener(state);},
    control:async control=>{controls.push(control);emit({ackId:control.commandId,...control.action==='direction'?{time:3+1/24}:control.action==='seek'?{time:control.value}:control.action==='pause'?{playing:!control.enabled}:{}});},
    release:async()=>{},scene:async()=>{},subscribeScene:async()=>()=>{}};
  const follower=new NativeComparisonFollower(api,()=>{},reason=>{throw reason;},()=>++requestId);
  const clock={target:3,fps:24,speed:1,playing:true,buffering:false,ended:false,reverse:false,hold:null} as const;
  follower.update(clock);await follower.load('B',3);await flush();
  follower.update({...clock,target:2.933333333,reverse:true,force:true});await flush();
  assert.equal(controls.filter(c=>c.action==='seek').length,0,'The acknowledged direction picture is close enough to start continuous native reverse.');
  follower.update({...clock,target:2.133333333,reverse:true,playing:false});await flush();
  assert.equal(controls.filter(c=>c.action==='seek').length,1,'Stopping still aligns precisely to the final canonical target.');
  await follower.dispose();
});

test("pausing a native follower holds an in-flight correction until one final primary target arrives", async () => {
  let listener:(state:NativePlaybackState)=>void=()=>{},state:NativePlaybackState,requestId=0;
  let finishSeek:(()=>void)|undefined;
  const controls:NativeControl[]=[];
  const emit=(change:Partial<NativePlaybackState>)=>{state={...state,...change,revision:state.revision+1};listener(state);};
  const api:NativePlaybackAPI={capabilities:async()=>({available:true}),subscribe:async next=>{listener=next;return()=>{};},
    load:async request=>{state={...request,duration:10,fps:30,playing:false,buffering:false,ended:false,ready:true,revision:1};listener(state);},
    control:async control=>{controls.push(control);if(control.action==='seek')finishSeek=()=>emit({time:control.value,ackId:control.commandId});else emit({ackId:control.commandId,...control.action==='pause'?{playing:!control.enabled}:{}});},
    release:async()=>{},scene:async()=>{},subscribeScene:async()=>()=>{}};
  const follower=new NativeComparisonFollower(api,()=>{},reason=>{throw reason;},()=>++requestId);
  const clock={target:1,fps:30,speed:1,playing:true,buffering:false,ended:false,reverse:false,hold:null} as const;
  follower.update(clock);await follower.load('B',0);await flush();
  assert.equal(controls.filter(c=>c.action==='seek').length,1);
  follower.pause();await flush();const heldCount=controls.length;
  finishSeek!();await flush();assert.equal(controls.length,heldCount,'A late seek completion cannot restart B or apply an obsolete clock.');
  follower.update({...clock,playing:false,target:1.375});await flush();finishSeek!();await flush();
  const count=controls.length;for(let index=0;index<50;index++)follower.update({...clock,playing:false,target:1.375});
  await flush();assert.equal(controls.length,count);assert.equal(controls.filter(c=>c.action==='seek').length,2);
  await follower.dispose();
});

test("native comparison reverses its existing source and follows the latest direction after a pending change", async () => {
  let listener: (state: NativePlaybackState) => void = () => {};
  let state: NativePlaybackState;
  let revision = 0, requestId = 0, loads = 0;
  const controls: NativeControl[] = [], failures: unknown[] = [];
  const directions: Array<() => void> = [];
  const emit = (change: Partial<NativePlaybackState>) => { state = { ...state, ...change, revision: ++revision }; listener(state); };
  const api: NativePlaybackAPI = {
    capabilities: async () => ({ available: true }),
    subscribe: async next => { listener = next; return () => {}; },
    load: async request => {
      loads++;
      state = { slot: "secondary", mediaId: request.mediaId, requestId: request.requestId, time: request.time, duration: 10, fps: 30, playing: false, buffering: false, ended: false, ready: true, revision: 0 };
      emit({});
    },
    control: async control => {
      controls.push(control);
      const ack = () => emit({ ackId: control.commandId, ...(control.action === "seek" ? { time: control.value } : control.action === "pause" ? { playing: !control.enabled } : {}) });
      if (control.action === "direction") directions.push(ack); else ack();
    },
    release: async () => {}, scene: async () => {}, subscribeScene: async () => () => {},
  };
  const follower = new NativeComparisonFollower(api, () => {}, reason => failures.push(reason), () => ++requestId);
  const clock = { target: 5, fps: 30, speed: 1, playing: true, buffering: false, ended: false, reverse: false, hold: null, force: false } as const;
  follower.update(clock); await follower.load("B", 5); await flush();
  follower.update({ ...clock, reverse: true }); await flush();
  assert.deepEqual(controls.filter(control => control.action === "direction").map(control => control.value), [-1]);
  follower.update(clock);
  directions.shift()!(); await flush();
  assert.deepEqual(controls.filter(control => control.action === "direction").map(control => control.value), [-1, 1]);
  directions.shift()!(); await flush();
  assert.equal(loads, 1, "Changing direction must retain the original comparison decoder and source.");
  assert.ok(controls.some(control => control.action === "pause" && control.enabled === false));
  assert.deepEqual(failures, []);
  await follower.dispose();
});

test("native comparison holds actual rounded PTS without paused reseek loops, but can return to that target after playing", async () => {
  let listener: (state: NativePlaybackState) => void = () => {};
  let state: NativePlaybackState;
  let revision = 0, requestId = 0, unlistened = false;
  const controls: NativeControl[] = [];
  const failures: unknown[] = [];
  const emit = (change: Partial<NativePlaybackState>) => { state = { ...state, ...change, revision: ++revision }; listener(state); };
  const api: NativePlaybackAPI = {
    capabilities: async () => ({ available: true }),
    subscribe: async next => { listener = next; return () => { unlistened = true; }; },
    load: async (request: NativeLoad) => {
      state = { slot: "secondary", mediaId: request.mediaId, requestId: request.requestId, time: .033, duration: 10, fps: 30, playing: false, buffering: false, ended: false, ready: true, revision: 0, ackId: 0 };
      emit({});
    },
    control: async control => {
      controls.push(control);
      emit({ ackId: control.commandId, ...(control.action === "seek" ? { time: .12 } : control.action === "pause" ? { playing: !control.enabled } : {}) });
    },
    release: async () => {}, scene: async () => {}, subscribeScene: async () => () => {},
  };
  const follower = new NativeComparisonFollower(api, () => {}, reason => failures.push(reason), () => ++requestId);
  const clock = { target: .041, fps: 30, speed: 1, playing: false, buffering: false, ended: false, reverse: false, hold: null, force: false } as const;
  follower.update(clock);
  await follower.load("B", .041);
  for (let index = 0; index < 50; index++) follower.update(clock);
  await flush(); assert.equal(controls.length, 0);
  follower.update({ ...clock, target: .135 }); await flush();
  assert.equal(controls.filter(control => control.action === "seek").length, 1);
  for (let index = 0; index < 50; index++) follower.update({ ...clock, target: .135 });
  await flush(); assert.equal(controls.filter(control => control.action === "seek").length, 1);
  follower.update({ ...clock, target: .135, playing: true }); await flush();
  assert.ok(controls.some(control => control.action === "pause" && control.enabled === false));
  emit({ time: 1 });
  follower.update({ ...clock, target: .135, force: true }); await flush();
  assert.equal(controls.filter(control => control.action === "seek").length, 2, "Returning after natural playback must not be mistaken for an already-presented paused seek.");
  const count = controls.length;
  for (let index = 0; index < 50; index++) follower.update({ ...clock, target: .135 });
  await flush(); assert.equal(controls.length, count);
  await follower.dispose(); assert.equal(unlistened, true); assert.deepEqual(failures, []);
});

test("native scene submissions coalesce, acknowledge only the latest scene and retain native ownership while replacements load", async () => {
  let receive: (state: NativeSceneState) => void = () => {};
  const scenes: NativePictureScene[] = [], finished: Array<() => void> = [];
  const visible: Array<{ active: boolean; error: string | null }> = [];
  let id = 0, unsubscribed = false;
  const api: NativePlaybackAPI = {
    capabilities: async () => ({ available: true }), load: async () => {}, control: async () => {}, release: async () => {}, subscribe: async () => () => {},
    subscribeScene: async next => { receive = next; return () => { unsubscribed = true; }; },
    scene: scene => { scenes.push(scene); return new Promise(resolve => finished.push(resolve)); },
  };
  const controller = new NativeSceneController(api, (active, error) => visible.push({ active, error }), () => ++id);
  const rect = { x: 10, y: 36, width: 800, height: 600 };
  const source = { viewport: rect, scale: 1.25, planes: [{ slot: "primary" as const, requestId: 12, imageRect: rect, clipRect: rect }], mode: "single" as const, opacity: .5, wipe: .5 };
  controller.submit(source); await flush(); assert.equal(scenes.length, 1);
  controller.submit({ ...source, opacity: .6 }); controller.submit({ ...source, opacity: .7 });
  receive({ sceneId: 1, ready: true }); assert.equal(visible.length, 0);
  finished.shift()!(); await flush(); assert.equal(scenes.length, 2); assert.equal(scenes[1].sceneId, 3);
  receive({ sceneId: 3, ready: true }); assert.deepEqual(visible.at(-1), { active: true, error: null });
  controller.submit({ ...source, opacity: .8 });
  assert.equal(visible.filter(state => !state.active).length, 0, "Do not flash browser pictures during newer native scene work.");
  controller.submit({ ...source, opacity: .8 });
  finished.shift()!(); await flush(); assert.equal(scenes.length, 3);
  receive({ sceneId: 4, ready: false, error: "fixture WIC failure" }); assert.deepEqual(visible.at(-1), { active: true, error: "fixture WIC failure" });
  controller.submit({ ...source, planes: [] }); assert.deepEqual(visible.at(-1), { active: false, error: null });
  receive({ sceneId: 4, ready: true }); assert.equal(visible.at(-1)!.active, false);
  finished.shift()!(); await flush(); assert.equal(scenes.at(-1)!.planes.length, 0);
  finished.shift()!(); await flush();
  controller.submit({ ...source, solo: "primary" }); await flush();
  assert.equal(scenes.at(-1)!.solo, "primary");
  controller.dispose(); assert.equal(unsubscribed, true);
  assert.equal(scenes.at(-1)!.planes.length, 0);
  assert.equal(scenes.at(-1)!.solo, undefined, "Disposal clears a held peek together with its source planes.");
});
