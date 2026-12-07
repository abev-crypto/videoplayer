import { test } from "node:test";
import assert from "node:assert/strict";
import { comparisonFrameRate, comparisonOffset, comparisonPairKey, rememberComparisonOffset, comparisonSync, comparisonTarget, comparisonWipe, offsetByFrames,quantizeComparisonRate } from "../src/domain/comparison.ts";
import type { MediaInfo } from "../src/shared/contracts.ts";

test("comparison offsets belong to ordered source pairs rather than ephemeral media handles",()=>{
  const a={id:"a",path:"C:\\Videos\\A.mp4",size:123,duration:4} as MediaInfo;
  const b={...a,id:"b",path:"C:\\Videos\\B.mp4"};
  const key=comparisonPairKey(a,b)!;
  assert.equal(key,comparisonPairKey({...a,id:"reopened",path:"c:/videos/a.mp4"},{...b,id:"retained"}));
  assert.notEqual(key,comparisonPairKey(b,a));
  assert.notEqual(key,comparisonPairKey(a,{...b,size:124}));
  assert.equal(comparisonPairKey(null,b),null);
  let offsets=rememberComparisonOffset(new Map(),key,.375);
  assert.equal(offsets.get(key),.375);
  for(let index=0;index<100;index++)offsets=rememberComparisonOffset(offsets,String(index),index);
  assert.equal(offsets.size,64);assert.equal(offsets.get(key),undefined);assert.equal(offsets.get("99"),99);
});

test("positive comparison offsets advance B while negative offsets delay it", () => {
  assert.deepEqual(comparisonTarget(3, 2, 10), { time: 5, hold: null });
  assert.deepEqual(comparisonTarget(3, -2, 10), { time: 1, hold: null });
  assert.deepEqual(comparisonTarget(1, -2, 10), { time: 0, hold: "before" });
  assert.deepEqual(comparisonTarget(2, -2, 10), { time: 0, hold: null });
});

test("comparison source holds its last frame at and beyond the shifted endpoint", () => {
  assert.deepEqual(comparisonTarget(8, 2, 10), { time: 9.9999, hold: "after" });
  assert.deepEqual(comparisonTarget(100, -2, 10), { time: 9.9999, hold: "after" });
  assert.equal(comparisonTarget(0, 1, 0.00001).time, 0);
  assert.equal(comparisonTarget(3, 2, NaN).time, 5);
  assert.equal(comparisonTarget(Number.MAX_VALUE, Number.MAX_VALUE, 10).hold, "after");
});

test("offset frame increments use actual fractional FPS and round-trip without frame drift", () => {
  for (const fps of [24, 25, 30, 60, 23.976, 29.97, 59.94]) {
    assert.ok(Math.abs(offsetByFrames(2, 1, fps) - (2 + 1 / fps)) < 1e-12);
    assert.ok(Math.abs(offsetByFrames(offsetByFrames(2, 1, fps), -1, fps) - 2) < 1e-12);
  }
  assert.equal(offsetByFrames(1, 30, 30), 2);
  assert.equal(comparisonFrameRate(0), 30);
  assert.equal(comparisonFrameRate(Infinity), 30);
});

test("invalid timing values and wipe inputs cannot produce non-finite rendering state", () => {
  assert.equal(comparisonOffset(NaN), 0);
  assert.equal(comparisonOffset(Infinity), 0);
  assert.deepEqual(comparisonTarget(NaN, Infinity, Infinity), { time: 0, hold: null });
  assert.equal(comparisonWipe(-1), 0);
  assert.equal(comparisonWipe(2), 1);
  assert.equal(comparisonWipe(NaN), 0.5);
  assert.equal(comparisonWipe(Infinity), 1);
});

const clock = { current: 1, target: 1.08, fps: 30, speed: 1, playing: true, buffering: false, ended: false, reverse: false, hold: null, seeking: false } as const;
test("continuous comparison corrects drift with the right rate direction rather than frame-by-frame seeks", () => {
  const behind = comparisonSync(clock);
  assert.equal(behind.seek, null); assert.ok(behind.rate > 1 && behind.rate <= 1.04);
  const ahead = comparisonSync({ ...clock, target: 0.92 });
  assert.equal(ahead.seek, null); assert.ok(ahead.rate < 1 && ahead.rate >= 0.96);
  assert.equal(comparisonSync({ ...clock, target: 1.001 }).rate, 1);
  let current = 0, target = 0.08, seeks = 0;
  for (let frame = 0; frame < 180; frame++) {
    const action = comparisonSync({ ...clock, current, target });
    if (action.seek !== null) { current = action.seek; seeks++; }
    current += action.rate / 30; target += 1 / 30;
  }
  assert.equal(seeks, 0); assert.ok(Math.abs(target - current) < 0.01);
});

test("paused/held/frame followers remain precise and seek completion does not create a busy loop", () => {
  assert.deepEqual(comparisonSync({ ...clock, playing: false, speed: 2 }), { seek: 1.08, rate: 2, play: false });
  assert.deepEqual(comparisonSync({ ...clock, hold: "after" }), { seek: 1.08, rate: 1, play: false });
  assert.equal(comparisonSync({ ...clock, reverse: true }).play, false);
  assert.equal(comparisonSync({ ...clock, force: true }).seek, 1.08);
  assert.equal(comparisonSync({ ...clock, current: 1.08, playing: false }).seek, null);
  assert.equal(comparisonSync({ ...clock, current: 0, target: 8, seeking: true }).seek, null);
  assert.equal(comparisonSync({ ...clock, current: 0, target: 8 }).seek, 8);
});

test("native reverse comparison runs continuously and corrects drift in the opposite direction",()=>{
  const backward = comparisonSync({...clock,reverse:true,continuousReverse:true});
  assert.equal(backward.play,true);assert.equal(backward.seek,null);assert.ok(backward.rate<1);
  assert.ok(comparisonSync({...clock,target:.92,reverse:true,continuousReverse:true}).rate>1);
  let current=8,target=7.92,seeks=0;
  for(let frame=0;frame<180;frame++){
    const next=comparisonSync({...clock,current,target,reverse:true,continuousReverse:true});
    if(next.seek!==null){current=next.seek;seeks++;}
    current-=next.rate/30;target-=1/30;
  }
  assert.equal(seeks,0);assert.ok(Math.abs(target-current)<.01);
});

test("presented-clock uncertainty does not change paused precision or the exact selected playback speed",()=>{
  assert.equal(comparisonSync({...clock,current:1,target:1.03,clockResolution:1/24}).rate,1);
  assert.equal(comparisonSync({...clock,current:1,target:1.03,clockResolution:1/24,playing:false}).seek,1.03);
  const base=1.234567;
  assert.equal(quantizeComparisonRate(base,base),base);
  assert.equal(quantizeComparisonRate(base*1.032,base),base*1.03);
  assert.equal(quantizeComparisonRate(NaN,base),base);
  assert.equal(comparisonSync({...clock,speed:.05,current:1.08}).rate,.0625,'Browser media elements keep their supported floor.');
  assert.equal(comparisonSync({...clock,speed:.05,current:1.08,minimumRate:.05}).rate,.05);
  assert.equal(quantizeComparisonRate(.05,.05,.05),.05,'Native .05 basespeed remains exact.');
});
