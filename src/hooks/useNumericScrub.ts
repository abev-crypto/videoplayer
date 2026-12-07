import {useRef} from 'react';
import type {PointerEvent,MouseEvent} from 'react';
import type {NumericSpec} from '../domain/numeric';
import {stepNumeric} from '../domain/numeric';
import {useDragTransaction} from './useDragTransaction';

/** A four-pixel dead zone keeps clicks/editing distinct from relative value scrubbing. */
export function useNumericScrub({value,spec,onChange,onSteps,disabled,scopeKey}:{value:number;spec:NumericSpec;onChange(value:number):void;onSteps?(steps:number,modifiers:{shiftKey:boolean;ctrlKey:boolean;metaKey:boolean}):void;disabled?:boolean;scopeKey?:string}){
  const origin=useRef<{x:number;y:number;steps:number;moved:boolean}|null>(null);
  const drag=useDragTransaction({value,scopeKey,enabled:!disabled,onPreview:next=>{if(next!==null&&!onSteps)onChange(next);},onCommit:()=>{},onCancel:onChange});
  const move=(event:PointerEvent<HTMLElement>)=>{
    const start=origin.current;if(!start||drag.current===null)return;
    const distance=event.clientX-start.x-(event.clientY-start.y),steps=Math.trunc(distance/6);
    if(!start.moved&&Math.abs(distance)<4)return;
    start.moved=true;
    const count=steps-start.steps;start.steps=steps;
    let next=drag.current;
    for(let i=0;i<Math.min(Math.abs(count),1000);i++)next=stepNumeric(next,Math.sign(count),spec,event);
    if(count){onSteps?.(count,event);drag.update(next);}
  };
  return {
    onPointerDown:(event:PointerEvent<HTMLElement>)=>{if(event.button===0&&drag.begin(event)){origin.current={x:event.clientX,y:event.clientY,steps:0,moved:false};}},
    onPointerMove:move,
    onPointerUp:(event:PointerEvent<HTMLElement>)=>{move(event);drag.finish(event);},
    onPointerCancel:drag.cancel,onLostPointerCapture:drag.cancel,
    onClickCapture:(event:MouseEvent<HTMLElement>)=>{if(origin.current?.moved){event.preventDefault();event.stopPropagation();}origin.current=null;},
    get moved(){return origin.current?.moved??false;},
  };
}
