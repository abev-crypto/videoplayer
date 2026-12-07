import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, RefObject } from "react";
import { floatingBounds, floatingPoint, normalizedFloating } from "../domain/chromePreferences";
export function useFloatingControls(ref: RefObject<HTMLDivElement | null>, position: { x: number; y: number }, commit: (value: {x:number;y:number}) => void, toolsOpen: boolean, enabled: boolean) {
  const [size, setSize] = useState({ width: 420, height: 44 });
  const [view, setView] = useState({ width: window.innerWidth, height: window.innerHeight });
  const [preview, setPreview] = useState<{x:number;y:number}|null>(null);
  const drag = useRef<{ pointer: number; start: {x:number;y:number}; origin: {x:number;y:number} } | null>(null);
  const gripElement = useRef<HTMLButtonElement | null>(null);
  const bounds = floatingBounds(view, size, toolsOpen ? 36 : 0), point = floatingPoint(preview ?? position, bounds);
  useEffect(() => { const resize = () => setView({ width: window.innerWidth, height: window.innerHeight }); window.addEventListener("resize",resize); return () => window.removeEventListener("resize",resize); }, []);
  useLayoutEffect(() => { if (!ref.current) return; const observer = new ResizeObserver(([entry]) => setSize(old=>{const next={width:entry.borderBoxSize[0]?.inlineSize ?? entry.contentRect.width,height:entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height};return old.width===next.width&&old.height===next.height?old:next;})); observer.observe(ref.current); return () => observer.disconnect(); },[ref,enabled]);
  useEffect(() => {
    const cancel = () => {
      const active = drag.current;
      drag.current = null;
      if (active && gripElement.current?.hasPointerCapture(active.pointer)) gripElement.current.releasePointerCapture(active.pointer);
      gripElement.current = null;
      setPreview(null);
    };
    if (!enabled) cancel();
    window.addEventListener("blur", cancel);
    return () => { window.removeEventListener("blur", cancel); cancel(); };
  }, [enabled]);
  const move = (event: PointerEvent<HTMLButtonElement>) => { const active = drag.current; if (!active || active.pointer !== event.pointerId) return;
    setPreview(normalizedFloating({x:active.origin.x+event.clientX-active.start.x,y:active.origin.y+event.clientY-active.start.y},bounds)); };
  return { point, dragging: Boolean(preview), grip: {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => { if(event.button!==0||drag.current)return;event.preventDefault();event.currentTarget.setPointerCapture(event.pointerId);gripElement.current=event.currentTarget;drag.current={pointer:event.pointerId,start:{x:event.clientX,y:event.clientY},origin:point};setPreview(preview ?? position); },
    onPointerMove: move,
    onPointerUp: (event: PointerEvent<HTMLButtonElement>) => { const active=drag.current;if(active?.pointer!==event.pointerId)return;commit(normalizedFloating({x:active.origin.x+event.clientX-active.start.x,y:active.origin.y+event.clientY-active.start.y},bounds));drag.current=null;setPreview(null); },
    onPointerCancel: () => {drag.current=null;gripElement.current=null;setPreview(null);},
    onLostPointerCapture: () => {drag.current=null;gripElement.current=null;setPreview(null);},
    onKeyDown: (event:KeyboardEvent<HTMLButtonElement>) => {if(!event.key.startsWith("Arrow"))return;event.preventDefault();event.stopPropagation();const step=event.shiftKey?50:10;commit(normalizedFloating({x:point.x+(event.key==="ArrowRight"?step:event.key==="ArrowLeft"?-step:0),y:point.y+(event.key==="ArrowDown"?step:event.key==="ArrowUp"?-step:0)},bounds));},
  } };
}
