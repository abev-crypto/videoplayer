import test from 'node:test';
import assert from 'node:assert/strict';
import {numericLabel,numericEditLabel,numericInputDecimals,parseNumeric,stepNumeric,stepNumericInput} from '../src/domain/numeric.ts';

const percent={min:0,max:2,scale:100,unit:'%',step:.05,defaultValue:1,displayDecimals:0,inputDecimals:0};
test('owner display precision trims floating point noise without quantizing canonical values',()=>{
  const value=.61999999999997;
  assert.equal(numericLabel(value,percent),'62');assert.equal(value,.61999999999997);
  assert.equal(numericLabel(1.005,percent),'101');assert.equal(numericLabel(-.285,{...percent,min:-2} ),'-29');
  assert.equal(numericLabel(1.2,percent),'120');assert.equal(numericLabel(-0,percent),'0');
});
test('meaningful fractional speed, FPS and size precision remains explicit and bounded',()=>{
  assert.equal(numericLabel(.25,{min:.05,max:8,displayDecimals:3}),'0.25');
  assert.equal(numericLabel(1.234567,{min:.05,max:8,displayDecimals:3}),'1.235');
  assert.equal(numericLabel(.035,{...percent,displayDecimals:1}),'3.5');
  assert.equal(numericLabel(.00628991,{...percent,displayDecimals:1}),'0.6');
  assert.equal(numericLabel(23.97600000000001,{min:.1,max:240,displayDecimals:3}),'23.976');
  assert.equal(numericLabel(1.23456789,{min:0,max:8,displayDecimals:100}),'1.234568');
});
test('input precision rejects fractional overflow including exponent notation and accepts harmless zeroes',()=>{
  assert.equal(parseNumeric('62%',percent),.62);assert.equal(parseNumeric('62.000%',percent),.62);
  assert.equal(parseNumeric('62.5%',percent),null);
  const speed={min:0,max:8,unit:'×',displayDecimals:3,inputDecimals:3};
  assert.equal(parseNumeric('1.234×',speed),1.234);assert.equal(parseNumeric('1.2345×',speed),null);
  assert.equal(parseNumeric('25e-2',speed),.25);assert.equal(parseNumeric('12e-4',speed),null);
  for(const input of ['NaN','Infinity','0x10','1,5','201%'])assert.equal(parseNumeric(input,percent),null);
});
test('display and editor precision are independent while integer quantities remain whole',()=>{
  const spec={...percent,inputDecimals:2};
  assert.equal(numericLabel(1.2345,spec),'123');assert.equal(numericEditLabel(1.2345,spec),'123.45');
  assert.equal(parseNumeric('123.45',spec),1.2345);
  assert.equal(numericInputDecimals({min:1,max:100,integer:true,inputDecimals:3}),0);
  assert.equal(parseNumeric('2.5',{min:1,max:100,integer:true,inputDecimals:3}),null);
});
test('fine wheel stepping retains canonical precision while exact editors advance by an expressible unit',()=>{
  assert.equal(stepNumeric(.62444,1,percent,{shiftKey:true}),.62944);
  assert.equal(numericLabel(.62944,percent),'63');
  assert.equal(stepNumericInput(.62,1,percent,{shiftKey:true}),.63);
  assert.equal(stepNumericInput(.62,-1,percent,{shiftKey:true}),.61);
  assert.equal(stepNumericInput(1.03,-1,{...percent,step:.07}),1);
});
