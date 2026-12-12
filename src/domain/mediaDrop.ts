import type {NativeSlot} from '../shared/nativePlayback';
import {pathIdentity} from './tabs.ts';

export type DropDestination = {kind:'add'}|{kind:'replace';slot:NativeSlot};
export interface DropRect {x:number;y:number;width:number;height:number}
export interface MediaDropZone {destination:DropDestination;rect:DropRect;label:string;enabled:boolean}
export const sameDropDestination=(a:DropDestination,b:DropDestination)=>a.kind===b.kind&&(a.kind==='add'||b.kind==='replace'&&a.slot===b.slot);
const contains=(r:DropRect,p:{x:number;y:number})=>p.x>=r.x&&p.y>=r.y&&p.x<r.x+r.width&&p.y<r.y+r.height;

/** Geometry is normalized to the stage, independently of zoom and video pixels. */
export function mediaDropZones(slots:readonly {slot:NativeSlot;rect:DropRect;label:string}[],superimposed=false,canAdd=slots.length<4):MediaDropZone[] {
 if(!slots.length)return [{destination:{kind:'replace',slot:'primary'},rect:{x:0,y:0,width:1,height:1},label:'Open video',enabled:true}];
 const replacements=slots.map((s,i)=>({destination:{kind:'replace',slot:s.slot} as DropDestination,
  rect:superimposed?{x:i/slots.length,y:0,width:1/slots.length,height:1}:s.rect,label:`Replace ${s.label}`,enabled:true}));
 return [{destination:{kind:'add'},rect:{x:.34,y:.33,width:.32,height:.34},label:canAdd?'Add to comparison':'Comparison is full',enabled:canAdd},...replacements];
}
export function mediaDropHit(zones:readonly MediaDropZone[],point:{x:number;y:number}):MediaDropZone|null {
 // The central add region wins over picture regions. Smaller PiP tiles win
 // over the primary's full-stage rectangle; stable order handles shared edges.
 const add=zones.find(z=>z.destination.kind==='add'&&contains(z.rect,point));
 return add??zones.filter(z=>contains(z.rect,point)).sort((a,b)=>a.rect.width*a.rect.height-b.rect.width*b.rect.height)[0]??null;
}
/** Common source identity for external files, provider links and internal tabs. */
export function mediaSourceIdentity(path:string):string {
 if(!/^https?:\/\//i.test(path))return pathIdentity(path).replace(/^\\\\\?\\/,'');
 try {
  const url=new URL(path);url.hash='';
  const host=url.hostname.toLowerCase();
  if(['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(host)) {
   const id=host==='youtu.be'?url.pathname.split('/')[1]:url.searchParams.get('v')??(/^\/(?:shorts|embed)\/([^/]+)/.exec(url.pathname)?.[1]);
   if(id)return `youtube:${id}`;
  }
  if(['dropbox.com','www.dropbox.com','dl.dropboxusercontent.com'].includes(host)) {
   url.hostname='www.dropbox.com';for(const key of ['dl','raw','e'])url.searchParams.delete(key);
  }
  url.searchParams.sort();return url.href;
 }catch{return path;}
}
export const duplicateVideoMessage = 'This video is already loaded.';
export const isStillImagePath = (path: string) => !/^https?:\/\//i.test(path) && /\.(png|jpe?g|bmp|gif|tiff?|webp|exr|tga|psd|dds|hdr|qoi|p[nbgpa]m)$/i.test(path);
export const alreadyLoaded=(candidate:string,paths:readonly string[])=>paths.some(path=>mediaSourceIdentity(path)===mediaSourceIdentity(candidate));
