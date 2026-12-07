import {useLayoutEffect,useRef} from 'react';
import type {CSSProperties} from 'react';
import {TextArea} from './Controls';
interface Props{text:string;style:CSSProperties;onChange(text:string):void;onCommit():void;onCancel():void;onBlur(target:EventTarget|null):void}
export function InlineAnnotationEditor({text,style,onChange,onCommit,onCancel,onBlur}:Props){
  const input=useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(()=>{input.current?.focus({preventScroll:true});input.current?.select();},[]);
  useLayoutEffect(()=>{
    const element=input.current;if(!element)return;
    element.style.width='1px';element.style.height='1px';
    element.style.width=`${Math.max(34,element.scrollWidth+3)}px`;
    element.style.height=`${Math.max(12,element.scrollHeight+2)}px`;
  },[text,style.fontSize]);
  return <TextArea ref={input} className="annotation-inline-editor" data-inline-annotation="true" data-video-gesture-ignore="true" aria-label="Annotation text" rows={1} wrap="off" maxLength={2000} value={text} style={style}
    onChange={event=>onChange(event.target.value)} onBlur={event=>onBlur(event.relatedTarget)}
    onPointerDown={event=>event.stopPropagation()} onPointerMove={event=>event.stopPropagation()} onPointerUp={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()}
    onKeyDown={event=>{event.stopPropagation();if(event.nativeEvent.isComposing)return;if(event.key==='Escape'){event.preventDefault();onCancel();}else if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();onCommit();}}}/>;
}
