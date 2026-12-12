import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { checkKinds, checkMarker, type CheckKind, type PartialDropout } from "../domain/videoCheck";
import { desktop } from "../infrastructure/desktop";
import type { MediaInfo, VideoCheckReport } from "../shared/contracts";
import { LoadOperation } from "./loadOperation";

export function useVideoCheck(media: MediaInfo | null, notice: (text: string) => void, reportError: (reason: unknown) => void) {
  const mediaId = media?.id;
  const available = Boolean(media && !media.stillImage && !media.sequence && !/^https?:\/\//i.test(media.path));
  const active = useRef<{ mediaId: string; operation: LoadOperation } | null>(null);
  const [scan, setScan] = useState<{ mediaId: string; progress: number | null } | null>(null);
  const [reports, setReports] = useState(new Map<string, VideoCheckReport>());
  const [filters, setFilters] = useState<ReadonlySet<CheckKind>>(() => new Set(checkKinds));
  const [showOverlay, setShowOverlay] = useState(true);

  const stop = useCallback(() => {
    const running = active.current;
    if (!running) return false;
    active.current = null;
    running.operation.cancel();
    setScan(null);
    return true;
  }, []);

  useEffect(() => () => {
    if (active.current?.mediaId === mediaId) stop();
  }, [mediaId, stop]);

  useEffect(() => desktop.onProgress(value => {
    if (value.mediaId !== active.current?.operation.operationId) return;
    setScan(previous => previous && { ...previous, progress: Math.max(previous.progress ?? 0, value.progress) });
  }), []);

  const run = useCallback(() => {
    if (!mediaId || !available) return;
    if (active.current?.mediaId === mediaId && stop()) {
      notice("Video check cancelled.");
      return;
    }
    stop();

    const operation = new LoadOperation("video-check", "Check video", desktop.cancelOperation);
    active.current = { mediaId, operation };
    setScan({ mediaId, progress: null });
    void operation.wait(desktop.checkVideo(mediaId, operation.operationId)).then(result => {
      if (active.current?.operation !== operation) return;
      active.current = null;
      operation.complete();
      setScan(null);
      setReports(previous => new Map(previous).set(mediaId, result));
      const total = result.findings.length + result.omitted;
      notice(total === 0 ? `No candidates found in ${result.framesScanned.toLocaleString()} checked frames.`
        : result.omitted > 0 ? `Video check found ${total.toLocaleString()} candidates. Showing ${result.findings.length.toLocaleString()} markers.`
        : `Video check found ${total.toLocaleString()} ${total === 1 ? "candidate" : "candidates"}.`);
    }, reason => {
      if (active.current?.operation !== operation) return;
      active.current = null;
      operation.complete(false);
      setScan(null);
      reportError(reason);
    });
  }, [mediaId, available, stop, notice, reportError]);

  const forgetReport = useCallback((id: string) => {
    setReports(previous => {
      if (!previous.has(id)) return previous;
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
  }, []);

  const toggleFilter = (kind: CheckKind) => setFilters(previous => {
    const next = new Set(previous);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    return next;
  });
  const result = mediaId ? reports.get(mediaId) : undefined;
  const markers = useMemo(() => (result?.findings ?? []).filter(finding => filters.has(finding.kind)).map(checkMarker), [result, filters]);
  const regions = useMemo(() => (result?.findings ?? []).filter((finding): finding is PartialDropout => finding.kind === "partialDropout"), [result]);
  return { available, scan: scan?.mediaId === mediaId ? scan : null, markers, regions, filters, toggleFilter, showOverlay, setShowOverlay, run, forgetReport };
}
