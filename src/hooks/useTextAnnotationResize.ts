import {useEffect,useRef} from 'react';
import type {PointerEvent,RefObject} from 'react';
import type {Annotation} from '../shared/contracts';
import type {AnnotationBounds} from '../domain/annotationSelection';
import type {Point} from '../domain/geometry';
import {resizeTextAnnotation,textCornerPoint} from '../domain/textAnnotationResize';
import type {TextCorner} from '../domain/textAnnotationResize';
import {sourcePoint} from '../domain/viewport';
import {useDragTransaction} from './useDragTransaction';
import type {Player} from './usePlayer';
import {useControlFocus} from '../components/Controls';

interface Gesture{annotation:Annotation;bounds:AnnotationBounds;corner:TextCorner;pointer:Point;origin:Point;rect:DOMRect;moved:boolean}
export function useTextAnnotationResize(player:Player,layer:RefObject<HTMLElement|null>,enabled:boolean,flipX:boolean){
  const focusPolicy=useControlFocus();
  const gesture=useRef<Gesture|null>(null);
  const drag=useDragTransaction<Annotation|null>({value:null,scopeKey:`${player.media?.id}|${flipX}`,enabled,onCommit:value=>{if(value)player.updateAnnotations([{id:value.id,patch:{x:value.x,y:value.y,fontSize:value.fontSize}}]);}});
  const point=(event:{clientX:number;clientY:number},rect:DOMRect)=>sourcePoint({x:(event.clientX-rect.left)/rect.width,y:(event.clientY-rect.top)/rect.height},flipX);
  const update=(event:PointerEvent<HTMLElement>)=>{
    const current=gesture.current;if(!current||drag.current===null)return;
    const pointer=point(event,current.rect),delta={x:pointer.x-current.pointer.x,y:pointer.y-current.pointer.y};
    if(!current.moved&&Math.hypot(delta.x*current.rect.width,delta.y*current.rect.height)<3)return;
    current.moved=true;
    drag.update(resizeTextAnnotation(current.annotation,current.bounds,current.corner,{x:current.origin.x+delta.x,y:current.origin.y+delta.y},(player.media?.width??1)/(player.media?.height??1)));
  };
  const cancel=()=>{gesture.current=null;drag.cancel();};
  useEffect(()=>{const element=layer.current;if(!element)return;const observer=new ResizeObserver(()=>{const rect=element.getBoundingClientRect(),original=gesture.current?.rect;if(original&&(Math.abs(rect.width-original.width)>.1||Math.abs(rect.height-original.height)>.1))cancel();});observer.observe(element);return()=>observer.disconnect();},[layer,player.media?.id]);
  return{preview:drag.preview,cancel,
    begin(event:PointerEvent<HTMLElement>,annotation:Annotation,bounds:AnnotationBounds,corner:TextCorner){
      if(!enabled||event.button!==0||!layer.current)return;
      player.pause();(focusPolicy.playback?focusPolicy.target?.():layer.current)?.focus({preventScroll:true});
      const rect=layer.current.getBoundingClientRect();if(!rect.width||!rect.height||!drag.begin(event,annotation))return;
      gesture.current={annotation,bounds,corner,pointer:point(event,rect),origin:textCornerPoint(bounds,corner),rect,moved:false};
    },move:update,finish(event:PointerEvent<HTMLElement>){update(event);gesture.current=null;drag.finish(event);},
    adjust(annotation:Annotation,bounds:AnnotationBounds,corner:TextCorner,amount:number){
      const at=textCornerPoint(bounds,corner),opposite=textCornerPoint(bounds,({nw:'se',ne:'sw',sw:'ne',se:'nw'} as const)[corner]);
      const factor=(annotation.fontSize+amount)/annotation.fontSize;
      const next=resizeTextAnnotation(annotation,bounds,corner,{x:opposite.x+(at.x-opposite.x)*factor,y:opposite.y+(at.y-opposite.y)*factor},(player.media?.width??1)/(player.media?.height??1));
      player.pause();player.updateAnnotations([{id:annotation.id,patch:{x:next.x,y:next.y,fontSize:next.fontSize}}]);
    },
  };
}
