import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { invokeDesktop } from "./desktop";
import { defaultInteractionPreferences, normalizeInteractionPreferences } from "../domain/interactionPreferences";
import type { InteractionPreferences, InteractionPreferencesSnapshot } from "../domain/interactionPreferences";
const key='videotape-interaction-preferences';
const browserSnapshot=():InteractionPreferencesSnapshot=>{try{const saved=JSON.parse(localStorage.getItem(key)??'null');return{preferences:normalizeInteractionPreferences(saved?.preferences??saved),revision:Number.isFinite(saved?.revision)?saved.revision:0};}catch{return{preferences:defaultInteractionPreferences,revision:0};}};
export const interactionPreferences={
  get:()=>isTauri()?invokeDesktop<InteractionPreferencesSnapshot>('get_interaction_preferences'):Promise.resolve(browserSnapshot()),
  patch:async(patch:Partial<InteractionPreferences>)=>{
    if(isTauri())return invokeDesktop<InteractionPreferencesSnapshot>('patch_interaction_preferences',{patch});
    const current=browserSnapshot(),next={preferences:normalizeInteractionPreferences({...current.preferences,...patch}),revision:current.revision+1};localStorage.setItem(key,JSON.stringify(next));window.dispatchEvent(new CustomEvent(key,{detail:next}));return next;
  },
  observe:async(callback:(snapshot:InteractionPreferencesSnapshot)=>void)=>{
    if(isTauri())return listen<InteractionPreferencesSnapshot>('interaction-preferences-changed',event=>callback(event.payload));
    const local=(event:Event)=>callback((event as CustomEvent<InteractionPreferencesSnapshot>).detail),storage=(event:StorageEvent)=>{if(event.key===key)callback(browserSnapshot());};
    window.addEventListener(key,local);window.addEventListener('storage',storage);return()=>{window.removeEventListener(key,local);window.removeEventListener('storage',storage);};
  },
};
