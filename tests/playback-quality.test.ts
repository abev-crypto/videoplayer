import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playbackQuality } from '../src/domain/playbackQuality.ts';

test('preview fractions follow source dimensions including odd and small sources', () => {
  for (const [height, expected] of [[2160,[0,1080,540]],[720,[0,360,180]],[1081,[0,540,270]],[2,[0,1]],[1,[0]],[0,[0]]]) {
    assert.deepEqual(playbackQuality(height as number).options.map(option => option.height), expected);
  }
});
test('older absolute selections remain truthful while Full avoids upscaling', () => {
  assert.equal(playbackQuality(2160,720).options.find(option => option.height === 720)?.label,'33%');
  assert.equal(playbackQuality(720,1080).value,0);
  assert.equal(playbackQuality(2160,1080).options.find(option => option.height === 1080)?.label,'1/2');
});
test('very large source fractions respect the existing preview height limit', () => {
  assert.equal(playbackQuality(20000).options.find(option => option.label === '1/2')?.disabled,true);
  assert.equal(playbackQuality(17280).options.find(option => option.label === '1/4')?.disabled,false);
});
