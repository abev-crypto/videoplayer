import { useRef } from 'react';
import { useInteractionSettings } from '../hooks/useInteractionPreferences';
import { CommandButton } from './Controls';
import { NumericSlider } from './NumericSlider';
import './ui-controls.css';

export function VolumeControl({volume,muted,onVolumeChange,onMutedChange}:{volume:number;muted:boolean;onVolumeChange(value:number):void;onMutedChange(value:boolean):void}){
 const settings=useInteractionSettings(),originalMuted=useRef<boolean|null>(null);
 const apply=(value:number)=>{onVolumeChange(value);onMutedChange(false);};
 const commit=(value:number)=>{originalMuted.current=null;apply(value);};
 const reset=()=>commit(1);
 return <div className={`volume-control ${muted?'is-muted':''}`}>
  <CommandButton className="tool" label={muted?'Unmute':'Mute'} aria-label="Toggle mute" icon={muted||volume===0?'mute':'volume'} aria-pressed={muted} onClick={()=>onMutedChange(!muted)}/>
  <NumericSlider label="Volume" className="volume-slider" value={volume} spec={{min:0,max:2,scale:100,unit:'%',step:settings?.volumeWheelStep??.05,defaultValue:1,displayDecimals:0,inputDecimals:0}}
   onChange={commit} onReset={reset} onPreview={value=>{originalMuted.current??=muted;apply(value);}} onCancel={()=>{if(originalMuted.current!==null)onMutedChange(originalMuted.current);originalMuted.current=null;}}/>
 </div>;
}
