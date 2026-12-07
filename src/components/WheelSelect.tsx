import { Children, cloneElement, forwardRef, isValidElement, useCallback, useRef, useState } from "react";
import type { SelectHTMLAttributes } from "react";
import { stepOption } from "../domain/interaction";
import { useWheelSteps } from "../hooks/useWheelSteps";
import { NumericValue } from "./NumericValue";
import type { NumericEditorHandle } from "./NumericValue";
import type { NumericSpec } from "../domain/numeric";
import { numericLabel,stepNumeric } from "../domain/numeric";
import {Choice} from './Controls';
import {useNumericScrub} from '../hooks/useNumericScrub';

export interface WheelSelectProps
  extends Omit<
    SelectHTMLAttributes<HTMLSelectElement>,
    "value" | "defaultValue" | "onChange" | "multiple"
  > {
  value: number;
  onValueChange: (value: number) => void;
  wheelOrder?: "numeric" | "listed";
  onReset?: () => void;
  resetLabel?: string;
  numeric?: NumericSpec;
  scopeKey?: string;
  wheelStep?: number;
  valueLabel?:string;
}

/** A native accessible select with bounded, deliberate mouse-wheel stepping. */
export const WheelSelect = forwardRef<HTMLSelectElement, WheelSelectProps>(
  function WheelSelect(
    { value, onValueChange, wheelOrder = "numeric", onReset, resetLabel, numeric, scopeKey, wheelStep, valueLabel, ...props },
    forwardedRef,
  ) {
    const element = useRef<HTMLSelectElement>(null);
    const [editing,setEditing]=useState(false);
    const editor=useRef<NumericEditorHandle>(null);
    const scrub=useNumericScrub({value,spec:{...(numeric??{min:0,max:1}),step:wheelStep??numeric?.step},onChange:onValueChange,scopeKey,disabled:props.disabled||!numeric||editing});
    const hasCurrentOption = Children.toArray(props.children).some(child =>
      isValidElement<{ value?: string | number }>(child) && Number(child.props.value) === value,
    );
    const optionLabel=(option:number)=>option===value&&valueLabel!==undefined?valueLabel:option===(numeric?.defaultValue??numeric?.magnet)&&resetLabel?resetLabel:`${numericLabel(option,numeric!)}${numeric!.unit??""}`;
    const options=numeric?Children.map(props.children,child=>isValidElement<{value?:string|number;children?:unknown}>(child)&&child.type==='option'&&Number.isFinite(Number(child.props.value))?cloneElement(child,{children:optionLabel(Number(child.props.value))}):child):props.children;
    const currentValue = useRef(value);
    currentValue.current = value;
    const assignRef = useCallback(
      (node: HTMLSelectElement | null) => {
        element.current = node;
        if (typeof forwardedRef === "function") forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      },
      [forwardedRef],
    );
    useWheelSteps(
      element,
      (direction,event) => {
        const values = Array.from(element.current?.options ?? [])
          .filter((option) => !option.disabled && option.value.trim() !== "")
          .map((option) => Number(option.value));
        const next = numeric?stepNumeric(currentValue.current,direction,{...numeric,step:wheelStep??numeric.step},event):stepOption(
          currentValue.current,
          values,
          direction,
          wheelOrder,
        );
        if (next !== currentValue.current) {
          currentValue.current = next;
          onValueChange(next);
        }
      },
      { disabled: props.disabled },
    );
    const select=(
      <Choice
        {...props}
        openOnPointerDown={!numeric}
        ref={assignRef}
        value={value}
        onChange={(event) => {if(!props.disabled)onValueChange(Number(event.currentTarget.value));}}
        onContextMenu={event=>{if(props.disabled)return;props.onContextMenu?.(event);if(numeric&&!event.defaultPrevented){event.preventDefault();event.stopPropagation();editor.current?.open();}}}
        onDoubleClick={event=>{if(props.disabled)return;props.onDoubleClick?.(event);if(numeric&&!event.defaultPrevented){event.preventDefault();event.stopPropagation();editor.current?.open();}}}
        onKeyDown={event=>{if(props.disabled)return;props.onKeyDown?.(event);if(numeric&&event.key==="F2"&&!event.defaultPrevented){event.preventDefault();event.stopPropagation();editor.current?.open();}}}
        onPointerDown={event => {
          if(props.disabled)return;props.onPointerDown?.(event);
          if(numeric&&event.button===0&&!event.defaultPrevented){scrub.onPointerDown(event);return;}
          if (event.defaultPrevented || event.button !== 1 || !onReset || props.disabled) return;
          event.preventDefault();
          event.stopPropagation();
          onReset();
        }}
        onMouseDown={event=>{props.onMouseDown?.(event);if(numeric)event.preventDefault();}}
        onPointerMove={event=>{props.onPointerMove?.(event);scrub.onPointerMove(event);}}
        onPointerUp={event=>{props.onPointerUp?.(event);scrub.onPointerUp(event);}}
        onPointerCancel={scrub.onPointerCancel} onLostPointerCapture={scrub.onLostPointerCapture}
        onClick={event=>{const moved=scrub.moved;scrub.onClickCapture(event);if(numeric){event.preventDefault();if(!moved&&!props.disabled&&event.detail===1)event.currentTarget.showPicker();}props.onClick?.(event);}}
        onAuxClick={event => {
          props.onAuxClick?.(event);
          if (event.button === 1 && onReset) { event.preventDefault(); event.stopPropagation(); }
        }}
      >
        {numeric && !hasCurrentOption && <option value={value}>{optionLabel(value)}</option>}
        {options}
      </Choice>
    );
    return numeric?<span className={`numeric-setting${editing?" is-editing":""}`}>{select}<NumericValue ref={editor} editorOnly focusTarget={()=>element.current} value={value} spec={numeric} scopeKey={scopeKey} label={String(props["aria-label"]??"Setting")} onChange={onValueChange} onReset={onReset} disabled={props.disabled} onEditingChange={setEditing}/></span>:select;
  },
);
