import { useEffect, useRef } from "react";
import type { MouseEvent, PointerEvent } from "react";

interface Options {
  scopeKey?: string;
  enabled: boolean;
  playing: boolean;
  onTogglePlay(): void;
  onSetPlaying(playing: boolean): void;
  onFit(): void;
}
const interactive = "button,input,textarea,select,dialog,a,summary,[contenteditable='true'],[role='button'],[role='slider'],[role='menu'],[data-video-gesture-ignore]";
const picture = "video,.native-video-picture,.sequence-picture,.media-plane,.comparison-picture";
type Press = { pointer:number;x:number;y:number;scopeKey?:string;moved:boolean;ended:boolean;allowed:boolean };

/** Clicks respond immediately; the second click restores transport state before fitting. */
export function useVideoSurfaceGestures(options: Options) {
  const latest=useRef(options);latest.current=options;
  const press=useRef<Press|null>(null),first=useRef<{scopeKey?:string;playing:boolean}|null>(null);
  const clear=()=>{press.current=null;first.current=null;};
  useEffect(()=>{clear();},[options.scopeKey,options.enabled]);
  useEffect(()=>{
    const escape=(event:KeyboardEvent)=>{if(event.key==="Escape")clear();};
    window.addEventListener("keydown",escape,true);window.addEventListener("blur",clear);
    return()=>{clear();window.removeEventListener("keydown",escape,true);window.removeEventListener("blur",clear);};
  },[]);
  const allowed=(target:EventTarget|null)=>target instanceof Element&&!target.closest(interactive)&&Boolean(target.closest(picture));
  const move=(event:PointerEvent<HTMLElement>)=>{
    const value=press.current;if(value?.pointer===event.pointerId&&Math.hypot(event.clientX-value.x,event.clientY-value.y)>=4)value.moved=true;
  };
  return {
    onPointerDownCapture(event:PointerEvent<HTMLElement>){
      if(event.button===0&&event.target instanceof Element&&!event.target.closest(interactive)&&event.currentTarget.tabIndex>=0)event.currentTarget.focus({preventScroll:true});
      if(press.current&&!press.current.ended){clear();return;}
      const permitted=latest.current.enabled&&event.isPrimary&&event.button===0&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&!event.shiftKey&&allowed(event.target);
      press.current={pointer:event.pointerId,x:event.clientX,y:event.clientY,scopeKey:latest.current.scopeKey,moved:false,ended:false,allowed:permitted};
      if(!permitted)first.current=null;
    },
    onPointerMoveCapture:move,
    onPointerUpCapture(event:PointerEvent<HTMLElement>){move(event);if(press.current?.pointer===event.pointerId)press.current.ended=true;},
    onPointerCancelCapture(){clear();},
    onLostPointerCaptureCapture(){if(press.current&&!press.current.ended)clear();},
    onClick(event:MouseEvent<HTMLElement>){
      const value=press.current;press.current=null;
      if(!latest.current.enabled||event.defaultPrevented||event.detail===0||!value?.ended||!value.allowed||value.moved||value.scopeKey!==latest.current.scopeKey||(event.target!==event.currentTarget&&!allowed(event.target))){first.current=null;return;}
      event.stopPropagation();
      if(event.detail%2===0){
        const original=first.current;first.current=null;
        if(!original||original.scopeKey!==latest.current.scopeKey)return;
        latest.current.onSetPlaying(original.playing);latest.current.onFit();
      }else{first.current={scopeKey:latest.current.scopeKey,playing:latest.current.playing};latest.current.onTogglePlay();}
    },
    onDoubleClick(event:MouseEvent<HTMLElement>){if(allowed(event.target)){event.preventDefault();event.stopPropagation();}},
  };
}
