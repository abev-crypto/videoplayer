import {usePerformanceSettings} from './usePerformanceSettings';
import { useEffect, useRef, useState } from "react";
import { desktop } from "../infrastructure/desktop";
import { LoadOperation, isLoadCancelled } from "./loadOperation";
import {useThumbnailPalette} from './ThumbnailPaletteProvider';

interface Preview { id: string; time: number; src: string; image: HTMLImageElement; bytes: number }
interface Target { id: string; time: number; key: string }
const keyFor = (id: string, time: number) => `${id}\0${time}`;
const MAX_IMAGES = 64;

/** A foreground decode finishes while only its latest replacement is retained. */
export function useThumbnail(id: string | undefined, time: number | null, duration = Infinity,retainedIds?:readonly string[]) {
  const performance=usePerformanceSettings();
  const MAX_BYTES=(performance.ready?performance.allocation.thumbnailMiB:4)*1024*1024;
  const palettes=useThumbnailPalette(),observations=useRef(palettes);observations.current=palettes;
  const bucket = time === null ? null : Math.floor(time * 2) / 2;
  const target: Target | null = id && bucket !== null ? { id, time: bucket, key: keyFor(id, bucket) } : null;
  const desired = useRef(target); desired.current = target;
  const limit = useRef(duration); limit.current = duration;
  const cache = useRef(new Map<string, Preview>()), shown = useRef<Preview | null>(null);
  const active = useRef<{ target: Target; operation: LoadOperation; speculative: boolean } | null>(null);
  const failure = useRef<{ key: string; message: string } | null>(null);
  const timer = useRef<number | null>(null), direction = useRef(1), previous = useRef<Target | null>(null);
  const pump = useRef<() => void>(() => {}), [, refresh] = useState(0), [attempt, setAttempt] = useState(0);
  const retainedKey=retainedIds?.join('\0');
  useEffect(()=>{
    const live=retainedKey===undefined?null:new Set(retainedKey.split('\0'));
    for(const [key,value]of cache.current){if(!id||(value.id!==id&&live&&!live.has(value.id))){cache.current.delete(key);value.image.src='';if(shown.current===value)shown.current=null;}}
    if(shown.current&&(!id||(shown.current.id!==id&&!cache.current.has(keyFor(shown.current.id,shown.current.time))))){shown.current.image.src='';shown.current=null;}
    let bytes=[...cache.current.values()].reduce((sum,value)=>sum+value.bytes,0);
    for(const [key,value]of cache.current){if(bytes<=MAX_BYTES)break;cache.current.delete(key);bytes-=value.bytes;if(value!==shown.current)value.image.src='';}
  },[id,retainedKey,MAX_BYTES]);
  const changed = () => refresh(value => value + 1);
  const cancelPrefetch = () => { if (timer.current !== null) clearTimeout(timer.current); timer.current = null; };
  const remember = (key: string, value: Preview) => {
    // Large original sequence images are displayed once, without retaining a decoded copy.
    if (value.bytes > MAX_BYTES) return;
    cache.current.delete(key); cache.current.set(key, value);
    let bytes = [...cache.current.values()].reduce((sum, image) => sum + image.bytes, 0);
    while (cache.current.size > MAX_IMAGES || bytes > MAX_BYTES) {
      const oldest = cache.current.entries().next().value!;
      cache.current.delete(oldest[0]); bytes -= oldest[1].bytes;
      if (oldest[1] !== shown.current) oldest[1].image.src = "";
    }
  };
  const start = (request: Target, speculative: boolean) => {
    const operation = new LoadOperation("thumbnail", "Timeline preview", desktop.cancelOperation);
    const job = { target: request, operation, speculative }; active.current = job;
    void operation.wait(desktop.thumbnail(request.id, request.time, operation.operationId)).then(async src => {
      const image = new Image(); image.crossOrigin='anonymous'; operation.onCancel(() => { image.src = ""; }); image.src = src;
      await operation.wait(image.decode());
      observations.current?.capture(request.id,image);
      const preview: Preview = { id: request.id, time: request.time, src, image, bytes: Math.max(1, image.naturalWidth * image.naturalHeight * 4) };
      remember(request.key, preview);
      const latest = desired.current;
      if (!job.speculative && latest?.id === request.id && (!cache.current.has(latest.key) || latest.key === request.key)) shown.current = preview;
      changed();
    }).catch(reason => {
      if (!isLoadCancelled(reason) && !operation.signal.aborted && !job.speculative && desired.current?.key === request.key) {
        failure.current = { key: request.key, message: String(reason) }; changed();
      }
    }).finally(() => {
      operation.complete();
      if (active.current !== job) return;
      active.current = null;
      const latest = desired.current;
      if (latest && !cache.current.has(latest.key) && failure.current?.key !== latest.key && shown.current?.time !== latest.time) pump.current();
      else if (latest && !job.speculative && cache.current.has(latest.key)) {
        cancelPrefetch(); timer.current = window.setTimeout(() => {
          timer.current = null; const current = desired.current;
          if (!current || active.current || current.key !== latest.key) return;
          const time = current.time + direction.current * .5, key = keyFor(current.id, time);
          if (time >= 0 && time < limit.current && !cache.current.has(key)) start({ id: current.id, time, key }, true);
        }, 100);
      }
    });
  };
  pump.current = () => {
    const current = desired.current;
    if (!current || cache.current.has(current.key) || failure.current?.key === current.key) return;
    const job = active.current;
    if (job?.target.key === current.key) { job.speculative = false; return; }
    if (job && !job.speculative && job.target.id === current.id) return;
    if (job) { active.current = null; job.operation.cancel(); }
    start(current, false);
  };
  useEffect(() => {
    cancelPrefetch();
    const current = desired.current, old = previous.current; previous.current = current;
    if (old && current?.id === old.id && current.time !== old.time) direction.current = current.time > old.time ? 1 : -1;
    if (!current) { const job = active.current; active.current = null; job?.operation.cancel(); return; }
    const obsolete = active.current;
    if (obsolete && obsolete.target.id !== current.id) { active.current = null; obsolete.operation.cancel(); }
    const cached = cache.current.get(current.key);
    if (cached) { cache.current.delete(current.key); cache.current.set(current.key, cached); shown.current = cached; }
    pump.current();
    // No per-movement debounce or decode restart: continuous movement cannot starve previews.
  }, [id, bucket, attempt]);
  useEffect(() => () => {
    cancelPrefetch(); const job = active.current; active.current = null; job?.operation.cancel();
    for (const value of cache.current.values()) value.image.src = "";
    cache.current.clear();shown.current=null;failure.current=null;previous.current=null;
  }, []);
  const image = target ? cache.current.get(target.key) ?? (shown.current?.id === id ? shown.current : null) : null;
  const error = target && failure.current?.key === target.key ? failure.current.message : null;
  return {
    src: image?.src ?? null, time: image?.time ?? null,
    loading: Boolean(target && !cache.current.has(target.key) && !error && image?.time !== target.time), error,
    retry: () => { failure.current = null; setAttempt(value => value + 1); },
    imageFailed: (src: string) => {
      for (const [key, value] of cache.current) if (value.src === src) { cache.current.delete(key); value.image.src = ""; }
      if (shown.current?.src === src) shown.current = null;
      if (target) failure.current = { key: target.key, message: "The preview image could not be displayed." };
      changed();
    },
  };
}
