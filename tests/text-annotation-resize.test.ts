import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resizeTextAnnotation,sourceTextCorner,textCornerPoint,textCorners} from '../src/domain/textAnnotationResize.ts';
import {annotationDurationControl} from '../src/domain/annotationNumeric.ts';
import type {Annotation} from '../src/shared/contracts.ts';

const note:Annotation={id:'a',text:'Example',x:.3,y:.3,fontSize:.05,time:1,duration:3,color:'#ffffff'},bounds={x:.3,y:.3,width:.2,height:.1};
const opposite={nw:'se',ne:'sw',sw:'ne',se:'nw'} as const;
test('all corners preserve their opposite source corner while scaling one canonical font size',()=>{
  for(const corner of textCorners){
    const anchor=textCornerPoint(bounds,opposite[corner]),handle=textCornerPoint(bounds,corner);
    const result=resizeTextAnnotation(note,bounds,corner,{x:anchor.x+(handle.x-anchor.x)*1.5,y:anchor.y+(handle.y-anchor.y)*1.5},16/9);
    assert.ok(Math.abs(result.fontSize-.075)<1e-10);
    const fixed=textCornerPoint({...bounds,x:result.x,y:result.y,width:bounds.width*1.5,height:bounds.height*1.5},opposite[corner]);
    assert.ok(Math.abs(fixed.x-anchor.x)<1e-10&&Math.abs(fixed.y-anchor.y)<1e-10);
    assert.equal(result.text,note.text);assert.equal(result.duration,note.duration);
  }
});
test('resize remains finite, bounds canonical font size and maps mirrored visual corners once',()=>{
  assert.equal(sourceTextCorner('nw',true),'ne');assert.equal(sourceTextCorner('se',true),'sw');assert.equal(sourceTextCorner('nw',false),'nw');
  assert.equal(resizeTextAnnotation(note,bounds,'se',{x:100,y:100}).fontSize,.25);
  assert.equal(resizeTextAnnotation(note,bounds,'se',{x:-100,y:-100}).fontSize,.005);
  assert.deepEqual(resizeTextAnnotation(note,bounds,'se',{x:NaN,y:NaN}),note);
  const max=resizeTextAnnotation(note,bounds,'nw',{x:-100,y:-100});assert.ok(max.x>=0&&max.y>=0);
  const factor=max.fontSize/note.fontSize;assert.ok(Math.abs(max.x+bounds.width*factor-(bounds.x+bounds.width))<1e-10&&Math.abs(max.y+bounds.height*factor-(bounds.y+bounds.height))<1e-10);
});
test('duration widgets use seconds as the stored authority, whole frames and source remaining bounds',()=>{
  const seconds=annotationDurationControl(1.5,5,8,'timecode',30);assert.equal(seconds.value,1.5);assert.equal(seconds.spec.max,3);assert.equal(seconds.defaultSeconds,3);
  const frames=annotationDurationControl(1.5,5,8,'frames',30);assert.equal(frames.value,45);assert.equal(frames.spec.max,90);assert.equal(frames.spec.integer,true);assert.equal(frames.toSeconds(21),.7);
  const end=annotationDurationControl(.5,7.5,8,'frames',30);assert.equal(end.defaultSeconds,.5);assert.equal(end.spec.defaultValue,15);
});
