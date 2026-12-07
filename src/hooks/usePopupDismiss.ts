import {useEffect,useRef} from 'react';
import {useScopedInteraction} from './useDragTransaction';
interface Options{open:boolean;regions:()=>Array<HTMLElement|null>;onClose():void;dismissOnEscape?:boolean}
/** A detached child picker belongs to the region containing its anchor. */
export function popupContains(region:HTMLElement|null|undefined,target:EventTarget|null):boolean{
  if(!region||!(target instanceof Node))return false;
  if(region.contains(target))return true;
  const id=target instanceof Element?target.closest<HTMLElement>('[data-popup-anchor]')?.dataset.popupAnchor:undefined;
  const anchor=id?document.getElementById(id):null;return Boolean(anchor&&region.contains(anchor));
}
/** Temporary popup regions share one leave grace period, including detached children. */
export function usePopupDismiss(options:Options){
  const current=useRef(options);current.current=options;
  const {getIsDragging}=useScopedInteraction();
  useEffect(()=>{
    if(!options.open)return;
    let timer:number|null=null,pressed=false,keyboard=false;
    const inside=(target:EventTarget|null)=>current.current.regions().some(element=>popupContains(element,target));
    const cancel=()=>{if(timer!==null)clearTimeout(timer);timer=null;};
    const pinned=()=>pressed||getIsDragging()||current.current.regions().some(element=>element?.dataset.menuKeyboard==='true')||keyboard&&inside(document.activeElement)
      ||inside(document.activeElement)&&document.activeElement instanceof Element&&document.activeElement.matches('input:not([type="range"]):not([type="checkbox"]),textarea,select,[contenteditable="true"]');
    const leave=()=>{if(timer!==null||pinned())return;timer=window.setTimeout(()=>{timer=null;if(!pinned())current.current.onClose();},300);};
    const move=(event:PointerEvent)=>{if(event.pointerType==='touch')return;keyboard=false;if(inside(event.target))cancel();else leave();};
    const down=(event:PointerEvent)=>{keyboard=false;pressed=inside(event.target);if(pressed)cancel();else current.current.onClose();};
    const up=(event:PointerEvent)=>{pressed=false;if(!inside(event.target))leave();};
    const key=(event:KeyboardEvent)=>{
      if(current.current.dismissOnEscape&&event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing&&!getIsDragging()
        &&!(event.target instanceof Element&&event.target.closest('input:not([type="range"]):not([type="checkbox"]):not([type="color"]),textarea,[contenteditable="true"],[data-numeric-editor]'))){
        event.preventDefault();event.stopPropagation();current.current.onClose();return;
      }
      if(inside(event.target)){keyboard=true;cancel();}
    };
    const outsideWindow=()=>leave();
    document.addEventListener('pointermove',move,true);document.addEventListener('pointerdown',down,true);document.addEventListener('pointerup',up,true);document.addEventListener('pointercancel',up,true);document.addEventListener('keydown',key,true);document.addEventListener('pointerleave',outsideWindow);
    return()=>{cancel();document.removeEventListener('pointermove',move,true);document.removeEventListener('pointerdown',down,true);document.removeEventListener('pointerup',up,true);document.removeEventListener('pointercancel',up,true);document.removeEventListener('keydown',key,true);document.removeEventListener('pointerleave',outsideWindow);};
  },[options.open,getIsDragging]);
}
