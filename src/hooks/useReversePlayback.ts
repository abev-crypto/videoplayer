import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { desktop } from "../infrastructure/desktop";
import { reverseToSource, sourceToReverse } from "../domain/playbackDirection";
import type { PlaybackDirection } from "../domain/playbackDirection";
import type { MediaInfo, ReversePlayback } from "../shared/contracts";
import { isLoadCancelled } from "./loadOperation";
import type { LoadScope } from "./loadOperation";

interface Options {
  videoRef: RefObject<HTMLVideoElement | null>;
  media: MediaInfo | null;
  clock: RefObject<number>;
  setBusy: (label: string | null) => void;
  setProgress: (value: number | null) => void;
  report: (reason: unknown) => void;
  loadScope: LoadScope;
}
interface ActiveSource { mediaId: string; direction: PlaybackDirection; url: string; reverse: ReversePlayback | null }

/** Reverse transport uses an ordinary continuously decoded MP4, never a seek timer. */
export function useReversePlayback(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  const [source, setSource] = useState<ActiveSource | null>(null);
  const active = useRef<ActiveSource | null>(null);
  const heldTime = useRef<number | null>(null);
  const version = useRef(0);
  const preparing = useRef<string | null>(null);
  const cancelWait = useRef<(() => void) | null>(null);
  const mediaId = options.media?.id;
  if (active.current?.mediaId !== mediaId) {
    active.current = options.media ? { mediaId: options.media.id, direction: "forward", url: options.media.srcUrl, reverse: null } : null;
    heldTime.current = null;
  } else if (active.current?.direction === "forward" && options.media) {
    active.current.url = options.media.srcUrl;
  }

  const getCurrentTime = useCallback(() => {
    const { media, videoRef, clock } = latest.current;
    const video = videoRef.current;
    const current = active.current;
    if (heldTime.current !== null) return heldTime.current;
    if (!media || !video || !current || video.currentSrc !== current.url || video.readyState < 1) return clock.current;
    return current.direction === "reverse" && current.reverse
      ? reverseToSource(video.currentTime, current.reverse, media.duration)
      : video.currentTime;
  }, []);
  const sourceTimeForPlayback = useCallback((time: number) => {
    const current = active.current;
    const media = latest.current.media;
    return current?.direction === "reverse" && current.reverse && media
      ? reverseToSource(time, current.reverse, media.duration) : time;
  }, []);
  const seekSourceTime = useCallback((time: number) => {
    const current = active.current;
    const { videoRef, clock } = latest.current;
    const video = videoRef.current;
    clock.current = time;
    if (!video || !current || video.currentSrc !== current.url || video.readyState < 1) { heldTime.current = time; return; }
    heldTime.current = null;
    video.currentTime = current.direction === "reverse" && current.reverse ? sourceToReverse(time, current.reverse) : time;
  }, []);

  useEffect(() => desktop.onProgress(value => {
    if (preparing.current === value.mediaId) latest.current.setProgress(value.progress);
  }), []);

  const setDirection = useCallback(async (direction: PlaybackDirection, play?: boolean, _quiet = false) => {
    const { media, videoRef } = latest.current;
    const video = videoRef.current;
    if (!media || !video) return;
    const shouldPlay = play ?? !video.paused;
    const position = getCurrentTime();
    const token = ++version.current;
    cancelWait.current?.();
    heldTime.current = position;
    video.pause();
    const operation = latest.current.loadScope.begin(direction === "reverse" ? "Preparing reverse playback (muted)" : "Switching to forward playback");
    const detach = operation.onCancel(() => {
      version.current++; cancelWait.current?.(); preparing.current = null; heldTime.current = position;
      const original: ActiveSource = { mediaId: media.id, direction: "forward", url: media.srcUrl, reverse: null };
      active.current = original; setSource(original); latest.current.setProgress(null);
    });
    try {
      let reverse: ReversePlayback | null = null;
      if (direction === "reverse") {
        preparing.current = media.id;
        latest.current.setProgress(0);
        // The native LRU may evict an inactive preview; always ask it to validate the cache.
        reverse = await operation.wait(desktop.prepareReverse(media.id, operation.operationId));
      }
      if (token !== version.current || latest.current.media?.id !== media.id) return;
      preparing.current = null;
      const next: ActiveSource = { mediaId: media.id, direction, reverse, url: reverse?.srcUrl ?? media.srcUrl };
      active.current = next;
      const target = reverse ? sourceToReverse(position, reverse) : position;
      const ready = new Promise<void>((resolve, reject) => {
        let timer = 0;
        let seeking = false;
        const cleanup = () => {
          clearTimeout(timer);
          video.removeEventListener("loadedmetadata", loaded);
          video.removeEventListener("seeked", sought);
          video.removeEventListener("error", failed);
          cancelWait.current = null;
        };
        const finish = () => { cleanup(); resolve(); };
        const sought = () => { if (seeking && video.currentSrc === next.url) finish(); };
        const loaded = () => {
          if (video.currentSrc !== next.url || video.readyState < 1) return;
          if (Math.abs(video.currentTime - target) < 0.00001) { finish(); return; }
          seeking = true;
          video.currentTime = target;
        };
        const failed = () => { cleanup(); reject(new Error("Could not open the playback source.")); };
        video.addEventListener("loadedmetadata", loaded);
        video.addEventListener("seeked", sought);
        video.addEventListener("error", failed);
        timer = window.setTimeout(() => { cleanup(); reject(new Error("Playback source took too long to load.")); }, 30_000);
        cancelWait.current = finish;
        if (video.currentSrc === next.url && video.readyState >= 1) loaded();
      });
      setSource(next);
      await operation.wait(ready);
      if (token !== version.current || latest.current.media?.id !== media.id) return;
      heldTime.current = null;
      latest.current.clock.current = position;
      if (shouldPlay) await video.play();
    } catch (reason) {
      if (token === version.current && !isLoadCancelled(reason)) { heldTime.current = null; latest.current.report(reason); }
      throw reason;
    } finally {
      detach(); operation.complete();
      if (token === version.current) {
        preparing.current = null;
        latest.current.setProgress(null);
      }
    }
  }, [getCurrentTime]);
  const stop = useCallback(() => {
    if (active.current?.direction !== "reverse" && !preparing.current && !cancelWait.current) {
      latest.current.videoRef.current?.pause();
      return Promise.resolve();
    }
    return setDirection("forward", false, true);
  }, [setDirection]);
  const toggleReverse = useCallback(() => {
    const next = active.current?.direction === "reverse" ? "forward" : "reverse";
    return setDirection(next, next === "reverse" ? true : undefined);
  }, [setDirection]);
  useEffect(() => () => { version.current++; cancelWait.current?.(); }, []);

  const matching = source?.mediaId === mediaId ? source : null;
  return {
    direction: matching?.direction ?? "forward" as PlaybackDirection,
    playbackUrl: matching?.direction === "reverse" ? matching.url : options.media?.srcUrl,
    getCurrentTime,
    sourceTimeForPlayback,
    seekSourceTime,
    setDirection,
    toggleReverse,
    stop,
    reverse: matching?.reverse ?? null,
  };
}
