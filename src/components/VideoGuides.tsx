import {useRef} from 'react';
import type {PointerEvent} from 'react';
import type {SourceGuide} from '../domain/guides';
import {guidePosition,maximumGuides,replaceGuide} from '../domain/guides';
import {useDragTransaction} from '../hooks/useDragTransaction';
import {CommandButton} from './Controls';
import './videoGuides.css';

export function VideoGuides({guides,scopeKey,zoom=1,flipX=false,enabled=true,onChange}:{guides:SourceGuide[];scopeKey?:string;zoom?:number;flipX?:boolean;enabled?:boolean;onChange(guides:SourceGuide[]):void}){
 const root=useRef<HTMLDivElement>(null),selected=useRef<SourceGuide|null>(null);
 const drag=useDragTransaction<SourceGuide[]>({value:guides,scopeKey,enabled,onCommit:onChange});
 const move=(event:PointerEvent)=>{
  const guide=selected.current,box=root.current?.getBoundingClientRect();if(!guide||!box||!drag.current)return;
  const pixels=guide.axis==='x'?box.width:box.height;if(pixels<=0)return;
  let position=guide.axis==='x'?(event.clientX-box.left)/pixels:(event.clientY-box.top)/pixels;
  if(guide.axis==='x'&&flipX)position=1-position;
  selected.current={...guide,position:guidePosition(position,pixels,event.altKey)};
  drag.update(replaceGuide(guides,selected.current));
 };
 const begin=(event:PointerEvent<HTMLElement>,guide:SourceGuide)=>{if(drag.begin(event)){selected.current=guide;move(event);}};
 const handlers={onPointerMove:move,onPointerUp:(event:PointerEvent<HTMLElement>)=>{if(drag.current)move(event);drag.finish(event);},onPointerCancel:drag.cancel,onLostPointerCapture:drag.cancel};
 if(!enabled)return null;
 const visible=drag.preview??guides;
 // Keep the captured handle mounted through an outside deletion draft.
 const painted=drag.dragging&&selected.current&&!visible.some(g=>g.id===selected.current!.id)?[...visible,selected.current]:visible;
 return <div ref={root} className="video-guides" style={{'--guide-hit':`${8/zoom}px`,'--guide-line':`${1/zoom}px`} as React.CSSProperties}>
  {painted.map(guide=><CommandButton key={guide.id} tooltip={false} retainFocus variant="handle" label={`Move ${guide.axis==='x'?'vertical':'horizontal'} ruler`} role="slider" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0,Math.min(100,Math.round(guide.position*10000)/100))} aria-orientation={guide.axis==='x'?'horizontal':'vertical'}
   className={`video-guide is-${guide.axis}`} style={guide.axis==='x'?{left:`${(flipX?1-guide.position:guide.position)*100}%`}:{top:`${guide.position*100}%`}} onPointerDown={event=>begin(event,guide)} {...handlers}
   onDoubleClick={()=>onChange(guides.filter(g=>g.id!==guide.id))} onContextMenu={event=>{event.preventDefault();event.stopPropagation();onChange(guides.filter(g=>g.id!==guide.id));}}
   onKeyDown={event=>{let position=guide.position;if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();onChange(guides.filter(g=>g.id!==guide.id));return;}if(event.key==='Home')position=0;else if(event.key==='End')position=1;else if(['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(event.key))position+=((event.key==='ArrowLeft'||event.key==='ArrowUp')?-1:1)*(event.shiftKey?.1:.01);else return;event.preventDefault();event.stopPropagation();onChange(replaceGuide(guides,{...guide,position:Math.max(0,Math.min(1,position))}));}}>
   <span className="guide-line"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d={guide.axis==='x'?'M50 0V100':'M0 50H100'} fill="none" stroke="#0009" strokeWidth="3" strokeDasharray="4 4" vectorEffect="non-scaling-stroke"/><line x1={guide.axis==='x'?50:0} x2={guide.axis==='x'?50:100} y1={guide.axis==='y'?50:0} y2={guide.axis==='y'?50:100} stroke="currentColor" strokeWidth="1" strokeDasharray="4 4" vectorEffect="non-scaling-stroke"/></svg></span>{drag.dragging&&selected.current?.id===guide.id&&<span className="guide-percent" style={{transform:`scale(${1/zoom})`}}>{(guide.position*100).toFixed(1)}%</span>}
  </CommandButton>)}
  {guides.length<maximumGuides&&(['left','right','top','bottom'] as const).map(edge=><CommandButton key={edge} tooltip={false} variant="handle" retainFocus label={`Pull ruler from ${edge} edge`} className={`video-guide-edge at-${edge}`} onPointerDown={event=>begin(event,{id:crypto.randomUUID(),axis:edge==='left'||edge==='right'?'x':'y',position:0})} {...handlers}/>)}
 </div>;
}
