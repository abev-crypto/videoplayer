import {useCallback,useEffect,useRef,useState} from 'react';
import {emptyBrowserSession,getBrowserSession,saveBrowserSession} from '../infrastructure/browserSession';
import type {BrowserSessionChoice} from '../infrastructure/browserSession';
function useBrowserSessionDraft(report:(reason:unknown)=>void){
 const [value,setValue]=useState(emptyBrowserSession),[ready,setReady]=useState(false);
 useEffect(()=>{let stopped=false;void getBrowserSession().then(value=>{if(!stopped){setValue(value??emptyBrowserSession);setReady(true);}},reason=>{if(!stopped)report(reason);});return()=>{stopped=true;};},[report]);
 return {value,setValue,ready};
}
/** Settings saves only the choice. Loading media remains a separate explicit action. */
export function useBrowserSessionPreferences(report:(reason:unknown)=>void){
 const draft=useBrowserSessionDraft(report),pending=useRef(Promise.resolve());
 const update=useCallback((next:BrowserSessionChoice)=>{draft.setValue(next);pending.current=pending.current.catch(()=>{}).then(()=>saveBrowserSession(next)).then(()=>{});void pending.current.catch(report);},[draft.setValue,report]);
 const flush=useCallback(()=>pending.current,[]);
 return {...draft,update,flush};
}
/** Own the single save-then-retry transaction; the dialog only renders its state. */
export function useBrowserSessionRetry(retry:()=>Promise<unknown>){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),running=useRef(false);
 const report=useCallback((reason:unknown)=>setError(String(reason)),[]),draft=useBrowserSessionDraft(report);
 const submit=async()=>{if(!draft.ready||!draft.value.browser||running.current)return;running.current=true;setBusy(true);setError('');try{await saveBrowserSession(draft.value);await retry();}catch(reason){report(reason);setBusy(false);}finally{running.current=false;}};
 return {...draft,error,busy,submit};
}
