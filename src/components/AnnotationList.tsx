import { annotationLabel } from "../domain/annotations";
import { useTimeDisplay } from "./TimeDisplay";
import { useAnnotations } from "../hooks/useAnnotations";
import type { Player } from "../hooks/usePlayer";
import {CommandButton,DisclosureTrigger} from './Controls';
import {NumericSlider} from './NumericSlider';
import {annotationDurationControl} from '../domain/annotationNumeric';
import "./annotation.css";

export function AnnotationList({ player: p }: { player: Player }) {
  const notes = useAnnotations(p);
  const display = useTimeDisplay();
  if (!notes.annotations.length) return null;
  return <details className="annotation-list"><DisclosureTrigger>Annotations <span>{notes.annotations.length}</span></DisclosureTrigger>
    <ol>{[...notes.annotations].sort((a,b)=>a.time-b.time).map(note=>{const control=annotationDurationControl(note.duration,note.time,p.media?.duration??note.time+note.duration,display.mode,p.media?.fps??30);return <li key={note.id} data-annotation-id={note.id}>
      <CommandButton label={`Jump to ${annotationLabel(note)}`} variant="quiet" className="annotation-list-jump" disabled={p.annotationJumpTime(note)===null} onClick={()=>{const target=p.annotationJumpTime(note);if(target!==null)p.seek(target);}}><time>{display.format(note.time)}{display.mode === "frames" ? " f" : ""}</time><span>{annotationLabel(note)}</span></CommandButton>
      <NumericSlider label={`Duration of ${annotationLabel(note)}`} value={control.value} spec={control.spec} scopeKey={`${p.media?.id}|${note.id}|${display.mode}`} onChange={value=>notes.updateAnnotation(note.id,{duration:control.toSeconds(value)})} onReset={()=>notes.updateAnnotation(note.id,{duration:control.defaultSeconds})}/>
      <CommandButton label={`Delete ${annotationLabel(note)}`} icon="trash" onClick={()=>notes.deleteAnnotation(note.id)}/>
    </li>;})}</ol>
  </details>;
}
