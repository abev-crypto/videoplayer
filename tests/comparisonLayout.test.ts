import test from "node:test";
import assert from "node:assert/strict";
import {comparisonLayout,clampPip,resizePip,dockAt,dockMode,layoutKind,renderedComparisonMode} from "../src/domain/comparisonLayout.ts";
import {sourcePoint,imageFocus,panForFocus} from "../src/domain/viewport.ts";

test("all comparison placements stay bounded and peeking preserves two full planes",()=>{
  for(const mode of ["off","split","vertical","pip","overlay","wipe","difference"] as const){
    const layout=comparisonLayout(mode,"right");
    for(const rect of Object.values(layout))assert.ok(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=1&&rect.y+rect.height<=1);
    assert.deepEqual(comparisonLayout(mode,"right",undefined,true),{primary:{x:0,y:0,width:1,height:1},secondary:{x:0,y:0,width:1,height:1}});
  }
  assert.equal(comparisonLayout("split","left").secondary.x,0);
  assert.equal(comparisonLayout("vertical","top").primary.y,.5);
  assert.equal(comparisonLayout("vertical","bottom").secondary.y,.5);
});
test("dock preview targets and normalized PiP clamp remain independent of playback",()=>{
  for(const [point,expected] of [[{x:.1,y:.5},"left"],[{x:.9,y:.5},"right"],[{x:.5,y:.1},"top"],[{x:.5,y:.9},"bottom"],[{x:.5,y:.5},"pip"]] as const)assert.equal(dockAt(point),expected);
  assert.equal(dockMode("top"),"vertical");assert.equal(dockMode("right"),"split");
  const pip=clampPip({x:-1,y:4,width:.32,height:.32});assert.equal(pip.x,0);assert.ok(Math.abs(pip.y-.68)<1e-12);
});
test("composition toggles preserve the selected spatial placement and method",()=>{
  for(const dock of ["left","right","top","bottom","pip"] as const){
    const stored={enabled:true,method:"wipe" as const};
    assert.equal(renderedComparisonMode(true,dock,stored),"wipe");
    assert.equal(renderedComparisonMode(true,dock,{...stored,enabled:false}),dockMode(dock));
    assert.equal(renderedComparisonMode(false,dock,stored),"off");
    assert.equal(layoutKind(dock),dock==="pip"?"pip":dock==="top"||dock==="bottom"?"stack":"side");
  }
});
test("PiP resize preserves its anchor, source limits and minimum reachable control area",()=>{
  const original={x:.66,y:.64,width:.32,height:.32};
  const bigger=resizePip(original,{x:.5,y:.5});assert.equal(bigger.x,original.x);assert.equal(bigger.y,original.y);assert.equal(bigger.width,1-original.x);assert.equal(bigger.height,1-original.y);
  const smaller=resizePip(original,{x:-5,y:-5});assert.equal(smaller.width,.18);assert.equal(smaller.height,.18);assert.equal(smaller.x,original.x);assert.equal(smaller.y,original.y);
  assert.deepEqual(original,{x:.66,y:.64,width:.32,height:.32});
  for(const viewport of [{width:1200,height:800},{width:760,height:312}]){const rect=comparisonLayout('pip','pip',bigger).secondary;assert.ok((rect.x+rect.width)*viewport.width<=viewport.width);assert.ok((rect.y+rect.height)*viewport.height<=viewport.height);}
});
test("flipped source coordinates and pan keep the same original point at the center",()=>{
  const geometry={viewport:{width:800,height:600},fit:{width:800,height:450},zoom:3};
  const focus={x:.3,y:.6};const normal=panForFocus(focus,geometry),flipped=panForFocus(focus,geometry,true);
  assert.ok(Math.abs(normal.x+flipped.x)<1e-9);assert.equal(normal.y,flipped.y);
  const restored=imageFocus(flipped,geometry,true);assert.ok(Math.abs(restored.x-focus.x)<1e-9&&Math.abs(restored.y-focus.y)<1e-9);
  assert.deepEqual(sourcePoint({x:.2,y:.7},true),{x:.8,y:.7});
});
