import test from 'node:test';
import assert from 'node:assert/strict';
import {interactionSeekRequest,interactionZoomStep,stepAcrossDefault} from '../src/domain/interaction.ts';
import {stepNumeric} from '../src/domain/numeric.ts';
import {defaultInteractionPreferences,normalizeInteractionPreferences} from '../src/domain/interactionPreferences.ts';
test('configured steps retain elapsed seconds and integer source-frame intent under modifiers',()=>{
  assert.deepEqual(interactionSeekRequest({...defaultInteractionPreferences,seekStep:.25},1),{unit:'seconds',amount:.25});
  const frames={...defaultInteractionPreferences,seekUnit:'frames' as const,seekStep:17};
  assert.deepEqual(interactionSeekRequest(frames,-1,{shiftKey:true}),{unit:'frames',amount:-1});
  assert.deepEqual(interactionSeekRequest(frames,1,{ctrlKey:true}),{unit:'frames',amount:170});
  assert.equal(interactionZoomStep({...frames,zoomStep:.1},{shiftKey:true}),.01);
  assert.equal(interactionZoomStep({...frames,zoomStep:.1},{ctrlKey:true}),1);
});
test('invalid stored values fall back and frame quantities never retain fractional frames',()=>{
  assert.deepEqual(normalizeInteractionPreferences({zoomStep:Infinity,seekStep:-4,seekUnit:'bad'}),defaultInteractionPreferences);
  assert.deepEqual(normalizeInteractionPreferences({zoomStep:.01,seekStep:12.9,seekUnit:'frames'}),{...defaultInteractionPreferences,zoomStep:.01,seekStep:12,seekUnit:'frames'});
});
test('custom multiplier steps land on 1x in both directions and continue beyond it on the next gesture',()=>{
  assert.equal(stepAcrossDefault(1.03,-.07,.05,8,1),1);
  assert.equal(stepAcrossDefault(.97,.07,.05,8,1),1);
  assert.equal(stepAcrossDefault(1,-.07,.05,8,1),.93);
  assert.equal(stepAcrossDefault(1,.07,.05,8,1),1.07);
  assert.equal(stepNumeric(1.03,-1,{min:.05,max:8,step:.07,magnet:1}),1);
  assert.equal(stepNumeric(.999999999999,1,{min:.05,max:8,step:.07,magnet:1}),1.07);
});

test('owner defaults attract numeric steps without forcing every setting to one',()=>{
  for(const [value,step,defaultValue] of [[1.03,.05,1],[3.2,.5,3],[.3,.1,.25],[16.3,1,16],[5.3,1,5]]){
    const spec={min:0,max:64,step,defaultValue};
    assert.equal(stepNumeric(value,-1,spec),defaultValue);
    assert.equal(stepNumeric(defaultValue,-1,spec),Number((defaultValue-step).toFixed(9)));
  }
  assert.equal(stepNumeric(1.03,-1,{min:.05,max:8,step:.05,defaultValue:1}),1);
  assert.equal(stepNumeric(1,-1,{min:.05,max:8,step:.05,defaultValue:1}),.95);
  assert.equal(stepNumeric(5,1,{min:1,max:100,step:1,integer:true,defaultValue:5},{shiftKey:true}),6);
});

test('maximum zoom defaults to sixteen and persists only supported geometry limits',()=>{
  assert.equal(defaultInteractionPreferences.zoomMax,16);
  assert.equal(normalizeInteractionPreferences({zoomMax:64}).zoomMax,64);
  for(const zoomMax of [3,65,NaN,Infinity])assert.equal(normalizeInteractionPreferences({zoomMax}).zoomMax,16);
});
