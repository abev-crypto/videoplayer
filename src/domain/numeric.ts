import { stepAcrossDefault } from './interaction.ts';
export interface NumericSpec {min:number;max:number;step?:number;scale?:number;unit?:string;integer?:boolean;defaultValue?:number;magnet?:number;displayDecimals?:number;inputDecimals?:number}
const precision=(value:number|undefined)=>Number.isFinite(value)?Math.max(0,Math.min(6,Math.floor(value!))):3;
export const numericInputDecimals=(spec:NumericSpec)=>spec.integer?0:precision(spec.inputDecimals??spec.displayDecimals);
const format=(value:number,spec:NumericSpec,decimals:number)=>{
  const shown=value*(spec.scale??1),magnitude=Math.abs(shown),factor=10**decimals;
  return (Math.sign(shown)*Math.round((magnitude+Number.EPSILON*Math.max(1,magnitude)*2)*factor)/factor).toString();
};
/** Formatting never quantizes the owning setting or its persisted value. */
export function numericLabel(value:number,spec:NumericSpec){return format(value,spec,spec.integer?0:precision(spec.displayDecimals));}
export function numericEditLabel(value:number,spec:NumericSpec){return format(value,spec,numericInputDecimals(spec));}
export function isNumericValue(value:number,spec:NumericSpec){return Number.isFinite(value)&&value>=spec.min&&value<=spec.max&&(!spec.integer||Number.isInteger(value));}
/** One finite decimal parser for every setting; bounds stay with the setting owner. */
export function parseNumeric(input:string,spec:NumericSpec):number|null{
  const unit=spec.unit??"";let text=input.trim();
  if(unit&&text.endsWith(unit))text=text.slice(0,-unit.length).trim();
  if(unit==="×"&&/[xX]$/.test(text))text=text.slice(0,-1).trim();
  if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text))return null;
  const shown=Number(text),value=shown/(spec.scale??1),rounded=Number(shown.toFixed(numericInputDecimals(spec)));
  const precise=Math.abs(shown-rounded)<=Number.EPSILON*Math.max(1,Math.abs(shown))*8;
  return isNumericValue(value,spec)&&precise?value:null;
}
export function stepNumeric(value:number,direction:number,spec:NumericSpec,modifiers:{shiftKey?:boolean;ctrlKey?:boolean;metaKey?:boolean}={},minimumStep=0){
  const rawStep=Math.max(minimumStep,(spec.step??1)*(modifiers.ctrlKey||modifiers.metaKey?10:modifiers.shiftKey ? .1 : 1)),step=spec.integer?Math.max(1,Math.floor(rawStep)):rawStep;
  const next=stepAcrossDefault(value,direction*step,spec.min,spec.max,spec.defaultValue??spec.magnet);
  return spec.integer?Math.round(next):Number(next.toFixed(9));
}
/** An editor step must reach a value its declared input precision can express. */
export function stepNumericInput(value:number,direction:number,spec:NumericSpec,modifiers:{shiftKey?:boolean;ctrlKey?:boolean;metaKey?:boolean}={}){
  return stepNumeric(value,direction,spec,modifiers,10**-numericInputDecimals(spec)/(spec.scale??1));
}
