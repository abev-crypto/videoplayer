import test from 'node:test';
import assert from 'node:assert/strict';
import {comparisonSourceLabel} from '../src/components/comparisonSourceLabels.ts';

test('comparison option labels bound Unicode text and retain unique index, source end and primary identity',()=>{
  const filename='サンプル映像_長いタイトル_詳細カット_🌟'.repeat(20)+'_SAMPLE_003.mov';
  const a=comparisonSourceLabel(filename,0,true),b=comparisonSourceLabel(filename,1);
  assert.ok(Array.from(a).length<=24);assert.ok(Array.from(b).length<=24);assert.notEqual(a,b);
  assert.ok(a.startsWith('1 · '));assert.ok(a.endsWith(' · A'));assert.ok(b.includes('003.mov'));assert.ok(a.includes('…'));
  assert.equal(comparisonSourceLabel('B.mov',1),'2 · B.mov');assert.equal(comparisonSourceLabel('A.mp4',0,true),'1 · A.mp4 · A');
  assert.equal(filename.endsWith('_SAMPLE_003.mov'),true);
});
