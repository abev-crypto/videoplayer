import {usePerformanceSettings} from './usePerformanceSettings';
import { useCallback, useEffect, useRef, useState } from "react";
import { sequenceDuration, sequenceFrameRate } from "../domain/sequence";
import type { PlaybackDirection } from "../domain/playbackDirection";
import type { MediaInfo, Review } from "../shared/contracts";
import { desktop } from "../infrastructure/desktop";
import { decodeSequenceFrame } from "./imageBitmapCache";
import { SequenceTransportController } from "./sequenceTransport";
import type { SequenceTransportState } from "./sequenceTransport";
import type { PlaybackTransport } from "./transportTypes";

export interface UseSequenceOptions {
  media: MediaInfo | null;
  loop: Review["loop"];
  speed: number;
  initialTime?: number;
  onTime(time: number): void;
  onPlaying(playing: boolean): void;
  report(reason: unknown): void;
}

const emptyState = (frameCount = 0, fps = 30): SequenceTransportState => ({
  time: 0, duration: sequenceDuration(frameCount, fps), fps: sequenceFrameRate(fps),
  ready: false, playing: false, buffering: false, ended: false, direction: "forward", frame: null,
});

/** No video-element surrogate: a sequence presents actual decoded images and its own canonical frame clock. */
export function useSequenceTransport(options: UseSequenceOptions): PlaybackTransport & Pick<SequenceTransportState, "frame"> & { cancelLoading(): void; retry(): void } {
  const budget=usePerformanceSettings(),budgetRef=useRef(budget);budgetRef.current=budget;
  const [retryVersion, setRetryVersion] = useState(0);
  const latest = useRef(options);
  latest.current = options;
  const controller = useRef<SequenceTransportController | null>(null);
  const [stored, setStored] = useState<{ id: string; state: SequenceTransportState } | null>(null);
  const media = options.media?.sequence ? options.media : null;
  const mediaId = media?.id;

  useEffect(() => {
    if (!media?.sequence||!budget.ready) { controller.current = null; setStored(null); return; }
    const sequence = media.sequence;
    const cacheBytes=budgetRef.current.allocation.sequenceMiB*1024*1024;
    const active = new SequenceTransportController({
      cacheBytes,frameCount: sequence.frameCount, fps: media.fps, speed: latest.current.speed,
      loop: latest.current.loop, initialTime: latest.current.initialTime,
      loadFrame: async (index, signal) => {
        const frame = await desktop.sequenceFrame(media.id, index);
        if (signal.aborted) throw new DOMException("Image request was cancelled.", "AbortError");
        const bitmap = await decodeSequenceFrame(frame.srcUrl, frame.width, frame.height, signal,cacheBytes);
        return { ...frame, bitmap, previewScale: Math.min(bitmap.width / frame.width, bitmap.height / frame.height) };
      },
      onChange: state => setStored({ id: media.id, state }),
      onTime: time => latest.current.onTime(time),
      onPlaying: playing => latest.current.onPlaying(playing),
      report: reason => latest.current.report(reason),
    });
    controller.current = active;
    setStored({ id: media.id, state: active.snapshot });
    void active.initialize();
    return () => { active.dispose(); if (controller.current === active) controller.current = null; };
    // A media switch owns cache lifetime. FPS edits preserve the current ordinal below.
  }, [mediaId, retryVersion,budget.ready]);

  useEffect(() => {
    controller.current?.update({ fps: options.media?.fps ?? 30, speed: options.speed, loop: options.loop });
  }, [options.media?.fps, options.speed, options.loop]);

  const getCurrentTime = useCallback(() => controller.current?.getCurrentTime() ?? 0, []);
  const seek = useCallback((time: number) => controller.current?.seek(time) ?? Promise.resolve(), []);
  const play = useCallback(() => controller.current?.play() ?? Promise.resolve(), []);
  const pause = useCallback(() => controller.current?.pause(), []);
  const step = useCallback((direction: -1 | 1) => controller.current?.step(direction) ?? Promise.resolve(), []);
  const setDirection = useCallback((direction: PlaybackDirection) => controller.current?.setDirection(direction) ?? Promise.resolve(), []);
  const state = stored && stored.id === mediaId ? stored.state : emptyState(media?.sequence?.frameCount, media?.fps);
  const cancelLoading = useCallback(() => { controller.current?.dispose(); controller.current = null; setStored(null); }, []);
  const retry = useCallback(() => setRetryVersion(value => value + 1), []);
  return { kind: "sequence", ...state, buffered:controller.current?.buffered,  getCurrentTime, seek, play, pause, step, setDirection, cancelLoading, retry };
}
