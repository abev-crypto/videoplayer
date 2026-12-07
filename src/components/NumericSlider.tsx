import { useRef } from "react";
import type { NumericSpec } from "../domain/numeric";
import { numericLabel, stepNumeric } from "../domain/numeric";
import { useDragTransaction } from "../hooks/useDragTransaction";
import { useWheelSteps } from "../hooks/useWheelSteps";
import { NumericValue } from "./NumericValue";
import { RangeField } from './Controls';

interface Props { label:string;value:number;spec:NumericSpec;onChange(value:number):void;onPreview?(value:number):void;onCancel?(value:number):void;onReset?():void;disabled?:boolean;className?:string;scopeKey?:string }
/** A shared rectangular range and exact-value editor; pointer drafts commit once. */
export function NumericSlider({label,value,spec,onChange,onPreview,onCancel,onReset,disabled,className="",scopeKey}:Props){
  const range=useRef<HTMLInputElement>(null),current=useRef(value);current.current=value;
  const drag=useDragTransaction({value,scopeKey,enabled:!disabled,preventDefault:false,
    onPreview:next=>{if(next!==null)onPreview?.(next);},onCommit:onChange,onCancel:original=>{onPreview?.(original);onCancel?.(original);}});
  const shown=drag.preview??value;
  useWheelSteps(range,(direction,event)=>{const next=stepNumeric(drag.current??current.current,direction,spec,event);current.current=next;if(drag.current!==null)drag.update(next);else onChange(next);},{disabled});
  return <span className={`numeric-slider ${className}`} onPointerDownCapture={event=>{if(event.target===range.current&&event.button===1&&onReset&&!disabled){event.preventDefault();event.stopPropagation();drag.cancel();onReset();}}}
    onAuxClick={event=>{if(event.button===1&&onReset){event.preventDefault();event.stopPropagation();}}}>
    <RangeField ref={range} aria-label={label} aria-valuetext={`${numericLabel(shown,spec)}${spec.unit??""}`} min={spec.min} max={spec.max} step={spec.integer?1:"any"} value={shown} disabled={disabled}
      onPointerDown={event=>drag.begin(event)} onPointerUp={event=>drag.finish(event)} onPointerCancel={drag.cancel} onLostPointerCapture={drag.cancel} onBlur={drag.cancel}
      onKeyDown={event=>{if(disabled)return;drag.allowNativeKeyboard(event);if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(event.key))return;event.preventDefault();event.stopPropagation();const next=event.key==="Home"?spec.min:event.key==="End"?spec.max:stepNumeric(drag.current??current.current,["ArrowRight","ArrowUp"].includes(event.key)?1:-1,spec,event);if(drag.current!==null)drag.update(next);else onChange(next);}}
      onValueChange={next=>{if(disabled||drag.nativeChangeBlocked)return;if(drag.current!==null)drag.update(next);else onChange(next);}}/>
    <NumericValue label={label} value={shown} spec={spec} disabled={disabled} onChange={onChange} onReset={onReset} scopeKey={scopeKey}/>
  </span>;
}
