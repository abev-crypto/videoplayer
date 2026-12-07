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
window.prefs=JSON.parse(localStorage.getItem('presentation-prefs')||'null')||{};
 window.calls={open:[],saved:[],thumbnails:[],views:[],decoders:0};window.sourceViews={};
window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};window.callbacks={};window.listeners={};window.isTauri=true;
window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback:callback=>{window.callbacks[++serial]=callback;return serial},unregisterCallback:id=>delete window.callbacks[id],invoke:async(command,args)=>{
 if(command==='plugin:event|listen'){(window.listeners[args.event]??=[]).push(args.handler);return args.handler}
 if(command==='plugin:event|unlisten'){window.listeners[args.event]=(window.listeners[args.event]??[]).filter(id=>id!==args.eventId);return}
 if(command==='plugin:window|is_maximized'||command==='plugin:window|is_fullscreen')return false;
}};
window.emit=(event,payload)=>{for(const id of window.listeners[event]??[])window.callbacks[id]?.({event,id,payload})};
window.A='C:/project/Long_Project_'.repeat(1)+'A.mov';window.B='C:/project/B.mp4';window.nextOpen=window.B;
const review=()=>({version:1,markers:[],annotations:[],loop:{start:null,end:null,enabled:false,mode:'all'}});
const media=path=>{const value={id:'source-'+(++serial),path,playbackPath:path,name:path.split('/').at(-1),srcUrl:location.origin+'/output/review-presentation-browser/video.mp4?'+serial,size:1024*1024,duration:10,width:320,height:180,fps:30,codec:'h264',hasAudio:false,canProbe:true,converted:false,fileDetails:{createdAt:1700000000000,modifiedAt:1700000000000,recordedAt:'2020-01-02T03:04:05Z',frameRate:30000/1001}};sources.set(value.id,value);return value;};
const session=path=>({media:media(path),review:review(),position:0});
Object.assign(desktop,{openPath:async path=>{window.calls.open.push(path);return session(path)},openMedia:async()=>session(window.nextOpen),takePendingFiles:async()=>[window.A],inspectSequence:async()=>null,getPosition:async()=>0,savePosition:async()=>{},saveReview:async()=>{},releaseMedia:async()=>{},cancelOperation:async()=>{},onProgress:()=>()=>{},getRecentFiles:async()=>[],rememberRecent:async()=>[],clearRecentFiles:async()=>[],listSiblingVideos:async()=>[],getAlwaysOnTop:async()=>false,
 getSourceView:async id=>({key:id,view:window.sourceViews[id]??{zoom:1,focus:{x:.5,y:.5},flipX:false}}),saveSourceView:async(key,view)=>{window.sourceViews[key]=structuredClone(view);window.calls.views.push(structuredClone(view))},setQuality:async(id,height)=>({...sources.get(id),height:height||sources.get(id).height,quality:height}),retainMedia:async id=>({...sources.get(id),id:'lease-'+(++serial)}),waveform:async()=>({duration:10,peaks:[]}),
 thumbnail:async(id,time)=>{window.calls.thumbnails.push({id,time});return'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="${time<5?'#ff2020':'#2020ff'}"/></svg>`)},
});
nativePlayback.capabilities=async()=>({available:false});
const settings=installInterfaceNative(desktop,'presentation-prefs');
createRoot(document.getElementById('root')).render(React.createElement(settings?SettingsWindow:App));
