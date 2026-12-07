import { sequenceDecodedSize } from "../domain/sequence.ts";

export const SEQUENCE_CACHE_BYTES = 64 * 1024 * 1024;
export const SEQUENCE_PREFETCH_FRAMES = 2;

export interface DecodedImage { width: number; height: number; close(): void }
export interface CachedImage<T extends DecodedImage> { bitmap: T }
type Task<T> = {
  index: number;
  required: boolean;
  cancelled: boolean;
  abort: AbortController;
  promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
};

function cancelled(): Error { return new DOMException("Image request was cancelled.", "AbortError"); }

/** Owns decoded resources, with one pinned displayed image, two workers and two lookahead requests. */
export class ImageBitmapCache<T extends CachedImage<DecodedImage>> {
  private entries = new Map<number, T>();
  private tasks = new Map<number, Task<T>>();
  private queue: Task<T>[] = [];
  private running = 0;
  private bytes = 0;
  private pinned: number | null = null;
  private disposed = false;
  private readonly load: (index: number, signal: AbortSignal) => Promise<T>;
  private readonly maxBytes: number;
  private readonly concurrency: number;
  private readonly onChange:()=>void;

  constructor(
    load: (index: number, signal: AbortSignal) => Promise<T>,
    maxBytes = SEQUENCE_CACHE_BYTES,
    concurrency = 2,
    onChange:()=>void=()=>{},
  ) { this.load = load; this.maxBytes = maxBytes; this.concurrency = concurrency; this.onChange=onChange; }

  get sizeBytes(): number { return this.bytes; }
  get size(): number { return this.entries.size; }
  get indices(): number[] {return [...this.entries.keys()];}
  get activeRequests(): number { return this.running; }

  peek(index: number): T | undefined {
    const value = this.entries.get(index);
    if (value) { this.entries.delete(index); this.entries.set(index, value); }
    return value;
  }

  retain(index: number): void { this.pinned = index; }

  request(index: number): Promise<T> { return this.enqueue(index, true); }

  cancelRequired(exceptIndex: number): void {
    for (const task of this.tasks.values()) if (task.required && task.index !== exceptIndex) this.cancel(task);
  }

  prefetch(indices: number[]): void {
    const wanted = new Set(indices.slice(0, SEQUENCE_PREFETCH_FRAMES));
    for (const task of this.tasks.values()) {
      if (!task.required && !wanted.has(task.index)) this.cancel(task);
    }
    for (const index of wanted) void this.enqueue(index, false).catch(() => {});
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const task of this.tasks.values()) this.cancel(task);
    this.queue = [];
    for (const value of this.entries.values()) value.bitmap.close();
    this.entries.clear();
    this.bytes = 0;
    this.pinned = null;
  }

  private cancel(task: Task<T>): void {
    task.cancelled = true;
    task.abort.abort();
    task.reject(cancelled());
    if (this.tasks.get(task.index) === task) this.tasks.delete(task.index);
    this.queue = this.queue.filter(queued => queued !== task);
  }

  private enqueue(index: number, required: boolean): Promise<T> {
    if (this.disposed) return Promise.reject(cancelled());
    const existing = this.peek(index);
    if (existing) return Promise.resolve(existing);
    const pending = this.tasks.get(index);
    if (pending) {
      if (required && !pending.required) {
        pending.required = true;
        if (this.queue.includes(pending)) this.queue = [pending, ...this.queue.filter(task => task !== pending)];
      }
      return pending.promise;
    }
    if (required) this.cancelRequired(index);
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
    const task = { index, required, cancelled: false, abort: new AbortController(), promise, resolve, reject };
    this.tasks.set(index, task);
    if (required) this.queue.unshift(task); else this.queue.push(task);
    this.pump();
    return promise;
  }

  private pump(): void {
    while (!this.disposed && this.running < this.concurrency && this.queue.length) {
      const task = this.queue.shift()!;
      if (task.cancelled) continue;
      this.running++;
      void this.load(task.index, task.abort.signal).then(value => {
        if (this.disposed || task.cancelled) { value.bitmap.close(); return; }
        const bytes = value.bitmap.width * value.bitmap.height * 4;
        for (const [index, previous] of this.entries) {
          if (this.bytes + bytes <= this.maxBytes) break;
          if (index === this.pinned) continue;
          this.entries.delete(index);
          this.bytes -= previous.bitmap.width * previous.bitmap.height * 4;
          previous.bitmap.close();
        }
        // Large frames keep source resolution. The canvas already contains the old
        // pixels, so a required replacement can transfer the pinned bitmap's budget.
        if (task.required && this.bytes + bytes > this.maxBytes && this.pinned !== null) {
          const previous = this.entries.get(this.pinned);
          if (previous) {
            this.entries.delete(this.pinned);
            this.bytes -= previous.bitmap.width * previous.bitmap.height * 4;
            previous.bitmap.close();
            this.pinned = null;
          }
        }
        if (!Number.isFinite(bytes) || bytes <= 0 || this.bytes + bytes > this.maxBytes) {
          value.bitmap.close();
          throw new Error("The decoded image exceeds the preview cache budget.");
        }
        this.entries.set(task.index, value);
        this.bytes += bytes;
        // Reserve a required result before resolving it: another decoder can finish
        // before the caller's continuation commits that frame to the canvas.
        if (task.required) this.pinned = task.index;
        task.resolve(value);
        this.onChange();
      }).catch(reason => task.reject(reason)).finally(() => {
        this.running--;
        if (this.tasks.get(task.index) === task) this.tasks.delete(task.index);
        this.pump();
      });
    }
  }
}

/** Preserve source resolution whenever one image fits. Lookahead adapts to its decoded byte size. */
export async function decodeSequenceFrame(
  srcUrl: string, width: number, height: number, signal?: AbortSignal, maxBytes=SEQUENCE_CACHE_BYTES,
): Promise<ImageBitmap> {
  const response = await fetch(srcUrl, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Could not read the sequence image.");
  const blob = await response.blob();
  if (signal?.aborted) throw cancelled();
  const size = sequenceDecodedSize(width, height, maxBytes);
  const bitmap = await createImageBitmap(blob, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: "high" });
  if (signal?.aborted) { bitmap.close(); throw cancelled(); }
  return bitmap;
}
