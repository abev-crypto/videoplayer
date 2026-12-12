import type {MediaInfo,VideoInfoField} from '../shared/contracts';
import {videoInformation} from '../domain/videoInfo';
import {HudShell} from './HudShell';
import {useHudPreference} from './HudPreferences';
import './video-information.css';

export function VideoInformation({media,fields}:{media:MediaInfo;fields:VideoInfoField[]}) {
  const [position,setPosition]=useHudPreference('video-info',{x:0,y:0});
  const rows = videoInformation(media, fields);
  if(!rows.length)return null;
  return <HudShell label={media.stillImage ? "Image information" : "Video information"} icon="info" position={position} onPositionChange={setPosition} defaultPosition={{x:0,y:0}}
    insets={{top:44,left:8,right:8,bottom:80}} scopeKey={media.id} className="video-information" dragSurface>
    <dl>{rows.map(row=><div key={row.field}><dt>{row.label}</dt><dd data-hud-selectable={row.field!=='name'||undefined}>{row.value}</dd></div>)}</dl>
  </HudShell>;
}
