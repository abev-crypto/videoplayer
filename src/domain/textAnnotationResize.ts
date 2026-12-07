import type { Annotation } from '../shared/contracts.ts';
import type { AnnotationBounds } from './annotationSelection.ts';
import type { Point } from './geometry.ts';
import {clamp} from './time.ts';

export type TextCorner='nw'|'ne'|'sw'|'se';
export const textCorners:readonly TextCorner[]=['nw','ne','sw','se'];
export function sourceTextCorner(corner:TextCorner,flipX:boolean):TextCorner{
  return flipX?({nw:'ne',ne:'nw',sw:'se',se:'sw'} as const)[corner]:corner;
}
export function textCornerPoint(bounds:AnnotationBounds,corner:TextCorner):Point{
  return{x:bounds.x+(corner.endsWith('e')?bounds.width:0),y:bounds.y+(corner.startsWith('s')?bounds.height:0)};
}
/** Opposite source corner is fixed; one fontSize remains the render/export authority. */
export function resizeTextAnnotation(value:Annotation,bounds:AnnotationBounds,corner:TextCorner,pointer:Point,ratio=1):Annotation{
  const opposite=({nw:'se',ne:'sw',sw:'ne',se:'nw'} as const)[corner];
  const anchor=textCornerPoint(bounds,opposite),origin=textCornerPoint(bounds,corner);
  const aspect=Number.isFinite(ratio)&&ratio>0?ratio:1;
  const vector={x:(origin.x-anchor.x)*aspect,y:origin.y-anchor.y};
  const squared=vector.x*vector.x+vector.y*vector.y;
  const scale=squared>0?((pointer.x-anchor.x)*aspect*vector.x+(pointer.y-anchor.y)*vector.y)/squared:1;
  const maxFactor=Math.min(corner.endsWith('w')&&bounds.width>0?anchor.x/bounds.width:Infinity,corner.startsWith('n')&&bounds.height>0?anchor.y/bounds.height:Infinity);
  const fontSize=clamp(Number.isFinite(scale)?value.fontSize*scale:value.fontSize,.005,Math.min(.25,value.fontSize*maxFactor)),factor=fontSize/value.fontSize;
  return{...value,fontSize,x:clamp(corner.endsWith('w')?anchor.x-bounds.width*factor:anchor.x,0,1),y:clamp(corner.startsWith('n')?anchor.y-bounds.height*factor:anchor.y,0,1)};
}
