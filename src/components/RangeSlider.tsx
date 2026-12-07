import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { KeyboardEvent, PointerEvent } from "react";
import { moveIORange, timelinePercent } from "../domain/timeline";
import type { TimelineRange } from "../domain/timeline";
import { slideIORange,snapIORange,snapTime } from "../domain/snapping";
import type { SnapCandidate,SnapStep } from "../domain/snapping";
import { useDragTransaction } from "../hooks/useDragTransaction";
import { useWheelSteps } from "../hooks/useWheelSteps";
import { useTimeDisplay } from "./TimeDisplay";
import { formatSeconds } from "../domain/time";
import "./timeline.css";
import { useInteractionSettings } from "../hooks/useInteractionPreferences";
import { interactionStepAmount } from "../domain/interaction";
import {CommandButton} from './Controls';

interface Props{mediaKey?:string;duration:number;fps:number;range:TimelineRange;disabled:boolean;onChange(start:number,end:number):void;onPreviewChange(range:TimelineRange|null):void;onReset():void;snapStep?:SnapStep;candidates?:SnapCandidate[]}
/** Whole-source IO editing has local previews; every aborted gesture leaves the review untouched. */
export function RangeSlider({mediaKey,duration,fps,range,disabled,onChange,onPreviewChange,onReset,snapStep="frame",candidates=[]}:Props){
  const settings=useInteractionSettings();
  const root=useRef<HTMLDivElement>(null),display=useTimeDisplay(),[hot,setHot]=useState<"start"|"end">("end");
  const tip=useRef<HTMLDivElement>(null),[tipPoint,setTipPoint]=useState({x:8,y:8}),pointer=useRef(0);
  const source={start:0,end:duration};
  const transaction=useDragTransaction({value:range,enabled:!disabled,scopeKey:`${mediaKey}|${range.start}|${range.end}`,onPreview:onPreviewChange,onCommit:(next,original)=>{if(next.start!==original.start||next.end!==original.end)onChange(next.start,next.end)}});
  const selected=transaction.preview??range,current=useRef(selected);current.current=selected;
  const gesture=useRef<{which:"start"|"end"|"whole";x:number;actualX:number;original:TimelineRange;moved:boolean}|null>(null);
  const nearest=(x:number)=>{const bounds=root.current?.getBoundingClientRect(),time=bounds?.width?(x-bounds.x)/bounds.width*duration:0;return Math.abs(time-selected.start)<=Math.abs(time-selected.end)?"start" as const:"end" as const};
  const begin=(event:PointerEvent<HTMLElement>,which:"start"|"end"|"whole")=>{if(event.detail>1||!transaction.begin(event))return;pointer.current=event.clientX;const bounds=root.current?.getBoundingClientRect(),handle=event.currentTarget.getBoundingClientRect(),offset=which!=="whole"&&bounds&&duration>0?bounds.left+range[which]/duration*bounds.width-(handle.left+handle.width/2):0;gesture.current={which,x:event.clientX+offset,actualX:event.clientX,original:range,moved:false};if(which!=="whole")setHot(which)};
  const move=(event:PointerEvent<HTMLElement>)=>{
    const drag=gesture.current,bounds=root.current?.getBoundingClientRect();if(!drag||!transaction.current||!bounds?.width)return;
    pointer.current=event.clientX;
    event.stopPropagation();drag.moved ||= Math.abs(event.clientX-drag.actualX)>=2;if(!drag.moved)return;const delta=(event.clientX-drag.x)/bounds.width*duration;
    const snap={range:source,pixels:bounds.width,fps,step:snapStep,candidates:candidates.filter(value=>value.priority!==1||!(Math.abs(value.time-drag.original.start)<1e-7||Math.abs(value.time-drag.original.end)<1e-7)),bypass:event.shiftKey};
    const next=drag.which==="whole"?snapIORange(slideIORange(drag.original,delta,duration),snap):moveIORange(drag.original,drag.which,snapTime(drag.original[drag.which]+delta,snap),duration,fps);
    transaction.update(next);
  };
  const finish=(event:PointerEvent<HTMLElement>)=>{move(event);transaction.finish(event);gesture.current=null};
  const apply=(next:TimelineRange)=>{if(next.start===current.current.start&&next.end===current.current.end)return;current.current=next;onChange(next.start,next.end)};
  useWheelSteps(root,(direction,event)=>{if(transaction.current)return;const step=settings?interactionStepAmount(settings.ioWheelStep,event):event.ctrlKey||event.metaKey?10:event.shiftKey?1/(fps>0?fps:30):1;apply(slideIORange(current.current,direction*step,duration));},{disabled});
  const key=(event:KeyboardEvent<HTMLElement>,which:"start"|"end"|"whole")=>{
    if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(event.key))return;event.preventDefault();event.stopPropagation();if(disabled)return;
    const step=event.ctrlKey||event.metaKey?10:event.shiftKey?1:1/(fps>0?fps:30),direction=["ArrowRight","ArrowUp"].includes(event.key)?1:-1;
    if(which==="whole")apply(slideIORange(current.current,event.key==="Home"?-duration:event.key==="End"?duration:direction*step,duration));
    else apply(moveIORange(current.current,which,event.key==="Home"?0:event.key==="End"?duration:current.current[which]+direction*step,duration,fps));
  };
  const common={onPointerMove:move,onPointerUp:finish,onPointerCancel:transaction.cancel,onLostPointerCapture:transaction.cancel};
  useLayoutEffect(()=>{
    if(!transaction.dragging)return;const box=tip.current?.getBoundingClientRect(),bounds=root.current?.getBoundingClientRect();if(!box||!bounds)return;
    const next={x:Math.max(8,Math.min(pointer.current-box.width/2,innerWidth-box.width-8)),y:Math.max(8,bounds.top-box.height-7)};
    setTipPoint(old=>old.x===next.x&&old.y===next.y?old:next);
  },[transaction.dragging,selected.start,selected.end,display.mode]);
  const label=(value:number)=>`${display.format(value)}${display.mode==="frames"?" f":""}`;
  return <div ref={root} className="io-range-slider" role="group" aria-label="In/Out interval" data-start={selected.start} data-end={selected.end}
    onPointerMove={event=>{if(!transaction.current)setHot(nearest(event.clientX))}}
    onDoubleClick={event=>{event.preventDefault();event.stopPropagation();if(!disabled){transaction.cancel();onReset()}}}>
    <div className="io-range-track" aria-hidden="true"/>
    <CommandButton label="Move In/Out interval" variant="handle" tooltip={false} retainFocus className="io-range-selection" role="slider" aria-valuemin={0} aria-valuemax={duration} aria-valuenow={selected.start} aria-valuetext={`${display.format(selected.start)} – ${display.format(selected.end)}`} disabled={disabled}
      style={{left:`${timelinePercent(selected.start,source)}%`,width:`${timelinePercent(selected.end,source)-timelinePercent(selected.start,source)}%`}} onPointerDown={event=>begin(event,"whole")} onKeyDown={event=>key(event,"whole")} {...common}/>
    {(["start","end"] as const).map(which=><CommandButton key={which} label={which==="start"?"In point":"Out point"} variant="handle" tooltip={false} retainFocus className={`io-range-handle is-${which}`} role="slider" aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={duration} aria-valuenow={selected[which]} aria-valuetext={display.format(selected[which])}
      disabled={disabled} style={{left:`clamp(0px, calc(${timelinePercent(selected[which],source)}% - 7px), calc(100% - 14px))`,zIndex:hot===which?2:1}}
      onPointerDown={event=>begin(event,which)} onKeyDown={event=>key(event,which)} {...common}/>)}
    {transaction.dragging&&gesture.current&&createPortal(<div ref={tip} className="io-drag-time" role="status" aria-label="In/Out drag preview" style={{left:tipPoint.x,top:tipPoint.y}}>
      {gesture.current.which==="whole"?<><div>In {label(selected.start)} · Out {label(selected.end)}</div><div>Δ {display.formatDuration(selected.end-selected.start)}{display.mode==="frames"?" f":""} · {(selected.end-selected.start).toFixed(3)}s</div></>
        :<><div>{gesture.current.which==="start"?"In":"Out"} {label(selected[gesture.current.which])}</div><div>{selected[gesture.current.which].toFixed(3)}s · {formatSeconds(selected[gesture.current.which])}</div></>}
    </div>,root.current?.closest(".app")??document.body)}
  </div>;
}

