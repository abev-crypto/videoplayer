import type {BufferedInfo} from '../shared/buffered';
import {bufferedIntervals} from '../domain/buffered';
import {timelinePercent} from '../domain/timeline';
export function BufferedRanges({info,slot,start,end,offset=0}:{info:BufferedInfo|null|undefined;slot:'A'|'B';start:number;end:number;offset?:number}){
  if(!info)return null;
  const ranges=bufferedIntervals(info.ranges,start,end,offset);
  return <div className={`seek-buffered source-${slot} buffer-${info.kind}`} role="img" aria-label={`${slot} buffered ${info.kind}`}>
    {ranges.map((r,i)=><span key={i} data-start={r.start} data-end={r.end} style={{left:`${timelinePercent(r.start,{start,end})}%`,width:`${timelinePercent(r.end,{start,end})-timelinePercent(r.start,{start,end})}%`}}/>)}
  </div>;
}
