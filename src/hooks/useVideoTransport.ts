import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { activeLoopRange } from "../domain/review";
import { clampPlaybackTime, effectivePlaybackRange, playbackBoundary } from "../domain/playbackRange";
import { clamp } from "../domain/time";
import { directionalLoopStart } from "../domain/playbackDirection";
import { desktop } from "../infrastructure/desktop";
import type { MediaInfo, Review } from "../shared/contracts";
import type { PlaybackTransport } from "./transportTypes";
import { useReversePlayback } from "./useReversePlayback";
import { useAudioOutput } from "./useAudioOutput";
import type { LoadScope } from "./loadOperation";

export interface RestorePosition { mediaId: string; srcUrl: string; time: number }
interface Options {
  videoRef: RefObject<HTMLVideoElement | null>;
  media: MediaInfo | null;
  loop: Review["loop"];
  speed: number;
  volume: number;
  muted: boolean;
  clock: RefObject<number>;
  restore: RefObject<RestorePosition | null>;
  onTime: (time: number) => void;
  trackPresentedFrames?: boolean;
  onPlaying: (playing: boolean) => void;
  onPause: () => void;
  onDecodeError: (media: MediaInfo, code: number) => void;
  onMetadata: (duration: number, width: number, height: number) => void;
  onStepOutsideLoop: () => void;
  setBusy: (message: string | null) => void;
  setProgress: (value: number | null) => void;
  report: (reason: unknown) => void;
  loadScope: LoadScope;
}

/** Native video decoding, reverse proxies and PTS inspection live behind the shared transport. */
export function useVideoTransport(options: Options): PlaybackTransport & {
  playbackUrl?: string;
  presentedTime: number | null;
  stopReverse(): Promise<void>;
  invalidateSteps(): void;
  cancelLoading(): void;
  retry(): void;
} {
  const latest = useRef(options);
  latest.current = options;
  const presented = useRef<number | null>(null);
  const displayedFrame = useRef<number | null>(null);
  const [, refreshPausedFrame] = useState(0);
  const stepVersion = useRef(0);
  const steps = useRef(Promise.resolve());
  const rangeEnded = useRef(false);
  const [status, setStatus] = useState({ source: "", mediaId: "", ready: false, waiting: false, failed: false });
  const reverse = useReversePlayback({ ...options, videoRef: options.videoRef });
  const { direction, playbackUrl, getCurrentTime, seekSourceTime, sourceTimeForPlayback } = reverse;
  useAudioOutput(options.videoRef, options.media?.id, options.volume, options.muted || direction === "reverse", options.report);
  const emitTime = useCallback((time: number) => {
    latest.current.clock.current = time;
    latest.current.onTime(time);
  }, []);
  const invalidateSteps = useCallback(() => { stepVersion.current++; presented.current = null; }, []);
  const seek = useCallback(async (time: number) => {
    invalidateSteps();
    const { media, loop } = latest.current;
    if (!media) return;
    time = clampPlaybackTime(time, effectivePlaybackRange(loop, media.duration, media.fps));
    rangeEnded.current = false;
    const pending = latest.current.restore.current;
    if (pending && pending.mediaId === latest.current.media?.id) pending.time = time;
    seekSourceTime(time);
    emitTime(time);
  }, [invalidateSteps, seekSourceTime, emitTime]);
  const pause = useCallback(() => {
    invalidateSteps();
    latest.current.videoRef.current?.pause();
  }, [invalidateSteps]);
  const play = useCallback(async () => {
    const { media, loop, videoRef } = latest.current;
    const video = videoRef.current;
    if (!media || !video) return;
    invalidateSteps();
    const range = effectivePlaybackRange(loop, media.duration, media.fps);
    if (getCurrentTime() < range.start || getCurrentTime() >= range.end || video.ended || rangeEnded.current)
      seekSourceTime(directionalLoopStart(range, direction, reverse.reverse?.fps ?? media.fps));
    rangeEnded.current = false;
    await video.play();
  }, [direction, reverse.reverse?.fps, getCurrentTime, seekSourceTime, invalidateSteps]);

  const step = useCallback(async (delta: -1 | 1) => {
    if (direction === "reverse") await reverse.stop();
    const media = latest.current.media;
    const video = latest.current.videoRef.current;
    if (!media || !video) return;
    const anchor = !video.paused && !video.seeking ? presented.current : null;
    video.pause();
    const version = stepVersion.current;
    const task = steps.current.catch(() => {}).then(async () => {
      if (latest.current.media?.id !== media.id || version !== stepVersion.current) return;
      const position = anchor ?? getCurrentTime();
      const target = media.canProbe ? await desktop.stepFrame(media.id, position, delta)
        : clamp(position + delta / media.fps, 0, Math.max(0, media.duration - .001));
      if (latest.current.media?.id !== media.id || version !== stepVersion.current) return;
      const next = clampPlaybackTime(target, effectivePlaybackRange(latest.current.loop, media.duration, media.fps));
      rangeEnded.current = false;
      if (Math.abs(getCurrentTime() - next) < .00001) return;
      await new Promise<void>(resolve => {
        let timeout = 0;
        const done = () => { clearTimeout(timeout); video.removeEventListener("seeked", done); resolve(); };
        video.addEventListener("seeked", done, { once: true });
        timeout = window.setTimeout(done, 2000);
        presented.current = null;
        seekSourceTime(next);
        emitTime(next);
      });
    });
    steps.current = task;
    await task;
  }, [direction, reverse.stop, getCurrentTime, seekSourceTime, emitTime]);

  useEffect(() => {
    const { media, videoRef } = options;
    const video = videoRef.current;
    if (!media || !video) return;
    video.playbackRate = options.speed;
  }, [options.media, options.speed, playbackUrl, options.videoRef]);

  useEffect(() => {
    const { media, videoRef } = options;
    const video = videoRef.current;
    if (!media || !video || !playbackUrl) return;
    let raf = 0, frame = 0;
    presented.current = null;
    displayedFrame.current = null;
    const updateStatus = (waiting: boolean, failed = false) => setStatus(previous => ({
      source: playbackUrl, mediaId: media.id,
      // Initialization is latched; later seek buffering must not disable an active scrub.
      ready: !failed && ((previous.source === playbackUrl && previous.mediaId === media.id && previous.ready)
        || video.readyState >= 2 && !video.seeking), waiting, failed,
    }));
    const updateClock = () => {
      const range = effectivePlaybackRange(latest.current.loop, media.duration, media.fps);
      const clock = video.paused || presented.current === null ? getCurrentTime() : presented.current;
      const boundary = video.paused ? null : playbackBoundary(clock, range, direction, latest.current.loop.enabled);
      if (boundary && !video.paused && !video.seeking) {
        if (boundary.stop) { rangeEnded.current = true; video.pause(); }
        seekSourceTime(boundary.time); presented.current = null;
      }
      emitTime(clampPlaybackTime(boundary?.time ?? clock, range));
    };
    const tick = () => { raf = 0; updateClock(); if (!video.paused && !video.ended) raf = requestAnimationFrame(tick); };
    const startClock = () => { if (!raf && !video.paused && !video.ended) raf = requestAnimationFrame(tick); };
    const stopClock = () => { if (raf) cancelAnimationFrame(raf); raf = 0; updateClock(); };
    const onFrame = (_: number, info: VideoFrameCallbackMetadata) => {
      const previous = displayedFrame.current;
      displayedFrame.current = presented.current = sourceTimeForPlayback(info.mediaTime);
      if (video.paused) {
        updateClock();
        if (latest.current.trackPresentedFrames && previous !== displayedFrame.current) refreshPausedFrame(value => value + 1);
      }
      frame = video.requestVideoFrameCallback(onFrame);
    };
    const onPlay = () => { latest.current.onPlaying(true); updateStatus(false); startClock(); };
    const onPause = () => { latest.current.onPlaying(false); stopClock(); latest.current.onPause(); };
    const onSeeked = () => { updateStatus(false); updateClock(); startClock(); };
    const onSeeking = () => { presented.current = null; updateStatus(true); if (video.paused) updateClock(); };
    const onTime = () => { if (video.paused || !raf) updateClock(); };
    const onError = () => {
      if (video.currentSrc !== playbackUrl) return;
      updateStatus(false, true);
      if (direction === "forward") latest.current.onDecodeError(media, video.error?.code ?? 0);
      else latest.current.report(new Error("Could not play the reverse preview."));
    };
    const onEnded = () => {
      stopClock();
      const range = activeLoopRange(latest.current.loop, media.duration, media.fps);
      if (range) { presented.current = null; seekSourceTime(directionalLoopStart(range, direction, reverse.reverse?.fps ?? media.fps)); void video.play().catch(latest.current.report); }
      else rangeEnded.current = true;
    };
    const onMetadata = () => {
      if (video.currentSrc !== playbackUrl) return;
      video.playbackRate = latest.current.speed;
      const pending = latest.current.restore.current;
      if (pending?.mediaId === media.id && pending.srcUrl === media.srcUrl) {
        latest.current.restore.current = null;
        seekSourceTime(clampPlaybackTime(pending.time, effectivePlaybackRange(latest.current.loop, Number.isFinite(video.duration) ? video.duration : media.duration, media.fps)));
        emitTime(getCurrentTime());
      }
      if (direction === "forward" && !media.duration && Number.isFinite(video.duration)) latest.current.onMetadata(video.duration, video.videoWidth, video.videoHeight);
      updateStatus(video.readyState < 2);
      updateClock();
    };
    const onWaiting = () => updateStatus(true);
    if ("requestVideoFrameCallback" in video) frame = video.requestVideoFrameCallback(onFrame);
    const events: Array<[string, EventListener]> = [["play", onPlay], ["pause", onPause], ["ended", onEnded], ["loadedmetadata", onMetadata], ["loadeddata", onSeeked], ["timeupdate", onTime], ["seeked", onSeeked], ["seeking", onSeeking], ["error", onError], ["waiting", onWaiting], ["playing", onPlay]];
    events.forEach(([name, fn]) => video.addEventListener(name, fn));
    if (video.readyState >= 1) onMetadata();
    if (video.error) onError();
    updateClock(); startClock();
    return () => { cancelAnimationFrame(raf); if (frame) video.cancelVideoFrameCallback(frame); events.forEach(([name, fn]) => video.removeEventListener(name, fn)); };
  }, [options.media, options.videoRef, direction, playbackUrl, reverse.reverse?.fps, getCurrentTime, seekSourceTime, sourceTimeForPlayback, emitTime]);

  return {
    kind: "video", time: options.clock.current,
    presentedTime: options.videoRef.current && !("requestVideoFrameCallback" in options.videoRef.current) ? getCurrentTime() : displayedFrame.current,
    duration: options.media?.duration ?? 0,
    fps: direction === "reverse" ? reverse.reverse?.fps ?? options.media?.fps ?? 30 : options.media?.fps ?? 30,
    ready: Boolean(options.media && status.mediaId === options.media.id && status.source === playbackUrl && status.ready),
    playing: Boolean(options.media && options.videoRef.current && !options.videoRef.current.paused),
    buffering: Boolean(options.media && !status.failed && (status.mediaId !== options.media.id || status.source !== playbackUrl || status.waiting)),
    ended: Boolean(options.media && (options.videoRef.current?.ended || rangeEnded.current)), direction,
    getCurrentTime, seek, play, pause, step,
    setDirection: async value => { invalidateSteps(); await reverse.setDirection(value); },
    playbackUrl, stopReverse: reverse.stop, invalidateSteps,
    cancelLoading: () => { const video = options.videoRef.current; if (video) { video.pause(); video.removeAttribute("src"); video.load(); } },
    retry: () => { const video = options.videoRef.current; if (video && playbackUrl) { video.src = playbackUrl; video.load(); } },
  };
}
