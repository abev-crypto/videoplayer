import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {CSSProperties} from 'react';
import {createPortal} from 'react-dom';
import {clamp} from '../domain/time';
import {annotationBounds} from '../domain/annotationSelection';
import type {AnnotationBounds} from '../domain/annotationSelection';
import {annotationDurationControl} from '../domain/annotationNumeric';
import {sourceTextCorner,textCorners} from '../domain/textAnnotationResize';
import {sourcePoint} from '../domain/viewport';
import {useAnnotations} from '../hooks/useAnnotations';
import {useAnnotationSelection} from '../hooks/useAnnotationSelection';
import {useInlineAnnotationEditor} from '../hooks/useInlineAnnotationEditor';
import {useTextAnnotationResize} from '../hooks/useTextAnnotationResize';
import {usePenInput} from '../hooks/usePenInput';
import type {Player} from '../hooks/usePlayer';
import type {Annotation} from '../shared/contracts';
import {CommandButton,ToggleButton,ColorField,useControlFocus} from './Controls';
import {NumericSlider} from './NumericSlider';
import {InlineAnnotationEditor} from './InlineAnnotationEditor';
import {HudShell} from './HudShell';
import {useHudPreference} from './HudPreferences';
import {useTimeDisplay} from './TimeDisplay';
import './annotation.css';
import './render.css';

interface Props {player:Player;enabled:boolean;editing:boolean;flipX?:boolean;editRequest?:{id?:string;time?:number;revision:number};targetLabel?:string}
type StylePreview={id:string;patch:Partial<Annotation>}|null;

/** Authoring previews stay local; source-space review changes commit once per action. */
export function Annotations({player:p,enabled,editing,flipX=false,editRequest,targetLabel}:Props){
  const {playback}=useControlFocus();
  const notes=useAnnotations(p,enabled),layer=useRef<HTMLDivElement>(null);
  const[height,setHeight]=useState(0),[color,setColor]=useState('#ffffff'),[duration,setDuration]=useState(3),[fontSize,setFontSize]=useState(.035);
  const[mode,setMode]=useState<'text'|'pen'|'select'>('text'),[strokeWidth,setStrokeWidth]=useState(.005),[stylePreview,setStylePreview]=useState<StylePreview>(null);
  const display=useTimeDisplay(),[hudPosition,setHudPosition]=useHudPreference('annotations',{x:0,y:1});
  const selection=useAnnotationSelection(p,layer,notes.active,enabled&&editing&&p.ready&&mode!=='pen',mode==='select',flipX);
  const selectedId=selection.ids.at(-1)??null,selected=notes.annotations.find(value=>value.id===selectedId);
  const inline=useInlineAnnotationEditor(p,notes,enabled&&editing&&p.ready,id=>selection.select([id]));
  const resize=useTextAnnotationResize(p,layer,enabled&&editing&&p.ready&&mode==='select'&&!inline.draft,flipX);
  const pen=usePenInput(p.media?.id,enabled&&editing&&p.ready&&mode==='pen',points=>notes.addPen(points,color,strokeWidth,duration),flipX);
  const shown=(original:Annotation)=>({...original,...selection.annotations.find(value=>value.id===original.id),...(resize.preview?.id===original.id?resize.preview:{}),...(stylePreview?.id===original.id?stylePreview.patch:{})});
  const selectedShown=selected?shown(selected):undefined;
  const[measurement,setMeasurement]=useState<{id:string;bounds:AnnotationBounds}|null>(null);
  useEffect(()=>{const element=layer.current;if(!element)return;const observer=new ResizeObserver(([entry])=>setHeight(entry.contentRect.height));observer.observe(element);return()=>observer.disconnect();},[enabled,p.media?.id]);
  useEffect(()=>setStylePreview(null),[p.media?.id,selectedId,p.review?.annotations]);
  useLayoutEffect(()=>{
    if(!selectedShown||selectedShown.kind==='pen'||inline.draft||mode!=='select'){setMeasurement(null);return;}
    const rect=layer.current?.getBoundingClientRect(),text=layer.current?.querySelector<HTMLElement>(`.annotation-text[data-annotation-id="${CSS.escape(selectedShown.id)}"]`)?.getBoundingClientRect();
    if(!rect?.width||!rect.height||!text)return;
    setMeasurement({id:selectedShown.id,bounds:annotationBounds(selectedShown,(p.media?.width??1)/(p.media?.height??1),{width:text.width/rect.width,height:text.height/rect.height})});
  },[selectedShown?.id,selectedShown?.text,selectedShown?.x,selectedShown?.y,selectedShown?.fontSize,height,flipX,mode,Boolean(inline.draft)]);
  const openEditor=(annotation:Annotation)=>{selection.cancel();resize.cancel();setColor(annotation.color);setDuration(annotation.duration);setFontSize(annotation.fontSize);inline.begin({...annotation});};
  useEffect(()=>{
    if(!editRequest||!editing||!enabled||!p.media)return;
    if(!editRequest.id){if(editRequest.time!==undefined&&Number.isFinite(editRequest.time)){setMode('text');selection.select([]);inline.begin({time:clamp(editRequest.time,0,p.media.duration),x:.5,y:.5,text:'',color,duration,fontSize});}return;}
    const value=notes.annotations.find(item=>item.id===editRequest.id);if(!value)return;
    setMode('select');selection.select([value.id]);if(value.kind!=='pen')openEditor(value);else p.pause();
  },[editRequest?.revision,editing,enabled]);
  const subject=inline.draft??selectedShown;
  const durationControl=annotationDurationControl(subject?.duration??duration,subject?.time??p.time,p.media?.duration??duration,display.mode,p.media?.fps??30);
  const scopeKey=`${p.media?.id}|${inline.draft?`draft:${inline.draft.id??'new'}`:selectedId??'new'}|${display.mode}`;
  const changeStyle=(patch:Partial<Pick<Annotation,'color'|'fontSize'|'duration'|'strokeWidth'>>,preview=false)=>{
    if(!preview){if(patch.color!==undefined)setColor(patch.color);if(patch.fontSize!==undefined)setFontSize(patch.fontSize);if(patch.duration!==undefined)setDuration(patch.duration);if(patch.strokeWidth!==undefined)setStrokeWidth(patch.strokeWidth);}
    if(inline.draft){inline.patch(patch);return;}
    if(preview){if(selected)setStylePreview({id:selected.id,patch});return;}
    setStylePreview(null);if(selected)notes.updateAnnotation(selected.id,patch);
  };
  const textStyle=(annotation:Pick<Annotation,'x'|'y'|'color'|'fontSize'>):CSSProperties=>({position:'absolute',left:flipX?undefined:`${annotation.x*100}%`,right:flipX?`${annotation.x*100}%`:undefined,top:`${annotation.y*100}%`,color:annotation.color,fontSize:Math.max(.1,height*annotation.fontSize)});
  const width=p.media?.width||1,sourceHeight=p.media?.height||1;
  const annotationKey=(event:Pick<KeyboardEvent,'target'|'key'|'ctrlKey'|'metaKey'|'preventDefault'|'stopPropagation'>)=>{
    if(!editing||!enabled||!p.ready||event.target instanceof Element&&event.target.closest('input,textarea,[contenteditable]'))return;
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'&&mode==='select'){event.preventDefault();event.stopPropagation();selection.selectAll();}
    else if((event.key==='Delete'||event.key==='Backspace')&&selection.ids.length){event.preventDefault();event.stopPropagation();notes.deleteAnnotations(selection.ids);selection.select([]);}
  };
  const currentKey=useRef(annotationKey);currentKey.current=annotationKey;
  useEffect(()=>{
    if(!playback||!editing||!enabled)return;
    const key=(event:KeyboardEvent)=>{if(!event.isComposing&&!document.querySelector('dialog[open],.frame-context-menu'))currentKey.current(event);};
    window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);
  },[playback,editing,enabled]);
  const penPicture=(annotation:Annotation,draft=false)=>{
    const points=annotation.points??[],path=points.map((point,index)=>`${index?'L':'M'}${point.x*width},${point.y*sourceHeight}`).join(' '),weight=(annotation.strokeWidth??.005)*sourceHeight,chosen=selection.ids.includes(annotation.id);
    return <svg key={annotation.id} className="annotation-pen" viewBox={`0 0 ${width} ${sourceHeight}`} preserveAspectRatio="none" aria-hidden={draft||!editing||mode!=='select'}>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" transform={flipX?`translate(${width},0) scale(-1,1)`:undefined}
        style={{pointerEvents:editing&&p.ready&&mode==='select'&&!draft?'visiblePainted':'none'}} role="button" tabIndex={!playback&&editing&&p.ready&&mode==='select'&&!draft?0:-1}
        aria-label="Select pen annotation" aria-pressed={chosen} data-annotation-id={annotation.id}
        onKeyDown={event=>{if(!editing||!p.ready||mode!=='select')return;if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();p.pause();selection.select(event.shiftKey?Array.from(new Set([...selection.ids,annotation.id])):[annotation.id]);}}}>
        {chosen&&(points.length===1?<circle cx={points[0].x*width} cy={points[0].y*sourceHeight} r={weight/2+2} fill="#ffffffaa"/>:<path d={path} stroke="#ffffffaa" strokeWidth={weight+4}/>)}
        {points.length===1?<circle cx={points[0].x*width} cy={points[0].y*sourceHeight} r={weight/2} fill={annotation.color}/>:<path d={path} stroke={annotation.color} strokeWidth={weight}/>}
      </g>
    </svg>;
  };
  if(!enabled||!p.media)return null;
  return <>
    <div ref={layer} className={`annotation-layer ${editing?'is-editing':''} is-${mode}`} tabIndex={!playback&&editing?0:-1} aria-label="Video annotations"
      style={{position:'absolute',inset:0,overflow:'hidden',pointerEvents:editing&&p.ready?'auto':'none',cursor:editing?mode==='pen'?'crosshair':mode==='text'?'text':'default':undefined}}
      onPointerDown={event=>{
        if(event.target instanceof Element&&event.target.closest('[data-inline-annotation],[data-annotation-resize]'))return;
        if(selection.begin(event))return;
        if(mode==='pen'&&editing){p.pause();selection.select([]);pen.onPointerDown(event);return;}
        if(!editing||!p.ready||mode!=='text'||event.target!==event.currentTarget)return;
        event.preventDefault();event.stopPropagation();const bounds=event.currentTarget.getBoundingClientRect();if(!bounds.width||!bounds.height)return;
        const point=sourcePoint({x:(event.clientX-bounds.left)/bounds.width,y:(event.clientY-bounds.top)/bounds.height},flipX);selection.select([]);
        inline.begin({x:clamp(point.x,0,.98),y:clamp(point.y,0,.95),text:'',color,duration,fontSize});
      }}
      onPointerMove={event=>{selection.move(event);pen.onPointerMove(event);}} onPointerUp={event=>{selection.finish(event);pen.onPointerUp(event);}}
      onPointerCancel={()=>{selection.cancel();pen.onPointerCancel();}} onLostPointerCapture={()=>{selection.cancel();pen.onPointerCancel();}}
      onKeyDown={event=>annotationKey(event)}>
      {notes.active.map(original=>{
        const annotation=shown(original);if(inline.draft?.id===annotation.id)return null;
        return annotation.kind==='pen'?penPicture(annotation):<CommandButton key={annotation.id} variant="content" tooltip={false} retainFocus disabled={!p.ready} className={`annotation-text${selection.ids.includes(annotation.id)?' is-selected':''}`}
          tabIndex={!playback&&editing?0:-1} label={`Annotation: ${annotation.text}`} aria-pressed={selection.ids.includes(annotation.id)} data-annotation-id={annotation.id}
          style={{...textStyle(annotation),cursor:editing?'grab':'default',pointerEvents:editing&&p.ready&&mode!=='pen'?'auto':'none'}}
          onClick={event=>{event.stopPropagation();if(editing&&event.detail===0)selection.select([annotation.id]);}}
          onDoubleClick={event=>{event.preventDefault();event.stopPropagation();if(editing)openEditor(annotation);}}
          onKeyDown={event=>{if(editing&&event.key==='Enter'){event.preventDefault();event.stopPropagation();openEditor(annotation);}}}>{annotation.text}</CommandButton>;
      })}
      {inline.draft&&<InlineAnnotationEditor key={`${inline.draft.sourceId}:${inline.draft.id??'new'}`} text={inline.draft.text} style={textStyle(inline.draft)} onChange={text=>inline.patch({text})} onCommit={inline.commit} onCancel={inline.cancel} onBlur={inline.blur}/>}
      {measurement&&selectedShown&&measurement.id===selectedShown.id&&!inline.draft&&mode==='select'&&<div className="annotation-text-frame" style={{left:`${(flipX?1-measurement.bounds.x-measurement.bounds.width:measurement.bounds.x)*100}%`,top:`${measurement.bounds.y*100}%`,width:`${measurement.bounds.width*100}%`,height:`${measurement.bounds.height*100}%`}}>
        {textCorners.map(corner=><CommandButton key={corner} variant="handle" tooltip={false} retainFocus label={`Resize text ${corner.startsWith('n')?'top':'bottom'} ${corner.endsWith('w')?'left':'right'}`} className={`annotation-resize is-${corner}`} data-annotation-resize={corner}
          onPointerDown={event=>resize.begin(event,selectedShown,measurement.bounds,sourceTextCorner(corner,flipX))} onPointerMove={resize.move} onPointerUp={resize.finish} onPointerCancel={resize.cancel} onLostPointerCapture={resize.cancel}
          onKeyDown={event=>{if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key))return;event.preventDefault();event.stopPropagation();resize.adjust(selectedShown,measurement.bounds,sourceTextCorner(corner,flipX),(['ArrowUp','ArrowRight'].includes(event.key)?1:-1)*(event.shiftKey?.0001:.001));}}/>)}</div>}
      {selection.box&&<div className="annotation-selection-box" aria-label="Annotation selection box" style={{left:`${(flipX?1-selection.box.x-selection.box.width:selection.box.x)*100}%`,top:`${selection.box.y*100}%`,width:`${selection.box.width*100}%`,height:`${selection.box.height*100}%`}}/>}
      {pen.points.length>0&&penPicture({id:'draft',kind:'pen',points:pen.points,strokeWidth,color,time:p.time,duration,text:'',x:0,y:0,fontSize:.035},true)}
    </div>
    {editing&&createPortal(<HudShell className="annotation-tools" preserveEditorFocus label="Annotation tools" icon="text" position={hudPosition} onPositionChange={setHudPosition} insets={{top:44,right:8,bottom:128,left:8}} scopeKey={p.media.id} style={{bottom:'auto',position:'fixed',zIndex:25}}>
      {targetLabel&&<span className="annotation-target" aria-label={`Editing annotations for ${targetLabel}`}>{targetLabel}</span>}
      {(['text','pen','select'] as const).map(value=><ToggleButton key={value} retainFocus label={`${value==='text'?'Text':value==='pen'?'Draw pen':'Select'} annotation tool`} pressed={mode===value} onPressedChange={()=>{inline.commit();setMode(value);selection.select([]);}}>{value==='text'?'Text':value==='pen'?'Pen':'Select'}</ToggleButton>)}
      <ColorField label="Annotation color" value={subject?.color??color} onChange={value=>changeStyle({color:value})}/>
      {subject&&'kind' in subject&&subject.kind==='pen'||mode==='pen'?<NumericSlider label="Pen stroke width" value={selectedShown?.kind==='pen'?selectedShown.strokeWidth??strokeWidth:strokeWidth} spec={{min:.001,max:.025,step:.001,scale:100,unit:'%',defaultValue:.005,displayDecimals:1,inputDecimals:1}} scopeKey={scopeKey} onChange={value=>changeStyle({strokeWidth:value})} onPreview={value=>changeStyle({strokeWidth:value},true)} onCancel={()=>setStylePreview(null)} onReset={()=>changeStyle({strokeWidth:.005})}/>:<NumericSlider label="Annotation text size" value={subject?.fontSize??fontSize} spec={{min:.005,max:.25,step:.001,scale:100,unit:'%',defaultValue:.035,displayDecimals:1,inputDecimals:1}} scopeKey={scopeKey} onChange={value=>changeStyle({fontSize:value})} onPreview={value=>changeStyle({fontSize:value},true)} onCancel={()=>setStylePreview(null)} onReset={()=>changeStyle({fontSize:.035})}/>}
      <NumericSlider label="Annotation duration" value={durationControl.value} spec={durationControl.spec} scopeKey={scopeKey} onChange={value=>changeStyle({duration:durationControl.toSeconds(value)})} onPreview={value=>changeStyle({duration:durationControl.toSeconds(value)},true)} onCancel={()=>setStylePreview(null)} onReset={()=>changeStyle({duration:durationControl.defaultSeconds})}/>
      {selection.ids.length>0&&<CommandButton retainFocus label="Delete selected annotation" icon="trash" onClick={()=>{inline.cancel();notes.deleteAnnotations(selection.ids);selection.select([]);}}/>}
    </HudShell>,p.mediaPlaneRef.current?.closest('.app')??document.body)}
  </>;
}
