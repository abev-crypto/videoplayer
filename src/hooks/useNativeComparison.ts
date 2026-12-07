import { useCallback, useEffect, useRef, useState } from "react";
import { comparisonTarget } from "../domain/comparison";
import { nativePlayback } from "../infrastructure/nativePlayback";
import type { NativePlaybackState,NativeSlot } from "../shared/nativePlayback";
import type { MediaInfo } from "../shared/contracts";
import { NativeComparisonFollower } from "./nativeComparison";
import type { NativeComparisonClock } from "./nativeComparison";
import { isLoadCancelled } from "./loadOperation";
import type { LoadScope } from "./loadOperation";

export function useNativeComparison(enabled: boolean, media: MediaInfo | null, version: number, initialTime: number, loadScope: LoadScope,slot:NativeSlot="secondary") {
  const follower = useRef<NativeComparisonFollower | null>(null);
  const latest = useRef({ enabled, media, initialTime }); latest.current = { enabled, media, initialTime };
  const serial = useRef(Date.now() * 1000);
  const [state, setState] = useState<NativePlaybackState | null>(null);
  const [requestId, setRequestId] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [retryVersion, setRetryVersion] = useState(0);
  const clock = useRef<NativeComparisonClock | null>(null);
  const selectedId = enabled && media && !media.sequence ? media.id : undefined;
  useEffect(() => {
    if (!selectedId) { setState(null); setRequestId(0); setError(null); return; }
    let stopped = false;
    const fail = (reason: unknown) => { if (!stopped && !isLoadCancelled(reason)) setError(reason instanceof Error ? reason.message : String(reason)); };
    const active = new NativeComparisonFollower(nativePlayback, next => {
      if (!stopped) { setState(next); if (next.error) setError(next.error); }
    }, fail, () => ++serial.current,slot);
    follower.current = active; setState(null); setError(null);
    if (clock.current) active.update(clock.current);
    const target = comparisonTarget(latest.current.initialTime, 0, latest.current.media?.duration ?? NaN).time;
    const pending = loadScope.current;
    const operation = pending?.phase === "decode" && pending.mediaId === selectedId ? pending : loadScope.begin("Loading comparison");
    operation.phase = "decode"; operation.mediaId = selectedId;
    const detach = operation.onCancel(() => { void active.dispose().catch(() => {}); if (!stopped) setError("Loading cancelled. Retry comparison playback."); });
    void operation.wait(active.load(selectedId, target, operation.operationId)).then(() => operation.complete()).catch(reason => { operation.complete(false); fail(reason); }).finally(detach);
    setRequestId(active.requestId);
    return () => { stopped = true; detach(); if (loadScope.current === operation) loadScope.cancel(); if (follower.current === active) follower.current = null; void active.dispose().catch(() => {}); };
  }, [selectedId, version, retryVersion,slot]);
  const update = useCallback((next: NativeComparisonClock) => { clock.current = next; follower.current?.update(next); }, []);
  const pause = useCallback(() => follower.current?.pause(), []);
  return { state, requestId, error, update, pause, retry: useCallback(() => setRetryVersion(value => value + 1), []), loading: Boolean(selectedId && !state?.ready && !error) };
}
