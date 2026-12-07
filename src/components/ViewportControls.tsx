import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RefObject } from "react";
import type { Point } from "../domain/geometry";
import { centerLens,editLens, visibleLens } from "../domain/viewportControls";
import { useDragTransaction } from "../hooks/useDragTransaction";
import { useWheelSteps } from "../hooks/useWheelSteps";
import "./ui-controls.css";
import {useInteractionSettings} from '../hooks/useInteractionPreferences';
import {CommandButton} from './Controls';

interface View { zoom:number;focus:Point }
interface Props extends View { mediaId?:string;flipX:boolean;fullscreen?:boolean;imageRef:RefObject<HTMLElement|null>;viewportRef:RefObject<HTMLElement|null>;onChange(value:View):void }
function LensControl({axis,value,coefficient,flipX,onChange,scopeKey}:{axis:"x"|"y";value:View;coefficient:number;flipX:boolean;onChange(value:View):void;scopeKey?:string}){
  const maximum=useInteractionSettings()?.zoomMax??16;
  const root=useRef<HTMLDivElement>(null),original=useRef(value),current=useRef(value);current.current=value;
  const start=useRef<{pointer:number;kind:"start"|"end"|"move";moved:boolean}|null>(null);
  const focus=(view:View)=>axis==="x"&&flipX?1-view.focus.x:view.focus[axis];
  const lens=visibleLens(focus(value),coefficient,value.zoom);
  const apply=(view:View,kind:"start"|"end"|"move",delta:number)=>{const next=editLens(visibleLens(focus(view),coefficient,view.zoom),kind,delta,coefficient,maximum);return{zoom:kind==='move'?view.zoom:next.zoom,focus:{...view.focus,[axis]:axis==="x"&&flipX?1-next.focus:next.focus}};};
  const transaction=useDragTransaction({value,scopeKey,onPreview:next=>{if(next)onChange(next);},onCommit:onChange,onCancel:onChange});
  const move=(event:React.PointerEvent<HTMLElement>)=>{
    if(!transaction.current||!start.current)return;const bounds=root.current?.getBoundingClientRect(),length=axis==="x"?bounds?.width:bounds?.height;if(!length)return;
    const pixels=(axis==="x"?event.clientX:event.clientY)-start.current.pointer;if(!start.current.moved&&Math.abs(pixels)<3)return;start.current.moved=true;
    transaction.update(Math.abs(pixels)<.01?original.current:apply(original.current,start.current.kind,pixels/length));
  };
  useWheelSteps(root,(direction,event)=>{onChange(apply(current.current,"move",direction*(event.shiftKey?.1:.01)));});
  const atFit=lens.end-lens.start>=.9999;
  const pointerCoordinate=(event:React.PointerEvent<HTMLElement>)=>axis==='x'?event.clientX:event.clientY;
  const pointerFraction=(event:React.PointerEvent<HTMLElement>)=>{const box=root.current!.getBoundingClientRect();return(axis==='x'?event.clientX-box.left:event.clientY-box.top)/(axis==='x'?box.width:box.height);};
  return <div className={`viewport-edge-target is-${axis}${transaction.dragging?' is-dragging':''}`}><div ref={root} className={`viewport-edge-lens is-${axis}`} role="group" aria-label={`${axis==="x"?"Horizontal":"Vertical"} view range`}
    onPointerDown={event=>{if(event.target!==event.currentTarget||event.button!==0||atFit)return;const centered=centerLens(lens,pointerFraction(event)),next={zoom:value.zoom,focus:{...value.focus,[axis]:axis==='x'&&flipX?1-(centered.start+centered.end)/2:(centered.start+centered.end)/2}};if(transaction.begin(event)){original.current=next;start.current={pointer:pointerCoordinate(event),kind:'move',moved:false};transaction.update(next);}}}
    onPointerMove={move} onPointerUp={event=>{move(event);transaction.finish(event);}} onPointerCancel={transaction.cancel} onLostPointerCapture={transaction.cancel}>
    {(["move","start","end"]as const).map(kind=><CommandButton key={kind} variant="handle" retainFocus tooltip={false} label={`${axis.toUpperCase()} ${kind==="move"?"position":`${kind} edge`}`} type="button" className={`viewport-edge-${kind}`} aria-label={`${axis.toUpperCase()} ${kind==="move"?"position":`${kind} edge`}`}
      disabled={kind==="move"?atFit:atFit&&coefficient>1.0001}
      style={axis==="x"?kind==="move"?{left:`${lens.start*100}%`,width:`${(lens.end-lens.start)*100}%`}:{left:`${lens[kind]*100}%`}
        :kind==="move"?{top:`${lens.start*100}%`,height:`${(lens.end-lens.start)*100}%`}:{top:`${lens[kind]*100}%`}}
      onPointerDown={event=>{original.current=value;if(transaction.begin(event))start.current={pointer:axis==="x"?event.clientX:event.clientY,kind,moved:false};}}
      onPointerMove={move} onPointerUp={event=>{move(event);transaction.finish(event);}} onPointerCancel={transaction.cancel} onLostPointerCapture={transaction.cancel}
      onKeyDown={event=>{const keys=axis==="x"?["ArrowLeft","ArrowRight"]:["ArrowUp","ArrowDown"];if(!keys.includes(event.key))return;event.preventDefault();event.stopPropagation();onChange(apply(value,kind,(event.key===keys[1]?1:-1)*(event.shiftKey?.1:.01)));}}/>)}
  </div></div>;
}

/** These fixed edge controls share the existing viewport state and never reserve picture space. */
export function ViewportControls({mediaId,zoom,focus,flipX,fullscreen=false,imageRef,viewportRef,onChange}:Props){
  const [coefficients,setCoefficients]=useState({x:1,y:1}),[host,setHost]=useState<HTMLElement|null>(null);
  useLayoutEffect(()=>{
    const viewport=viewportRef.current;setHost(viewport);if(!viewport)return;
    const update=()=>{const image=imageRef.current?.getBoundingClientRect(),bounds=viewport.getBoundingClientRect();if(!image?.width||!image.height||!bounds.width)return;
      // Layout dimensions are the fit size. A presentation transform can still
      // be interpolating toward canonical Zoom and must not change this ratio.
      const style=getComputedStyle(imageRef.current!),width=parseFloat(style.width),height=parseFloat(style.height);
      const next={x:bounds.width/(width>0?width:image.width/zoom),y:bounds.height/(height>0?height:image.height/zoom)};setCoefficients(old=>Math.abs(old.x-next.x)<1e-6&&Math.abs(old.y-next.y)<1e-6?old:next);};
    const observer=new ResizeObserver(update);observer.observe(viewport);if(imageRef.current)observer.observe(imageRef.current);update();return()=>observer.disconnect();
  },[mediaId,imageRef,viewportRef,zoom]);
  if(!mediaId||!host)return null;
  return createPortal(<div className={`viewport-edge-controls${fullscreen?' is-fullscreen':''}`} aria-label="View position controls">
    <LensControl axis="x" coefficient={coefficients.x} value={{zoom,focus}} flipX={flipX} onChange={onChange} scopeKey={mediaId}/>
    <LensControl axis="y" coefficient={coefficients.y} value={{zoom,focus}} flipX={flipX} onChange={onChange} scopeKey={mediaId}/>
  </div>,host);
}
