import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SetStateAction } from "react";
import type { MediaInfo, SourceView } from "../shared/contracts";
import { desktop } from "../infrastructure/desktop";
import { defaultSourceView, equalSourceView, normalizeSourceView } from "../domain/sourceView";

interface Entry {
  id: string; key: string | null; view: SourceView; pending: Partial<SourceView>;
  revision: number; saved: number; ready: Promise<void>;
}
const nextValue = <T,>(value: SetStateAction<T>, current: T): T => typeof value === "function" ? (value as (current: T) => T)(current) : value;

/** Per-source view intent owns no decoder. Native fingerprint keys survive fresh sessions. */
export function useSourceView(media: MediaInfo | null, report: (reason: unknown) => void, cancelGesture?: () => unknown, maximum=16) {
  const entries = useRef(new Map<string, Entry>()), active = useRef<Entry | null>(null);
  const current = useRef({ media, report, cancelGesture, maximum }); current.current = { media, report, cancelGesture, maximum };
  const [rendered, render] = useState<{ id: string | null; value: SourceView }>({ id: null, value: defaultSourceView });
  const timer = useRef<number | null>(null), writes = useRef(Promise.resolve()), mounted = useRef(true);
  const show = useCallback((entry: Entry) => {
    if (mounted.current && active.current === entry && current.current.media?.id === entry.id) render({ id: entry.id, value: entry.view });
  }, []);
  const save = useCallback((entry: Entry) => {
    const task = writes.current.catch(() => {}).then(async () => {
      await entry.ready;
      while (entry.saved < entry.revision) {
        const revision = entry.revision, view = entry.view;
        await desktop.saveSourceView(entry.key!, view);
        entry.saved = revision;
      }
    });
    writes.current = task;
    return task;
  }, []);
  const flush = useCallback(async () => {
    if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; }
    for (const entry of entries.current.values()) if (entry.saved < entry.revision) await save(entry);
    await writes.current;
  }, [save]);
  const beforeSourceChange = useCallback(async () => {
    current.current.cancelGesture?.();
    await flush();
  }, [flush]);
  useLayoutEffect(() => {
    const previous = active.current;
    if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; }
    if (previous && previous.saved < previous.revision) void save(previous).catch(current.current.report);
    if (!media) { active.current = null; render({ id: null, value: defaultSourceView }); return; }
    let entry = entries.current.get(media.id);
    if (!entry) {
      entry = { id: media.id, key: null, view: defaultSourceView, pending: {}, revision: 0, saved: 0, ready: Promise.resolve() };
      const selected = entry;
      selected.ready = desktop.getSourceView(media.id).then(snapshot => {
        if (!snapshot?.key) throw new Error("Could not restore the video's view settings.");
        selected.key = snapshot.key;
        selected.view = normalizeSourceView({ ...snapshot.view, ...selected.pending },current.current.maximum);
        selected.pending = {};
        show(selected);
      });
      void selected.ready.catch(current.current.report);
      entries.current.set(media.id, selected);
    }
    active.current = entry; show(entry);
    // Eviction keeps only tiny values and waits until their durable save has settled.
    for (const [id, cached] of entries.current) {
      if (entries.current.size <= 128) break;
      if (cached !== entry && cached.saved === cached.revision) entries.current.delete(id);
    }
  }, [media?.id, save, show]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; void flush().catch(current.current.report); };
  }, [flush]);
  const update = useCallback((patch: Partial<SourceView>) => {
    const entry = active.current;
    if (!entry || entry.id !== media?.id || current.current.media?.id !== entry.id) return;
    const next = normalizeSourceView({ ...entry.view, ...patch },current.current.maximum);
    if (equalSourceView(next, entry.view)) return;
    entry.view = next; entry.revision++;
    if (!entry.key) entry.pending = { ...entry.pending, ...patch };
    show(entry);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { timer.current = null; void save(entry).catch(current.current.report); }, 350);
  }, [media?.id, save, show]);
  useEffect(()=>{const entry=active.current;if(entry&&entry.view.zoom>maximum)update({zoom:maximum});},[maximum,update]);
  const setZoom = useCallback((value: SetStateAction<number>) => {
    const entry = active.current; if (entry) update({ zoom: nextValue(value, entry.view.zoom) });
  }, [update]);
  const setFocus = useCallback((value: SetStateAction<SourceView["focus"]>) => {
    const entry = active.current; if (entry) update({ focus: nextValue(value, entry.view.focus) });
  }, [update]);
  const setFlipX = useCallback((value: SetStateAction<boolean>) => {
    const entry = active.current; if (entry) update({ flipX: nextValue(value, entry.view.flipX) });
  }, [update]);
  const value = rendered.id === (media?.id ?? null) ? rendered.value : entries.current.get(media?.id ?? "")?.view ?? defaultSourceView;
  return { value, zoom: value.zoom, focus: value.focus, flipX: value.flipX, setZoom, setFocus, setFlipX, update, flush, beforeSourceChange };
}
