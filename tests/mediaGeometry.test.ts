import test from 'node:test';
import assert from 'node:assert/strict';
import {mediaDisplayAspectRatio} from '../src/domain/mediaGeometry.ts';

test('presentation DAR preserves anamorphic and rotated shape without changing source pixel dimensions',()=>{
  const wide={width:720,height:576,displayAspectRatio:16/9};assert.equal(mediaDisplayAspectRatio(wide),16/9);assert.deepEqual(wide,{width:720,height:576,displayAspectRatio:16/9});
  assert.equal(mediaDisplayAspectRatio({width:576,height:720,displayAspectRatio:9/16}),9/16);
  assert.equal(mediaDisplayAspectRatio({width:3840,height:2160}),16/9);
});
test('legacy and malformed presentation metadata falls back to source geometry safely',()=>{
  for(const displayAspectRatio of [undefined,NaN,Infinity,0,-1])assert.equal(mediaDisplayAspectRatio({width:320,height:240,displayAspectRatio}),4/3);
  assert.equal(mediaDisplayAspectRatio(null),16/9);assert.equal(mediaDisplayAspectRatio({width:NaN,height:0}),16/9);
});
