import { clamp } from "./time.ts";
import type { InteractionPreferences } from "./interactionPreferences.ts";

export interface SeekModifiers {
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

/** Configured steps are independent of time-display units; modifiers scale the same intent. */
export function interactionSeekRequest(settings:InteractionPreferences,direction:-1|1,modifiers:SeekModifiers={},target:'seek'|'wheel'='seek'){
  const multiplier=modifiers.ctrlKey||modifiers.metaKey?10:modifiers.shiftKey?.1:1;
  const step=target==='wheel'?settings.wheelSeekStep:settings.seekStep;
  const amount=settings.seekUnit==='frames'?Math.max(1,Math.floor(step*multiplier)):Number((step*multiplier).toFixed(6));
  return{unit:settings.seekUnit,amount:direction*amount};
}
/** A crossing lands on the default once; the following motion continues normally. */
export function stepAcrossDefault(value:number,delta:number,min:number,max:number,magnet?:number){
  let next=value+delta;const epsilon=1e-9;
  if(magnet!==undefined&&((value<magnet-epsilon&&next>=magnet-epsilon)||(value>magnet+epsilon&&next<=magnet+epsilon)))next=magnet;
  return Number(clamp(next,min,max).toFixed(9));
}
export function interactionZoomStep(settings:InteractionPreferences,modifiers:SeekModifiers={}){
  return interactionStepAmount(settings.zoomStep,modifiers);
}
export function interactionStepAmount(step:number,modifiers:SeekModifiers={}){return Number((step*(modifiers.ctrlKey||modifiers.metaKey?10:modifiers.shiftKey?.1:1)).toFixed(9));}

/** Relative second jumps always land on a whole second inside the media. */
export function wholeSecondSeek(current: number, delta: number, duration: number): number {
  const position = Number.isFinite(current) ? current : 0;
  const amount = Number.isFinite(delta) ? delta : 0;
  const maximum = Number.isFinite(duration) ? Math.max(0, Math.floor(duration)) : 0;
  return clamp(Math.floor(position + amount + 1e-9), 0, maximum);
}

export function seekAmount(modifiers: SeekModifiers, skip: number): number {
  if (modifiers.altKey) return 0;
  if (modifiers.ctrlKey || modifiers.metaKey) return 60;
  if (modifiers.shiftKey) return Number.isFinite(skip) && skip >= 1 ? Math.floor(skip) : 1;
  return 1;
}

/** Options can follow numerical value or their deliberately ordered native menu. */
export function stepOption(
  value: number, options: readonly number[], direction: -1 | 1,
  order: "numeric" | "listed" = "numeric",
): number {
  const values = [...new Set(options.filter(Number.isFinite))];
  if (!values.length) return value;
  if (order === "numeric") {
    values.sort((a, b) => a - b);
    if (direction === 1) return values.find(option => option > value) ?? values.at(-1)!;
    for (let index = values.length - 1; index >= 0; index--) {
      if (values[index] < value) return values[index];
    }
    return values[0];
  }
  const index = Math.max(0, values.indexOf(value));
  return values[clamp(index - direction, 0, values.length - 1)];
}

/** Strict nearest navigation keeps equal timestamps together without mutating items. */
export function adjacentTimedItem<T extends { time: number }>(
  items: readonly T[], current: number, direction: -1 | 1,
): T | null {
  let result: T | null = null;
  for (const item of items) {
    if (!Number.isFinite(item.time)) continue;
    const ahead = direction === 1 ? item.time > current + 1e-6 : item.time < current - 1e-6;
    if (ahead && (!result || (direction === 1 ? item.time < result.time : item.time > result.time))) result = item;
  }
  return result;
}
