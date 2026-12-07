import type {MediaSession, UiPreferences} from '../shared/contracts.ts';
import {effectivePlaybackRange} from './playbackRange.ts';

export function initialPlayback(session: MediaSession, preferences: UiPreferences): MediaSession {
  const {duration, fps} = session.media;
  const short = duration > 0 && duration <= preferences.shortVideoSeconds;
  const fromStart = preferences.openPosition === 'start' || (short && preferences.openPosition === 'byLength');
  const start = effectivePlaybackRange(session.review.loop, duration, fps).start;
  const review = short && preferences.loopShortVideos
    ? {...session.review, loop: {...session.review.loop, enabled: true}}
    : session.review;
  return {...session, review, position: fromStart ? start : session.position ?? start};
}
