import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initialPlayback} from '../src/domain/openPlayback.ts';
import {defaultUiPreferences} from '../src/domain/chromePreferences.ts';
import type {MediaSession} from '../src/shared/contracts.ts';

test('fresh opens use full duration for the inclusive threshold and start at In', () => {
  const preferences = {...defaultUiPreferences, openPosition:'byLength' as const, loopShortVideos:true};
  for (const duration of [29.99,30,30.01]) {
    const session = {media:{duration,fps:30}, position:7, review:{loop:{start:3,end:9,enabled:false}}} as MediaSession;
    const result = initialPlayback(session,preferences);
    assert.equal(result.position,duration<=30?3:7);
    assert.equal(result.review.loop.enabled,duration<=30);
    assert.equal(session.review.loop.enabled,false);
    assert.equal(initialPlayback(session,defaultUiPreferences).position,7);
    assert.equal(initialPlayback({...session,position:undefined},defaultUiPreferences).position,3);
  }
});
