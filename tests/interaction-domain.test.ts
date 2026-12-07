import test from "node:test";
import assert from "node:assert/strict";
import { IORestoreHistory } from "../src/domain/ioHistory.ts";
import { snapTime,snapIORange,slideIORange } from "../src/domain/snapping.ts";
import { parseNumeric,stepNumeric } from "../src/domain/numeric.ts";
import { boundaryTime } from "../src/domain/boundaries.ts";
import { hudBounds,hudPoint,normalizedHud } from "../src/domain/hud.ts";

test("IO whole/restore is source-scoped and external edits invalidate only its saved range",()=>{
  const history=new IORestoreHistory(),selected={start:2,end:4},whole={start:0,end:10};
  assert.deepEqual(history.toggle("A",selected,10,"range"),{range:whole,mode:"all"});history.observe("A",whole);
  history.toggle("B",{start:1,end:8},10);assert.deepEqual(history.toggle("A",whole,10),{range:selected,mode:"range"});
  history.toggle("A",selected,10);history.observe("A",{start:0,end:9});assert.deepEqual(history.toggle("A",whole,10),{range:whole,mode:"all"});
  assert.deepEqual(history.toggle("B",whole,10),{range:{start:1,end:8},mode:"all"});
  history.toggle("A",selected,10);history.invalidate("A");assert.deepEqual(history.toggle("A",whole,10),{range:whole,mode:"all"});
});
test("snap proximity uses displayed pixels, honors authored priority and supports bypass/off",()=>{
  const options={range:{start:0,end:10},pixels:1000,fps:30,step:"frame" as const,candidates:[{time:4.1,priority:0},{time:4.04,priority:2}]};
  assert.equal(snapTime(4.033,options),4.1);assert.equal(snapTime(4.033,{...options,bypass:true}),4.033);
  assert.equal(snapTime(4.033,{...options,step:"off"}),4.033);
  assert.ok(Math.abs(snapTime(4.033,{...options,candidates:[]})-4.0333333333)<1e-9);
  assert.equal(snapTime(4.2,{...options,step:"second",candidates:[]}),4.2,"A distant grid tick must not attract the pointer.");
});
test("whole IO snapping moves both boundaries without changing width or crossing source ends",()=>{
  const options={range:{start:0,end:10},pixels:1000,fps:30,step:"second" as const,candidates:[{time:4.05,priority:2}]};
  assert.deepEqual(snapIORange({start:2.04,end:4.04},options),{start:2.05,end:4.05});
  assert.deepEqual(slideIORange({start:2,end:4},20,10),{start:8,end:10});
  assert.deepEqual(slideIORange({start:2,end:4},-20,10),{start:0,end:2});
});
test("direct numeric settings share canonical scaling, finite bounds and integer policy",()=>{
  const volume={min:0,max:2,scale:100,unit:"%",step:.05};
  assert.equal(parseNumeric("137%",volume),1.37);assert.equal(parseNumeric("200",volume),2);
  for(const input of["NaN","Infinity","0x10","201%","-1%","one","1,5"])assert.equal(parseNumeric(input,volume),null);
  assert.equal(parseNumeric("2x",{min:.1,max:16,unit:"×"}),2);
  assert.equal(parseNumeric("2.5",{min:1,max:60,integer:true}),null);
  assert.equal(stepNumeric(1,1,volume,{ctrlKey:true}),1.5);assert.equal(stepNumeric(1,1,volume,{shiftKey:true}),1.005);
});
test("Home/End select canonical IO regardless of looping and End stays inside its last frame",()=>{
  assert.equal(boundaryTime("start",{start:2,end:4},10,30),2);
  assert.equal(boundaryTime("end",{start:2,end:4},10,30),3.9999);
  assert.equal(boundaryTime("end",{start:null,end:null},10,30),9.9999);
  assert.ok(boundaryTime("end",{start:null,end:null},.00001,30)<.00001);
});
test("HUD positions remain normalized across viewport sizes and reserve obscuring chrome",()=>{
  const bounds=hudBounds({width:1280,height:800},{width:400,height:44},{bottom:40});
  const point=hudPoint({x:.25,y:1},bounds);
  assert.equal(point.y+44,760);assert.deepEqual(normalizedHud(point,bounds),{x:.25,y:1});
  const small=hudBounds({width:760,height:420},{width:400,height:44},{bottom:40});
  const resized=hudPoint({x:.25,y:1},small);assert.equal(resized.y+44,380);
  assert.deepEqual(normalizedHud({x:-999,y:9999},small),{x:0,y:1});
});
