import {clamp,displayFrame} from './time.ts';
import type {TimeDisplayMode} from './time.ts';
import type {NumericSpec} from './numeric.ts';
/** UI units share canonical seconds and the annotation's remaining source interval. */
export function annotationDurationControl(seconds:number,time:number,total:number,mode:TimeDisplayMode,fps:number){
  const rate=Number.isFinite(fps)&&fps>0?fps:30,frames=mode==='frames',remaining=Math.max(.001,total-time),factor=frames?rate:1;
  const min=frames?1:.001,max=frames?Math.max(1,displayFrame(remaining,rate,true)):remaining;
  const defaultSeconds=clamp(3,.001,remaining);
  const spec:NumericSpec={min,max,step:frames?1:.1,unit:frames?'f':'s',integer:frames,defaultValue:frames?displayFrame(defaultSeconds,rate,true):defaultSeconds,displayDecimals:frames?0:3,inputDecimals:frames?0:3};
  return{value:clamp(frames?displayFrame(seconds,rate,true):seconds,min,max),spec,toSeconds:(value:number)=>Math.min(remaining,value/factor),defaultSeconds};
}
