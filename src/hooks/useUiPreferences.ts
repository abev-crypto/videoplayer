import { useCallback, useEffect, useRef, useState } from "react";
import { desktop } from "../infrastructure/desktop";
import { defaultUiPreferences, nextAccent, normalizeUiPreferences } from "../domain/chromePreferences";
import { applyUiPatch, recoveryUiPatch } from "../domain/uiPreferences";
import type { UiPreferences, UiPreferencesPatch, UiPreferencesSnapshot } from "../shared/contracts";

/** Rust owns the persisted value/revision. Each window keeps only its view and
 * unacknowledged field patches, preserving simultaneous edits in other windows. */
export function useUiPreferences(report: (reason: unknown) => void) {
  const [value,setValue]=useState<UiPreferences>(defaultUiPreferences);
  const base=useRef(value),current=useRef(value),serverRevision=useRef(-1);
  const pending=useRef<Array<{id:number;patch:UiPreferencesPatch}>>([]),serial=useRef(0);
  const saves=useRef(Promise.resolve()),ready=useRef(Promise.resolve()),nativePatches=useRef(false),mounted=useRef(true);
  const render=useCallback(()=>{
    const next=pending.current.reduce((state,item)=>applyUiPatch(state,item.patch),base.current);
    current.current=next;if(mounted.current)setValue(next);
  },[]);
  const accept=useCallback((snapshot:UiPreferencesSnapshot)=>{
    if(!snapshot?.preferences||!Number.isFinite(snapshot.revision))return;
    if(snapshot.revision>=serverRevision.current){serverRevision.current=snapshot.revision;base.current=normalizeUiPreferences(snapshot.preferences);}
    render();
  },[render]);
  useEffect(()=>{
    mounted.current=true;let stopped=false,dispose:(()=>void)|undefined;
    ready.current=(async()=>{
      const listener=await desktop.onUiPreferences(accept).catch(()=>()=>{});
      if(stopped){listener();return;}dispose=listener;
      const snapshot=await desktop.getUiPreferencesSnapshot().catch(()=>null);
      if(stopped)return;
      if(snapshot?.preferences&&Number.isFinite(snapshot.revision)){nativePatches.current=true;accept(snapshot);}
      else{nativePatches.current=false;base.current=normalizeUiPreferences(await desktop.getUiPreferences());if(!stopped)render();}
    })().catch(report);
    return()=>{stopped=true;mounted.current=false;dispose?.();};
  },[accept,render,report]);
  const drain=useCallback(async()=>{
    await ready.current;
    while(pending.current.length){
      const item=pending.current[0];
      if(nativePatches.current){
        try{
          const snapshot=await desktop.patchUiPreferences(item.patch);
          pending.current=pending.current.filter(entry=>entry.id!==item.id);accept(snapshot);
        }catch(reason){
          if(!String(reason).includes('Shortcut conflict:'))throw reason;
          pending.current=pending.current.filter(entry=>entry.id!==item.id);
          accept(await desktop.getUiPreferencesSnapshot());report(reason);
        }
      }else{
        const next=applyUiPatch(base.current,item.patch),saved=await desktop.setUiPreferences(next);
        base.current=normalizeUiPreferences(saved??next);pending.current=pending.current.filter(entry=>entry.id!==item.id);render();
      }
    }
  },[accept,render,report]);
  const update=useCallback((patch:UiPreferencesPatch)=>{
    pending.current.push({id:++serial.current,patch});render();
    saves.current=saves.current.catch(()=>{}).then(drain);void saves.current.catch(report);
  },[drain,render,report]);
  const flush=useCallback(async()=>{
    for(;;){const tail=saves.current;await tail.catch(()=>{});if(pending.current.length)await drain();if(tail===saves.current&&!pending.current.length)return;}
  },[drain]);
  const setHudPosition=useCallback((id:string,position:{x:number;y:number})=>update({hudUpdates:{[id]:position}}),[update]);
  const recover=useCallback(async()=>{await flush();if(nativePatches.current)accept(await desktop.recoverUiPreferences());else{update(recoveryUiPatch);await flush();window.dispatchEvent(new Event('videotape-interface-recovery'));}},[accept,flush,update]);
  const whenReady = useCallback(async () => { await ready.current; return current.current; }, []);
  return{value,whenReady,update,flush,setHudPosition,recover,
    randomAccent:()=>update({accent:nextAccent(current.current.accent)}),resetAccent:()=>update({accent:defaultUiPreferences.accent}),
    resetPosition:()=>update({floatingPosition:defaultUiPreferences.floatingPosition}),
  };
}
