import {useLayoutEffect,useState} from 'react';
import type {RefObject} from 'react';

/** Keep a small HUD-anchored popup in the viewport without changing its owner. */
export function usePopoverClamp(open:boolean,anchor:RefObject<HTMLElement|null>,panel:RefObject<HTMLElement|null>){
  const[shift,setShift]=useState({x:0,y:0});
  useLayoutEffect(()=>{
    if(!open||!panel.current)return;
    let frame=0;
    const place=()=>{
      frame=0;const element=panel.current;if(!element)return;
      const box=element.getBoundingClientRect(),matrix=new DOMMatrixReadOnly(getComputedStyle(element).transform);
      const left=box.left-matrix.m41,top=box.top-matrix.m42;
      const next={x:Math.max(8,Math.min(left,innerWidth-box.width-8))-left,y:Math.max(8,Math.min(top,innerHeight-box.height-8))-top};
      setShift(old=>old.x===next.x&&old.y===next.y?old:next);
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(place);};
    const resize=new ResizeObserver(schedule);resize.observe(panel.current);
    const mutation=new MutationObserver(schedule),hud=anchor.current?.closest('.hud-shell');
    if(hud)mutation.observe(hud,{attributes:true,attributeFilter:['style']});
    window.addEventListener('resize',schedule);place();
    return()=>{cancelAnimationFrame(frame);resize.disconnect();mutation.disconnect();window.removeEventListener('resize',schedule);};
  },[open,anchor,panel]);
  return shift;
}
