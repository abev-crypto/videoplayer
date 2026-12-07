import {Choice,CommandButton,useControlFocus} from './Controls';
import { useEffect, useRef, useState } from "react";
import type { SequenceInspection } from "../shared/contracts";
import type { SequenceChoice } from "../hooks/useSequencePicker";
import {NumericSlider} from './NumericSlider';

export function SequencePicker({ inspection, onChoose, fpsEditable = true }: { inspection: SequenceInspection; onChoose: (value: SequenceChoice | null) => void; fpsEditable?: boolean }) {
  const {playback}=useControlFocus();
  const dialog = useRef<HTMLDialogElement>(null),form=useRef<HTMLFormElement>(null);
  const initial = inspection.groups.find(group => group.id === inspection.suggestedGroupId) ?? inspection.groups[0];
  const [groupId, setGroupId] = useState(initial?.id ?? "");
  const [fps, setFps] = useState(initial?.fps ?? 24);
  const group = inspection.groups.find(item => item.id === groupId);
  useEffect(() => {
    const element=dialog.current;if(!element)return;
    // Native dialog focusing steps target this visible modal context, not a control.
    if(form.current)form.current.autofocus=playback;
    element.showModal();
  }, []);
  return <dialog ref={dialog} tabIndex={playback?-1:undefined} className="sequence-picker" aria-label="Open image sequence" onCancel={event => { event.preventDefault(); onChoose(null); }}>
    <form ref={form} tabIndex={playback?-1:undefined} onSubmit={event => {
      event.preventDefault();
      const rate = Number(fps);
      if (group && Number.isFinite(rate) && rate >= .1 && rate <= 240) onChoose({ groupId, fps: rate });
    }}>
      <label>Image sequence<Choice aria-label="Image sequence" value={groupId} onChange={event => {
        setGroupId(event.target.value);
        setFps(inspection.groups.find(item => item.id === event.target.value)?.fps ?? 24);
      }}>{inspection.groups.map(item => <option key={item.id} value={item.id}>{item.name} · {item.frameCount} frames</option>)}</Choice></label>
      {group && <p>{group.startNumber}–{group.endNumber} · {group.frameCount} frames{group.gapCount ? ` · ${group.gapCount} missing, skipped` : ""}</p>}
      <div className="sequence-fps-row">Frame rate<NumericSlider label="Sequence FPS" value={fps} spec={{min:.1,max:240,step:1,defaultValue:24,unit:' fps',displayDecimals:3,inputDecimals:3}} disabled={!fpsEditable} onChange={setFps} onReset={()=>setFps(24)}/></div>
      <div className="sequence-dialog-actions"><CommandButton label="Cancel" type="button" onClick={() => onChoose(null)}>Cancel</CommandButton><CommandButton label="Open" type="submit" className="primary" disabled={!group}>Open</CommandButton></div>
    </form>
  </dialog>;
}
