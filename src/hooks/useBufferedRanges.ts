import {useEffect,useState} from 'react';
import type {RefObject} from 'react';
import type {BufferedInfo} from '../shared/buffered';
/** Browser progress describes browser-managed data, not native packet/decoded memory. */
export function useBrowserBuffered(video:RefObject<HTMLVideoElement|null>,identity:string|undefined,enabled:boolean){
  const [value,setValue]=useState<{id:string;info:BufferedInfo}|null>(null);
  useEffect(()=>{const element=video.current;if(!element||!identity||!enabled){setValue(null);return;}let timer:number|undefined,last=0;
    const update=()=>{timer=undefined;last=performance.now();const ranges=[];for(let i=0;i<element.buffered.length;i++)ranges.push({start:element.buffered.start(i),end:element.buffered.end(i)});setValue({id:identity,info:{kind:'browser',ranges}});};
    const changed=()=>{if(timer!==undefined)return;const delay=Math.max(0,250-(performance.now()-last));timer=window.setTimeout(update,delay);};
    for(const name of ['progress','loadedmetadata','emptied','timeupdate'])element.addEventListener(name,changed);changed();
    return()=>{if(timer!==undefined)clearTimeout(timer);for(const name of ['progress','loadedmetadata','emptied','timeupdate'])element.removeEventListener(name,changed);};
  },[video,identity,enabled]);return enabled&&value&&value.id===identity?value.info:null;
}
