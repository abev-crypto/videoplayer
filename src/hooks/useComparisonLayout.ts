import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent, KeyboardEvent } from "react";
import { comparisonLayout, clampPip, resizePip, defaultPip, dockAt, dockMode, layoutKind } from "../domain/comparisonLayout";
import type { ComparisonDock, ComparisonLayoutKind, LayoutRect } from "../domain/comparisonLayout";
import { useDragTransaction } from "./useDragTransaction";

export const layoutStyle = (rect: LayoutRect): CSSProperties => ({ position: "absolute", left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` });

/** Placement gestures preview separately and commit one layout on pointer-up. */
export function useComparisonLayout(superimposed: boolean, peek: boolean, present=true) {
  const [dock, setDock] = useState<ComparisonDock>("right"), [pip, setPip] = useState(defaultPip);
  const gesture = useRef<{ start:{x:number;y:number}; stage: DOMRect; pointer:number } | null>(null);
  const transaction = useDragTransaction({value:{dock,pip},buttons:[0,-1],scopeKey:`${present}|${superimposed}|${peek}`,onCancel:()=>{gesture.current=null;},onCommit:(value)=>{setDock(value.dock);setPip(value.pip);}});
  const resizeOrigin=useRef<{point:{x:number;y:number};stage:DOMRect;pip:LayoutRect}|null>(null);
  const resize=useDragTransaction<LayoutRect>({value:pip,enabled:present&&!superimposed&&!peek&&dock==="pip",scopeKey:`${present}|${superimposed}|${peek}|${dock}`,onCancel:()=>{resizeOrigin.current=null;},onCommit:setPip});
  const preview=transaction.preview;
  const cancel=()=>{transaction.cancel();resize.cancel();gesture.current=null;resizeOrigin.current=null;};
  const current = comparisonLayout(!present ? "off" : superimposed ? "overlay" : dockMode(dock), dock, resize.preview??pip, peek);
  useEffect(()=>{gesture.current=null;},[present,superimposed,peek]);
  const update = (event: PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    if (!active || active.pointer!==event.pointerId || Math.hypot(event.clientX-active.start.x,event.clientY-active.start.y)<4) return;
    if(!transaction.dragging&&!transaction.begin(event))return;
    const point = { x: (event.clientX - active.stage.left) / active.stage.width, y: (event.clientY - active.stage.top) / active.stage.height };
    const next = clampPip({ ...pip, x: point.x - pip.width / 2, y: point.y - .025 });
    transaction.update({ dock: dockAt(point), pip: next });
    return { dock: dockAt(point), pip: next };
  };
  const resizeMove=(event:PointerEvent<HTMLElement>)=>{const origin=resizeOrigin.current;if(!origin||resize.current===null)return;resize.update(resizePip(origin.pip,{x:(event.clientX-origin.point.x)/origin.stage.width,y:(event.clientY-origin.point.y)/origin.stage.height}));};
  return { dock, kind:layoutKind(dock), setKind:(kind:ComparisonLayoutKind)=>{cancel();setDock(kind==="pip"?"pip":kind==="stack"?(dock==="top"?"top":"bottom"):(dock==="left"?"left":"right"));},
    primaryStyle: layoutStyle(current.primary), secondaryStyle: layoutStyle(current.secondary),
    preview: preview ? comparisonLayout(dockMode(preview.dock), preview.dock, preview.pip) : null,
    previewDock: preview?.dock, dragging: Boolean(preview),
    reset: () => { cancel(); setDock("right"); setPip(defaultPip); },
    resize:(stage:()=>DOMRect|undefined)=>({
      onPointerDown(event:PointerEvent<HTMLElement>){const bounds=stage();if(!bounds?.width||!bounds.height||event.button!==0)return;if(resize.begin(event))resizeOrigin.current={point:{x:event.clientX,y:event.clientY},stage:bounds,pip};},
      onPointerMove:resizeMove,onPointerUp(event:PointerEvent<HTMLElement>){resizeMove(event);resize.finish(event);resizeOrigin.current=null;},onPointerCancel:resize.cancel,onLostPointerCapture:resize.cancel,
      onDoubleClick(){cancel();setPip(clampPip({...pip,width:defaultPip.width,height:defaultPip.height}));},
      onKeyDown(event:KeyboardEvent<HTMLElement>){const key=event.key;if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home"].includes(key))return;event.preventDefault();event.stopPropagation();cancel();if(key==="Home"){setPip(clampPip({...pip,width:defaultPip.width,height:defaultPip.height}));return;}const step=event.shiftKey?.05:.01;setPip(resizePip(pip,{x:key==="ArrowLeft"?-step:key==="ArrowRight"?step:0,y:key==="ArrowUp"?-step:key==="ArrowDown"?step:0}));},
    }),
    grip: (stage: () => DOMRect | undefined) => ({
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (event.button !== 0) return;
        const bounds = stage(); if (!bounds?.width || !bounds.height) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        gesture.current = { start:{x:event.clientX,y:event.clientY}, stage: bounds, pointer:event.pointerId };
      },
      onPointerMove: update,
      onPointerUp(event: PointerEvent<HTMLElement>) {
        update(event); transaction.finish(event); gesture.current=null;
      },
      onPointerCancel: cancel, onLostPointerCapture: cancel,
      onDoubleClick() { cancel(); setDock("right"); setPip(defaultPip); },
      onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
        if(event.key==="Home"){event.preventDefault();event.stopPropagation();cancel();setPip(defaultPip);return;}
        const direction=({ArrowLeft:"left",ArrowRight:"right",ArrowUp:"top",ArrowDown:"bottom"} as const)[event.key as "ArrowLeft"|"ArrowRight"|"ArrowUp"|"ArrowDown"];
        if(!direction)return;event.preventDefault();event.stopPropagation();
        if(dock==="pip") {const step=event.shiftKey ? .1 : .02;setPip(clampPip({...pip,x:pip.x+(direction==="left"?-step:direction==="right"?step:0),y:pip.y+(direction==="top"?-step:direction==="bottom"?step:0)}));}
        else setDock(direction);
      },
    }),
  };
}
