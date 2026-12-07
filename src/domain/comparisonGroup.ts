import {mediaSourceIdentity} from './mediaDrop.ts';
const sameMediaPath=(a:string,b:string)=>mediaSourceIdentity(a)===mediaSourceIdentity(b);
export const maximumComparisonVideos = 4;
export function comparisonAddition(primary: string | undefined, paths: readonly string[], candidate: string): 'add'|'primary'|'duplicate'|'full' {
  if (primary && sameMediaPath(primary,candidate)) return 'primary';
  if (paths.some(path=>sameMediaPath(path,candidate))) return 'duplicate';
  return paths.length>=maximumComparisonVideos-1?'full':'add';
}
/** Tile rectangles fill the stage, including the three-picture case. */
export function comparisonTiles(count:number){
  if(count===3)return [{x:0,y:0,width:.5,height:1},{x:.5,y:0,width:.5,height:.5},{x:.5,y:.5,width:.5,height:.5}];
  return Array.from({length:count},(_,i)=>({x:(i%2)/2,y:Math.floor(i/2)/2,width:.5,height:.5}));
}
export const comparisonTileStyle=(rect:ReturnType<typeof comparisonTiles>[number])=>({position:'absolute' as const,left:`${rect.x*100}%`,top:`${rect.y*100}%`,width:`${rect.width*100}%`,height:`${rect.height*100}%`});
