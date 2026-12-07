import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useHudDrag } from "../hooks/useHudDrag";
import type { HudOptions, HudPosition } from "../hooks/useHudDrag";
import "./hud.css";
import type {IconName} from "./Icon";
import { CommandButton } from "./Controls";
import { useHudIdleOpacity } from "./HudPreferences";
import { HudActivity } from "./HudActivity";
interface Props extends HudOptions { label:string;icon:IconName;toolbar?:ReactNode;position:HudPosition;onPositionChange(position:HudPosition):void;children:ReactNode;className?:string;style?:CSSProperties;hidden?:boolean;preserveEditorFocus?:boolean;dragSurface?:boolean }
const interactive = 'button,input,select,textarea,a,summary,[contenteditable="true"],[data-hud-selectable]';
/** Native scrollbar events target their scroll container, not a child control. */
function scrollbarHit(target:Element,x:number,y:number){
  if(!(target instanceof HTMLElement))return false;
  const vertical=target.scrollHeight>target.clientHeight,horizontal=target.scrollWidth>target.clientWidth;
  if(!vertical&&!horizontal)return false;
  const box=target.getBoundingClientRect(),left=box.left+target.clientLeft,top=box.top+target.clientTop;
  return vertical&&(x<left||x>=left+target.clientWidth)||horizontal&&(y<top||y>=top+target.clientHeight);
}
/** Shared local collapse and activity treatment; hiding content retains its owner state. */
export function HudShell({label,icon,toolbar,position,onPositionChange,children,className="",style,hidden,preserveEditorFocus,dragSurface=false,...options}:Props){
  const ref=useRef<HTMLDivElement>(null),hud=useHudDrag(ref,position,onPositionChange,options);
  const [minimized,setMinimized]=useState(false),idleOpacity=useHudIdleOpacity();
  const restoreDrag=useRef<{x:number;y:number;moved:boolean}|null>(null);
  const [menus,setMenus]=useState(0),registerMenu=useCallback(()=>{setMenus(value=>value+1);return()=>setMenus(value=>value-1);},[]);
  const [pressed,setPressed]=useState(false);
  useEffect(()=>{
    if(!pressed)return;
    const release=()=>setPressed(false);
    window.addEventListener('pointerup',release,true);window.addEventListener('pointercancel',release,true);window.addEventListener('lostpointercapture',release,true);window.addEventListener('blur',release);
    return()=>{window.removeEventListener('pointerup',release,true);window.removeEventListener('pointercancel',release,true);window.removeEventListener('lostpointercapture',release,true);window.removeEventListener('blur',release);};
  },[pressed]);
  return <HudActivity.Provider value={registerMenu}><div ref={ref} className={`hud-shell ${className}${hud.dragging?" is-dragging":""}${minimized?" is-minimized":""}${menus?' is-menu-active':''}${pressed?' is-interacting':''}`} aria-label={label} hidden={hidden} data-drag-surface={dragSurface||undefined} data-preserve-editor-focus={preserveEditorFocus||undefined} style={{...style,left:hud.point.x,top:hud.point.y,'--hud-idle-opacity':idleOpacity} as CSSProperties}
    onPointerDownCapture={()=>setPressed(true)}
    onPointerDown={event=>{if(dragSurface&&event.target instanceof Element&&!event.target.closest(interactive)&&!scrollbarHit(event.target,event.clientX,event.clientY))hud.gripProps.onPointerDown(event);}}
    onPointerMove={hud.gripProps.onPointerMove} onPointerUp={hud.gripProps.onPointerUp} onPointerCancel={hud.gripProps.onPointerCancel} onLostPointerCapture={hud.gripProps.onLostPointerCapture}>
    {!minimized&&<CommandButton className="hud-grip" label={`Move ${label}`} {...hud.gripProps}>⠿</CommandButton>}
    {minimized&&<CommandButton icon={icon} className="hud-restore" label={`Restore ${label}`} aria-expanded={false} {...hud.gripProps}
      onPointerDown={event=>{restoreDrag.current={x:event.clientX,y:event.clientY,moved:false};hud.gripProps.onPointerDown(event);}}
      onPointerMove={event=>{const drag=restoreDrag.current;if(drag&&Math.hypot(event.clientX-drag.x,event.clientY-drag.y)>4)drag.moved=true;hud.gripProps.onPointerMove(event);}}
      onDoubleClick={event=>{event.preventDefault();event.stopPropagation();}}
      onClick={event=>{if(event.detail===0||!restoreDrag.current?.moved)setMinimized(false);restoreDrag.current=null;}}/>}
    {!minimized&&toolbar&&<div className="hud-toolbar">{toolbar}</div>}
    <div className="hud-body" hidden={minimized}>{children}</div>
    {!minimized&&<CommandButton className="hud-minimize" icon={minimized?'restore':'minus'} label={`${minimized?'Restore':'Minimize'} ${label}`} aria-expanded={!minimized} onClick={()=>setMinimized(true)}/>}
  </div></HudActivity.Provider>;
}
