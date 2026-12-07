import {useRef,useState} from 'react';
import {NumericSlider} from './NumericSlider';
import {CommandButton} from './Controls';
import {usePopupDismiss} from '../hooks/usePopupDismiss';
import {useWheelSteps} from '../hooks/useWheelSteps';
import {numericLabel,stepNumeric} from '../domain/numeric';
const fpsSpec={min:.1,max:240,step:1,unit:' fps',defaultValue:24,displayDecimals:3,inputDecimals:3};

export function SequenceFpsControl({fps,disabled,onChange}:{fps:number;disabled:boolean;onChange(value:number):Promise<void>}){
 const root=useRef<HTMLDivElement>(null),button=useRef<HTMLButtonElement>(null),current=useRef(fps),[open,setOpen]=useState(false);current.current=fps;
 useWheelSteps(button,(direction,event)=>{current.current=stepNumeric(current.current,direction,fpsSpec,event);void onChange(current.current);},{disabled});
 usePopupDismiss({open,regions:()=>[root.current],onClose:()=>setOpen(false),dismissOnEscape:true});
 return <div ref={root} className="sequence-fps-menu">
  <CommandButton ref={button} label="Sequence frame rate" retainFocus aria-expanded={open} aria-haspopup="dialog" disabled={disabled} onClick={()=>setOpen(value=>!value)}>{numericLabel(fps,fpsSpec)} fps</CommandButton>
  {open&&<div className="popover" role="dialog" aria-label="Sequence frame rate"><NumericSlider label="Sequence FPS" value={fps} spec={fpsSpec} disabled={disabled} onChange={value=>void onChange(value)} onReset={()=>void onChange(24)}/></div>}
 </div>;
}
