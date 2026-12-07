import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { directionalLoopStart } from "../domain/playbackDirection";
import { effectivePlaybackRange, clampPlaybackTime, playbackBoundary } from "../domain/playbackRange";
import type { PlaybackDirection } from "../domain/playbackDirection";
import { desktop } from "../infrastructure/desktop";
import { nativePlayback } from "../infrastructure/nativePlayback";
import type { MediaInfo, Review } from "../shared/contracts";
import type { NativeCapabilities, NativePlaybackState, NativeSlot } from "../shared/nativePlayback";
import { NativePlaybackSession } from "./nativePlaybackSession";
import type { PlaybackTransport } from "./transportTypes";
import { isLoadCancelled } from "./loadOperation";
import type { LoadScope } from "./loadOperation";

export function useNativeCapabilities() {
  const [capabilities, setCapabilities] = useState<NativeCapabilities | null>(null);
  useEffect(() => {
    let cancelled = false;
    void nativePlayback.capabilities().then(value => {
      if (!cancelled) setCapabilities(value?.available ? value : { available: false, error: value?.error });
    }).catch(() => { if (!cancelled) setCapabilities({ available: false }); });
    return () => { cancelled = true; };
  }, []);
  return capabilities;
}

export interface NativeTransportOptions {
  enabled: boolean;
  slot: NativeSlot;
  media: MediaInfo | null;
  loop: Review["loop"];
  speed: number;
  volume: number;
  muted: boolean;
  clock: RefObject<number>;
  initialTime?: number;
  onTime(time: number): void;
  onPlaying(playing: boolean): void;
  onPause?(): void;
  onStepOutsideLoop?(): void;
  setBusy?(message: string | null): void;
  setProgress?(value: number | null): void;
  report(reason: unknown): void;
  loadScope: LoadScope;
}

/** Native original-source transport; no video frames or clock predictions cross the bridge. */
export function useNativeTransport(options: NativeTransportOptions): PlaybackTransport & {
  nativeState: NativePlaybackState | null;
  requestId: number;
  stopReverse(): Promise<void>;
  retry(): void;
} {
  const latest = useRef(options);
  latest.current = options;
  const session = useRef<NativePlaybackSession | null>(null);
  const serial = useRef(Date.now() * 1000);
  const version = useRef(0);
  const loading = useRef(Promise.resolve());
  const source = useRef<{ direction: PlaybackDirection }>({ direction: "forward" });
  const [state, setState] = useState<NativePlaybackState | null>(null);
  const [direction, setDirectionState] = useState<PlaybackDirection>("forward");
  const [retryVersion, setRetryVersion] = useState(0);
  const mediaId = options.enabled && !options.media?.sequence ? options.media?.id : undefined;
  const directionSerial = useRef(0), correcting = useRef(false);
  const playSerial = useRef(0);
  const pauseWanted = useRef<NativePlaybackSession|null>(null),pauseListeners=useRef(new Set<()=>void>());
  const subscribePauseIntent=useCallback((listener:()=>void)=>{pauseListeners.current.add(listener);return()=>{pauseListeners.current.delete(listener);};},[]);
  const liveState=useCallback(()=>{
    const value=latest.current,active=session.current,snapshot=active?.snapshot;
    return value.enabled&&!value.media?.sequence&&snapshot?.mediaId===value.media?.id&&snapshot?.requestId===active?.activeRequestId?snapshot:null;
  },[]);
  const requestPause=useCallback(()=>{
    const active=session.current;if(!active||!liveState())return;
    pauseWanted.current=active;
    for(const listener of pauseListeners.current)listener();
  },[liveState]);
  const rangeFor = useCallback(() => {
    const value = latest.current, media = value.media;
    return effectivePlaybackRange(value.slot === "primary" ? value.loop : {start:null,end:null}, media?.duration ?? 0, media?.fps ?? 30);
  }, []);

  useEffect(() => {
    const media = latest.current.media;
    if (!mediaId || !media) { setState(null); return; }
    const generation = ++version.current;
    pauseWanted.current=null;
    source.current = { direction: "forward" };
    directionSerial.current++; correcting.current = false;
    playSerial.current++;
    setDirectionState("forward");
    setState(null);
    let wasPlaying = false;
    const active = new NativePlaybackSession(nativePlayback, options.slot, next => {
      if (version.current !== generation) return;
      setState(next);
      const boundary = next.ready && next.playing && latest.current.slot === "primary"
        ? playbackBoundary(next.time, rangeFor(), source.current.direction, latest.current.loop.enabled) : null;
      if (boundary && !correcting.current) {
        correcting.current = true;
        void (async () => {
          if (boundary.stop) await active.command({action:"pause",enabled:true});
          await active.command({action:"seek",value:boundary.time},true);
          if (boundary.stop && session.current === active) latest.current.onPause?.();
        })().catch(reason=>latest.current.report(reason)).finally(()=>{correcting.current=false;});
      }
      // Never publish an out-of-selection prediction: the corrective time is
      // committed by the next real GPU-presented frame instead.
      if (next.ready && !boundary) {
        latest.current.clock.current = next.time;
        latest.current.onTime(next.time);
      }
      const playing = next.playing && !boundary?.stop;
      latest.current.onPlaying(playing);
      if (wasPlaying && !playing) latest.current.onPause?.();
      wasPlaying = playing;
      if (next.error) latest.current.report(new Error(next.error));
    }, () => ++serial.current);
    session.current = active;
    const pending = options.loadScope.current;
    const operation = pending?.phase === "decode" && pending.mediaId === media.id
      ? pending : options.loadScope.begin("Loading video");
    operation.phase = "decode"; operation.mediaId = media.id;
    const detach = operation.onCancel(() => {
      void active.release().catch(() => {});
      if (session.current === active) {
        latest.current.onPlaying(false);
        setState(previous => previous ? { ...previous, ready: false, playing: false, buffering: false, error: "Loading cancelled. Retry playback or select another tab." } : {
          slot: options.slot, requestId: active.activeRequestId, mediaId: media.id, time: latest.current.clock.current,
          duration: media.duration, fps: media.fps, ready: false, playing: false, buffering: false, ended: false, revision: 0,
          error: "Loading cancelled. Retry playback or select another tab.",
        });
      }
    });
    const task = operation.wait(active.load({
      mediaId: media.id, time: clampPlaybackTime(latest.current.initialTime ?? latest.current.clock.current, rangeFor()),
      paused: true, muted: latest.current.muted || options.slot === "secondary",
      operationId: operation.operationId,
    })).then(async () => {
      if (session.current !== active) return;
      await active.command({ action: "speed", value: latest.current.speed });
      await active.command({ action: "volume", value: latest.current.volume });
      operation.complete();
    }).catch(reason => {
      operation.complete(false);
      if (session.current === active && !isLoadCancelled(reason)) {
        const error = reason instanceof Error ? reason.message : String(reason);
        setState(previous => ({ slot: options.slot, requestId: active.activeRequestId, mediaId: media.id, time: latest.current.clock.current,
          duration: media.duration, fps: media.fps, ready: false, playing: false, buffering: false, ended: false, revision: 0, ...previous, error }));
        latest.current.report(reason);
      }
    })
      .finally(detach);
    loading.current = task;
    return () => {
      version.current++;
      detach();
      if (options.loadScope.current === operation) options.loadScope.cancel();
      if (session.current === active) session.current = null;
      if (pauseWanted.current === active) pauseWanted.current = null;
      void active.dispose().catch(() => {});
    };
  }, [mediaId, options.media?.playbackPath, options.slot, retryVersion, rangeFor]);

  const updateLoop = useCallback(async () => {
    const active = session.current;
    const { media, loop } = latest.current;
    if (!active || !media) return;
    const range = rangeFor();
    if (range.end > range.start) await active.command({ action: "range", enabled: latest.current.slot === "primary" && loop.enabled, start:range.start, end:range.end });
  }, [rangeFor]);
  useEffect(() => { void loading.current.then(updateLoop).catch(options.report); }, [mediaId, state?.requestId, options.loop, updateLoop]);
  useEffect(() => {
    const active = session.current;
    if (active) void active.command({ action: "speed", value: options.speed }).catch(options.report);
  }, [mediaId, options.speed, options.report]);
  useEffect(() => {
    const active = session.current;
    if (!active) return;
    void active.command({ action: "volume", value: options.volume }).catch(options.report);
    void active.command({ action: "mute", enabled: options.muted || direction === "reverse" || options.slot === "secondary" }).catch(options.report);
  }, [mediaId, options.volume, options.muted, direction, options.slot, options.report]);
  const getCurrentTime = useCallback(() => latest.current.clock.current, []);
  const seek = useCallback(async (time: number) => {
    await loading.current;
    const { media } = latest.current;
    if (!media) return;
    await session.current?.command({ action: "seek", value: clampPlaybackTime(time, rangeFor()) }, true);
  }, [rangeFor]);
  const pause = useCallback(() => {
    playSerial.current++;
    requestPause();
    const active = session.current;
    if (active) void active.command({ action: "pause", enabled: true }).catch(reason => latest.current.report(reason));
  }, [requestPause]);
  const play = useCallback(async () => {
    const intent = ++playSerial.current,generation=version.current,mediaId=latest.current.media?.id;
    pauseWanted.current=null;
    await loading.current;
    if (intent !== playSerial.current||generation!==version.current||mediaId!==latest.current.media?.id||!liveState()) return;
    const { media } = latest.current;
    if (!media) return;
    const range = rangeFor();
    const time = latest.current.clock.current;
    if (time < range.start || time >= range.end || (source.current.direction === "reverse" && time <= range.start) || session.current?.snapshot?.ended)
      await seek(directionalLoopStart(range, source.current.direction, media.fps));
    if (intent !== playSerial.current||generation!==version.current||mediaId!==latest.current.media?.id) return;
    await session.current?.command({ action: "pause", enabled: false });
  }, [seek, rangeFor,liveState]);

  const setDirection = useCallback(async (value: PlaybackDirection) => {
    if (source.current.direction === value) return;
    requestPause();
    const playIntent=playSerial.current;
    await loading.current;
    const active = session.current;
    const media = latest.current.media;
    if (!active || !media) return;
    const serial = ++directionSerial.current, generation = version.current;
    const previous = source.current.direction, position = latest.current.clock.current, wasPlaying = Boolean(active.snapshot?.playing);
    const current = () => directionSerial.current === serial && version.current === generation && session.current === active;
    const restore = async () => {
      if (!current()) return;
      await active.command({ action:"pause",enabled:true });
      if (!current()) return;
      await active.command({ action:"direction",value:previous === "reverse" ? -1 : 1 },true);
      if (!current()) return;
      await active.command({ action:"seek",value:clampPlaybackTime(position,rangeFor()) },true);
      if (!current()) return;
      source.current = {direction:previous}; setDirectionState(previous);
      await active.command({action:"mute",enabled:latest.current.muted || previous === "reverse"});
      if (wasPlaying && current()&&playSerial.current===playIntent){if(pauseWanted.current===active)pauseWanted.current=null;await active.command({action:"pause",enabled:false});}
    };
    const operation = latest.current.loadScope.begin(value === "reverse" ? "Starting reverse playback (muted)" : "Switching to forward playback");
    const detach = operation.onCancel(() => { void restore().catch(reason=>{if(current())latest.current.report(reason);}); });
    try {
      await operation.wait(active.command({ action: "pause", enabled: true }));
      await operation.wait(active.command({ action:"mute",enabled:latest.current.muted || value === "reverse" }));
      // libmpv reverses the original demux/decoder stream. Canonical timestamps,
      // source identity and the GPU plane remain intact; no proxy is generated.
      await operation.wait(active.command({ action:"direction",value:value === "reverse" ? -1 : 1 },true));
      if (!current()) return;
      source.current = { direction:value };
      setDirectionState(value);
      await updateLoop();
      operation.complete();
    } catch (reason) {
      operation.complete(false);
      if (!isLoadCancelled(reason)) await restore();
      throw reason;
    } finally {
      detach();
    }
  }, [updateLoop,rangeFor,requestPause]);
  const steps = useRef(Promise.resolve());
  const step = useCallback((delta: -1 | 1) => {
    playSerial.current++;
    requestPause();
    const active = session.current;
    const task = steps.current.catch(() => {}).then(async () => {
      await loading.current;
      if (!active || session.current !== active) return;
      if (source.current.direction === "reverse") await setDirection("forward");
      if (session.current !== active) return;
      await active.command({ action: "pause", enabled: true });
      const before = latest.current, range = rangeFor();
      if (before.media && before.slot === "primary" && range.restricted) {
        const next = before.media.canProbe ? await desktop.stepFrame(before.media.id,before.clock.current,delta)
          : before.clock.current+delta/before.media.fps;
        if (session.current !== active || latest.current.media?.id !== before.media.id) return;
        await active.command({ action:"seek",value:clampPlaybackTime(next,rangeFor()) },true);
      } else await active.command({ action: "step", value: delta }, true);
    });
    steps.current = task;
    return task;
  }, [setDirection,rangeFor,requestPause]);
  const stopReverse = useCallback(async () => { if (source.current.direction === "reverse") await setDirection("forward"); else pause(); }, [setDirection, pause]);

  return {
    kind: "native", time: options.clock.current, duration: options.media?.duration ?? 0,
    fps: options.media?.fps ?? 30, ready: Boolean(state?.ready && state.mediaId === mediaId),
    get playing(){return Boolean(liveState()?.playing);},
    buffering: Boolean(mediaId && (!state?.ready || state.buffering)),
    get settling(){const snapshot=liveState();return Boolean(snapshot?.settling||(pauseWanted.current===session.current&&snapshot?.playing));},
    ended: Boolean(state?.ended),subscribePauseIntent,
    direction, getCurrentTime, seek, play, pause, step, setDirection, stopReverse,
    buffered:state&&state.mediaId===mediaId?state.buffered:null,
    nativeState: state, requestId: session.current?.activeRequestId ?? 0,
    retry: useCallback(() => setRetryVersion(value => value + 1), []),
  };
}
