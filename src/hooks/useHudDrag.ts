import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent, RefObject } from "react";
import { hudBounds, hudPoint, normalizedHud } from "../domain/hud";
import type { HudInsets, HudPosition } from "../domain/hud";
import { useDragTransaction } from "./useDragTransaction";
export type { HudPosition } from "../domain/hud";
export interface HudOptions { enabled?:boolean;defaultPosition?:HudPosition;insets?:Partial<HudInsets>;scopeKey?:string }
/** HUD grips and eligible detail surfaces share normalized, rollback-safe placement. */
export function useHudDrag(ref:RefObject<HTMLElement|null>,position:HudPosition,onPositionChange:(position:HudPosition)=>void,options:HudOptions={}){
  const [view,setView]=useState({width:innerWidth,height:innerHeight}),[size,setSize]=useState({width:0,height:0});
  const bounds=hudBounds(view,size,options.insets);
  const normalize=(point:HudPosition)=>normalizedHud(point,bounds);
  const draft=useDragTransaction({value:position,enabled:options.enabled,scopeKey:options.scopeKey,onCommit:onPositionChange});
  const point=hudPoint(draft.preview??position,bounds);
  const origin=useRef<{pointer:HudPosition;point:HudPosition}|null>(null);
  useEffect(()=>{const resize=()=>{draft.cancel();setView({width:innerWidth,height:innerHeight})};window.addEventListener("resize",resize);return()=>window.removeEventListener("resize",resize)},[draft.cancel]);
  useLayoutEffect(()=>{const element=ref.current;if(!element||options.enabled===false)return;setView(old=>old.width===innerWidth&&old.height===innerHeight?old:{width:innerWidth,height:innerHeight});const update=()=>{const box=element.getBoundingClientRect();if(box.width<=0||box.height<=0)return;setSize(old=>old.width===box.width&&old.height===box.height?old:{width:box.width,height:box.height})};update();const observer=new ResizeObserver(update);observer.observe(element);return()=>observer.disconnect()},[ref,options.enabled]);
  const move=(event:PointerEvent<HTMLElement>)=>{if(!draft.current||!origin.current)return;draft.update(normalize({x:origin.current.point.x+event.clientX-origin.current.pointer.x,y:origin.current.point.y+event.clientY-origin.current.pointer.y}))};
  const reset=()=>{draft.cancel();onPositionChange(options.defaultPosition??{x:.5,y:1})};
  return{point,dragging:draft.dragging,reset,gripProps:{
    onPointerDown:(event:PointerEvent<HTMLElement>)=>{if(draft.begin(event)){origin.current={pointer:{x:event.clientX,y:event.clientY},point:hudPoint(position,bounds)}}},
    onPointerMove:move,onPointerUp:(event:PointerEvent<HTMLElement>)=>{move(event);draft.finish(event)},onPointerCancel:draft.cancel,onLostPointerCapture:draft.cancel,
    onDoubleClick:(event:MouseEvent<HTMLElement>)=>{event.preventDefault();event.stopPropagation();if(options.enabled!==false)reset()},
    onKeyDown:(event:KeyboardEvent<HTMLElement>)=>{if(options.enabled===false||!event.key.startsWith("Arrow"))return;event.preventDefault();event.stopPropagation();const step=event.shiftKey?50:10;onPositionChange(normalize({x:point.x+(event.key==="ArrowRight"?step:event.key==="ArrowLeft"?-step:0),y:point.y+(event.key==="ArrowDown"?step:event.key==="ArrowUp"?-step:0)}))},
  }};
}
