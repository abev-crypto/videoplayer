import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invokeDesktop } from "./desktop";
export type SettingsSection="appearance"|"controls"|"shortcuts";
export async function openSettings(section:SettingsSection="appearance") {
  if(isTauri())await invokeDesktop("open_settings",{section});
  else window.open(`/?view=settings&section=${section}`,"videotape-settings","width=700,height=650");
}
export const closeSettings=()=>isTauri()?getCurrentWindow().close():window.close();
export async function onSettingsClose(flush:()=>Promise<void>,report:(reason:unknown)=>void){
  if(!isTauri())return()=>{};
  let closing=false;
  return getCurrentWindow().onCloseRequested(async event=>{
    event.preventDefault();if(closing)return;closing=true;
    try{await flush();await getCurrentWindow().destroy();}catch(reason){closing=false;report(reason);}
  });
}
export async function observeSettingsWindow(callback:(open:boolean)=>void) {
  if(!isTauri()){callback(false);return()=>{};}
  let serial=0;
  const unlisten=await listen<boolean>("settings-window-state",event=>{serial++;callback(event.payload);});
  const observed=serial,open=await invokeDesktop<boolean>("settings_window_is_open");if(observed===serial)callback(open);
  return unlisten;
}
export async function observeSettingsSection(callback:(section:SettingsSection)=>void) {
  return isTauri()?listen<SettingsSection>("settings-section",event=>callback(event.payload)):()=>{};
}
export async function observeInterfaceRecovery(callback:()=>void){
  window.addEventListener('videotape-interface-recovery',callback);
  const off=isTauri()?await listen('interface-recovery',callback):()=>{};
  return()=>{window.removeEventListener('videotape-interface-recovery',callback);off();};
}
