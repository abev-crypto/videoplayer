import type {TimeRange} from '../shared/buffered.ts';
/** Project B's source time onto A, clip to the displayed I/O axis, then merge. */
export function bufferedIntervals(ranges:TimeRange[],start:number,end:number,offset=0):TimeRange[]{
  const sorted=ranges.filter(r=>Number.isFinite(r.start)&&Number.isFinite(r.end)&&r.end>r.start)
    .map(r=>({start:Math.max(start,r.start-offset),end:Math.min(end,r.end-offset)})).filter(r=>r.end>r.start).sort((a,b)=>a.start-b.start);
  const merged:TimeRange[]=[];for(const r of sorted){const last=merged.at(-1);if(last&&r.start<=last.end)last.end=Math.max(last.end,r.end);else merged.push({...r});}return merged;
}
export function decodedIntervals(indices:number[],fps:number):TimeRange[]{return fps>0?bufferedIntervals(indices.map(i=>({start:i/fps,end:(i+1)/fps})),0,Infinity):[];}
