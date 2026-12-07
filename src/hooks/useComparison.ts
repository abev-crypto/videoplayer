import {useBrowserBuffered} from './useBufferedRanges';
import { useCallback, useEffect, useRef, useState } from "react";
import { clamp } from "../domain/time";
import { comparisonFrameRate, comparisonOffset, comparisonPairKey, rememberComparisonOffset, comparisonSync, comparisonTarget, comparisonWipe, offsetByFrames } from "../domain/comparison";
import { sequenceFrameAt } from "../domain/sequence";
import type { MediaInfo } from "../shared/contracts";
import type { Player } from "./usePlayer";
import { useSequenceTransport } from "./useSequenceTransport";
import { useComparisonSource } from "./useComparisonSource";
import type { ComparisonSequencePicker } from "./useComparisonSource";
import { useNativeComparison } from "./useNativeComparison";
import { nativeVideoEligible } from "../domain/playbackBackend";
import { useComparisonLayout } from "./useComparisonLayout";
import { renderedComparisonMode } from "../domain/comparisonLayout";
import type { ComparisonComposition, ComparisonMode } from "../domain/comparisonLayout";
import { actionForShortcut, shortcutLabel } from "../domain/shortcuts";
import type { ShortcutBindings } from "../domain/shortcuts";
import { useScopedInteraction } from "./useDragTransaction";
export type { ComparisonMode } from "../domain/comparisonLayout";

type Primary = Pick<
  Player,
  "videoRef" | "media" | "time" | "playing" | "speed" | "direction" | "getCurrentTime" | "transport" | "togglePlay" | "play" | "pause" | "report"
> & { nativeAvailable?: boolean; nativeActive?: boolean };

const noLoop = { start: null, end: null, enabled: false, mode: "all" as const };

/** The primary player owns transport; comparison is a muted, synchronized follower. */
export function useComparison(primary: Primary, requestSequence?: ComparisonSequencePicker, bindings: ShortcutBindings = {}, options:{slot?:Exclude<import('../shared/nativePlayback').NativeSlot,'primary'>;enabled?:boolean;onEnabledChange?(enabled:boolean):void;validate?(media:MediaInfo):void;allowPeek?():boolean}={}) {
  const interaction=useScopedInteraction();
  const [localEnabled,setLocalEnabled]=useState(false);
  const optionsRef=useRef(options);optionsRef.current=options;
  const enabled=options.enabled??localEnabled,enabledRef=useRef(enabled);enabledRef.current=enabled;
  const setEnabled=useCallback((value:boolean|((before:boolean)=>boolean))=>{const next=typeof value==='function'?value(enabledRef.current):value;enabledRef.current=next;if(optionsRef.current.onEnabledChange)optionsRef.current.onEnabledChange(next);else setLocalEnabled(next);},[]);
  const slot=options.slot??'secondary';
  const [composition, setComposition] = useState<{ enabled: boolean; method: ComparisonComposition }>({ enabled: false, method: "overlay" });
  const [opacity, setOpacityState] = useState(0.5);
  const [offsets, setOffsets] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [wipe, setWipeState] = useState(0.5);
  const [peek, setPeek] = useState<"primary" | "secondary" | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const nativeRef = useRef<ReturnType<typeof useNativeComparison> | null>(null);
  const primaryRef = useRef(primary);
  const pendingPlay = useRef<object | null>(null);
  const modeRef = useRef<ComparisonMode>("off");
  const offsetRef = useRef(0);
  const sequenceRef = useRef<ReturnType<typeof useSequenceTransport> | null>(null);
  const requestedFrame = useRef<{ id: string; index: number } | null>(null);
  const lastContext = useRef<string | null>(null);
  primaryRef.current = primary;
  const pauseSecondary = useCallback(() => {
    pendingPlay.current = null;
    videoRef.current?.pause();
    sequenceRef.current?.pause();
    nativeRef.current?.pause();
  }, []);
  const nativeRequested = Boolean(primary.nativeActive || (primary.media?.sequence && primary.nativeAvailable));
  const loading = useComparisonSource(pauseSecondary, requestSequence, nativeRequested,options.validate,Boolean(primary.media),primary.report);
  const { source, sourceRef } = loading;
  // The enabled document owns the empty/loading/error view as well as a loaded B.
  // Source availability controls decoding, not whether its controls can be reached.
  const layout = useComparisonLayout(composition.enabled, peek !== null,enabled);
  const mode = renderedComparisonMode(enabled, layout.dock, composition);
  const pairKey = comparisonPairKey(primary.media, source);
  const offset = pairKey ? offsets.get(pairKey) ?? 0 : 0;
  modeRef.current = mode;
  offsetRef.current = offset;
  const nativeEnabled = Boolean(mode !== "off" && primary.media && nativeRequested && nativeVideoEligible(source));
  const nativeBlocked = Boolean(primary.nativeActive && source && !source.sequence && !nativeVideoEligible(source));
  const native = useNativeComparison(nativeEnabled, source, loading.version, comparisonTarget(primary.time, offset, source?.duration ?? NaN).time, loading.loadScope,slot);
  nativeRef.current = native;
  const sequenceTransport = useSequenceTransport({
    media: mode !== "off" && primary.media && source?.sequence ? source : null,
    loop: noLoop, speed: primary.speed,
    initialTime: comparisonTarget(primary.time, offset, source?.duration ?? NaN).time,
    onTime: () => {}, onPlaying: () => {},
    report: loading.report,
  });
  sequenceRef.current = sequenceTransport;
  useEffect(()=>{
    if(mode==='off')return;
    return primary.transport.subscribePauseIntent?.(pauseSecondary);
  },[mode,primary.media?.id,primary.transport.subscribePauseIntent,pauseSecondary]);

  const setMode = useCallback((value: ComparisonMode | ((current: ComparisonMode) => ComparisonMode)) => {
    const next = typeof value === "function" ? value(modeRef.current) : value;
    setEnabled(next !== "off");
    if (next === "off") return;
    if (next === "overlay" || next === "wipe" || next === "difference") setComposition({ enabled: true, method: next });
    else {
      setComposition(previous => ({ ...previous, enabled: false }));
      layout.setKind(next === "split" ? "side" : next === "vertical" ? "stack" : "pip");
    }
  }, [layout.setKind]);
  const toggle = useCallback(() => setEnabled(previous => !previous), []);
  const toggleComposition = useCallback(() => {
    if (enabled && composition.enabled) setEnabled(false);
    else { setComposition(previous => ({ ...previous, enabled: true })); setEnabled(true); }
  }, [enabled, composition.enabled]);
  const toggleLayout = useCallback(() => {
    if (enabled && !composition.enabled) setEnabled(false);
    else { setComposition(previous => ({ ...previous, enabled: false })); setEnabled(true); }
  }, [enabled, composition.enabled]);
  const setCompositionMethod = useCallback((method: ComparisonComposition) => setComposition(previous => ({ ...previous, method })), []);
  useEffect(() => {
    if (mode === "off" || !source || !primary.media) { setPeek(null); return; }
    const held: Array<{ key:string; slot:"primary"|"secondary" }> = [];
    const down = (event: KeyboardEvent) => {
      if (optionsRef.current.allowPeek?.()===false || event.defaultPrevented || event.repeat || event.isComposing || interaction.getIsDragging() || document.querySelector('dialog[open],.frame-context-menu,details[open]')) return;
      if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable="true"],[role="menu"],dialog,details[open]')) return;
      const action = actionForShortcut(event, bindings);
      const slot = action === "peekA" ? "primary" : action === "peekB" ? "secondary" : null;
      if (!slot) return;
      const key = event.code || event.key.toLowerCase();
      if (held.some(value=>value.key===key)) return;
      event.preventDefault(); held.push({key,slot}); setPeek(slot);
    };
    const up = (event: KeyboardEvent) => {
      const key = event.code || event.key.toLowerCase();
      const index = held.findIndex(value=>value.key===key);
      if (index === -1) return;
      held.splice(index, 1); setPeek(held.at(-1)?.slot ?? null);
    };
    const clear = () => { held.length = 0; setPeek(null); };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up); window.addEventListener("blur", clear);
    return () => { clear(); window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("blur", clear); };
  }, [mode, source?.id, primary.media?.id, JSON.stringify(bindings),interaction.getIsDragging]);
  const setOffset = useCallback((value: number) => {
    const next = comparisonOffset(value);
    const key = comparisonPairKey(primaryRef.current.media, sourceRef.current);
    if (!key) return;
    offsetRef.current = next;
    setOffsets(previous => rememberComparisonOffset(previous, key, next));
  }, []);
  const adjustOffset = useCallback((direction: -1 | 1, seconds = false, from = offsetRef.current) => {
    const next = offsetByFrames(from, direction, seconds ? 1 : sourceRef.current?.fps ?? 30);
    setOffset(next);
    return next;
  }, [setOffset]);
  const shiftOffsetFrames = useCallback((direction: -1 | 1) => adjustOffset(direction), [adjustOffset]);
  const setWipe = useCallback((value: number) => setWipeState(comparisonWipe(value)), []);

  const setOpacity = useCallback(
    (value: number) => setOpacityState(clamp(value, 0, 1)),
    [],
  );
  const choose = useCallback(async (media: MediaInfo) => {
    try { optionsRef.current.validate?.(media); } catch (reason) { primary.report(reason); return false; }
    setEnabled(true);
    const opening=loading.choose(media);
    requestedFrame.current = null;
    lastContext.current = null;
    return await opening;
  }, [loading.choose,primary.report]);
  const clear = useCallback(() => {
    setEnabled(false);
    loading.clear();
    pauseSecondary(); requestedFrame.current = null;
  }, [pauseSecondary, loading.clear]);

  const open = useCallback(async () => {
    setEnabled(true);
    const ready=await loading.open();if (ready) { requestedFrame.current = null; lastContext.current = null; }return ready;
  }, [loading.open]);
  const openPath = useCallback(async (path: string) => {
    setEnabled(true);
    const ready=await loading.openPath(path);if (ready) { requestedFrame.current = null; lastContext.current = null; }return ready;
  }, [loading.openPath]);

  const sync = useCallback((force = false, paused = false) => {
    const original = primaryRef.current;
    const secondary = videoRef.current;
    const selected = sourceRef.current;
    if (modeRef.current === "off" || !selected || !original.media || loading.loadingRef.current) {
      pauseSecondary();
      return;
    }
    // The primary pause property can precede its last GPU-presented frame.
    // Hold B now; align once the canonical A picture crosses that fence.
    if (original.transport.settling) { pauseSecondary(); return; }
    if (selected.sequence) {
      pauseSecondary();
      const target = comparisonTarget(original.time, offsetRef.current, selected.duration);
      const index = sequenceFrameAt(target.time, selected.sequence.frameCount, selected.fps);
      if (requestedFrame.current?.id !== selected.id || requestedFrame.current.index !== index) {
        requestedFrame.current = { id: selected.id, index };
        void sequenceRef.current?.seek(target.time);
      }
      return;
    }
    if (nativeRequested && nativeVideoEligible(selected)) {
      const target = comparisonTarget(original.getCurrentTime(), offsetRef.current, selected.duration);
      const context = `${original.media.id}|${selected.id}|${nativeRef.current?.requestId}|${offsetRef.current}|${original.direction}|${original.transport.playing}|${original.transport.buffering}`;
      nativeRef.current?.update({ target: target.time, fps: selected.fps, speed: original.speed,
        playing: !paused && original.transport.playing, buffering: original.transport.buffering,
        ended: original.transport.ended, reverse: original.direction === "reverse", hold: target.hold,
        force: force || lastContext.current !== context });
      lastContext.current = context;
      return;
    }
    if (nativeBlocked) { pauseSecondary(); return; }
    if (!secondary || secondary.readyState < 1) return;
    const duration = secondary.duration;
    const primaryTime = original.getCurrentTime();
    const target = comparisonTarget(primaryTime, offsetRef.current, duration);
    const context = `${original.media.id}|${selected.id}|${selected.srcUrl}|${offsetRef.current}|${original.direction}|${original.transport.playing}|${original.transport.buffering}`;
    const action = comparisonSync({
      current: secondary.currentTime, target: target.time, fps: selected.fps, speed: original.speed,
      playing: !paused && original.transport.playing, buffering: original.transport.buffering,
      ended: original.transport.ended, reverse: original.direction === "reverse", hold: target.hold,
      seeking: secondary.seeking, force: force || lastContext.current !== context,
    });
    lastContext.current = context;
    if (action.seek !== null) secondary.currentTime = action.seek;
    secondary.muted = true;
    if (Math.abs(secondary.playbackRate - action.rate) > 0.0001)
      secondary.playbackRate = action.rate;
    if (!action.play) {
      pauseSecondary();
    } else if (secondary.paused && !pendingPlay.current) {
      const request = {};
      pendingPlay.current = request;
      void secondary
        .play()
        .catch(() => {
          // A source decode failure has its own actionable error state.
        })
        .finally(() => {
          if (pendingPlay.current === request) pendingPlay.current = null;
        });
    }
  }, [pauseSecondary, loading.loadingRef, sourceRef, nativeRequested, nativeBlocked]);

  useEffect(() => {
    sync();
  }, [mode, source?.id, source?.fps, loading.loading, offset, primary.time, primary.speed, primary.direction,
    primary.transport.playing, primary.transport.buffering, primary.transport.ended,primary.transport.settling,
    primary.media?.id, native.requestId, sync]);

  useEffect(() => {
    const secondary = videoRef.current;
    if (mode === "off" || !source || source.sequence || nativeEnabled || nativeBlocked || !primary.media || !secondary) {
      secondary?.pause();
      pendingPlay.current = null;
      return;
    }
    const metadata = () => sync(true);
    const sought = () => sync();
    secondary.addEventListener("loadedmetadata", metadata);
    secondary.addEventListener("seeked", sought);
    sync();
    return () => {
      secondary.removeEventListener("loadedmetadata", metadata);
      secondary.removeEventListener("seeked", sought);
      secondary?.pause();
      pendingPlay.current = null;
    };
  }, [mode, source?.srcUrl, loading.version, primary.media?.id, nativeEnabled, nativeBlocked, sync]);

  useEffect(() => {
    const original = primary.videoRef.current;
    if (mode === "off" || !original || primary.media?.sequence) return;
    const sought = () => sync(true);
    const stopped = () => sync(true, true);
    original.addEventListener("seeking", sought);
    original.addEventListener("seeked", sought);
    original.addEventListener("pause", stopped);
    return () => {
      original.removeEventListener("seeking", sought);
      original.removeEventListener("seeked", sought);
      original.removeEventListener("pause", stopped);
    };
  }, [mode, primary.media?.id, primary.media?.srcUrl, primary.videoRef, sync]);

  useEffect(() => {
    const secondary = videoRef.current;
    return () => {
      secondary?.pause();
    };
  }, []);

  const onVideoReady=useCallback(()=>{const pending=loading.loadScope.current;if(pending?.phase==='decode'&&pending.mediaId===sourceRef.current?.id)pending.complete();},[loading.loadScope,sourceRef]);
  useEffect(()=>{if(source?.sequence&&sequenceTransport.frame)onVideoReady();},[source?.id,sequenceTransport.frame,onVideoReady]);
  useEffect(()=>{if(nativeBlocked)loading.loadScope.current?.complete(false);},[nativeBlocked,source?.id,loading.loadScope]);
  const onVideoError = useCallback(() => {
    loading.decodeError(videoRef.current?.error?.code ?? 0);
  }, [loading.decodeError]);

  const browserBuffered=useBrowserBuffered(videoRef,source?.id,!nativeEnabled&&!source?.sequence);
  return {
    mode,
    enabled,
    toggle,
    composition,
    primaryAvailable:Boolean(primary.media),
    pairKey,
    toggleComposition,
    toggleLayout,
    setCompositionMethod,
    playing: primary.playing,
    togglePlay: primary.togglePlay,
    setPlaying: (value:boolean) => { if (value) void primary.play().catch(primary.report); else primary.pause(); },
    peek,
    peekLabels: { primary:shortcutLabel("peekA",bindings), secondary:shortcutLabel("peekB",bindings) },
    layout,
    sceneMode: peek ? "overlay" as const : mode === "vertical" || mode === "pip" ? "split" as const : mode === "off" ? "single" as const : mode,
    sceneOpacity: peek === "primary" ? 0 : peek === "secondary" ? 1 : opacity,
    setMode,
    slot,capacity:1,compositionAvailable:true,removeSource:loading.clear,getSource:()=>sourceRef.current,
    source,
    choose,
    open,
    openPath,
    clear,
    opacity,
    setOpacity,
    offset,
    offsetExtent:Math.max(primary.media?.duration??0,source?.duration??0,Math.abs(offset),1),
    setOffset,
    shiftOffsetFrames,
    adjustOffset,
    frameRate: comparisonFrameRate(source?.fps ?? 30),
    hold: comparisonTarget(primary.time, offset, source?.duration ?? NaN).hold,
    wipe,
    setWipe,
    sequenceFrame: source?.sequence ? sequenceTransport.frame : null,
    videoRef,
    pictureRef,
    nativeEnabled,
    nativePicture: Boolean(primary.nativeActive || nativeEnabled),
    nativeBlocked,
    nativeRequestId: native.requestId,
    buffered:source?.sequence?sequenceTransport.buffered:nativeEnabled?native.state?.buffered:browserBuffered,
    nativeState: native.state,
    error: loading.error ?? native.error ?? (nativeBlocked ? "Could not read comparison metadata for native playback. Prepare compatible playback or choose another source." : null),
    busy: loading.loading || native.loading || sequenceTransport.buffering,
    loading: loading.loading || native.loading,
    pendingLoad: loading.loadScope.current,
    getPendingLoad: () => loading.loadScope.current,
    cancelLoad: loading.cancel,
    progress: loading.progress,
    playbackVersion: loading.version,
    convert: nativeEnabled ? async () => native.retry() : loading.convert,
    failedUrl:loading.failedUrl,retryWithBrowser:loading.retryWithBrowser,
    retry: loading.error ? loading.retry : nativeEnabled ? async () => native.retry() : nativeBlocked ? loading.convert : loading.retry,
    sync,
    onVideoReady,onVideoError,
  };
}

export type ComparisonController = ReturnType<typeof useComparison>;
