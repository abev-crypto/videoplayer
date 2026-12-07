import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { defaultInteractionPreferences,normalizeInteractionPreferences } from "../domain/interactionPreferences";
import type { InteractionPreferences, InteractionPreferencesSnapshot } from "../domain/interactionPreferences";
import { interactionPreferences } from "../infrastructure/interactionPreferences";
import { interactionSeekRequest, seekAmount } from "../domain/interaction";
import type { SeekModifiers } from "../domain/interaction";
import type { Player } from "./usePlayer";
const Context=createContext<InteractionPreferences|null>(null);
export function InteractionPreferencesProvider({value,children}:{value:InteractionPreferences;children:ReactNode}){return <Context.Provider value={value}>{children}</Context.Provider>;}
export const useInteractionSettings=()=>useContext(Context);
/** Field patches are serialized by the native store; windows subscribe before reading. */
export function useInteractionPreferences(report:(reason:unknown)=>void){
  const[value,setValue]=useState(defaultInteractionPreferences),[loaded,setLoaded]=useState(false),base=useRef(value),revision=useRef(-1),mounted=useRef(true),pending=useRef<Array<{id:number;patch:Partial<InteractionPreferences>}>>([]),serial=useRef(0),queue=useRef(Promise.resolve()),ready=useRef(Promise.resolve());
  const render=useCallback(()=>{if(mounted.current)setValue(pending.current.reduce((next,item)=>({...next,...item.patch}),base.current));},[]);
  const accept=useCallback((snapshot:InteractionPreferencesSnapshot)=>{if(!snapshot?.preferences)return;if(snapshot.revision>=revision.current){base.current=normalizeInteractionPreferences(snapshot.preferences);revision.current=snapshot.revision;}if(mounted.current)setLoaded(true);render();},[render]);
  useEffect(()=>{mounted.current=true;let stopped=false,dispose:(()=>void)|undefined;ready.current=(async()=>{const off=await interactionPreferences.observe(accept);if(stopped){off();return;}dispose=off;const snapshot=await interactionPreferences.get();if(!stopped)accept(snapshot);})().catch(reason=>{report(reason);if(!stopped&&mounted.current)setLoaded(true);});return()=>{stopped=true;mounted.current=false;dispose?.();};},[accept,report]);
  const drain=useCallback(async()=>{await ready.current;while(pending.current.length){const item=pending.current[0],snapshot=await interactionPreferences.patch(item.patch);pending.current=pending.current.filter(entry=>entry.id!==item.id);accept(snapshot);}},[accept]);
  const update=useCallback((patch:Partial<InteractionPreferences>)=>{pending.current.push({id:++serial.current,patch});render();queue.current=queue.current.catch(()=>{}).then(drain);void queue.current.catch(report);},[drain,render,report]);
  return{value,loaded,update,flush:useCallback(async()=>{for(;;){const tail=queue.current;await tail.catch(()=>{});if(pending.current.length)await drain();if(tail===queue.current&&!pending.current.length)return;}},[drain])};
}
export function useConfiguredSeek(player:Player,fallbackSeconds=5,target:'seek'|'wheel'='seek'){
  const settings=useInteractionSettings();
  return(direction:-1|1,modifiers:SeekModifiers={})=>{
    if(!settings){player.seekSeconds(direction*seekAmount(modifiers,fallbackSeconds));return;}
    const request=interactionSeekRequest(settings,direction,modifiers,target);if(request.unit==='frames')void player.stepFrames(request.amount);else player.seek(player.getCurrentTime()+request.amount,{coalesce:true});
  };
}
