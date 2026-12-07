import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {Annotation} from '../shared/contracts';
import type {AnnotationInput} from './useAnnotations';
import type {Player} from './usePlayer';
import {useScopedInteraction} from './useDragTransaction';
interface Draft extends Required<AnnotationInput>{id:string|null;sourceId:string;time:number}
interface Actions{addAnnotation(value:AnnotationInput):Annotation|null;updateAnnotation(id:string,patch:Partial<Omit<Annotation,'id'>>):void}
const sourceAction='.media-tab,.new-tab-target,.window-close,[data-source-change]';
/** A text draft belongs to the source at activation and never enters Undo before confirmation. */
export function useInlineAnnotationEditor(player:Player,actions:Actions,enabled:boolean,onCommitted:(id:string)=>void){
  const interaction=useScopedInteraction();
  const[draft,setDraft]=useState<Draft|null>(null),value=useRef(draft),latest=useRef({player,actions,onCommitted});latest.current={player,actions,onCommitted};
  const assign=useCallback((next:Draft|null)=>{value.current=next;setDraft(next);},[]);
  const cancel=useCallback(()=>assign(null),[assign]);
  const commit=useCallback(()=>{
    const current=value.current;if(!current)return;assign(null);
    const{player:p,actions:a}=latest.current;
    if(!current.text.trim()||p.getSnapshot().media?.id!==current.sourceId)return;
    const patch={text:current.text.trim(),x:current.x,y:current.y,color:current.color,duration:current.duration,fontSize:current.fontSize};
    if(current.id){a.updateAnnotation(current.id,patch);latest.current.onCommitted(current.id);}
    else{const added=a.addAnnotation({...patch,time:current.time});if(added)latest.current.onCommitted(added.id);}
  },[assign]);
  useLayoutEffect(()=>{cancel();},[player.media?.id,player.media?.fps,enabled,cancel]);
  useEffect(()=>{
    if(!draft)return;
    const outside=(event:PointerEvent)=>{
      const target=event.target instanceof Element?event.target:null;
      if(target?.closest('[data-inline-annotation],.annotation-tools'))return;
      if(target?.closest(sourceAction))cancel();else commit();
    };
    const focused=(event:FocusEvent)=>{if(!(event.target instanceof Element)||event.target.closest('[data-inline-annotation],.annotation-tools'))return;if(event.target.closest(sourceAction))cancel();else commit();};
    const blur=()=>{if(!(document.activeElement instanceof Element&&document.activeElement.matches('.annotation-tools input[type="color"]')))cancel();};
    const key=(event:KeyboardEvent)=>{if(event.key!=='Escape'||event.defaultPrevented||event.isComposing||interaction.getIsDragging()||event.target instanceof Element&&event.target.closest('[data-numeric-editor]'))return;event.preventDefault();event.stopImmediatePropagation();cancel();};
    document.addEventListener('pointerdown',outside,true);document.addEventListener('focusin',focused);window.addEventListener('blur',blur);window.addEventListener('keydown',key,true);window.addEventListener('videotape-interface-recovery',cancel);
    return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('focusin',focused);window.removeEventListener('blur',blur);window.removeEventListener('keydown',key,true);window.removeEventListener('videotape-interface-recovery',cancel);};
  },[Boolean(draft),cancel,commit,interaction.getIsDragging]);
  return{draft,commit,cancel,
    begin(input:AnnotationInput&{id?:string;time?:number}){const p=latest.current.player;if(!p.media)return;p.pause();assign({id:input.id??null,sourceId:p.media.id,time:input.time??p.time,x:input.x,y:input.y,text:input.text,color:input.color??'#ffffff',fontSize:input.fontSize??.035,duration:Math.min(input.duration??3,Math.max(.001,p.media.duration-(input.time??p.time)))});},
    patch(patch:Partial<Pick<Draft,'text'|'color'|'fontSize'|'duration'>>){const current=value.current;if(current)assign({...current,...patch});},
    blur(target:EventTarget|null){if(target instanceof Element&&target.closest('.annotation-tools'))return;if(target instanceof Element&&target.closest(sourceAction))cancel();else commit();},
  };
}
