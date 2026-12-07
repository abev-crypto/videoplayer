import { useEffect, useRef, useState } from "react";
import type { PointerEvent, RefObject } from "react";
import type { Annotation } from "../shared/contracts";
import type { Point } from "../domain/geometry";
import { annotationBounds, clampSelectionDelta, intersectsSelection, selectionBox, translateAnnotation } from "../domain/annotationSelection";
import type { AnnotationBounds } from "../domain/annotationSelection";
import { sourcePoint } from "../domain/viewport";
import { useDragTransaction } from "./useDragTransaction";
import type { Player } from "./usePlayer";
import {useControlFocus} from '../components/Controls';

interface Draft { ids:string[];annotations:Annotation[];box:AnnotationBounds|null }
interface Gesture { kind:"box"|"move";origin:Point;baseIds:string[];values:Annotation[];bounds:Map<string,AnnotationBounds>;size:{left:number;top:number;width:number;height:number};moved:boolean }
/** Selection is transient; only a completed image-space group move updates the review. */
export function useAnnotationSelection(p:Player,layer:RefObject<HTMLElement|null>,active:Annotation[],enabled:boolean,boxEnabled:boolean,flipX:boolean){
  const focusPolicy=useControlFocus();
  const [ids,setIds]=useState<string[]>([]),gesture=useRef<Gesture|null>(null);
  const selectedIds=ids.filter(id=>active.some(value=>value.id===id));
  const draft=useDragTransaction<Draft>({value:{ids:selectedIds,annotations:[],box:null},scopeKey:`${p.media?.id}|${enabled}|${flipX}`,enabled,
    onCommit:(next)=>{setIds(next.ids);if(next.annotations.length)p.updateAnnotations(next.annotations.map(value=>({id:value.id,patch:value})));},
    onCancel:original=>setIds(original.ids)});
  const cancel=()=>{gesture.current=null;draft.cancel();};
  useEffect(()=>{setIds([]);cancel();},[p.media?.id,enabled]);
  const annotations=p.review.annotations;
  useEffect(()=>{cancel();setIds(current=>current.filter(id=>annotations?.some(value=>value.id===id)));},[annotations]);
  useEffect(()=>{const element=layer.current;if(!element)return;const observer=new ResizeObserver(()=>{const move=gesture.current;if(!move)return;const box=element.getBoundingClientRect();if(Math.abs(box.width-move.size.width)>.1||Math.abs(box.height-move.size.height)>.1)cancel();});observer.observe(element);return()=>observer.disconnect();},[layer,p.media?.id]);
  const point=(event:{clientX:number;clientY:number},bounds:Gesture["size"])=>sourcePoint({x:(event.clientX-bounds.left)/bounds.width,y:(event.clientY-bounds.top)/bounds.height},flipX);
  const readBounds=(size:Gesture["size"])=>new Map(active.map(value=>{
    const text=layer.current?.querySelector<HTMLElement>(`[data-annotation-id="${CSS.escape(value.id)}"].annotation-text`)?.getBoundingClientRect();
    return[value.id,annotationBounds(value,(p.media?.width??1)/(p.media?.height??1),text?{width:text.width/size.width,height:text.height/size.height}:undefined)];
  }));
  const begin=(event:PointerEvent<HTMLDivElement>)=>{
    if(!enabled||event.button!==0||!layer.current)return false;
    const target=event.target instanceof Element?event.target.closest<HTMLElement>("[data-annotation-id]"):null;
    const hit=target?.dataset.annotationId,annotation=active.find(value=>value.id===hit);
    if(!annotation&&!boxEnabled)return false;
    event.preventDefault();event.stopPropagation();(focusPolicy.playback?focusPolicy.target?.():layer.current)?.focus({preventScroll:true});p.pause();
    const size=layer.current.getBoundingClientRect();if(!size.width||!size.height)return true;
    const original={ids:selectedIds,annotations:[],box:null};
    if(annotation&&event.shiftKey&&selectedIds.includes(annotation.id)){setIds(selectedIds.filter(id=>id!==annotation.id));return true;}
    const nextIds=annotation?(event.shiftKey?Array.from(new Set([...selectedIds,annotation.id])):selectedIds.includes(annotation.id)?selectedIds:[annotation.id]):event.shiftKey?selectedIds:[];
    // Keep zero-motion clicks/double-clicks addressed to their text while tracking movement.
    if(!draft.begin(event,original,target instanceof HTMLElement?target:undefined))return true;
    const values=active.filter(value=>nextIds.includes(value.id));
    gesture.current={kind:annotation?"move":"box",origin:point(event,size),baseIds:nextIds,values,bounds:readBounds(size),size,moved:false};
    draft.update({ids:nextIds,annotations:[],box:annotation?null:selectionBox(gesture.current.origin,gesture.current.origin)});
    return true;
  };
  const move=(event:PointerEvent<HTMLDivElement>)=>{
    const current=gesture.current;if(!current||!draft.current)return;
    const at=point(event,current.size),delta={x:at.x-current.origin.x,y:at.y-current.origin.y};
    if(!current.moved&&Math.hypot(delta.x*current.size.width,delta.y*current.size.height)<3)return;current.moved=true;
    if(current.kind==="box"){
      const box=selectionBox(current.origin,at),inside=active.filter(value=>intersectsSelection(current.bounds.get(value.id)!,box)).map(value=>value.id);
      draft.update({ids:Array.from(new Set([...current.baseIds,...inside])),annotations:[],box});
    }else{
      const offset=clampSelectionDelta(current.values.map(value=>current.bounds.get(value.id)!),delta);
      draft.update({ids:current.baseIds,annotations:current.values.map(value=>translateAnnotation(value,offset)),box:null});
    }
  };
  const finish=(event:PointerEvent<HTMLDivElement>)=>{move(event);gesture.current=null;draft.finish(event);};
  const shown=draft.preview??{ids:selectedIds,annotations:[],box:null};
  return{ids:shown.ids,box:shown.box,annotations:shown.annotations,begin,move,finish,cancel,select:setIds,
    selectAll:()=>setIds(active.map(value=>value.id)),get dragging(){return draft.current!==null;}};
}
