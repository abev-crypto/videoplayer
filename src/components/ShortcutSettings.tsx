import {CommandButton} from './Controls';
import {useEffect,useState} from 'react';
import {fixedShortcuts,shortcutActions,shortcutChord,shortcutError,shortcutFromEvent,shortcutLabel} from '../domain/shortcuts';
import type {ShortcutAction,ShortcutBindings} from '../domain/shortcuts';
export function ShortcutSettings({bindings,onChange,onReset}:{bindings:ShortcutBindings;onChange(id:ShortcutAction,chord:string|null):void;onReset():void}){
  const [editing,setEditing]=useState<ShortcutAction|null>(null),[error,setError]=useState('');
  useEffect(()=>{if(!editing)return;const blur=()=>{setEditing(null);setError('');};window.addEventListener('blur',blur);return()=>window.removeEventListener('blur',blur);},[editing]);
  return <section aria-label="Keyboard shortcuts" className="settings-shortcuts">
    <div className="shortcut-hint">Select a key, then press its replacement. Esc cancels; Backspace clears. Editing fields and drag cancellation keep their own keys.</div>
    {shortcutActions.map(([id,label])=><div key={id}><span>{label}</span><CommandButton retainFocus label={`Change ${label} shortcut`} className="shortcut-binding" aria-label={`Change ${label} shortcut`} aria-pressed={editing===id}
      onBlur={()=>{setEditing(current=>current===id?null:current);setError('');}} onClick={()=>{setEditing(id);setError('');}}
      onKeyDown={event=>{if(editing!==id)return;event.preventDefault();event.stopPropagation();if(event.key==='Escape'){setEditing(null);setError('');return;}
        if(event.key==='Tab'){setEditing(null);setError('');event.currentTarget.blur();return;}
        const chord=event.key==='Backspace'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey?null:shortcutFromEvent(event);
        if(chord===null&&event.key!=='Backspace')return;
        const reason=shortcutError(id,chord,bindings);if(reason){setError(reason);return;}onChange(id,chord);setEditing(null);setError('');
      }}><kbd>{editing===id?'Press keys…':shortcutLabel(id,bindings)}</kbd></CommandButton>
      {shortcutChord(id,bindings)!==shortcutActions.find(action=>action[0]===id)![2]&&<CommandButton label={`Reset ${label} shortcut`} className="shortcut-reset" aria-label={`Reset ${label} shortcut`} onClick={()=>{const chord=shortcutActions.find(action=>action[0]===id)![2],reason=shortcutError(id,chord,bindings);if(reason)setError(reason);else onChange(id,chord);}}>Reset</CommandButton>}
    </div>)}
    {error&&<p role="alert" className="shortcut-error">{error}</p>}
    <CommandButton label="Restore all shortcut defaults" className="settings-action" onClick={()=>{onReset();setEditing(null);setError('');}}>Restore all shortcut defaults</CommandButton>
    {fixedShortcuts.map(([key,label])=><div key={key} className="fixed-shortcut"><span>{label}</span><kbd>{key}</kbd></div>)}
  </section>;
}
