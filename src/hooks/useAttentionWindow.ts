import { useEffect, useState } from "react";
import { observeSettingsWindow } from "../infrastructure/settingsWindow";

/** Attention is owned by app panels, never by ordinary OS focus changes. */
export function useAttentionWindow(enabled:boolean,report:(reason:unknown)=>void){
  const [settings,setSettings]=useState(false),[modal,setModal]=useState(false);
  useEffect(()=>{let stopped=false,dispose:(()=>void)|undefined;void observeSettingsWindow(value=>{if(!stopped)setSettings(value);}).then(value=>{if(stopped)value();else dispose=value;}).catch(report);return()=>{stopped=true;dispose?.();};},[report]);
  useEffect(()=>{if(!enabled)return;const update=()=>setModal(Boolean(document.querySelector('dialog[open]')));
    const observer=new MutationObserver(update);observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});update();return()=>observer.disconnect();},[enabled]);
  return enabled&&(settings||modal);
}
