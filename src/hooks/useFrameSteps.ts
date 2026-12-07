import { useCallback, useEffect, useRef } from "react";
import type { MediaInfo } from "../shared/contracts";
import type { PlaybackRange } from "../domain/playbackRange";
import { desktop } from "../infrastructure/desktop";
import { useScopedInteraction } from "./useDragTransaction";
interface Options {mediaId?:string;getMedia():MediaInfo|null;getTime():number;getRange():PlaybackRange;loading?():boolean;pause():void;forward():Promise<void>;seek(time:number):Promise<unknown>|void;report(reason:unknown):void}
/** One source-PTS query and one final seek; rapid jumps serialize without decoding intermediate frames. */
export function useFrameSteps(options:Options){
  const {getIsDragging}=useScopedInteraction();
  const latest=useRef(options);latest.current=options;
  const epoch=useRef(0),queue=useRef(Promise.resolve()),active=useRef<string|null>(null);
  const cancel=useCallback(()=>{epoch.current++;const id=active.current;active.current=null;if(id)void desktop.cancelOperation(id).catch(()=>{});},[]);
  useEffect(()=>{cancel();return cancel;},[options.mediaId,cancel]);
  useEffect(()=>{const key=(event:KeyboardEvent)=>{
    if(event.key!=='Escape'||event.isComposing||event.defaultPrevented||!active.current||latest.current.loading?.()||getIsDragging())return;
    const editor=event.target instanceof Element?event.target.closest('input,textarea,[contenteditable="true"],dialog[open]'):null;
    if(editor&&!(editor instanceof HTMLInputElement&&editor.type==='range'))return;
    event.preventDefault();event.stopImmediatePropagation();cancel();
  };window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);},[cancel,getIsDragging]);
  const stepFrames=useCallback((count:number)=>{
    const source=latest.current.getMedia();if(!source||!Number.isInteger(count)||count===0||Math.abs(count)>100000)return Promise.resolve();
    const revision=epoch.current;latest.current.pause();
    const valid=()=>revision===epoch.current&&latest.current.getMedia()?.id===source.id;
    const task=queue.current.catch(()=>{}).then(async()=>{
      if(!valid())return;await latest.current.forward();if(!valid())return;
      const range=latest.current.getRange(),time=latest.current.getTime(),operationId=`frame-step-${crypto.randomUUID()}`;active.current=operationId;
      try{const target=await desktop.stepFrames(source.id,time,count,range.start,range.end,operationId);const current=latest.current.getRange();if(valid()&&current.start===range.start&&current.end===range.end)await latest.current.seek(target);}
      finally{if(active.current===operationId)active.current=null;}
    }).catch(reason=>{if(valid())latest.current.report(reason);});queue.current=task;return task;
  },[]);
  return{stepFrames,cancel};
}
