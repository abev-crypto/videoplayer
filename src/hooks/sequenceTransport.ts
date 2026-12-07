import {decodedIntervals} from '../domain/buffered.ts';
import { activeLoopRange } from "../domain/review.ts";
import { effectivePlaybackRange } from "../domain/playbackRange.ts";
import { advanceSequenceFrame, sequenceDuration, sequenceFrameAt, sequenceFrameRange, sequenceFrameRate, sequenceFrameTime } from "../domain/sequence.ts";
import type { PlaybackDirection } from "../domain/playbackDirection.ts";
import type { Review } from "../shared/contracts.ts";
import { ImageBitmapCache, SEQUENCE_CACHE_BYTES, SEQUENCE_PREFETCH_FRAMES } from "./imageBitmapCache.ts";

export interface SequenceImage {
  bitmap: ImageBitmap;
  index: number;
  name: string;
  number: number;
  width: number;
  height: number;
  previewScale?: number;
}
export interface SequenceTransportState {
  time: number;
  duration: number;
  fps: number;
  ready: boolean;
  playing: boolean;
  buffering: boolean;
  ended: boolean;
  direction: PlaybackDirection;
  frame: SequenceImage | null;
}
export interface SequenceScheduler {
  now(): number;
  request(callback: (time: number) => void): number;
  cancel(id: number): void;
}
export interface SequenceTransportOptions {
  frameCount: number;
  fps: number;
  speed: number;
  loop: Review["loop"];
  initialTime?: number;
  loadFrame(index: number, signal: AbortSignal): Promise<SequenceImage>;
  onChange(state: SequenceTransportState): void;
  onTime(time: number): void;
  onPlaying(playing: boolean): void;
  report(reason: unknown): void;
  scheduler?: SequenceScheduler;
  cacheBytes?:number;
}

const browserScheduler: SequenceScheduler = {
  now: () => performance.now(),
  request: callback => requestAnimationFrame(callback),
  cancel: id => cancelAnimationFrame(id),
};

/** Decoder-backed clock: loading never advances the canonical displayed frame. */
export class SequenceTransportController {
  private state: SequenceTransportState;
  private readonly cache: ImageBitmapCache<SequenceImage>;
  private readonly scheduler: SequenceScheduler;
  private generation = 0;
  private animation = 0;
  private origin = 0;
  private disposed = false;
  private frameIndex: number;
  private requestedIndex: number;
  private options: SequenceTransportOptions;

  constructor(options: SequenceTransportOptions) {
    this.options = options;
    const fps = sequenceFrameRate(options.fps);
    const range = sequenceFrameRange(effectivePlaybackRange(options.loop, sequenceDuration(options.frameCount, fps), fps), options.frameCount, fps);
    this.frameIndex = Math.min(range?.last ?? 0, Math.max(range?.first ?? 0, sequenceFrameAt(options.initialTime ?? 0, options.frameCount, fps)));
    this.requestedIndex = this.frameIndex;
    this.state = { time: 0, duration: sequenceDuration(options.frameCount, fps), fps,
      ready: false, playing: false, buffering: false, ended: false, direction: "forward", frame: null };
    this.scheduler = options.scheduler ?? browserScheduler;
    this.cache = new ImageBitmapCache(options.loadFrame,options.cacheBytes,2,()=>this.emit());
  }

  get snapshot(): SequenceTransportState { return this.state; }
  getCurrentTime = (): number => this.state.time;

  initialize = (): Promise<void> => this.present(this.frameIndex);

  update(options: Pick<SequenceTransportOptions, "fps" | "speed" | "loop">): void {
    const oldFps = this.state.fps;
    const previousRange = this.frameRange();
    this.options = { ...this.options, ...options };
    const fps = sequenceFrameRate(options.fps);
    if (oldFps !== fps) {
      this.state = { ...this.state, fps, duration: sequenceDuration(this.options.frameCount, fps),
        time: this.state.ready ? sequenceFrameTime(this.frameIndex, fps) : 0 };
      if (this.state.ready) this.options.onTime(this.state.time);
      this.emit();
    }
    this.origin = this.scheduler.now();
    const range = this.frameRange();
    if (range && (range.first !== previousRange?.first || range.last !== previousRange?.last)
      && (this.requestedIndex < range.first || this.requestedIndex > range.last)) {
      void this.present(Math.min(range.last, Math.max(range.first, this.requestedIndex)));
      return;
    }
    this.prefetch();
  }

  seek = (time: number): Promise<void> => this.present(sequenceFrameAt(time, this.options.frameCount, this.state.fps));

  play = async (): Promise<void> => {
    if (this.disposed || this.options.frameCount < 1) return;
    this.setPlaying(true);
    const range = this.frameRange();
    if (!range) { this.setPlaying(false); return; }
    const outside = this.frameIndex < range.first || this.frameIndex > range.last;
    if (this.state.ended || outside)
      await this.present(this.state.direction === "forward" ? range.first : range.last);
    else if (!this.state.ready) await this.present(this.frameIndex);
    this.origin = this.scheduler.now();
    this.schedule();
  };

  pause = (): void => { this.cancelAnimation(); this.setPlaying(false); };

  step = async (direction: -1 | 1): Promise<void> => {
    this.pause();
    const range = this.frameRange();
    if (!range) return;
    const target = Math.min(range.last, Math.max(range.first, this.requestedIndex + direction));
    await this.present(target);
  };

  setDirection = async (direction: PlaybackDirection): Promise<void> => {
    if (this.disposed || this.state.direction === direction) return;
    this.state = { ...this.state, direction, ended: false };
    this.origin = this.scheduler.now();
    this.prefetch();
    this.emit();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    this.cancelAnimation();
    this.cache.dispose();
  }

  get buffered(){return {kind:"decoded" as const,ranges:decodedIntervals(this.cache.indices,this.state.fps),bytes:this.cache.sizeBytes};}
  private emit(): void { if (!this.disposed) this.options.onChange({...this.state}); }

  private setPlaying(playing: boolean): void {
    if (this.disposed || this.state.playing === playing) return;
    this.state = { ...this.state, playing };
    this.options.onPlaying(playing);
    this.emit();
  }

  private frameRange() {
    return sequenceFrameRange(effectivePlaybackRange(this.options.loop, this.state.duration, this.state.fps), this.options.frameCount, this.state.fps);
  }

  private prefetch(): void {
    if (this.disposed || !this.state.ready) return;
    const range = this.frameRange();
    if (!range) return;
    const delta = this.state.direction === "forward" ? 1 : -1;
    const indices: number[] = [];
    const bitmap = this.state.frame!.bitmap;
    const bytes = bitmap.width * bitmap.height * 4;
    const lookahead = Math.min(SEQUENCE_PREFETCH_FRAMES, Math.floor(((this.options.cacheBytes??SEQUENCE_CACHE_BYTES) - bytes) / bytes));
    for (let offset = 1; offset <= lookahead; offset++) {
      const next = advanceSequenceFrame(this.frameIndex, delta * offset, range, this.looping());
      if (!next.ended && next.index !== this.frameIndex && !indices.includes(next.index)) indices.push(next.index);
    }
    this.cache.prefetch(indices);
  }

  private async present(index: number, scheduledOrigin?: number): Promise<void> {
    if (this.disposed || this.options.frameCount < 1) return;
    const range = this.frameRange();
    if (!range) return;
    index = Math.min(range.last, Math.max(range.first, index));
    const generation = ++this.generation;
    this.requestedIndex = index;
    this.cancelAnimation();
    this.cache.cancelRequired(index);
    const cached = this.cache.peek(index);
    this.state = { ...this.state, buffering: !cached, ended: false };
    this.emit();
    try {
      const frame = cached ?? await this.cache.request(index);
      if (this.disposed || generation !== this.generation) return;
      this.cache.retain(index);
      this.frameIndex = index;
      this.state = { ...this.state, frame, ready: true, buffering: false,
        time: sequenceFrameTime(index, this.state.fps) };
      this.origin = cached && scheduledOrigin !== undefined ? scheduledOrigin : this.scheduler.now();
      this.options.onTime(this.state.time);
      this.emit();
      this.prefetch();
      this.schedule();
    } catch (reason) {
      if (this.disposed || generation !== this.generation) return;
      this.state = { ...this.state, buffering: false };
      this.setPlaying(false);
      this.emit();
      this.options.report(reason);
    }
  }

  private cancelAnimation(): void {
    if (this.animation) this.scheduler.cancel(this.animation);
    this.animation = 0;
  }

  private looping(): boolean { return activeLoopRange(this.options.loop, this.state.duration, this.state.fps) !== null; }

  private schedule(): void {
    if (!this.disposed && this.state.playing && !this.state.buffering && !this.animation)
      this.animation = this.scheduler.request(this.tick);
  }

  private tick = (now: number): void => {
    this.animation = 0;
    if (!this.state.playing || this.disposed || this.state.buffering) return;
    const speed = Number.isFinite(this.options.speed) && this.options.speed > 0 ? this.options.speed : 1;
    const period = 1000 / (this.state.fps * speed);
    const elapsed = Math.floor((now - this.origin + 1e-5) / period);
    if (elapsed < 1) { this.schedule(); return; }
    const range = this.frameRange();
    if (!range) { this.pause(); return; }
    const delta = (this.state.direction === "forward" ? 1 : -1) * elapsed;
    const next = advanceSequenceFrame(this.frameIndex, delta, range, this.looping());
    if (next.index === this.frameIndex) {
      if (next.ended) {
        this.state = { ...this.state, ended: true };
        this.pause();
      } else { this.origin += elapsed * period; this.schedule(); }
      return;
    }
    const generation = this.generation + 1;
    void this.present(next.index, this.origin + elapsed * period).then(() => {
      if (next.ended && !this.disposed && generation === this.generation) {
        this.state = { ...this.state, ended: true };
        this.pause();
      }
    });
  };
}
