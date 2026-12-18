import { useCallback, useRef } from "react";
import { normalizeReview, validLoop } from "../domain/review";
import type { NormalizedCrop } from "../domain/geometry";
import { desktop } from "../infrastructure/desktop";
import { captureReference, type Point } from "../infrastructure/workspace";
import type { Player } from "./usePlayer";
import { activeAnnotations } from "../domain/annotations";
import type { ExportRequest, ImageExportOptions } from "../shared/contracts";
import { screenshotName } from "../domain/screenshotNaming";
import { useLoadScope } from "./useLoadScope";
import type { LoadOperation } from "./loadOperation";

/** Coordinates native exports and imports without putting file workflows in the UI. */
export function useReviewIO(
  player: Player,
  crop: NormalizedCrop | null,
  annotationsEnabled = false,
) {
  const latest = useRef(player);
  const importSerial = useRef(0);
  const exports = useLoadScope("export");
  const nativeExports = useRef(new Set<Promise<unknown>>());
  const closing = useRef(false);
  latest.current = player;
  const requestFor = (kind: ExportRequest["kind"], time = latest.current.time): ExportRequest => {
    const p = latest.current;
    return {
      mediaId: p.media!.id,
      kind,
      time: Math.min(time, Math.max(0, p.media!.duration - 0.001)),
      start: p.review.loop.start,
      end: p.review.loop.end,
      crop,
      annotations: annotationsEnabled
        ? activeAnnotations(
            p.review.annotations ?? [],
            time,
            p.media!.duration,
          )
        : [],
    };
  };

  const waitForExport = <T,>(operation: LoadOperation, command: Promise<T>) => {
    nativeExports.current.add(command);
    void command.then(() => nativeExports.current.delete(command), () => nativeExports.current.delete(command));
    return operation.wait(command);
  };
  const runExport = async (
    label: string,
    request: ExportRequest,
    work: (request: ExportRequest, operation: LoadOperation) => Promise<string | null>,
  ) => {
    const p = latest.current;
    const operation = exports.begin(label);
    operation.mediaId = request.mediaId;
    p.setBusy(label); p.setError(null);
    let success = false;
    try {
      const message = await operation.wait(work({ ...request, operationId: operation.operationId }, operation));
      operation.check();
      if (message) { p.setNotice(message); success = true; }
    } catch (reason) {
      if (!operation.signal.aborted && exports.current === operation) p.report(reason);
    } finally {
      if (exports.current === operation) p.setBusy(current => current === operation.label ? null : current);
      operation.complete(success);
    }
  };
  const cancelExport = useCallback(() => {
    const operation = exports.current;
    if (!exports.cancel()) return false;
    latest.current.setBusy(current => current === operation?.label ? null : current);
    latest.current.setNotice("Export cancelled.");
    return true;
  }, [exports]);
  const beforeClose = useCallback(async () => {
    closing.current = true;
    cancelExport();
    // UI cancellation settles immediately; window close waits for native temp cleanup.
    await Promise.allSettled([...nativeExports.current]);
  }, [cancelExport]);
  const cancelClose = useCallback(() => { closing.current = false; }, []);
  const captureScreenshot = async (direct: boolean) => {
    const p = latest.current;
    if (closing.current || !p.media || p.busy || exports.current) return;
    if (p.media.sequence && !p.ready) { p.setNotice("Wait for a sequence frame to be displayed."); return; }
    const request = requestFor("png"), captured = new Date();
    return runExport("Saving screenshot...", request, async (request, operation) => {
      const preferences = await waitForExport(operation, desktop.getScreenshotPreferences());
      operation.check();
      if (direct && !preferences.folder) throw new Error("Choose a screenshot folder in Settings before saving directly.");
      const context = await waitForExport(operation, desktop.screenshotContext(request, preferences.tokens.includes("sourceFrame")));
      operation.check();
      const result = await waitForExport(operation, desktop.saveScreenshot(request, screenshotName(preferences, context, captured), direct));
      return result ? `Saved: ${result}` : null;
    });
  };
  const exportMedia = async (kind: "png" | "gif" | "mp4") => {
    if (kind === "png") return captureScreenshot(false);
    const p = latest.current;
    if (closing.current || !p.media || p.busy || exports.current) return;
    if (p.media.sequence && !p.ready) { p.setNotice("Wait for a sequence frame to be displayed."); return; }
    if (!validLoop(p.review.loop, p.media.duration)) {
      p.setNotice("Set In and Out to choose an export range.");
      return;
    }
    if (kind === "gif" && p.review.loop.end! - p.review.loop.start! > 30) {
      p.setNotice("GIF exports are limited to 30 seconds.");
      return;
    }
    return runExport(`${kind.toUpperCase()} export in progress...`, requestFor(kind), async (request, operation) => {
      const result = await waitForExport(operation, desktop.exportMedia(request));
      return result ? `Saved: ${result}` : null;
    });
  };

  // Freeze time, source, crop and annotations on pointer-down, even during playback.
  const prepareReference = (kind: "png" | "gif") => {
    const p = latest.current;
    if (closing.current || !p.media || p.busy || exports.current || (p.media.sequence && !p.ready)) return;
    const request = requestFor(kind, p.getSnapshot().time);
    return (point?: Point) => {
      const current = latest.current;
      if (closing.current || current.media?.id !== request.mediaId || current.busy || exports.current) return;
      return runExport(kind === "gif" ? "Making Canvas GIF…" : "Capturing frame…", request, async (value, operation) => {
        const path = await waitForExport(operation, captureReference(value, point));
        return "Saved: " + path;
      });
    };
  };

  const copyFrame = async () => {
    const p = latest.current;
    if (closing.current || !p.media || p.busy || exports.current) return;
    if (p.media.sequence && !p.ready) { p.setNotice("Wait for a sequence frame to be displayed."); return; }
    const still = p.media.stillImage;
    return runExport(still ? "Copying image..." : "Copying frame image...", requestFor("png"), async (request, operation) => {
      await waitForExport(operation, desktop.copyFrame(request));
      return still ? "Image copied." : "Frame image copied.";
    });
  };

  const saveImage = async (options: ImageExportOptions) => {
    const p = latest.current;
    if (closing.current || !p.media?.stillImage || p.busy || exports.current) return;
    return runExport("Saving image...", requestFor("png"), async (request, operation) => {
      const saved = await waitForExport(operation, desktop.saveImage(request.mediaId, options, operation.operationId));
      return saved ? `Saved: ${saved}` : null;
    });
  };

  const exportReview = async () => {
    const p = latest.current;
    if (!p.media || p.busy) return;
    try {
      if (await desktop.exportReview(p.media.id, p.review))
        p.setNotice("Review notes exported.");
    } catch (reason) {
      p.report(reason);
    }
  };

  const importReview = async (path?: string) => {
    const p = latest.current;
    const media = p.getSnapshot().media;
    if (!media || (!path && p.busy)) return;
    const serial = ++importSerial.current;
    const target = `A · ${media.name}`;
    p.setBusy(`Loading review for ${target}...`);
    p.setNotice(`Review JSON replaces notes, annotations and In/Out on ${target}. Undo restores the previous review.`);
    try {
      const pending = p.getPendingLoad();
      if (pending?.phase === "decode" && pending.mediaId === media.id && !await pending.done) return;
      if (p.getSnapshot().media?.id !== media.id || serial !== importSerial.current) return;
      const result = await desktop.importReview(media.id, path);
      if (result && p.getSnapshot().media?.id === media.id && serial === importSerial.current) {
        const imported = normalizeReview(result, media.duration, media.fps);
        const playbackLoop = p.getSnapshot().review.loop;
        // Repetition is a playback preference; history restores authored notes and IO.
        p.updateReview({ ...imported, loop: { ...playbackLoop,
          start: imported.loop.start, end: imported.loop.end,
          ...(!validLoop(imported.loop, media.duration) ? { mode: "all" as const } : {}),
        } });
        p.setNotice(`Review applied to ${target}.`);
      }
    } catch (reason) {
      if (p.getSnapshot().media?.id === media.id && serial === importSerial.current)
        p.report(new Error(`Could not import review for ${target}.\n${reason instanceof Error ? reason.message : String(reason)}`));
    } finally {
      if (serial === importSerial.current) p.setBusy(null);
    }
  };
  return { exportPending: exports.current, getPendingExport: () => exports.current, cancelExport, beforeClose, cancelClose, exportMedia, saveImage, saveScreenshot: () => captureScreenshot(true), exportReview, importReview, copyFrame, prepareReference };
}
