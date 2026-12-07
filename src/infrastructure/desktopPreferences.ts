import {isTauri} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
export function onAlwaysOnTop(callback:(value:boolean)=>void):Promise<()=>void>{return isTauri()?listen<boolean>('always-on-top-changed',event=>callback(event.payload)):Promise.resolve(()=>{});}
