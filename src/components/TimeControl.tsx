import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { Player } from "../hooks/usePlayer";
import { seekAmount } from "../domain/interaction";
import { useWheelSteps } from "../hooks/useWheelSteps";
import { useTimeDisplay, TimeInput, TimeValue } from "./TimeDisplay";
import { CommandButton } from './Controls';
import "./ui-controls.css";
import { useConfiguredSeek,useInteractionSettings } from "../hooks/useInteractionPreferences";
import {useNumericScrub} from '../hooks/useNumericScrub';

export function TimeControl({ player: p, skip, inputRef, onToggleMode }: {
  player: Player; skip: number; inputRef: RefObject<HTMLInputElement | null>; onToggleMode(): void;
}) {
  const display = useTimeDisplay();
  const settings=useInteractionSettings(),configuredSeek=useConfiguredSeek(p,skip);
  const configuredWheelSeek=useConfiguredSeek(p,skip,'wheel');
  const [draft, setDraft] = useState(""), [focused, setFocused] = useState(false), [invalid, setInvalid] = useState(false);
  const current = useRef(p); current.current = p;
  useEffect(() => { setFocused(false); setInvalid(false); inputRef.current?.blur(); }, [display.mode, p.media?.id, inputRef]);
  const move = (direction: -1 | 1, modifiers: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },wheel=false) => {
    const player = current.current;
    if(settings)(wheel?configuredWheelSeek:configuredSeek)(direction,modifiers);
    else if (display.mode === "frames") {
      if (!modifiers.shiftKey && !modifiers.ctrlKey && !modifiers.metaKey) player.step(direction);
      else player.seek(player.getCurrentTime() + direction * (modifiers.ctrlKey || modifiers.metaKey ? 100 : 10) / (player.media?.fps || 30));
    } else player.seekSeconds(direction * seekAmount(modifiers, skip));
    setFocused(false); inputRef.current?.blur();
  };
  useWheelSteps(inputRef, (direction, event) => move(direction, event,true), { disabled: !p.media });
  const scrub=useNumericScrub({value:p.time,spec:{min:0,max:p.media?.duration??0,step:1},disabled:!p.media||focused,scopeKey:p.media?.id,
    onChange:value=>p.seek(value,{coalesce:true}),onSteps:(steps,modifiers)=>{for(let i=0;i<Math.min(1000,Math.abs(steps));i++)move(steps>0?1:-1,modifiers,true);}});
  return <div className={`time-control ${display.mode === "frames" ? "is-frames" : ""}`}>
    <form className={`jump-form ${invalid ? "invalid" : ""}`} onSubmit={event => {
      event.preventDefault(); const value = display.parse(draft), duration = p.media?.duration ?? 0;
      if (value === null || value > duration || (display.mode === "frames" && value >= duration)) { setInvalid(true); return; }
      p.seek(value); inputRef.current?.blur();
    }}>
      <TimeInput ref={inputRef} aria-label={display.mode === "frames" ? "Go to frame" : "Go to time"} disabled={!p.media}
        onPointerDown={event=>{if(!focused)scrub.onPointerDown(event);}} onPointerMove={scrub.onPointerMove} onPointerUp={scrub.onPointerUp} onPointerCancel={scrub.onPointerCancel} onLostPointerCapture={scrub.onLostPointerCapture}
        onClickCapture={scrub.onClickCapture} onMouseDown={event=>{if(!focused)event.preventDefault();}}
        onDoubleClick={()=>inputRef.current?.focus()} onContextMenu={event=>{event.preventDefault();inputRef.current?.focus();}}
        value={focused ? draft : display.format(p.time)} aria-invalid={invalid}
        onFocus={event => { setDraft(event.currentTarget.value); setFocused(true); event.currentTarget.select(); }}
        onBlur={() => setFocused(false)} onChange={event => { setDraft(event.currentTarget.value); setInvalid(false); }}
        onKeyDown={event => {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setInvalid(false); inputRef.current?.blur(); }
          else if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); event.stopPropagation(); move(event.key === "ArrowUp" ? 1 : -1, event); }
        }}/>
      <CommandButton label="Apply playback position" icon="arrow" type="submit" tabIndex={-1}/>
    </form>
    <CommandButton className="time-total" label="Switch time display" variant="quiet" onClick={onToggleMode}>
      / <TimeValue seconds={p.media?.duration ?? 0} duration/>
    </CommandButton>
  </div>;
}
