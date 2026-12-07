import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { desktop, onOpenMedia } from "../infrastructure/desktop";

export type FileOpenTarget = "primary" | "comparison" | "secondary" | "tertiary" | "quaternary";
export interface FileOpenOptions { insertionIndex?: number; reviewPath?: string; reviewTargetId?: string; replaceActive?:boolean }

/** OS launches may arrive while probing/converting; drain them only when transport is free. */
export function useFileOpenQueue(
  busy: boolean,
  openPath: (path: string, target: FileOpenTarget, options?: FileOpenOptions) => Promise<unknown>,
  report: (reason: unknown) => void,
) {
  const [paths, setPaths] = useState<Array<{ id: number; path: string; target: FileOpenTarget; options?: FileOpenOptions; insertion?: { index: number } }>>([]);
  const running = useRef(new Map<FileOpenTarget, number>());
  const serial = useRef(0);
  const cancel = useCallback((target: FileOpenTarget) => {
    running.current.delete(target);
    setPaths(previous => previous.filter(item => item.target !== target));
  }, []);
  const enqueue = useCallback(
    (incoming: string[], target: FileOpenTarget = "primary", options?: FileOpenOptions) =>
      setPaths(previous => {
        const next = [...previous];
        const insertion = options?.insertionIndex === undefined ? undefined : { index: options.insertionIndex };
        incoming.filter(Boolean).forEach(path => { if (!next.some(item => item.path === path && item.target === target)) next.push({ id: ++serial.current, path, target, options, insertion }); });
        return next.length === previous.length ? previous : next;
      }),
    [],
  );
  useEffect(() => {
    let stopped = false;
    let unlisten: (() => void) | undefined;
    const drain = async () => {
      try {
        const pending = await desktop.takePendingFiles();
        if (!stopped) enqueue(pending);
      } catch (reason) {
        if (!stopped) report(reason);
      }
    };
    void onOpenMedia(drain)
      .then((cleanup) => {
        if (stopped) cleanup();
        else {
          unlisten = cleanup;
          void drain();
        }
      })
      .catch(report);
    return () => {
      stopped = true;
      unlisten?.();
    };
  }, [enqueue, report]);
  useEffect(() => {
    if (busy) return;
    for (const target of ["primary", "comparison", "secondary", "tertiary", "quaternary"] as const) {
    const entry = paths.find(item => item.target === target);
    if (running.current.has(target) || !entry) continue;
    running.current.set(target, entry.id);
    void openPath(entry.path, target, entry.insertion ? { ...entry.options, insertionIndex: entry.insertion.index } : entry.options)
      .then(opened => { if (opened !== false && entry.insertion && running.current.get(target) === entry.id) entry.insertion.index++; })
      .catch(report)
      .finally(() => {
        if (running.current.get(target) === entry.id) running.current.delete(target);
        setPaths((previous) => previous.filter(item => item.id !== entry.id));
      });
    }
  }, [busy, paths, openPath, report]);
  return useMemo(() => Object.assign(enqueue, { cancel }), [enqueue, cancel]);
}
