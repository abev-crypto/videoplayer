import { selectedIORange } from "./timeline.ts";
/** End is inside the half-open selection; native seek resolves its actual presented PTS. */
export function boundaryTime(which:"start"|"end",loop:{start:number|null;end:number|null},duration:number,fps:number){
  const range=selectedIORange(loop,duration,fps);
  return which==="start"?range.start:Math.max(range.start,range.end-Math.min(.0001,Math.max(0,range.end-range.start)/2));
}
