import type { Annotation } from "../shared/contracts.ts";
import type { Point } from "./geometry.ts";
import { clamp } from "./time.ts";

export interface AnnotationBounds { x:number;y:number;width:number;height:number }
export function selectionBox(a:Point,b:Point):AnnotationBounds { return{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)}; }
/** Geometry stays in original image coordinates, independently of preview mirroring. */
export function annotationBounds(value:Annotation,ratio=1,textSize?:{width:number;height:number}):AnnotationBounds {
  if(value.kind!=="pen")return{x:value.x,y:value.y,width:textSize?.width??Math.min(1,Math.max(.01,value.text.length*value.fontSize*.65/ratio)),height:textSize?.height??value.fontSize*1.2};
  const points=value.points??[{x:value.x,y:value.y}],weight=(value.strokeWidth??.005)/2;
  const xs=points.map(p=>p.x),ys=points.map(p=>p.y),x=Math.min(...xs)-weight/ratio,y=Math.min(...ys)-weight;
  return{x,y,width:Math.max(...xs)+weight/ratio-x,height:Math.max(...ys)+weight-y};
}
export const intersectsSelection=(a:AnnotationBounds,b:AnnotationBounds)=>a.x<=b.x+b.width&&a.x+a.width>=b.x&&a.y<=b.y+b.height&&a.y+a.height>=b.y;
export function clampSelectionDelta(bounds:readonly AnnotationBounds[],delta:Point):Point {
  if(!bounds.length)return{x:0,y:0};
  const minX=Math.min(...bounds.map(b=>b.x)),minY=Math.min(...bounds.map(b=>b.y));
  const maxX=Math.max(...bounds.map(b=>b.x+b.width)),maxY=Math.max(...bounds.map(b=>b.y+b.height));
  // Previously clipped annotations may move inward without jumping on drag start.
  return{x:clamp(delta.x,Math.min(0,-minX),Math.max(0,1-maxX)),y:clamp(delta.y,Math.min(0,-minY),Math.max(0,1-maxY))};
}
export function translateAnnotation(value:Annotation,delta:Point):Annotation {
  return value.kind==="pen"?{...value,points:value.points?.map(point=>({x:point.x+delta.x,y:point.y+delta.y}))}:{...value,x:value.x+delta.x,y:value.y+delta.y};
}
