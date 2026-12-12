import { useCallback, useEffect, useState } from "react";
import type { MouseEvent } from "react";
import type { ContextMenuItem } from "../components/ContextMenu";
import type { Point } from "../domain/geometry";
export type ContextTarget={kind:'video'|'chrome'|'tab'|'timeline'|'io'|'marker'|'annotation'|'videoCheck'|'videoCheckMarker';id?:string;time?:number};
/** Hit testing and popup lifetime only. Existing owner actions provide every command. */
export function usePartContextMenu(sourceId:string|undefined,itemsFor:(target:ContextTarget)=>ContextMenuItem[]){
  const [menu,setMenu]=useState<{at:Point;target:ContextTarget}|null>(null);
  const close=useCallback(()=>setMenu(null),[]);useEffect(close,[sourceId,close]);
  const openVideo=useCallback((at:Point)=>setMenu({at,target:{kind:'video'}}),[]);
  const capture=(event:MouseEvent<HTMLElement>)=>{
    if(event.defaultPrevented||!(event.target instanceof Element)||event.target.closest('.frame-context-menu,.video-guide,.ui-color-picker'))return;
    const element=event.target;
    if(element.closest('textarea,[contenteditable="true"],input:not([type="range"]),select,.numeric-value,.numeric-setting,.numeric-slider,.grid-menu,.comparison-composition-toggle,.comparison-layout-toggle'))return;
    let target:ContextTarget|null=null;
    const marker=element.closest<HTMLElement>('[data-marker-id]'),annotation=element.closest<HTMLElement>('[data-annotation-id]'),tab=element.closest<HTMLElement>('[data-tab-id]');
    const checkMarker=element.closest<HTMLElement>('[data-video-check-marker]');
    if(element.closest('[data-video-check]'))target={kind:'videoCheck'};
    else if(checkMarker)target={kind:'videoCheckMarker',id:checkMarker.dataset.videoCheckMarker};
    else if(marker)target={kind:'marker',id:marker.dataset.markerId};
    else if(annotation)target={kind:'annotation',id:annotation.dataset.annotationId};
    else if(tab)target={kind:'tab',id:tab.dataset.tabId};
    else if(element.closest('.io-range-slider'))target={kind:'io'};
    else if(element.closest('.timeline-strip')){
      const strip=element.closest<HTMLElement>('.timeline-strip')!,box=strip.getBoundingClientRect(),start=Number(strip.dataset.viewStart)||0,end=Number(strip.dataset.viewEnd)||start;
      target={kind:'timeline',time:start+Math.max(0,Math.min(1,(event.clientX-box.left)/Math.max(1,box.width)))*(end-start)};
    }else if(element.closest('.topbar,.bottom-chrome,.floating-controls,.hud-shell,.viewport-edge-controls'))target={kind:'chrome'};
    else if(element.closest('.video-stage'))target={kind:'video'};
    if(!target)return;event.preventDefault();event.stopPropagation();setMenu({at:{x:event.clientX,y:event.clientY},target});
  };
  return{menu,close,capture,openVideo,items:menu?itemsFor(menu.target):[]};
}
