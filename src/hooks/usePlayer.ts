import {useBrowserBuffered} from './useBufferedRanges';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clamp } from "../domain/time";
import { adjacentTimedItem, wholeSecondSeek } from "../domain/interaction";
import { directionalLoopStart } from "../domain/playbackDirection";
import type { PlaybackDirection } from "../domain/playbackDirection";
import { useVideoTransport } from "./useVideoTransport";
import { useSequenceTransport } from "./useSequenceTransport";
import { useNativeCapabilities, useNativeTransport } from "./useNativeTransport";
import { nativeVideoEligible } from "../domain/playbackBackend";
import { adjacentAnnotation, annotationPlaybackTime } from "../domain/annotations";
import { selectedIORange, moveIORange } from "../domain/timeline";
import { IORestoreHistory } from "../domain/ioHistory";
import { boundaryTime } from "../domain/boundaries";
import { effectivePlaybackRange, clampPlaybackTime, containsPlaybackTime } from "../domain/playbackRange";
import { retimeSequenceReview } from "../domain/sequence";
import type { PlaybackTransport } from "./transportTypes";
import { useReviewHistory } from "./useReviewHistory";
import { useLoadScope } from "./useLoadScope";
import { isLoadCancelled } from "./loadOperation";
import type { LoadOperation } from "./loadOperation";
import {
  emptySeekHistory,
  recordSeek,
  revertSeek as revertHistory,
} from "../domain/seekHistory";
import type { SeekHistory } from "../domain/seekHistory";
import {
  emptyReview,
  normalizeReview,
  activeLoopRange,
  clearLoopPoint as clearReviewLoopPoint,
  loopMode as resolveLoopMode,
  markerRange,
  moveLoopPoint,
  timelineMarkers,
  validLoop,
} from "../domain/review";
import { desktop } from "../infrastructure/desktop";
import { useFrameSteps } from "./useFrameSteps";
import { useVideoCheck } from "./useVideoCheck";
import { checkRegionAt } from "../domain/videoCheck";
import type {
  MediaSession,
  Review,
  Marker,
  MediaInfo,
  Annotation,
} from "../shared/contracts";

interface SeekScrub {
  mediaId: string;
  time: number;
  target: number;
  playing: boolean;
  active: boolean;
  commit: boolean;
  finished: Promise<void> | null;
}

export function usePlayer() {
  const nativeCapabilities = useNativeCapabilities();
  const nativeAvailable = nativeCapabilities?.available === true;
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaPlaneRef = useRef<HTMLDivElement>(null);
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [presentedImage, setPresentedImage] = useState<string | null>(null);
  const nativeActive = nativeAvailable && nativeVideoEligible(media);
  const [review, setReviewState] = useState<Review>(emptyReview);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [volume, setVolumeState] = useState(1);
  const setVolume = useCallback((value: number | ((current: number) => number)) => {
    setVolumeState(current => clamp(typeof value === "function" ? value(current) : value, 0, 2));
  }, []);
  const [muted, setMuted] = useState(false);
  const [workBusy, setBusy] = useState<string | null>(null);
  const loadScope = useLoadScope("primary");
  const busy = loadScope.current?.label ?? workBusy;
  const activationQueue = useRef(Promise.resolve());
  const [progress, setProgress] = useState<number | null>(null);
  const [notificationRevision,setNotificationRevision]=useState(0);
  const [error,writeError]=useState<string|null>(null),[notice,writeNotice]=useState<string|null>(null);
  const setError=useCallback((value:string|null)=>{writeError(value);if(value!==null)setNotificationRevision(revision=>revision+1);},[]);
  const setNotice=useCallback((value:string|null)=>{writeNotice(value);if(value!==null)setNotificationRevision(revision=>revision+1);},[]);
  const [saveState, setSaveState] = useState("Saved");
  const [playbackError, setPlaybackError] = useState(false);
  const [playbackCancelled, setPlaybackCancelled] = useState(false);
  const cancelPicture = useRef<() => void>(() => {});
  const current = useRef({ media, review });
  const ioRestore = useRef(new IORestoreHistory());
  const clock = useRef(time);
  const histories = useRef(new Map<string, SeekHistory>());
  const [, refreshHistory] = useState(0);
  const positionQueue = useRef(Promise.resolve());
  const sequenceFpsQueue = useRef(Promise.resolve());
  const operation = useRef(0);
  const cancelFrameSteps=useRef<()=>void>(()=>{});
  const reviewRevision = useRef(0);
  const saveQueue = useRef(Promise.resolve());
  const saveTimer = useRef<number | null>(null);
  const restorePosition = useRef<{
    mediaId: string;
    srcUrl: string;
    time: number;
  } | null>(null);
  const scrub = useRef<SeekScrub | null>(null);
  const cancelScrubRef = useRef<() => Promise<void>>(async () => {});
  const conversion = useRef<{ token: number; mediaId: string } | null>(null);
  const automaticFallback = useRef(new Set<string>());
  const codecFallback = useRef<() => void>(() => {});
  current.current = { media, review };
  const report = useCallback(
    (reason: unknown) => { if (!isLoadCancelled(reason)) setError(reason instanceof Error ? reason.message : String(reason)); },
    [],
  );
  const videoCheck = useVideoCheck(media, setNotice, report);
  const pauseHandler = useRef<() => void>(() => {});
  const decodeHandler = useRef<(media: MediaInfo, code: number) => void>(() => {});
  const stepOutsideHandler = useRef<() => void>(() => {});
  const onPresentedTime = useCallback((value: number) => {
    // The source clock keeps advancing independently. A pointer draft owns only
    // the displayed transport position until its final seek has been presented.
    if (!scrub.current || current.current.media?.sequence || scrub.current.mediaId !== current.current.media?.id) setTime(value);
  }, []);
  const videoTransport = useVideoTransport({
    videoRef, media: media?.sequence || media?.stillImage || nativeActive || nativeCapabilities === null ? null : media, loop: review.loop,
    trackPresentedFrames: videoCheck.showOverlay && videoCheck.regions.length > 0,
    speed, volume, muted, clock, restore: restorePosition,
    onTime: onPresentedTime, onPlaying: setPlaying, onPause: () => pauseHandler.current(),
    onDecodeError: (value, code) => decodeHandler.current(value, code),
    onStepOutsideLoop: () => stepOutsideHandler.current(),
    onMetadata: (duration, width, height) => setMedia(value => value ? { ...value, duration, width, height } : value),
    setBusy, setProgress, report, loadScope,
  });
  const sequenceTransport = useSequenceTransport({
    media: media?.sequence ? media : null, loop: review.loop, speed, initialTime: time,
    onTime: onPresentedTime, onPlaying: value => { setPlaying(value); if (!value) pauseHandler.current(); }, report,
  });
  const nativeTransport = useNativeTransport({
    enabled: nativeActive && !playbackCancelled, slot: "primary", media: media?.sequence ? null : media, loadScope,
    loop: review.loop, speed, volume, muted, clock,
    initialTime: restorePosition.current?.mediaId === media?.id ? restorePosition.current?.time : time,
    onTime: onPresentedTime, onPlaying: setPlaying, onPause: () => pauseHandler.current(),
    onStepOutsideLoop: () => stepOutsideHandler.current(), setBusy, setProgress, report,
  });
  const transport = media?.sequence ? sequenceTransport : nativeActive ? nativeTransport : videoTransport;
  cancelPicture.current = () => { if (media?.sequence) sequenceTransport.cancelLoading(); else if (!nativeActive) videoTransport.cancelLoading(); };
  const browserBuffered=useBrowserBuffered(videoRef,media?.id,transport.kind==="video"&&transport.direction==="forward");
  const transportRef = useRef<PlaybackTransport>(transport);
  transportRef.current = transport;
  const getCurrentTime = useCallback(() => transportRef.current.getCurrentTime(), []);
  const getPlaybackRange = useCallback(() => {
    const state = current.current;
    return effectivePlaybackRange(state.review.loop, state.media?.duration ?? 0, state.media?.fps);
  }, []);
  const canNavigateTo = useCallback((value: number) => containsPlaybackTime(value, getPlaybackRange()), [getPlaybackRange]);
  const annotationJumpTime = useCallback((annotation: Annotation) => annotationPlaybackTime(annotation, getPlaybackRange()), [getPlaybackRange]);
  const seekSourceTime = useCallback((value: number) => {
    return transportRef.current.seek(clampPlaybackTime(value, getPlaybackRange())).then(() => true, reason => { report(reason); return false; });
  }, [report, getPlaybackRange]);
  const pause = useCallback(() => {cancelFrameSteps.current();if(scrub.current)scrub.current.playing=false;transportRef.current.pause();}, []);
  const play = useCallback(() => {if(current.current.media?.stillImage)return Promise.resolve();cancelFrameSteps.current();if(scrub.current){scrub.current.playing=true;return Promise.resolve();}return transportRef.current.play();}, []);
  const { direction } = transport;
  const playbackUrl = videoTransport.playbackUrl;
  const reviewHistory = useReviewHistory();
  const setDirection = useCallback(async (value: PlaybackDirection, start?: boolean) => {
    cancelFrameSteps.current();
    const active = transportRef.current;
    const wasPlaying = active.playing;
    try { await active.setDirection(value); } catch (reason) { report(reason); return; }
    if (start ?? wasPlaying) await transportRef.current.play();
    else transportRef.current.pause();
  }, [report]);
  const toggleReverse = useCallback(async () => {
    const next = transportRef.current.direction === "reverse" ? "forward" : "reverse";
    await setDirection(next, next === "reverse" ? true : undefined);
  }, [setDirection]);
  const commitReview = useCallback((next: Review, reason: "external"|"io-toggle" = "external") => {
      const snapshot=current.current;
      if(reason!=="io-toggle"&&snapshot.media&&(next.loop.start!==snapshot.review.loop.start||next.loop.end!==snapshot.review.loop.end))ioRestore.current.invalidate(snapshot.media.id);
      current.current = { ...current.current, review: next };
      reviewRevision.current++;
      setSaveState("Saving...");
      setReviewState(next);
  }, []);
  const updateReview = useCallback((update: Review | ((value: Review) => Review), options: { history?: boolean } = {}) => {
    const previous = current.current.review;
    const next = typeof update === "function" ? update(previous) : update;
    if (current.current.media && options.history !== false) reviewHistory.record(current.current.media.path, previous, next);
    commitReview(next);
  }, [commitReview, reviewHistory.record]);
  const updateAnnotations = useCallback((updates: Array<{ id: string; patch: Partial<Annotation> }>) => {
    const state = current.current;
    if (!state.media || !updates.length) return;
    const patches = new Map(updates.map(update => [update.id, update.patch]));
    const next = normalizeReview({ ...state.review, annotations: (state.review.annotations ?? []).map(annotation => {
      const patch = patches.get(annotation.id);
      return patch ? { ...annotation, ...patch, id: annotation.id } : annotation;
    }) }, state.media.duration, state.media.fps);
    if (JSON.stringify(next.annotations) !== JSON.stringify(state.review.annotations)) updateReview(next);
  }, [updateReview]);
  const undoReview = useCallback(() => {
    const path = current.current.media?.path;
    const previous = path ? reviewHistory.undo(path, current.current.review, current.current.media!.duration) : null;
    if (previous) commitReview(previous);
  }, [commitReview, reviewHistory.undo]);
  const redoReview = useCallback(() => {
    const path = current.current.media?.path;
    const next = path ? reviewHistory.redo(path, current.current.review, current.current.media!.duration) : null;
    if (next) commitReview(next);
  }, [commitReview, reviewHistory.redo]);
  const beginReviewEdit = useCallback(() => {
    if (current.current.media) reviewHistory.begin(current.current.media.path);
  }, [reviewHistory.begin]);
  const endReviewEdit = reviewHistory.end;

  const persistReview = useCallback(
    async (mediaId: string, value: Review, revision: number) => {
      const saving = saveQueue.current
        .catch(() => {})
        .then(() => desktop.saveReview(mediaId, value));
      saveQueue.current = saving;
      const isCurrent = () =>
        current.current.media?.id === mediaId &&
        reviewRevision.current === revision;
      try {
        await saving;
        if (isCurrent()) setSaveState("Saved");
      } catch (reason) {
        if (isCurrent()) {
          setSaveState("Save failed");
          report(reason);
        }
        throw reason;
      }
    },
    [report],
  );

  const flushReview = useCallback(async () => {
    for (;;) {
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      const snapshot = current.current;
      const revision = reviewRevision.current;
      if (!snapshot.media || snapshot.media.stillImage) return;
      await persistReview(snapshot.media.id, snapshot.review, revision);
      if (
        current.current.media?.id === snapshot.media.id &&
        reviewRevision.current === revision
      )
        return;
    }
  }, [persistReview]);

  const flushPosition = useCallback(async () => {
    if (scrub.current) return;
    const snapshot = current.current.media;
    if (!snapshot || snapshot.stillImage) return;
    const pending = restorePosition.current;
    const position =
      pending?.mediaId === snapshot.id
        ? pending.time
        : getCurrentTime();
    const saving = positionQueue.current
      .catch(() => {})
      .then(() => desktop.savePosition(snapshot.id, position));
    positionQueue.current = saving;
    await saving;
  }, [getCurrentTime]);
  const flushSession = useCallback(async () => {
    await cancelScrubRef.current();
    await flushPosition();
    await flushReview();
  }, [flushPosition, flushReview]);
  pauseHandler.current = () => { void flushPosition().catch(report); };
  stepOutsideHandler.current = () => {};
  decodeHandler.current = (source, code) => {
    setPlaybackError(true);
    const key = `${source.id}|${source.playbackPath}`;
    if (!source.converted && /\.mov$/i.test(source.name) && [3, 4].includes(code) && !automaticFallback.current.has(key)) {
      automaticFallback.current.add(key);
      codecFallback.current();
    }
  };
  useEffect(() => {
    if (media?.sequence && sequenceTransport.ready && restorePosition.current?.mediaId === media.id)
      restorePosition.current = null;
  }, [media?.id, media?.sequence, sequenceTransport.ready]);
  useEffect(() => {
    if (nativeActive && nativeTransport.ready && restorePosition.current?.mediaId === media?.id)
      restorePosition.current = null;
  }, [nativeActive, nativeTransport.ready, media?.id]);
  useEffect(() => {
    if (!media || media.stillImage) return;
    const timer = window.setInterval(() => {
      if (transportRef.current.playing)
        void flushPosition().catch((reason) => {
          if (current.current.media?.id === media.id) report(reason);
        });
    }, 5000);
    return () => clearInterval(timer);
  }, [media?.id, media?.stillImage, flushPosition, report]);

  useEffect(() => {
    if (!media || media.stillImage) return;
    const revision = reviewRevision.current;
    const timer = window.setTimeout(() => {
      saveTimer.current = null;
      void persistReview(media.id, review, revision).catch(() => {});
    }, 350);
    saveTimer.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (saveTimer.current === timer) saveTimer.current = null;
    };
  }, [media?.id, media?.stillImage, review, persistReview]);

  useEffect(
    () =>
      desktop.onProgress((value) => {
        if(value.mediaId===loadScope.current?.operationId){setProgress(value.progress);return;}
        const active = conversion.current;
        if (
          active?.token === operation.current &&
          active.mediaId === value.mediaId
        )
          setProgress(value.progress);
      }),
    [],
  );

  const load = useCallback(
    async (loader: (operation: LoadOperation) => Promise<MediaSession | null>, beforeCommit?: () => void | Promise<void>) => {
      const pending = loadScope.begin("Loading media");
      const token = ++operation.current;
      videoTransport.invalidateSteps();
      conversion.current = null;
      setError(null);
      setProgress(null);
      try {
        const result = await pending.wait(loader(pending));
        if (!result) { pending.complete(false); return false; }
        if (Number.isFinite(result.media.duration) && result.media.duration > 0) result.review = normalizeReview(result.review,result.media.duration,result.media.fps);
        ioRestore.current.observe(result.media.id,selectedIORange(result.review.loop,result.media.duration,result.media.fps));
        pending.mediaId = result.media.id;
        const commit = activationQueue.current.catch(() => {}).then(async () => {
        pending.check();
        await flushSession();
        pending.check();
        if (token !== operation.current) return;
        await beforeCommit?.();
        pending.check();
        pause();
        const sameSource = current.current.media?.id === result.media.id;
        if (!sameSource) setPresentedImage(null);
        if (sameSource) { result.review = current.current.review; result.position = getCurrentTime(); }
        if (!result.media.stillImage) {
          if (result.media.sequence && result.reviewFps && result.reviewFps !== result.media.fps) reviewHistory.reset(result.media.path, result.review);
          else reviewHistory.activate(result.media.path, result.review);
        }
        current.current = result;
        const resume = clampPlaybackTime(result.position ?? 0, effectivePlaybackRange(result.review.loop, result.media.duration, result.media.fps));
        restorePosition.current = {
          mediaId: result.media.id,
          srcUrl: result.media.srcUrl,
          time: resume,
        };
        setMedia(result.media);
        setReviewState(result.review);
        setTime(resume);
        setPlaying(false);
        setPlaybackError(false);
        setPlaybackCancelled(false);
        setSaveState("Saved");
        setProgress(null);
        pending.keepMedia(result.media.id);
        pending.phase = "decode"; pending.mediaId = result.media.id;
        pending.onCancel(() => {
          cancelPicture.current();
          if (result.media.stillImage) setPresentedImage(null);
          setPlaybackError(true); setPlaybackCancelled(true);
          setNotice(result.media.stillImage ? "Image loading cancelled." : "Loading cancelled. Retry playback or select another tab.");
        });
        if (sameSource && transportRef.current.ready) pending.complete();
        else if (sameSource && nativeActive) nativeTransport.retry();
        });
        activationQueue.current = commit;
        await pending.wait(commit);
        return await pending.done;
      } catch (reason) {
        if (token === operation.current && !isLoadCancelled(reason)) report(reason);
        pending.complete(false);
        return false;
      } finally {
        if (token === operation.current) setProgress(null);
      }
    },
    [flushSession, report, reviewHistory.activate, reviewHistory.reset, loadScope, pause, nativeActive, nativeTransport.retry, getCurrentTime],
  );

  const presentImage = useCallback((id: string, error?: string) => {
    const pending = loadScope.current;
    if (!current.current.media?.stillImage || current.current.media.id !== id ||
        pending?.phase !== "decode" || pending.mediaId !== id) return;
    if (error !== undefined) {
      setPlaybackError(true);
      report(new Error(error));
      pending.complete(false);
      return;
    }
    setPresentedImage(id);
    pending.complete();
  }, [loadScope, report]);
  useEffect(() => {
    if (!media?.stillImage || playbackError || presentedImage === media.id) return;
    const timeout = window.setTimeout(() => presentImage(media.id, "The image renderer did not respond."), 15_000);
    return () => window.clearTimeout(timeout);
  }, [media, playbackError, presentedImage, presentImage]);

  useEffect(() => {
    const pending = loadScope.current;
    if (!media || !pending || pending.phase !== "decode" || pending.mediaId !== media.id || media.stillImage || nativeActive || nativeCapabilities === null) return;
    if (transport.ready) pending.complete();
    else if (playbackError) pending.complete(false);
  }, [loadScope, media?.id, media?.stillImage, nativeActive, nativeCapabilities, transport.ready, playbackError]);

  const unload = useCallback(async () => {
    loadScope.cancel();
    const token = ++operation.current;
    videoTransport.invalidateSteps();
    conversion.current = null;
    pause();
    setBusy("Closing review");
    try {
      await flushSession();
      if (token !== operation.current) return;
      const next = emptyReview();
      restorePosition.current = null;
      current.current = { media: null, review: next };
      setMedia(null);
      setReviewState(next);
      setTime(0);
      setPlaying(false);
      setPlaybackError(false);
      setError(null);
      setProgress(null);
      setSaveState("Saved");
    } catch (reason) {
      report(reason);
      throw reason;
    } finally {
      if (token === operation.current) setBusy(null);
    }
  }, [flushSession, report, loadScope, pause]);

  const seek = useCallback(
    (
      target: number,
      options: { history?: boolean; coalesce?: boolean; origin?: number; frameStep?:boolean } = {},
    ) => {
      if (!current.current.media) return;
      if(!options.frameStep)cancelFrameSteps.current();
      videoTransport.invalidateSteps();
      const next = clampPlaybackTime(target, getPlaybackRange());
      if (options.history !== false) {
        const key = current.current.media.path;
        histories.current.set(
          key,
          recordSeek(
            histories.current.get(key) ?? emptySeekHistory(),
            options.origin ?? getCurrentTime(),
            next,
            performance.now(),
            options.coalesce,
          ),
        );
        refreshHistory((value) => value + 1);
      }
      const pending = restorePosition.current;
      if (pending?.mediaId === current.current.media.id) pending.time = next;
      const seeking = seekSourceTime(next);
      if (!current.current.media?.sequence) setTime(next);
      return seeking;
    },
    [getCurrentTime, seekSourceTime, getPlaybackRange],
  );

  // Scrubbing previews real transport frames, but only release changes navigation/review state.
  const beginScrub = useCallback(() => {
    const source = current.current.media;
    if (!source || !transportRef.current.ready || scrub.current?.active) return false;
    cancelFrameSteps.current();
    const time = getCurrentTime();
    const playing=scrub.current?.mediaId===source.id?scrub.current.playing:transportRef.current.playing;
    scrub.current = { mediaId: source.id, time, target: time, playing, active: true, commit: false, finished: null };
    transportRef.current.pause();
    return true;
  }, [getCurrentTime]);
  const previewScrub = useCallback((target: number) => {
    const draft = scrub.current, source = current.current.media;
    if (!draft?.active || !source || draft.mediaId !== source.id || !Number.isFinite(target)) return;
    draft.target = clampPlaybackTime(target, getPlaybackRange());
    void seekSourceTime(draft.target);
    if (!source.sequence) setTime(draft.target);
  }, [seekSourceTime, getPlaybackRange]);
  const settleScrub = useCallback((commit: boolean) => {
    const draft = scrub.current;
    if (!draft) return Promise.resolve();
    if (!draft.active) return draft.finished ?? Promise.resolve();
    draft.active = false;
    draft.commit = commit;
    draft.finished = (async () => {
      try {
        if (current.current.media?.id !== draft.mediaId) return;
        if (commit) { if (await seek(draft.target, { origin: draft.time }) === false) return; }
        else {
          if (await seekSourceTime(draft.time) === false) return;
          if (current.current.media?.id === draft.mediaId && !current.current.media.sequence) setTime(draft.time);
        }
        if (scrub.current !== draft || current.current.media?.id !== draft.mediaId) return;
        scrub.current = null;
        setTime(getCurrentTime());
        if (commit) await flushPosition();
        if (current.current.media?.id === draft.mediaId && !scrub.current && draft.playing)
          await transportRef.current.play();
      } catch (reason) {
        if (current.current.media?.id === draft.mediaId) report(reason);
      } finally {
        if (scrub.current === draft) scrub.current = null;
      }
    })();
    return draft.finished;
  }, [seek, seekSourceTime, flushPosition, report, getCurrentTime]);
  const finishScrub = useCallback(() => settleScrub(true), [settleScrub]);
  const cancelScrub = useCallback(() => settleScrub(false), [settleScrub]);
  cancelScrubRef.current = cancelScrub;
  useEffect(() => () => { scrub.current = null; }, []);

  const revertSeek = useCallback(() => {
    const snapshot = current.current.media;
    if (!snapshot) return;
    const result = revertHistory(
      histories.current.get(snapshot.path) ?? emptySeekHistory(),
      getCurrentTime(),
    );
    if (!result) return;
    histories.current.set(snapshot.path, result.history);
    refreshHistory((value) => value + 1);
    seek(result.time, { history: false });
  }, [seek, getCurrentTime]);

  const seekSeconds = useCallback(
    (delta: number) => {
      const media = current.current.media;
      if (!media || !Number.isFinite(delta) || delta === 0) return;
      seek(
        wholeSecondSeek(
          getCurrentTime(),
          delta,
          media.duration,
        ),
        { coalesce: true },
      );
    },
    [seek, getCurrentTime],
  );

  const playbackRange = effectivePlaybackRange(review.loop, media?.duration ?? 0, media?.fps);
  const markerItems = useMemo(() => [...videoCheck.markers, ...timelineMarkers(review)]
    .filter(marker => containsPlaybackTime(marker.time, playbackRange)), [review, videoCheck.markers, playbackRange.start, playbackRange.end]);
  const jumpCheckMarker = useCallback((time: number) => {
    if (!canNavigateTo(time)) return;
    pause();
    void seek(time);
  }, [canNavigateTo, pause, seek]);

  const jumpMarker = useCallback(
    (direction: -1 | 1) => {
      const marker = adjacentTimedItem(markerItems, getCurrentTime(), direction);
      if (!marker) return;
      if ("finding" in marker) jumpCheckMarker(marker.time);
      else seek(marker.time);
    },
    [markerItems, seek, getCurrentTime, jumpCheckMarker],
  );

  const togglePlay = useCallback(() => {
    if (!current.current.media) return;
    cancelFrameSteps.current();
    if(scrub.current){scrub.current.playing=!scrub.current.playing;return;}
    const active = transportRef.current;
    if (active.playing) active.pause();
    else void active.play().catch(report);
  }, [report]);
  const step = useCallback((delta: -1 | 1) => {
    if (!current.current.media) return;
      cancelFrameSteps.current();
    void transportRef.current.step(delta).catch(report);
  }, [report, getCurrentTime]);
  const frameSteps=useFrameSteps({mediaId:media?.id,getMedia:()=>current.current.media,getTime:getCurrentTime,getRange:getPlaybackRange,loading:()=>Boolean(loadScope.current),pause:()=>transportRef.current.pause(),
    forward:async()=>{if(transportRef.current.direction==='reverse')await transportRef.current.setDirection('forward');},
    seek:target=>seek(target,{frameStep:true}),report});
  cancelFrameSteps.current=frameSteps.cancel;

  const loopPoint = useCallback(
    (which: "start" | "end") => {
      if (!current.current.media || (current.current.media.sequence && !transportRef.current.ready)) return;
      videoTransport.invalidateSteps();
      updateReview((r) => ({
        ...r,
        loop: { ...r.loop, ...moveIORange(selectedIORange(r.loop,current.current.media!.duration,current.current.media!.fps),which,getCurrentTime(),current.current.media!.duration,current.current.media!.fps) },
      }));
    },
    [updateReview, getCurrentTime],
  );
  const toggleLoop = useCallback(() => {
    const state = current.current;
    if (!state.media) return;
    const mode = resolveLoopMode(state.review.loop) === "range" && validLoop(state.review.loop, state.media.duration) ? "range" : "all";
    videoTransport.invalidateSteps();
    updateReview((r) => ({
      ...r,
      loop: { ...r.loop, mode, enabled: !r.loop.enabled },
    }), { history: false });
    if (!state.review.loop.enabled && mode === "range"
      && (getCurrentTime() < state.review.loop.start! || getCurrentTime() >= state.review.loop.end!)) {
      const start = directionalLoopStart({ start: state.review.loop.start!, end: state.review.loop.end! }, direction, transportRef.current.fps || state.media.fps);
      seekSourceTime(start);
      if (!current.current.media?.sequence) setTime(start);
    }
  }, [updateReview, direction, transport.fps, seekSourceTime, getCurrentTime]);
  const setLoopMode = useCallback(
    (mode: "all" | "range") => {
      const state = current.current;
      if (!state.media) return;
      videoTransport.invalidateSteps();
      const next = { ...state.review.loop, mode };
      if (mode === "range" && !validLoop(next, state.media.duration))
        next.enabled = false;
      updateReview((r) => ({ ...r, loop: next }), { history: false });
      const range = activeLoopRange(next, state.media.duration, state.media.fps);
      if (
        range &&
        (getCurrentTime() < range.start || getCurrentTime() >= range.end)
      ) {
        const start = directionalLoopStart(range, direction, transportRef.current.fps || state.media.fps);
        seekSourceTime(start);
        if (!current.current.media?.sequence) setTime(start);
      }
    },
    [updateReview, direction, transport.fps, getCurrentTime, seekSourceTime],
  );
  const clearLoopPoint = useCallback(
    (which: "start" | "end" | "both") => {
      if (current.current.media) ioRestore.current.invalidate(current.current.media.id);
      videoTransport.invalidateSteps();
      updateReview((r) => ({
        ...r,
        loop: clearReviewLoopPoint(r.loop, which),
      }));
    },
    [updateReview],
  );
  const clearLoop = useCallback(() => {
    if (current.current.media) ioRestore.current.invalidate(current.current.media.id);
    videoTransport.invalidateSteps();
    updateReview((r) => ({
      ...r,
      loop: { start: null, end: null, enabled: false, mode: "all" },
    }));
  }, [updateReview]);
  const addMarker = useCallback(
    (text: string, color: Marker["color"], at?: number) => {
      const media = current.current.media;
      if (!media || (media.sequence && !transportRef.current.ready)) return;
      updateReview((r) => ({
        ...r,
        markers: [
          ...r.markers,
          {
            id: crypto.randomUUID(),
            time: at === undefined ? getCurrentTime() : clamp(at, 0, media.duration),
            text: text.trim(),
            color,
            resolved: false,
          },
        ],
      }));
    },
    [updateReview, getCurrentTime],
  );
  const addMarkerAt = useCallback((at: number, text = "", color: Marker["color"] = "amber") => {
    if (Number.isFinite(at)) addMarker(text, color, at);
  }, [addMarker]);
  const addTextAnnotationAt = useCallback((at: number): string | null => {
    const state = current.current;
    if (!state.media || !Number.isFinite(at)) return null;
    if ((state.review.annotations?.length ?? 0) >= 500) { setNotice("You can add up to 500 video annotations."); return null; }
    const id = crypto.randomUUID();
    const annotation: Annotation = { id, text: "Note", time: clamp(at, 0, state.media.duration), duration: 3, x: .5, y: .5, color: "#ffffff", fontSize: .035 };
    const next = normalizeReview({ ...state.review, annotations: [...(state.review.annotations ?? []), annotation] }, state.media.duration, state.media.fps);
    updateReview(next);
    return id;
  }, [updateReview]);
  const jumpAnnotation = useCallback((direction: -1 | 1) => {
    const annotation = adjacentAnnotation(current.current.review.annotations ?? [], getCurrentTime(), direction, getPlaybackRange());
    if (annotation) seek(annotation.time);
  }, [getCurrentTime, getPlaybackRange, seek]);
  const setIORange = useCallback((start: number, end: number) => {
    const source = current.current.media;
    if (!source || !Number.isFinite(start) || !Number.isFinite(end)) return;
    ioRestore.current.invalidate(source.id);
    const range = selectedIORange({ start, end }, source.duration, source.fps);
    updateReview(review => ({ ...review, loop: { ...review.loop, ...range } }));
  }, [updateReview]);
  const clearIORange = useCallback(() => {if(current.current.media)ioRestore.current.invalidate(current.current.media.id);updateReview(review => ({ ...review, loop: { ...review.loop, start: null, end: null, mode: "all" } }));}, [updateReview]);
  const toggleIORange = useCallback(() => {
    const snapshot=current.current,source=snapshot.media;if(!source||source.duration<=0)return;
    const previous=snapshot.review,selection=ioRestore.current.toggle(source.id,selectedIORange(previous.loop,source.duration,source.fps),source.duration,resolveLoopMode(previous.loop)),range=selection.range;
    const whole=range.start===0&&range.end===source.duration;
    const next={...previous,loop:{...previous.loop,start:whole?null:range.start,end:whole?null:range.end,mode:selection.mode}};
    if(next.loop.start===previous.loop.start&&next.loop.end===previous.loop.end&&next.loop.mode===previous.loop.mode)return;
    reviewHistory.record(source.path,previous,next);commitReview(next,"io-toggle");
  },[commitReview,reviewHistory.record]);
  const goBoundary = useCallback(async (which:"start"|"end")=>{
    const source=current.current.media;if(!source)return;
    pause();
    try{if(transportRef.current.direction==="reverse")await transportRef.current.setDirection("forward");if(current.current.media?.id===source.id)seek(boundaryTime(which,current.current.review.loop,source.duration,source.fps));}catch(reason){report(reason)}
  },[pause,seek,report]);
  const editMarker = useCallback(
    (
      id: string,
      patch: Partial<Pick<Marker, "text" | "color" | "resolved" | "kind">>,
    ) => {
      updateReview((r) => ({
        ...r,
        markers: r.markers.map((marker) =>
          marker.id === id ? { ...marker, ...patch } : marker,
        ),
      }));
    },
    [updateReview],
  );
  const deleteMarker = useCallback(
    (id: string) => {
      if (id === "__in" || id === "__out") {
        clearLoopPoint(id === "__in" ? "start" : "end");
        return;
      }
      updateReview((r) => ({
        ...r,
        markers: r.markers.filter((marker) => marker.id !== id),
      }));
    },
    [updateReview, clearLoopPoint],
  );
  const moveMarker = useCallback(
    (id: string, target: number) => {
      const media = current.current.media;
      if (!media) return;
      if (id === "__in" || id === "__out") {
        videoTransport.invalidateSteps();
        const next = moveLoopPoint(
          current.current.review.loop,
          id === "__in" ? "start" : "end",
          target,
          media.duration,
        );
        updateReview((r) => ({ ...r, loop: next }));
        const range = activeLoopRange(next, media.duration, media.fps);
          if (
          range &&
            (getCurrentTime() < range.start || getCurrentTime() >= range.end)
        ) {
          const start = directionalLoopStart(range, direction, transportRef.current.fps || media.fps);
          seekSourceTime(start);
          if (!current.current.media?.sequence) setTime(start);
        }
      } else {
        updateReview((r) => ({
          ...r,
          markers: r.markers.map((marker) =>
            marker.id === id
              ? { ...marker, time: clamp(target, 0, media.duration) }
              : marker,
          ),
        }));
      }
    },
    [updateReview, direction, transport.fps, getCurrentTime, seekSourceTime],
  );
  const loopMarker = useCallback(
    (id: string) => {
      const state = current.current;
      if (!state.media) return;
      const range = markerRange(state.review.markers, id, state.media.duration);
      if (!range) return;
      seek(directionalLoopStart(range, direction, transportRef.current.fps || state.media.fps));
      updateReview((r) => ({
        ...r,
        loop: { ...range, enabled: true, mode: "range" },
      }));
    },
    [seek, updateReview, direction, transport.fps],
  );
  const replacePlayback = useCallback(
    async (
      prepare: (id: string, operationId: string) => Promise<MediaInfo>,
      label: string,
      message: string,
    ) => {
      const snapshot = current.current.media;
      if (!snapshot) return;
      const pending = loadScope.begin(label);
      const token = ++operation.current;
      const position = getCurrentTime();
      videoTransport.invalidateSteps();
      pause();
      conversion.current = { token, mediaId: snapshot.id };
      setProgress(0);
      setError(null);
      try {
        const prepared = await pending.wait(prepare(snapshot.id, pending.operationId));
        const result = { ...prepared, qualitySourceHeight: snapshot.qualitySourceHeight ?? snapshot.height };
        if (
          token !== operation.current ||
          current.current.media?.id !== snapshot.id
        )
          return;
        restorePosition.current = {
          mediaId: result.id,
          srcUrl: result.srcUrl,
          time: position,
        };
        current.current = { ...current.current, media: result };
        setMedia(result);
        setPlaybackError(false);
        setPlaying(false);
        if (message) setNotice(message);
      } catch (reason) {
        if (token === operation.current && !isLoadCancelled(reason)) report(reason);
      } finally {
        if (token === operation.current) {
          conversion.current = null;
          setProgress(null);
        }
        pending.complete();
      }
    },
    [report, getCurrentTime, loadScope, pause],
  );
  const convert = useCallback(
    () => {
      if (playbackCancelled && !nativeActive) {
        const pending = loadScope.begin("Loading media");
        pending.phase = "decode"; pending.mediaId = current.current.media?.id;
        pending.onCancel(() => { cancelPicture.current(); setPlaybackCancelled(true); setPlaybackError(true); setNotice("Loading cancelled. Retry playback or select another tab."); });
        setPlaybackCancelled(false); setPlaybackError(false); setError(null);
        if (current.current.media?.sequence) sequenceTransport.retry(); else videoTransport.retry();
        return pending.done.then(() => {});
      }
      if (nativeActive) {
        setPlaybackCancelled(false); setPlaybackError(false);
        setError(null);
        nativeTransport.retry();
        return Promise.resolve();
      }
      return replacePlayback(
        (id, operationId) => desktop.preparePlayback(id, operationId),
        "Preparing compatible playback",
        "",
      );
    },
    [replacePlayback, nativeActive, nativeTransport.retry, playbackCancelled, sequenceTransport.retry, videoTransport.retry],
  );
  codecFallback.current = () => { void convert(); };
  const setQuality = useCallback(
    (height: number) => {
      if (!Number.isInteger(height) || height < 0 || height > 4320)
        return Promise.resolve();
      if (height === (current.current.media?.quality ?? 0))
        return Promise.resolve();
      if (nativeActive) {
        const snapshot = current.current.media;
        if (snapshot) {
          const next = { ...snapshot, quality: height };
          current.current = { ...current.current, media: next };
          setMedia(next);
        }
        return Promise.resolve();
      }
      return replacePlayback(
        (id, operationId) =>
          desktop
            .setQuality(id, height, operationId)
            .then((result) => ({ ...result, quality: height })),
        height === 0
          ? "Switching to original quality"
          : `Preparing ${height}p playback`,
        "",
      );
    },
    [replacePlayback, nativeActive],
  );
  const applySequenceFps = useCallback(async (fps: number) => {
    const state = current.current;
    if (!state.media?.sequence || !Number.isFinite(fps) || fps < .1 || fps > 240 || fps === state.media.fps) return;
    pause();
    setBusy("Updating sequence frame rate");
    setError(null);
    try {
      await flushSession();
      const previousTime = getCurrentTime();
      const next = await desktop.setSequenceFps(state.media.id, fps);
      if (current.current.media?.id !== state.media.id) return;
      ioRestore.current.invalidate(state.media.id);
      const review = retimeSequenceReview(current.current.review, state.media.fps, next.fps);
      const position = previousTime * state.media.fps / next.fps;
      current.current = { media: next, review };
      reviewHistory.reset(next.path, review);
      commitReview(review);
      restorePosition.current = { mediaId: next.id, srcUrl: next.srcUrl, time: position };
      clock.current = position;
      setMedia(next);
      setTime(position);
      await persistReview(next.id, review, reviewRevision.current);
      await desktop.savePosition(next.id, position);
    } catch (reason) { report(reason); }
    finally { setBusy(null); }
  }, [pause, flushSession, getCurrentTime, reviewHistory.reset, commitReview, persistReview, report]);
  const setSequenceFps = useCallback((fps: number) => {
    const id = current.current.media?.id;
    const queued = sequenceFpsQueue.current.catch(() => {}).then(async () => {
      const commit = activationQueue.current.catch(() => {}).then(async () => {
        if (current.current.media?.id === id) await applySequenceFps(fps);
      });
      activationQueue.current = commit;
      await commit;
    });
    sequenceFpsQueue.current = queued;
    return queued;
  }, [applySequenceFps]);

  // Range changes only correct after a committed review reaches the transport.
  // Preview drags never enter review state, so they do not cause repeated seeks.
  useEffect(() => {
    if (!media || !transport.ready || media.sequence) return;
    const currentTime = getCurrentTime(), next = clampPlaybackTime(currentTime, getPlaybackRange());
    if (Math.abs(next - currentTime) > 1e-6) void seekSourceTime(next);
  }, [media?.id, media?.fps, review.loop.start, review.loop.end, transport.ready, getCurrentTime, getPlaybackRange, seekSourceTime]);
  const markerClock = getCurrentTime();
  const ready = (media?.stillImage ? presentedImage === media.id : transport.ready) && !playbackCancelled;
  const pictureTime = nativeActive ? markerClock : videoTransport.presentedTime;
  const checkRegion = ready && !transport.buffering && videoCheck.showOverlay && pictureTime !== null
    ? checkRegionAt(videoCheck.regions, pictureTime)
    : null;

  return {
    videoRef,
    mediaPlaneRef,
    transport,
    buffered:transport.buffered??browserBuffered,
    nativeAvailable,
    nativeActive,
    imageBackend: nativeCapabilities === null ? "pending" as const : nativeAvailable ? "native" as const : "browser" as const,
    presentImage,
    retryImage: () => {
      const {media, review} = current.current;
      if (media?.stillImage) void load(async () => ({media, review, position: 0}));
    },
    nativeState: nativeTransport.nativeState,
    nativeRequestId: nativeTransport.requestId,
    sequenceFrame: media?.sequence ? sequenceTransport.frame : null,
    ready,
    buffering: transport.buffering,
    ended: transport.ended && !playbackRange.restricted,
    playbackRange,
    canNavigateTo,
    annotationJumpTime,
    pause,
    play,
    playbackUrl,
    direction,
    setDirection,
    toggleReverse,
    getCurrentTime,
    media,
    review,
    time,
    playing,
    speed,
    setSpeed,
    volume,
    setVolume,
    muted,
    setMuted,
    busy,
    pendingLoad: loadScope.current,
    getPendingLoad: () => loadScope.current,
    cancelLoad: () => loadScope.cancel(),
    getSnapshot: () => {
      const pending = restorePosition.current;
      const draft = scrub.current;
      const position = draft && draft.mediaId === current.current.media?.id ? draft.commit ? draft.target : draft.time
        : pending && pending.mediaId === current.current.media?.id ? pending.time : getCurrentTime();
      return { ...current.current, time: position };
    },
    setBusy,
    progress,
    error,
    setError,
    notice,
    setNotice,
    notificationRevision,
    saveState,
    playbackError,
    playbackCancelled,
    load,
    unload,
    seek,
    beginScrub,
    previewScrub,
    finishScrub,
    cancelScrub,
    seekSeconds,
    jumpMarker,
    jumpCheckMarker,
    videoCheck,
    checkRegion,
    hasPreviousMarker:
      media !== null &&
      adjacentTimedItem(markerItems, markerClock, -1) !== null,
    hasNextMarker:
      media !== null && adjacentTimedItem(markerItems, markerClock, 1) !== null,
    togglePlay,
    step,
    stepFrames:frameSteps.stepFrames,
    loopPoint,
    toggleLoop,
    loopMode: resolveLoopMode(review.loop),
    setLoopMode,
    clearLoopPoint,
    clearLoop,
    addMarker,
    addMarkerAt,
    addTextAnnotationAt,
    jumpAnnotation,
    hasPreviousAnnotation: adjacentAnnotation(review.annotations ?? [], markerClock, -1, playbackRange) !== null,
    hasNextAnnotation: adjacentAnnotation(review.annotations ?? [], markerClock, 1, playbackRange) !== null,
    setIORange,
    clearIORange,
    toggleIORange,
    canRestoreIORange: Boolean(media && ioRestore.current.canRestore(media.id, selectedIORange(review.loop, media.duration, media.fps), media.duration)),
    goBoundary,
    editMarker,
    deleteMarker,
    moveMarker,
    loopMarker,
    updateReview,
    updateAnnotations,
    undoReview,
    redoReview,
    beginReviewEdit,
    endReviewEdit,
    canUndoReview: media !== null && reviewHistory.canUndo(media.path),
    canRedoReview: media !== null && reviewHistory.canRedo(media.path),
    flushReview,
    flushSession,
    flushPosition,
    revertSeek,
    canRevertSeek: Boolean(
      media &&
        histories.current.get(media.path)?.anchor !== null &&
        histories.current.has(media.path),
    ),
    convert,
    quality: media?.quality ?? 0,
    setQuality,
    setSequenceFps,
    report,
  };
}

export type Player = ReturnType<typeof usePlayer>;
