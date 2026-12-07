import React from 'react';
import {createRoot} from 'react-dom/client';
import {App} from '/src/App.tsx';
import {SettingsWindow} from '/src/components/SettingsWindow.tsx';
import {desktop} from '/src/infrastructure/desktop.ts';
import {nativePlayback} from '/src/infrastructure/nativePlayback.ts';
import {installInterfaceNative} from './interfaceNative.js';
import '/src/styles.css';
import '/src/components/render.css';

let serial=0;const sources=new Map();
window.prefs={barsVisibility:'always',simpleBarsVisibility:'always',snapStep:'frame'};
window.calls={open:[],saved:[],views:[],thumbnails:[],decoders:0};
window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};window.callbacks={};window.listeners={};window.isTauri=true;
window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback:callback=>{window.callbacks[++serial]=callback;return serial},unregisterCallback:id=>delete window.callbacks[id],invoke:async(command,args)=>{
 if(command==='plugin:event|listen'){(window.listeners[args.event]??=[]).push(args.handler);return args.handler}
 if(command==='plugin:event|unlisten'){window.listeners[args.event]=(window.listeners[args.event]??[]).filter(id=>id!==args.eventId);return}
 if(command==='plugin:window|is_maximized'||command==='plugin:window|is_fullscreen')return false;
}};
window.emit=(event,payload)=>{for(const id of window.listeners[event]??[])window.callbacks[id]?.({event,id,payload})};
const review=()=>({version:1,markers:[],annotations:[],loop:{start:null,end:null,enabled:false,mode:'all'}});
const media=path=>{const value={id:'source-'+(++serial),path,playbackPath:path,name:path.split('/').at(-1),srcUrl:location.origin+'/output/slider-pointer-browser/frames.mp4?'+serial,size:1024,duration:10,width:160,height:90,fps:30,codec:'h264',hasAudio:false,canProbe:true,converted:false};sources.set(value.id,value);return value};
const session=path=>({media:media(path),review:review(),position:0});
Object.assign(desktop,{openPath:async path=>session(path),openMedia:async()=>session('C:/B.mp4'),takePendingFiles:async()=>['C:/A.mp4'],inspectSequence:async()=>null,getPosition:async()=>0,savePosition:async()=>{},saveReview:async()=>{},releaseMedia:async()=>{},cancelOperation:async()=>{},onProgress:()=>()=>{},getRecentFiles:async()=>[],rememberRecent:async()=>[],clearRecentFiles:async()=>[],listSiblingVideos:async()=>[],getAlwaysOnTop:async()=>false,
 getSourceView:async id=>({key:id,view:{zoom:1,focus:{x:.5,y:.5},flipX:false}}),saveSourceView:async()=>{},retainMedia:async id=>({...sources.get(id),id:'lease-'+(++serial)}),waveform:async()=>({duration:10,peaks:[]}),
 thumbnail:async()=> 'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="#888"/></svg>'),
});
nativePlayback.capabilities=async()=>({available:false});
const settings=installInterfaceNative(desktop,'slider-pointer-prefs');
window.controlFocus=[];document.addEventListener('focusin',event=>{if(event.target instanceof Element&&event.target.closest('.app')&&event.target.matches('button,summary,select,input[type="range"],[role="slider"]'))window.controlFocus.push(event.target.getAttribute('aria-label'))},true);
createRoot(document.getElementById('root')).render(React.createElement(settings?SettingsWindow:App));
