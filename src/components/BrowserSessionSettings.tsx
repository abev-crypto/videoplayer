import {useEffect,useRef} from 'react';
import {Choice,TextField,CommandButton} from './Controls';
import {emptyBrowserSession} from '../infrastructure/browserSession';
import type {BrowserSessionChoice} from '../infrastructure/browserSession';
import {useBrowserSessionPreferences,useBrowserSessionRetry} from '../hooks/useBrowserSessionPreferences';
import browsers from '../shared/browserSessionBrowsers.json';
function BrowserSessionFields({value,ready,onChange}:{value:BrowserSessionChoice;ready:boolean;onChange(value:BrowserSessionChoice):void}){
 return <><label className="settings-row"><span>Browser</span><Choice aria-label="URL sign-in browser" disabled={!ready} value={value.browser} onChange={e=>onChange({...value,browser:e.target.value})}><option value="">None</option>{browsers.map(browser=><option key={browser} value={browser}>{browser[0].toUpperCase()+browser.slice(1)}</option>)}</Choice></label>
 <label className="settings-row"><span>Profile</span><TextField aria-label="URL sign-in profile" disabled={!ready||!value.browser} placeholder="Default / Profile 1 / folder path" maxLength={1024} value={value.profile} onChange={e=>onChange({...value,profile:e.target.value})}/></label>
 <p className="settings-hint">Used only when you choose Retry with browser sign-in. The browser/profile choice is remembered; cookies are not saved by Videotape. Check that this profile can play the URL. Browser protection or site restrictions may prevent access.</p></>;
}
export function BrowserSessionSettings({registerFlush,report}:{registerFlush:(flush:()=>Promise<void>)=>()=>void;report(reason:unknown):void}){
 const {value,ready,update,flush}=useBrowserSessionPreferences(report);
 useEffect(()=>registerFlush(flush),[registerFlush,flush]);
 return <section aria-label="URL sign-in settings"><h2>URL sign-in</h2><BrowserSessionFields value={value} ready={ready} onChange={update}/><CommandButton label="Clear browser sign-in choice" disabled={!ready} className="settings-action" onClick={()=>update(emptyBrowserSession)}>Clear choice</CommandButton></section>;
}
export function BrowserSessionRetry({onCancel,onRetry}:{onCancel():void;onRetry():Promise<unknown>}){
 const ref=useRef<HTMLDialogElement>(null),{value,setValue,ready,busy,error,submit}=useBrowserSessionRetry(onRetry);
 useEffect(()=>{ref.current?.showModal();},[]);
 return <dialog ref={ref} className="browser-session-dialog" aria-labelledby="browser-retry-title" onCancel={event=>{event.preventDefault();if(!busy)onCancel();}}><form onSubmit={event=>{event.preventDefault();void submit();}}><h2 id="browser-retry-title">Retry with browser sign-in</h2><BrowserSessionFields value={value} ready={ready&&!busy} onChange={setValue}/>{error&&<p role="alert">{error}</p>}<div className="edit-actions"><CommandButton label="Cancel browser retry" type="button" disabled={busy} onClick={onCancel}>Cancel</CommandButton><CommandButton label="Retry with browser sign-in" type="submit" disabled={!ready||!value.browser||busy}>Retry</CommandButton></div></form></dialog>;
}
