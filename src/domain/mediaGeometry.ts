import type {MediaInfo} from '../shared/contracts.ts';

/** Native presentation applies SAR/rotation once without changing source pixels. */
export function mediaDisplayAspectRatio(media:Pick<MediaInfo,'width'|'height'|'displayAspectRatio'>|null|undefined):number {
  const ratio=media?.displayAspectRatio;
  if(typeof ratio==='number'&&Number.isFinite(ratio)&&ratio>0)return ratio;
  if(media&&Number.isFinite(media.width)&&Number.isFinite(media.height)&&media.width>0&&media.height>0)return media.width/media.height;
  return 16/9;
}
