import assert from "node:assert/strict";
import test from "node:test";
import { annotationBounds, clampSelectionDelta, intersectsSelection, selectionBox, translateAnnotation } from "../src/domain/annotationSelection.ts";
import type { Annotation } from "../src/shared/contracts.ts";
const text:Annotation={id:"text",text:"Box",x:.2,y:.3,fontSize:.04,time:0,duration:2,color:"#ffffff"};
test("box intersection uses original-image text dimensions and inclusive stroke extents",()=>{
  const box=selectionBox({x:.5,y:.5},{x:.1,y:.1});assert.deepEqual(box,{x:.1,y:.1,width:.4,height:.4});
  assert.equal(intersectsSelection(annotationBounds(text,16/9,{width:.2,height:.05}),box),true);
  assert.equal(intersectsSelection(annotationBounds({...text,x:.8},16/9,{width:.1,height:.05}),box),false);
  const stroke={...text,kind:"pen" as const,strokeWidth:.01,points:[{x:.5,y:.1},{x:.7,y:.2}]};
  assert.ok(annotationBounds(stroke,2).x<.5);assert.equal(intersectsSelection(annotationBounds(stroke,2),{x:.49,y:.095,width:.01,height:.01}),true);
});
test("group translations clamp one shared delta without distorting pen points or relative text positions",()=>{
  const a=annotationBounds(text,1,{width:.2,height:.1}),b={x:.7,y:.6,width:.2,height:.2};
  const delta=clampSelectionDelta([a,b],{x:1,y:1});assert.ok(Math.abs(delta.x-.1)<1e-9&&Math.abs(delta.y-.2)<1e-9);
  const pen={...text,id:"pen",kind:"pen" as const,points:[{x:.3,y:.4},{x:.5,y:.5}]};
  const moved=translateAnnotation(pen,delta);assert.ok(Math.abs(moved.points![1].x-moved.points![0].x-.2)<1e-9);assert.equal(pen.points[0].x,.3);
  const movedText=translateAnnotation(text,{x:.1,y:-.1});assert.ok(Math.abs(movedText.x-.3)<1e-9&&Math.abs(movedText.y-.2)<1e-9);assert.equal(movedText.text,text.text);
});
test("already clipped annotation bounds do not jump when a zero-motion drag starts",()=>{
  assert.deepEqual(clampSelectionDelta([{x:.9,y:.9,width:.3,height:.3}],{x:0,y:0}),{x:0,y:0});
  assert.deepEqual(clampSelectionDelta([{x:.9,y:.9,width:.3,height:.3}],{x:.1,y:.1}),{x:0,y:0});
});
