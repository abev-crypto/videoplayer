export interface InteractionPreferences { zoomStep:number;zoomMax:number;seekStep:number;seekUnit:"seconds"|"frames";wheelSeekStep:number;volumeWheelStep:number;ioWheelStep:number }
export interface InteractionPreferencesSnapshot { preferences:InteractionPreferences;revision:number }
export const defaultInteractionPreferences:InteractionPreferences={zoomStep:.25,zoomMax:16,seekStep:5,seekUnit:"seconds",wheelSeekStep:5,volumeWheelStep:.05,ioWheelStep:1};
export function normalizeInteractionPreferences(value:unknown):InteractionPreferences{
  const input=value&&typeof value==='object'?value as Partial<InteractionPreferences>:{};
  const seekUnit=input.seekUnit==='frames'?'frames':'seconds';
  const zoomStep=typeof input.zoomStep==='number'&&Number.isFinite(input.zoomStep)&&input.zoomStep>=.01&&input.zoomStep<=4?input.zoomStep:.25;
  const zoomMax=typeof input.zoomMax==='number'&&Number.isFinite(input.zoomMax)&&input.zoomMax>=4&&input.zoomMax<=64?input.zoomMax:16;
  const maximum=seekUnit==='frames'?10000:3600,minimum=seekUnit==='frames'?1:.01;
  const seekStep=typeof input.seekStep==='number'&&Number.isFinite(input.seekStep)&&input.seekStep>=minimum&&input.seekStep<=maximum?seekUnit==='frames'?Math.floor(input.seekStep):input.seekStep:5;
  const wheelSeekStep=typeof input.wheelSeekStep==='number'&&Number.isFinite(input.wheelSeekStep)&&input.wheelSeekStep>=minimum&&input.wheelSeekStep<=maximum?seekUnit==='frames'?Math.floor(input.wheelSeekStep):input.wheelSeekStep:5;
  const volumeWheelStep=typeof input.volumeWheelStep==='number'&&Number.isFinite(input.volumeWheelStep)&&input.volumeWheelStep>=.001&&input.volumeWheelStep<=2?input.volumeWheelStep:.05;
  const ioWheelStep=typeof input.ioWheelStep==='number'&&Number.isFinite(input.ioWheelStep)&&input.ioWheelStep>=.001&&input.ioWheelStep<=3600?input.ioWheelStep:1;
  return{zoomStep,zoomMax,seekStep,seekUnit,wheelSeekStep,volumeWheelStep,ioWheelStep};
}
