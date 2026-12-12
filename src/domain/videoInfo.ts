import type {MediaInfo, VideoInfoField} from '../shared/contracts.ts';

export const videoInfoFieldLabels: Record<VideoInfoField,string> = {
  name:'File name', created:'File created', recorded:'Recorded date', fps:'FPS',
  resolution:'Resolution', codec:'Codec', duration:'Duration', size:'File size',
};
const unavailable='Unavailable';
function fileDate(value: number | undefined) {
  return value !== undefined && Number.isFinite(value) && Number.isFinite(new Date(value).getTime())
    ? new Date(value).toLocaleString() : unavailable;
}
/** Only reported source facts are shown; the transport's fallback FPS is not metadata. */
export function videoInformation(media: MediaInfo, fields: readonly VideoInfoField[]) {
  const fps=media.sequence?.fps ?? media.fileDetails?.frameRate;
  const values: Record<VideoInfoField,string> = {
    name:media.name, created:fileDate(media.fileDetails?.createdAt),
    recorded:media.fileDetails?.recordedAt || unavailable,
    fps:fps && Number.isFinite(fps) && fps>0 ? `${Number(fps.toFixed(3))}` : unavailable,
    resolution:media.width>0&&media.height>0?`${media.width} × ${media.height}`:unavailable,
    codec:media.codec&&media.codec!=='unknown'?media.codec:unavailable,
    duration:media.duration>0?`${Number(media.duration.toFixed(3))} s`:unavailable,
    size:media.size>0?`${Number((media.size/1048576).toFixed(2))} MiB`:unavailable,
  };
  return fields.filter(field => !media.stillImage || (field !== 'fps' && field !== 'duration' && field !== 'recorded'))
    .map(field=>({field,label:media.stillImage && field === 'codec' ? 'Format' : videoInfoFieldLabels[field],value:values[field]}));
}
