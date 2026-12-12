import {duplicateVideoMessage} from '../domain/mediaDrop';
import { useCallback, useEffect, useRef, useState } from "react";
import { desktop } from "../infrastructure/desktop";
import type { MediaInfo, SequenceInspection } from "../shared/contracts";
import type { SequenceChoice } from "./useSequencePicker";
import { nativeVideoEligible } from "../domain/playbackBackend";
import { useLoadScope } from "./useLoadScope";
import { isLoadCancelled } from "./loadOperation";
import type { LoadOperation } from "./loadOperation";

export type ComparisonSequencePicker = (inspection: SequenceInspection, options?: { fpsEditable?: boolean; signal?: AbortSignal }) => Promise<SequenceChoice | null>;
const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

/** Loading/recovery affects B alone; obsolete native results never replace a newer source. */
export function useComparisonSource(pause: () => void, requestSequence?: ComparisonSequencePicker, nativeRequested = false,validate?:(media:MediaInfo)=>void, awaitPresentation=true, notifyDuplicate?:(reason:unknown)=>void) {
  const [failedUrl,setFailedUrl]=useState<string|null>(null);
  const [source, setSource] = useState<MediaInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const loadScope = useLoadScope("comparison");
  const sourceRef = useRef(source);
  const loadingRef = useRef(false);
  const revision = useRef(0);
  const conversion = useRef<{ token: number; id: string } | null>(null);
  const tried = useRef(new Set<string>());
  const retryAction = useRef<(() => Promise<unknown>) | null>(null);
  sourceRef.current = source;

  const busy = useCallback((value: boolean) => { loadingRef.current = value; setLoading(value); }, []);
  const cancel = useCallback(() => {
    const cancelled = loadScope.cancel();
    revision.current++;
    conversion.current = null;
    busy(false); setProgress(null); pause();
    return cancelled;
  }, [busy, pause, loadScope]);
  const replace = useCallback((media: MediaInfo | null, releasePrevious=true) => {
    const previous = sourceRef.current;
    sourceRef.current = media;
    setSource(media);
    setVersion(value => value + 1);
    if (releasePrevious && previous && previous.id !== media?.id) void desktop.releaseMedia(previous.id).catch(() => {});
  }, []);
  const clear = useCallback(() => { cancel(); replace(null); setError(null); retryAction.current = null; }, [cancel, replace]);

  const load = useCallback(async (loader: (operation: LoadOperation) => Promise<MediaInfo | null>): Promise<boolean> => {
    const operation = loadScope.begin("Loading comparison");
    setFailedUrl(null);
    const token = ++revision.current;
    conversion.current = null; busy(true); setProgress(null); setError(null);
    retryAction.current = () => load(loader);
    try {
      const media = await operation.wait(loader(operation).then(result => { if (result) operation.trackMedia(result.id, desktop.releaseMedia); return result; }));
      if (token !== revision.current) {
        return false;
      }
      if (!media) return false;
      validate?.(media);
      pause(); operation.keepMedia(media.id); operation.phase = "decode"; operation.mediaId = media.id;
      // Keep the prior opaque handle until the replacement is presented. A
      // cancellation restores it synchronously before a newer load can start.
      const previous=sourceRef.current;let owned=Boolean(previous&&previous.id!==media.id);
      const release=()=>{if(owned&&previous){owned=false;void desktop.releaseMedia(previous.id).catch(()=>{});}};
      const rollback=()=>{if(owned&&previous&&sourceRef.current?.id===media.id){owned=false;setError(null);replace(previous);}else release();};
      replace(media,false);retryAction.current=null;
      const detach=operation.onCancel(rollback);
      try {
        if (!awaitPresentation) operation.complete();
        const ready=await operation.done;
        if(ready)release();else rollback();
        return ready;
      } finally {detach();release();}
    } catch (reason) {
      operation.complete(false);
      if (token === revision.current && message(reason) === duplicateVideoMessage && notifyDuplicate) { retryAction.current = null; notifyDuplicate(reason); }
      else if (token === revision.current && !isLoadCancelled(reason)) setError(`Could not open comparison media.\n${message(reason)}`);
      return false;
    } finally { operation.complete(false); if (token === revision.current) busy(false); }
  }, [busy, pause, loadScope, nativeRequested, replace,validate,awaitPresentation,notifyDuplicate]);

  // Tab selection borrows metadata only long enough to acquire an independent
  // opaque handle; closing the original tab cannot revoke comparison access.
  const choose = useCallback((media: MediaInfo) => load(() => desktop.retainMedia(media.id)), [load]);

  const open = useCallback(() => load(async operation => (await desktop.openMedia(operation.operationId, true))?.media ?? null), [load]);
  const openPath = useCallback((path: string,useBrowserSession=false) => {setFailedUrl(null);return load(async operation => {
    const inspection = await operation.wait(desktop.inspectSequence(path, operation.operationId));
    if (!inspection) {try{return (await desktop.openPath(path, operation.operationId,useBrowserSession)).media;}catch(reason){operation.check();if(/^https?:\/\//i.test(path))setFailedUrl(path);throw reason;}}
    if (inspection.suggestedGroupId) return (await desktop.openSequence(inspection.id, inspection.suggestedGroupId, undefined, operation.operationId)).media;
    const choice = requestSequence ? await requestSequence(inspection, { fpsEditable: false, signal: operation.signal }) : inspection.groups.length === 1 ? { groupId: inspection.groups[0].id, fps: inspection.groups[0].fps ?? 24 } : null;
    if (!choice) return null;
    // Comparison uses the saved group timebase; it must not retime A's review.
    operation.check();
    return (await desktop.openSequence(inspection.id, choice.groupId, undefined, operation.operationId)).media;
  });}, [load, requestSequence]);

  const convert = useCallback(async (): Promise<void> => {
    const selected = sourceRef.current;
    if (!selected || selected.sequence || loadingRef.current) return;
    if (nativeRequested && nativeVideoEligible(selected)) return;
    const token = ++revision.current;
    const operation = loadScope.begin("Preparing comparison playback");
    pause(); busy(true); setError(null); setProgress(0);
    conversion.current = { token, id: selected.id };
    retryAction.current = () => convert();
    try {
      const result = await operation.wait(desktop.preparePlayback(selected.id, operation.operationId));
      if (token !== revision.current || sourceRef.current?.id !== selected.id) return;
      sourceRef.current = result; setSource(result); setVersion(value => value + 1); retryAction.current = null;
    } catch (reason) {
      if (token === revision.current && !isLoadCancelled(reason)) setError(`Could not prepare comparison playback.\n${message(reason)}`);
    } finally {
      if (token === revision.current) { conversion.current = null; busy(false); setProgress(null); }
      operation.complete();
    }
  }, [busy, pause, nativeRequested]);

  const decodeError = useCallback((code: number) => {
    const selected = sourceRef.current;
    const pending=loadScope.current;
    const decoding=pending?.phase==='decode'&&pending.mediaId===selected?.id;
    if (!selected || selected.sequence || loadingRef.current&&!decoding) return;
    if (nativeRequested && nativeVideoEligible(selected)) return;
    const key = `${selected.id}|${selected.playbackPath}`;
    if (tried.current.has(key) && retryAction.current) return;
    if (!selected.converted && /\.mov$/i.test(selected.name) && [3, 4].includes(code) && !tried.current.has(key)) {
      tried.current.add(key);
      if(decoding){pending.complete(false);void pending.done.then(()=>{if(sourceRef.current?.id===selected.id)void convert();});}
      else void convert();
      return;
    }
    pause();loadScope.current?.complete(false);
    setError("Could not decode the comparison video. Retry compatible playback or choose another source.");
    retryAction.current = () => convert();
  }, [convert, pause, nativeRequested]);
  const retry = useCallback(async () => { await retryAction.current?.(); }, []);
  const report = useCallback((reason: unknown) => {setError(message(reason));loadScope.current?.complete(false);}, []);
  useEffect(() => {
    // A tab/backend change can remove the native decoder while B is opening.
    // Browser/sequence loading has no native presented-frame waiter to finish.
    const operation = loadScope.current;
    if (!awaitPresentation && operation?.phase === "decode" && operation.mediaId === source?.id) operation.complete();
  }, [awaitPresentation, source?.id, loadScope]);
  useEffect(() => desktop.onProgress(value => {
    if(value.mediaId===loadScope.current?.operationId){setProgress(value.progress);return;}
    const active = conversion.current;
    if (active?.token === revision.current && active.id === value.mediaId) setProgress(value.progress);
  }), []);
  useEffect(() => () => {
    revision.current++; conversion.current = null;
    const selected = sourceRef.current; sourceRef.current = null;
    if (selected) void desktop.releaseMedia(selected.id).catch(() => {});
  }, []);
  return { failedUrl,retryWithBrowser:()=>failedUrl?openPath(failedUrl,true):Promise.resolve(false),source, sourceRef, version, loading, loadingRef, progress, error, choose, clear, open, openPath, convert, retry, cancel, decodeError, report, loadScope };
}
