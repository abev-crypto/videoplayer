import { clamp } from "./time.ts";
export interface Lens { start: number; end: number }
export function visibleLens(focus: number, coefficient: number, zoom: number): Lens {
  const span = Math.min(1, Math.max(0.00001, coefficient) / Math.max(1, zoom));
  const center = clamp(focus, span / 2, 1 - span / 2);
  return { start: center - span / 2, end: center + span / 2 };
}
export function centerLens(original:Lens,center:number):Lens{const span=original.end-original.start,start=clamp(center-span/2,0,1-span);return{start,end:start+span};}
export function editLens(original: Lens, kind: "start" | "end" | "move", delta: number, coefficient: number,maximum=16) {
  if (kind === "move") {
    const span = original.end - original.start, start = clamp(original.start + delta, 0, 1 - span);
    return { focus: start + span / 2, zoom: coefficient / Math.max(span, .00001) };
  }
  const minimum = Math.min(1, Math.max(.00001, coefficient / maximum));
  const start = kind === "start" ? clamp(original.start + delta, 0, original.end - minimum) : original.start;
  const end = kind === "end" ? clamp(original.end + delta, original.start + minimum, 1) : original.end;
  return { focus: (start + end) / 2, zoom: clamp(coefficient / Math.max(end - start, .00001), 1, maximum) };
}
