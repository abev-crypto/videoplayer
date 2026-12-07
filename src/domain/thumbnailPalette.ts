import type {MediaInfo} from '../shared/contracts.ts';
import {pathIdentity} from './tabs.ts';
export const thumbnailPaletteKey=(media:MediaInfo)=>`${pathIdentity(media.path)}\0${media.size}\0${media.fileDetails?.modifiedAt??''}`;
/** A small average is shaded to keep the same light text legible on every tab. */
export function thumbnailPalette(pixels:ArrayLike<number>) {
  const totals=[0,0,0];let weight=0;
  for(let i=0;i+3<pixels.length;i+=4){const alpha=pixels[i+3]/255;weight+=alpha;for(let channel=0;channel<3;channel++)totals[channel]+=pixels[i+channel]*alpha;}
  if(!weight)return null;
  const color=(scale:number)=>'#'+totals.map(value=>Math.round(8+value/weight*scale).toString(16).padStart(2,'0')).join('');
  return {background:color(.19),active:color(.29),edge:color(.75)};
}
