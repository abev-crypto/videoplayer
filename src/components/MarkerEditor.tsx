import {CommandButton,TextArea,Choice} from './Controls';
import { useEffect, useRef, useState } from "react";
import type { Marker,MarkerColor } from "../shared/contracts";
import { TimeValue } from "./TimeDisplay";
import { Icon } from "./Icon";
export function MarkerEditor({marker,onSave,onClose}:{marker:Marker;onSave(patch:{text:string;color:MarkerColor}):void;onClose():void}){
  const dialog=useRef<HTMLDialogElement>(null),[text,setText]=useState(marker.text),[color,setColor]=useState(marker.color);
  useEffect(()=>{dialog.current?.showModal();},[]);
  return <dialog ref={dialog} className="marker-edit-dialog" aria-label="Edit marker" onCancel={event=>{event.preventDefault();onClose();}}><form onSubmit={event=>{event.preventDefault();onSave({text,color});onClose();}}>
    <header><strong>Edit marker</strong><TimeValue seconds={marker.time}/><CommandButton label="Close marker editor" variant="icon" type="button" aria-label="Close marker editor" onClick={onClose}><Icon name="close" size={16}/></CommandButton></header>
    <TextArea aria-label="Marker text" value={text} onChange={event=>setText(event.target.value)} autoFocus rows={4}/>
    <footer><Choice aria-label="Marker color" value={color} onChange={event=>setColor(event.target.value as MarkerColor)}>{(['amber','lime','blue','rose'] as const).map(value=><option key={value}>{value}</option>)}</Choice><CommandButton label="Cancel" type="button" onClick={onClose}>Cancel</CommandButton><CommandButton label="Save" type="submit">Save</CommandButton></footer>
  </form></dialog>;
}
