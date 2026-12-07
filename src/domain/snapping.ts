import { clamp } from "./time.ts";
import type { TimelineRange } from "./timeline.ts";
export type SnapStep = "frame"|"second"|"tenth"|"off";
export interface SnapCandidate { time: number; priority: number }
export interface SnapOptions { range: TimelineRange; pixels: number; fps: number; step: SnapStep; candidates: readonly SnapCandidate[]; bypass?: boolean }
/** Nearby authored boundaries win over tick quantization; ties are stable and deterministic. */
function targetTime(time: number, options: SnapOptions):{time:number;priority:number}|null {
  const { range, pixels, fps, candidates, bypass, step }=options;
  const value=clamp(time,range.start,range.end);
  if (bypass || step==="off" || pixels<=0 || range.end<=range.start) return null;
  const tolerance=(range.end-range.start)*8/pixels;
  const nearest=candidates.filter(candidate=>Number.isFinite(candidate.time)&&candidate.time>=range.start&&candidate.time<=range.end&&Math.abs(candidate.time-value)<=tolerance)
    .sort((a,b)=>a.priority-b.priority||Math.abs(a.time-value)-Math.abs(b.time-value)||a.time-b.time)[0];
  if(nearest)return nearest;
  const interval=step==="frame"?1/(fps>0?fps:30):step==="second"?1:step==="tenth"?.1:0;
  if(!interval)return null;
  const tick=Math.round(value/interval)*interval;
  return Math.abs(tick-value)<=tolerance?{time:clamp(tick,range.start,range.end),priority:10}:null;
}
export function snapTime(time:number,options:SnapOptions):number{
  return targetTime(time,options)?.time??clamp(time,options.range.start,options.range.end);
}
export function slideIORange(range:TimelineRange,delta:number,duration:number):TimelineRange {
  const width=range.end-range.start,start=clamp(range.start+delta,0,Math.max(0,duration-width));return{start,end:start+width};
}
export function snapIORange(range:TimelineRange,options:SnapOptions):TimelineRange {
  const choices=[{target:targetTime(range.start,options),origin:range.start},{target:targetTime(range.end,options),origin:range.end}]
    .filter((value):value is {target:{time:number;priority:number};origin:number}=>value.target!==null)
    .sort((a,b)=>a.target.priority-b.target.priority||Math.abs(a.target.time-a.origin)-Math.abs(b.target.time-b.origin)||a.origin-b.origin);
  const hit=choices[0],delta=hit?hit.target.time-hit.origin:0;
  return slideIORange(range,delta,options.range.end);
}
