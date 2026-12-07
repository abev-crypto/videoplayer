import {useState} from 'react';
import type {RefObject} from 'react';
import type {Player} from '../hooks/usePlayer';
import type {HudPosition} from '../hooks/useHudDrag';
import {HudShell} from './HudShell';
import {ReviewPanel} from './ReviewPanel';
import {CommandButton,TextField} from './Controls';
import {Icon} from './Icon';

export function NotesHud({player,noteRef,position,onPositionChange,onClose}:{player:Player;noteRef:RefObject<HTMLTextAreaElement|null>;position:HudPosition;onPositionChange(value:HudPosition):void;onClose():void}){
  const [filter,setFilter]=useState('');
  return <HudShell label="Notes" icon="comment" position={position} onPositionChange={onPositionChange} defaultPosition={{x:1,y:.1}} insets={{top:44,bottom:84}} className="notes-drawer"
    toolbar={<><div className="marker-search"><Icon name="search" size={14}/><TextField aria-label="Search comments" placeholder="Search comments" value={filter} onChange={event=>setFilter(event.target.value)}/></div><CommandButton icon="close" label="Close notes" onClick={onClose}/></>}>
    <div className="notes-body"><ReviewPanel player={player} noteRef={noteRef} filter={filter}/></div>
  </HudShell>;
}
