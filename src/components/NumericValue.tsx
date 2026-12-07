import { forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { numericLabel, numericEditLabel, numericInputDecimals, isNumericValue, parseNumeric, stepNumeric, stepNumericInput } from "../domain/numeric";
import type { NumericSpec } from "../domain/numeric";
import { useWheelSteps } from "../hooks/useWheelSteps";
import { observeInterfaceRecovery } from "../infrastructure/settingsWindow";
import "./numeric.css";
import {CommandButton,TextField,useControlFocus} from './Controls';
import {useNumericScrub} from '../hooks/useNumericScrub';

export interface NumericEditorHandle { open(): void }
interface Props {
  value:number;spec:NumericSpec;label:string;onChange(value:number):void;onReset?():void;
  disabled?:boolean;trigger?:ReactNode;editorOnly?:boolean;focusTarget?():HTMLElement|null;onEditingChange?(editing:boolean):void;
  scopeKey?:string;
}
/** Values remain compact; explicit mouse/keyboard entry opens a local, validated draft. */
export const NumericValue = forwardRef<NumericEditorHandle, Props>(function NumericValue({value,spec,label,onChange,onReset,disabled,trigger,editorOnly,focusTarget,onEditingChange,scopeKey},ref){
  const focusPolicy=useControlFocus();
  const root=useRef<HTMLSpanElement>(null),input=useRef<HTMLInputElement>(null),button=useRef<HTMLButtonElement>(null),errorId=useId();
  const [editing,setEditing]=useState(false),[draft,setDraft]=useState(""),[invalid,setInvalid]=useState(false);
  const mounted=useRef(false),draftScope=useRef<{key?:string;value:number|null;modified:boolean;derived:boolean}|null>(null);
  const activeEditing=editing&&draftScope.current!==null&&draftScope.current.key===scopeKey;
  const current=useRef({value,spec,editing:activeEditing,draft,scopeKey,disabled});current.current={value,spec,editing:activeEditing,draft,scopeKey,disabled};
  const close=(restore=false)=>{const previous=document.activeElement,scope=current.current.scopeKey;current.current.editing=false;draftScope.current=null;setEditing(false);setInvalid(false);onEditingChange?.(false);if(restore)requestAnimationFrame(()=>{if(mounted.current&&current.current.scopeKey===scope&&(document.activeElement===previous||document.activeElement===document.body))(focusPolicy.playback?focusPolicy.target?.():(focusTarget?.()??button.current))?.focus({preventScroll:true});});};
  const open=()=>{if(disabled)return;draftScope.current={key:scopeKey,value,modified:false,derived:false};current.current.editing=true;current.current.draft=numericEditLabel(value,spec);setDraft(current.current.draft);setInvalid(false);setEditing(true);onEditingChange?.(true);};
  useImperativeHandle(ref,()=>({open}));
  const scrub=useNumericScrub({value,spec,onChange,disabled:disabled||activeEditing||editorOnly,scopeKey});
  const commit=(restore=false)=>{const draft=draftScope.current;if(!mounted.current||!current.current.editing||current.current.disabled||!draft||draft.key!==current.current.scopeKey)return false;if(!draft.modified){close(restore);return true;}const next=draft.derived?draft.value:parseNumeric(current.current.draft,current.current.spec);if(next===null||!isNumericValue(next,current.current.spec)){setInvalid(true);return false;}onChange(next);close(restore);return true;};
  const stepDraft=(direction:number,modifiers:{shiftKey?:boolean;ctrlKey?:boolean;metaKey?:boolean})=>{
    const state=current.current,draft=draftScope.current;if(!draft||state.disabled)return;
    const next=stepNumericInput(draft.value??state.value,direction,state.spec,modifiers);
    draft.value=next;draft.modified=true;draft.derived=true;state.draft=numericEditLabel(next,state.spec);setDraft(state.draft);setInvalid(false);
  };
  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;current.current.editing=false;draftScope.current=null;};},[]);
  useLayoutEffect(()=>{if(draftScope.current&&draftScope.current.key!==scopeKey)close();},[scopeKey]);
  useEffect(()=>{if(activeEditing){input.current?.focus();input.current?.select();}},[activeEditing]);
  useEffect(()=>{if(disabled)close();},[disabled]);
  useEffect(()=>{
    if(!activeEditing)return;let stopped=false,dispose:(()=>void)|undefined;
    void observeInterfaceRecovery(()=>{if(!stopped)close();}).then(off=>{if(stopped)off();else dispose=off;});
    return()=>{stopped=true;dispose?.();};
  },[activeEditing]);
  useWheelSteps(root,(direction,event)=>{
    const state=current.current;if(state.editing){stepDraft(direction,event);return;}const next=stepNumeric(state.value,direction,state.spec,event);state.value=next;onChange(next);
  },{disabled});
  return <span ref={root} className={`numeric-value${activeEditing?" is-editing":""}${editorOnly?" is-editor-only":""}`}
    onContextMenu={event=>{event.preventDefault();event.stopPropagation();open();}}
    onDoubleClick={event=>{event.preventDefault();event.stopPropagation();open();}}
    onPointerMove={scrub.onPointerMove} onPointerUp={scrub.onPointerUp} onPointerCancel={scrub.onPointerCancel} onLostPointerCapture={scrub.onLostPointerCapture} onClickCapture={scrub.onClickCapture}
    onPointerDown={event=>{if(event.button===1&&onReset&&!disabled){event.preventDefault();event.stopPropagation();close();onReset();}else if(!activeEditing&&!editorOnly)scrub.onPointerDown(event);}}
    onAuxClick={event=>{if(event.button===1&&onReset){event.preventDefault();event.stopPropagation();}}}>
    {activeEditing?<TextField variant="numeric" ref={input} type="text" data-numeric-editor inputMode="decimal" aria-label={`${label} value`} aria-invalid={invalid||undefined} aria-describedby={invalid?errorId:undefined}
      value={draft}
      onContextMenu={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()}
      onChange={event=>{if(current.current.disabled)return;current.current.draft=event.target.value;const draft=draftScope.current;if(draft){draft.modified=true;draft.derived=false;draft.value=parseNumeric(event.target.value,current.current.spec);}setDraft(event.target.value);setInvalid(false);}}
      onBlur={()=>{if(current.current.editing)close();}}
      onKeyDown={event=>{if(current.current.disabled)return;if(event.key==="Enter"){event.preventDefault();event.stopPropagation();commit(true);}else if(event.key==="Escape"){event.preventDefault();event.stopPropagation();close(true);}else if(["ArrowUp","ArrowDown"].includes(event.key)){event.preventDefault();event.stopPropagation();stepDraft(event.key==="ArrowUp"?1:-1,event);}}}/>
      :!editorOnly&&<CommandButton ref={button} retainFocus variant="number" label={label} type="button" disabled={disabled} aria-label={`Enter exact ${label}`}
        onClick={event=>{if(event.detail===0)open();}}><span className="numeric-text">{trigger??`${numericLabel(value,spec)}${spec.unit??""}`}</span></CommandButton>}
    {activeEditing&&invalid&&<span id={errorId} className="numeric-error" role="alert">Enter {numericInputDecimals(spec)===0?"a whole number":`a number with up to ${numericInputDecimals(spec)} decimal places`} from {numericEditLabel(spec.min,spec)} to {numericEditLabel(spec.max,spec)}{spec.unit??""}.</span>}
  </span>;
});

