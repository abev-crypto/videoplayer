import {useEffect,useState} from 'react';
import type {ReactNode} from 'react';
import {NotificationText} from './NotificationText';
import {CommandButton} from './Controls';

/** Dismissing the visual toast never clears the owner's failure/retry state. */
export function Notification({text,error,children,onDismiss,delay=6000,revision=0}:{text:string;error:boolean;children?:ReactNode;onDismiss():void;delay?:number;revision?:number}){
  const [hover,setHover]=useState(false),[focused,setFocused]=useState(false),[phase,setPhase]=useState<'visible'|'fading'|'hidden'>('visible');
  useEffect(()=>{
    setPhase('visible');
    if(hover||focused)return;
    const fade=setTimeout(()=>setPhase('fading'),delay),hide=setTimeout(()=>setPhase('hidden'),delay+180);
    return()=>{clearTimeout(fade);clearTimeout(hide);};
  },[text,error,hover,focused,delay,revision]);
  return <div hidden={phase==='hidden'} className={`notification ${error?'is-error':''} ${phase==='fading'?'is-fading':''}`} role={error?'alert':'status'}
    onPointerEnter={()=>{setHover(true);setPhase('visible');}} onPointerLeave={()=>setHover(false)}
    onFocusCapture={()=>setFocused(true)} onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setFocused(false);}}>
    <NotificationText text={text} error={error}/>{children}
    <CommandButton icon="close" label="Dismiss notification" onClick={onDismiss}/>
  </div>;
}
