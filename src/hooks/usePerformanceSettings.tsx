import {createContext,useCallback,useContext,useEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {performanceSettings,defaultPerformance} from '../infrastructure/performance';
import type {PerformancePreferences,PerformanceSnapshot} from '../shared/performance';
const Context=createContext({...defaultPerformance,ready:true});
export function usePerformancePreferences(report:(reason:unknown)=>void){
  const [value,setValue]=useState(defaultPerformance),[loaded,setLoaded]=useState(false),current=useRef(value),pending=useRef(Promise.resolve());
  const accept=useCallback((next:PerformanceSnapshot)=>{if(!next?.preferences||!next.allocation){setLoaded(true);return;}if(next.revision>=current.current.revision){current.current=next;setValue(next);}setLoaded(true);},[]);
  useEffect(()=>{let stopped=false,dispose:(()=>void)|undefined;void(async()=>{dispose=await performanceSettings.observe(next=>{if(!stopped)accept(next);});if(stopped){dispose();return;}const next=await performanceSettings.get();if(!stopped)accept(next);})().catch(reason=>{report(reason);if(!stopped){setValue({...defaultPerformance,allocation:{packetMiB:64,reverseMiB:128,sequenceMiB:16,thumbnailMiB:4}});setLoaded(true);}});return()=>{stopped=true;dispose?.();};},[accept,report]);
  const update=useCallback((patch:Partial<PerformancePreferences>)=>{pending.current=pending.current.catch(()=>{}).then(async()=>accept(await performanceSettings.patch(patch)));void pending.current.catch(report);},[accept,report]);
  const flush=useCallback(()=>pending.current,[]);
  return{value,loaded,update,flush};
}
export function PerformanceProvider({children}:{children:ReactNode}){const report=useCallback((e:unknown)=>console.error(e),[]);const settings=usePerformancePreferences(report);return <Context.Provider value={{...settings.value,ready:settings.loaded}}>{children}</Context.Provider>;}
export const usePerformanceSettings=()=>useContext(Context);
