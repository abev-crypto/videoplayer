import {popupContains} from './usePopupDismiss';
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { observeWindowPresentation } from "../infrastructure/windowPresentation";
import { chromePresentation, windowBarsVisibility, windowControlsStyle } from "../domain/chromePresentation";
import type { BarsOverride, BarsVisibility } from "../domain/chromePresentation";

interface Options {
  floatingRef?: RefObject<HTMLElement | null>; locked?: boolean; controlsStyle?: "classic" | "floating";
  fullscreenControlsStyle?: "classic" | "floating"; focusViewer?: () => void;
  barsVisibility?: BarsVisibility; simpleBarsVisibility?: BarsVisibility; fullscreenBarsVisibility?: BarsVisibility;
}
type Region = "header" | "bottom";
const regions: Region[] = ["header", "bottom"];
function textEditing(element: Element | null) {
  return element instanceof HTMLTextAreaElement || (element instanceof HTMLElement && element.isContentEditable)
    || (element instanceof HTMLInputElement && !["button","checkbox","color","file","hidden","radio","range","submit"].includes(element.type));
}
/** Simple controls reveal each edge independently; window presentation never chooses a style. */
export function usePlayerChrome(options: Options = {}) {
  const [windowState,setWindowState]=useState({maximized:false,fullscreen:false});
  const [visible,setVisible]=useState({header:true,bottom:true}),[toolsOpen,setTools]=useState(false),[override,setOverride]=useState<BarsOverride>(null);
  const style=windowControlsStyle(windowState.fullscreen,options.controlsStyle,options.fullscreenControlsStyle);
  const visibility=windowBarsVisibility(windowState.fullscreen,style==="floating"?(options.simpleBarsVisibility??"hover"):options.barsVisibility,options.fullscreenBarsVisibility);
  const policy=chromePresentation(style,visibility,override);
  const bottomRef=useRef<HTMLDivElement>(null),headerRef=useRef<HTMLElement>(null);
  const timers=useRef<Record<Region,number|null>>({header:null,bottom:null}),pointer=useRef({x:-1,y:-1});
  const pressing=useRef<Region|null>(null),keyboard=useRef(false),nativeSelect=useRef<HTMLSelectElement|null>(null);
  const current=useRef({options,policy,style,toolsOpen,visible});current.current={options,policy,style,toolsOpen,visible};
  const elements=useCallback((region?:Region):Array<HTMLElement|null|undefined>=>region==="header"?[headerRef.current]:region==="bottom"?[bottomRef.current,current.current.options.floatingRef?.current]:[headerRef.current,bottomRef.current,current.current.options.floatingRef?.current],[]);
  const inside=useCallback((target:Element|null,region?:Region)=>Boolean(target&&elements(region).some(element=>popupContains(element,target))),[elements]);
  const pointerInside=useCallback((region:Region,padding=0)=>{
    const point=pointer.current;
    return point.x>=0&&point.y>=0&&elements(region).some(element=>{
      if(!element||!element.getClientRects().length||getComputedStyle(element).display==="none")return false;
      const box=element.getBoundingClientRect();
      return point.x>=box.left-padding&&point.x<=box.right+padding&&point.y>=box.top-padding&&point.y<=box.bottom+padding;
    });
  },[elements]);
  const pinned=useCallback((region:Region)=>current.current.options.locked||current.current.toolsOpen||pressing.current===region||pointerInside(region)
    ||Boolean(document.querySelector("dialog[open],.frame-context-menu,.ui-color-picker"))
    ||elements(region).some(element=>element&&!element.inert&&element.querySelector("details[open]"))
    ||(document.hasFocus()&&inside(document.activeElement,region)&&(keyboard.current||textEditing(document.activeElement)))
    ||Boolean(nativeSelect.current&&nativeSelect.current===document.activeElement&&inside(nativeSelect.current,region)),[elements,inside,pointerInside]);
  const affected=useCallback((region?:Region)=>region&&current.current.style==="floating"?[region]:regions,[]);
  const cancelHide=useCallback((region?:Region)=>{
    for(const part of region?[region]:regions){if(timers.current[part]!==null)clearTimeout(timers.current[part]!);timers.current[part]=null;}
  },[]);
  const revealRegion=useCallback((region?:Region)=>{
    if(current.current.policy.forcedHidden)return;
    const parts=affected(region);parts.forEach(part=>cancelHide(part));
    setVisible(previous=>parts.every(part=>previous[part])?previous:{...previous,...Object.fromEntries(parts.map(part=>[part,true]))});
  },[affected,cancelHide]);
  const hideSoon=useCallback(()=>{
    if(!current.current.policy.automatic)return;
    for(const part of regions){
      if(pinned(part)||timers.current[part]!==null)continue;
      timers.current[part]=window.setTimeout(()=>{
        timers.current[part]=null;
        if(current.current.policy.automatic&&!pinned(part))setVisible(previous=>previous[part]?{...previous,[part]:false}:previous);
      },350);
    }
  },[pinned]);
  const reveal=useCallback(()=>revealRegion(),[revealRegion]);
  const revealHeader=useCallback(()=>revealRegion("header"),[revealRegion]);
  const revealBottom=useCallback(()=>revealRegion("bottom"),[revealRegion]);
  const show=useCallback(()=>{cancelHide();setOverride("shown");setVisible({header:true,bottom:true});},[cancelHide]);
  const hide=useCallback(()=>{
    cancelHide();elements().forEach(element=>element?.querySelectorAll<HTMLDetailsElement>("details[open]").forEach(menu=>{menu.open=false;}));
    setTools(false);setOverride("hidden");setVisible({header:false,bottom:false});
  },[cancelHide,elements]);
  const toggleBars=useCallback(()=>{
    const state=current.current;
    if(!state.policy.forcedHidden&&(state.policy.forcedVisible||state.visible.header||state.visible.bottom))hide();else show();
  },[hide,show]);
  const setToolsOpen=useCallback((value:boolean|((previous:boolean)=>boolean))=>{
    const next=typeof value==="function"?value(current.current.toolsOpen):value;if(next)show();setTools(next);
  },[show]);
  useEffect(()=>{
    let stopped=false,dispose:(()=>void)|undefined;
    void observeWindowPresentation(value=>{if(!stopped)setWindowState(value);}).then(value=>{if(stopped)value();else dispose=value;});
    return()=>{stopped=true;dispose?.();};
  },[]);
  useEffect(()=>{
    cancelHide();pressing.current=null;nativeSelect.current=null;keyboard.current=false;pointer.current={x:-1,y:-1};
    elements().forEach(element=>element?.querySelectorAll<HTMLDetailsElement>("details[open]").forEach(menu=>{menu.open=false;}));
    setTools(false);setOverride(null);setVisible({header:true,bottom:true});
    hideSoon();
  },[style,visibility,windowState.fullscreen,cancelHide,hideSoon,elements]);
  useEffect(()=>{if(policy.automatic)hideSoon();else cancelHide();},[policy.automatic,hideSoon,cancelHide]);
  useEffect(()=>{if(options.locked)reveal();else hideSoon();},[options.locked,reveal,hideSoon]);
  useEffect(()=>{
    const moved=(event:PointerEvent)=>{
      pointer.current={x:event.clientX,y:event.clientY};
      if(event.target instanceof Element&&event.target.closest('.window-drag-grip'))return;
      if(pointerInside("header",16)||event.clientY<=8)revealHeader();
      if(pointerInside("bottom",16)||event.clientY>=innerHeight-8)revealBottom();
      hideSoon();
    };
    const down=(event:PointerEvent)=>{
      keyboard.current=false;pointer.current={x:event.clientX,y:event.clientY};
      const target=event.target instanceof Element?event.target:null;nativeSelect.current=target?.closest("select")??null;
      pressing.current=nativeSelect.current?null:inside(target,"header")?"header":inside(target,"bottom")?"bottom":null;
      if(inside(target,"header"))revealHeader();if(inside(target,"bottom"))revealBottom();hideSoon();
    };
    const up=()=>{pressing.current=null;hideSoon();};
    const focus=()=>queueMicrotask(()=>{
      if(nativeSelect.current!==document.activeElement)nativeSelect.current=null;
      for(const part of regions)if(pinned(part))revealRegion(part);hideSoon();
    });
    const blur=()=>{pressing.current=null;keyboard.current=false;pointer.current={x:-1,y:-1};hideSoon();};
    const key=(event:KeyboardEvent)=>{
      if(event.defaultPrevented)return;
      if(event.key==="Tab"&&!event.ctrlKey&&!event.metaKey&&!event.altKey){
        if(textEditing(document.activeElement)||document.querySelector('dialog[open],.frame-context-menu'))return;
        keyboard.current=true;
        event.preventDefault();show();current.current.options.focusViewer?.();
      }else if(event.key==="Escape"){
        if(document.querySelector("dialog[open],.frame-context-menu"))return;
        if(nativeSelect.current){nativeSelect.current=null;hideSoon();return;}
        const menus=elements().flatMap(element=>element?Array.from(element.querySelectorAll<HTMLDetailsElement>("details[open]")):[]);
        if(menus.length){event.preventDefault();event.stopPropagation();menus.forEach(menu=>{menu.open=false;});return;}
        if(current.current.toolsOpen){event.preventDefault();event.stopPropagation();setTools(false);if(inside(document.activeElement)&&document.activeElement instanceof HTMLElement)document.activeElement.blur();}
        if(visibility==="hover")setOverride(null);hideSoon();
      }else if(inside(document.activeElement)&&["Enter"," ","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)){
        keyboard.current=true;revealRegion(inside(document.activeElement,"header")?"header":"bottom");
      }
    };
    document.addEventListener("pointermove",moved,true);document.addEventListener("pointerdown",down,true);document.addEventListener("pointerup",up,true);document.addEventListener("pointercancel",up,true);
    document.addEventListener("focusin",focus,true);document.addEventListener("focusout",focus,true);document.addEventListener("keydown",key);document.addEventListener("change",up,true);window.addEventListener("blur",blur);
    const observer=new MutationObserver(()=>{for(const part of regions)if(pinned(part))revealRegion(part);hideSoon();});
    if(visibility==="hover")observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["open"]});
    return()=>{
      document.removeEventListener("pointermove",moved,true);document.removeEventListener("pointerdown",down,true);document.removeEventListener("pointerup",up,true);document.removeEventListener("pointercancel",up,true);
      document.removeEventListener("focusin",focus,true);document.removeEventListener("focusout",focus,true);document.removeEventListener("keydown",key);document.removeEventListener("change",up,true);window.removeEventListener("blur",blur);observer.disconnect();cancelHide();
    };
  },[visibility,elements,inside,pointerInside,pinned,reveal,revealRegion,revealHeader,revealBottom,hideSoon,show,cancelHide]);
  const shown=(region:Region)=>!policy.forcedHidden&&(policy.forcedVisible||visible[region]);
  return {...windowState,controlsStyle:style,immersive:policy.overlay,overlay:policy.overlay,headerVisible:shown("header"),controlsVisible:shown("bottom"),toolsOpen,bottomRef,headerRef,reveal,revealHeader,revealBottom,show,hideSoon,toggleBars,setToolsOpen};
}
