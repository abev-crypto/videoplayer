import {pathIdentity} from './tabs.ts';
import { clamp } from "./time.ts";
import type { MediaInfo } from "../shared/contracts.ts";

/** Opaque media handles may change while a source pair remains the same. */
export function comparisonPairKey(primary: MediaInfo | null, secondary: MediaInfo | null): string | null {
  const identity = (media: MediaInfo) => [pathIdentity(media.path), media.size, media.duration, media.sequence?.frameCount ?? null, media.sequence?.fps ?? null];
  return primary && secondary ? JSON.stringify([identity(primary), identity(secondary)]) : null;
}

export function rememberComparisonOffset(previous: ReadonlyMap<string, number>, key: string, value: number): ReadonlyMap<string, number> {
  const next = new Map(previous);
  next.delete(key); next.set(key, comparisonOffset(value));
  while (next.size > 64) next.delete(next.keys().next().value!);
  return next;
}

export interface ComparisonTarget {
  time: number;
  hold: "before" | "after" | null;
}

export function comparisonOffset(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function comparisonFrameRate(fps: number): number {
  return Number.isFinite(fps) && fps > 0 ? fps : 30;
}

/** A positive offset advances B: B time = A time + offset. */
export function offsetByFrames(offset: number, frames: number, fps: number): number {
  return comparisonOffset(comparisonOffset(offset) + (Number.isFinite(frames) ? frames : 0) / comparisonFrameRate(fps));
}

/** Hold B at its first/last frame when its shifted range does not cover A. */
export function comparisonTarget(primaryTime: number, offset: number, secondaryDuration: number): ComparisonTarget {
  const position = Number.isFinite(primaryTime) ? Math.max(0, primaryTime) : 0;
  const requested = position + comparisonOffset(offset);
  const target = Number.isFinite(requested) ? requested : requested > 0 ? Number.MAX_VALUE : -Number.MAX_VALUE;
  const hasDuration = Number.isFinite(secondaryDuration) && secondaryDuration > 0;
  return {
    time: clamp(target, 0, hasDuration ? Math.max(0, secondaryDuration - 0.0001) : Math.max(0, target)),
    hold: target < 0 ? "before" : hasDuration && target >= secondaryDuration ? "after" : null,
  };
}

export function comparisonWipe(value: number): number {
  return Number.isNaN(value) ? 0.5 : clamp(value, 0, 1);
}

export interface ComparisonSyncInput {
  current: number;
  target: number;
  fps: number;
  speed: number;
  playing: boolean;
  buffering: boolean;
  ended: boolean;
  reverse: boolean;
  continuousReverse?: boolean;
  hold: ComparisonTarget["hold"];
  seeking: boolean;
  force?: boolean;
  /** Precision of a presented-picture clock, rather than a sub-frame media clock. */
  clockResolution?: number;
  minimumRate?: 0.05 | 0.0625;
}

const playbackSpeed=(value:number,minimum=0.0625)=>Number.isFinite(value)&&value>0?clamp(value,minimum,16):1;
/** Native decoders receive stable 1% corrections relative to the exact user speed. */
export function quantizeComparisonRate(value:number,base:number,minimum=0.0625):number {
  const speed=playbackSpeed(base,minimum);
  return !Number.isFinite(value)||Math.abs(value-speed)<1e-9?speed:clamp(speed*Math.round(value/speed*100)/100,minimum,16);
}

/** Native and browser decoders can apply the same follower-clock decisions. */
export function comparisonSync(input: ComparisonSyncInput): { seek: number | null; rate: number; play: boolean } {
  const minimum=input.minimumRate??0.0625;
  const speed = playbackSpeed(input.speed,minimum);
  const fps = comparisonFrameRate(input.fps);
  const play = input.playing && !input.buffering && !input.ended && (!input.reverse || Boolean(input.continuousReverse)) && !input.hold;
  const delta = input.target - input.current;
  const precise = Math.min(0.002, 0.1 / fps);
  const seek = !input.seeking && Math.abs(delta) > (input.force || !play ? precise : Math.max(0.2, 3 / fps))
    ? input.target : null;
  const resolution=Number.isFinite(input.clockResolution)&&input.clockResolution!>0?input.clockResolution!:0;
  const correct = play && !input.seeking && seek === null && !input.force && Math.abs(delta) > Math.max(0.003, 0.25 / fps,resolution)+1e-9;
  const drift = input.reverse ? -delta : delta;
  const rate = correct ? clamp(speed * (1 + clamp(drift * 0.4, -0.04, 0.04)), minimum, 16) : speed;
  return { seek, rate, play };
}
