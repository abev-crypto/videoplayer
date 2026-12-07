import type {MediaDropZone} from '../domain/mediaDrop';
import {sameDropDestination} from '../domain/mediaDrop';
import {Icon} from './Icon';
import './media-drop.css';

export function MediaDropOverlay({zones,selected}:{zones:MediaDropZone[];selected:MediaDropZone|null}) {
 return <div className="media-drop-overlay" aria-hidden="true">{[...zones].reverse().map((zone,i)=><div key={i}
  className={`media-drop-zone${zone.destination.kind==='add'?' is-add':''}${selected&&sameDropDestination(selected.destination,zone.destination)?' is-selected':''}${zone.enabled?'':' is-disabled'}`}
  style={{left:`${zone.rect.x*100}%`,top:`${zone.rect.y*100}%`,width:`${zone.rect.width*100}%`,height:`${zone.rect.height*100}%`}}>
  <span><Icon name={zone.destination.kind==='add'?'plus':'film'}/>{zone.label}</span>
 </div>)}</div>;
}
