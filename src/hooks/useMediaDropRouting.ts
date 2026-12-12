import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {RefObject} from 'react';
import {onFileDrop} from '../infrastructure/desktop';
import {reviewDropPlan} from '../domain/reviewDrop';
import {pathIdentity} from '../domain/tabs';
import {duplicateVideoMessage,alreadyLoaded,isStillImagePath,mediaDropHit,mediaDropZones,mediaSourceIdentity} from '../domain/mediaDrop';
import type {MediaDropZone} from '../domain/mediaDrop';
import type {NativeSlot} from '../shared/nativePlayback';
import {tabInsertionIndex} from '../components/TabsStrip';
import {useFileOpenQueue} from './useFileOpenQueue';
import type {FileOpenOptions,FileOpenTarget} from './useFileOpenQueue';
import type {Player} from './usePlayer';
import type {Tabs} from './useTabs';
import type {useComparisonGroup} from './useComparisonGroup';

type Point={x:number;y:number};
type Hit={target:'tabs'|'primary'|'comparison';insertion:number|null;zone?:MediaDropZone;zones?:MediaDropZone[]};
const followerTargets=['secondary','tertiary','quaternary'] as const;
/** DOM supplies picture rectangles; one domain result drives preview and commit. */
export function useMediaDropRouting(p:Player,tabs:Tabs,comparison:ReturnType<typeof useComparisonGroup>,
 stripRef:RefObject<HTMLElement|null>,newTabRef:RefObject<HTMLElement|null>,reveal:()=>void,
 importReview?: (path:string)=>Promise<void>,hideSoon?:()=>void,stageRef?:RefObject<HTMLElement|null>) {
 const current=useRef({p,tabs,comparison,reveal,importReview,hideSoon});current.current={p,tabs,comparison,reveal,importReview,hideSoon};
 const hoverPoint=useRef<Point|undefined>(undefined);
 const hoverImage=useRef(false);
 const primary=useRef<Promise<unknown>|null>(null),reserved=useRef(false),generation=useRef(0),primaryGeneration=useRef(0);
 const identities=useRef(new Map<string,number>());
 const [target,setTarget]=useState<Hit['target']|null>(null),[insertion,setInsertion]=useState<number|null>(null),[externalTabs,setExternalTabs]=useState(false);
 const [overlay,setOverlay]=useState<{zones:MediaDropZone[];selected:MediaDropZone|null}|null>(null);
 const paths=()=>{const c=current.current;return [c.p.getSnapshot().media?.path,...c.comparison.followers.map(f=>f.getSource()?.path)].filter((p):p is string=>Boolean(p));};
 const reserveSource=(key:string)=>{identities.current.set(key,(identities.current.get(key)??0)+1);return()=>{const count=(identities.current.get(key)??1)-1;if(count)identities.current.set(key,count);else identities.current.delete(key);};};
 const duplicate=(path:string)=>alreadyLoaded(path,paths())||identities.current.has(mediaSourceIdentity(path));
 const hitTest=useCallback((point?:Point, imageDrop=false):Hit|null=>{
  if(point&&(point.x<0||point.x>=innerWidth||point.y<0||point.y>=innerHeight))return null;
  const tab=point&&[stripRef.current,newTabRef.current].some(element=>{if(!element||getComputedStyle(element).visibility!=='visible')return false;const b=element.getBoundingClientRect();return b.width>0&&b.height>0&&point.x>=b.left&&point.x<b.right&&point.y>=b.top&&point.y<b.bottom;});
  if(tab)return {target:'tabs',insertion:stripRef.current&&point?tabInsertionIndex(stripRef.current,point.x):current.current.tabs.tabs.length};
  const c=current.current;
  if(!point)return {target:imageDrop||c.p.media?.stillImage?'primary':c.p.media||c.p.pendingLoad||reserved.current?'comparison':'primary',insertion:null};
  const stage=stageRef?.current??document.querySelector<HTMLElement>('.video-stage'),box=stage?.getBoundingClientRect();
  if(!stage||!box||!box.width||!box.height||point.x<box.left||point.y<box.top||point.x>=box.right||point.y>=box.bottom)return null;
  if (imageDrop || c.p.media?.stillImage) {
   const zone: MediaDropZone = {destination:{kind:'replace',slot:'primary'},rect:{x:0,y:0,width:1,height:1},label:'Open in tab',enabled:true};
   return {target:'primary',insertion:null,zone,zones:[zone]};
  }
  const rect=(element:Element)=>{const b=element.getBoundingClientRect();return {x:(b.left-box.left)/box.width,y:(b.top-box.top)/box.height,width:b.width/box.width,height:b.height/box.height};};
  const slots:Array<{slot:NativeSlot;rect:ReturnType<typeof rect>;label:string}>=[];
  const main=stage.querySelector('.primary-slot');
  if(main&&(c.p.media||c.p.pendingLoad||reserved.current))slots.push({slot:'primary',rect:rect(main),label:'A'});
  if(c.comparison.enabled)for(const entry of c.comparison.views){const element=stage.querySelector(`[data-comparison-slot="${entry.controller.slot}"]`);if(element)slots.push({slot:entry.controller.slot,rect:rect(element),label:entry.label});}
  const zones=mediaDropZones(slots,['overlay','wipe','difference','pip'].includes(c.comparison.mode),c.comparison.canAddNew);
  const zone=mediaDropHit(zones,{x:(point.x-box.left)/box.width,y:(point.y-box.top)/box.height});
  if(!zone)return null;
  return {target:zone.destination.kind==='replace'&&zone.destination.slot==='primary'?'primary':'comparison',insertion:null,zone,zones};
 },[stripRef,newTabRef,stageRef]);
 const show=useCallback((point?:Point, imageDrop=false)=>{const hit=point?hitTest(point,imageDrop):null;setTarget(hit?.target??null);setInsertion(hit?.insertion??null);setOverlay(hit?.zones?{zones:hit.zones,selected:hit.zone??null}:null);return hit;},[hitTest]);
 useLayoutEffect(()=>{if(externalTabs&&hoverPoint.current)show(hoverPoint.current,hoverImage.current);},[externalTabs,show]);
 const openQueued=useCallback(async(path:string,destination:FileOpenTarget,options?:FileOpenOptions)=>{
  const c=current.current;
  if (options?.reviewPath && isStillImagePath(path)) throw Error('Open a video before importing its review JSON.');
  if(!/^https?:\/\//i.test(path)&&/\.json$/i.test(path)){
   const media=c.p.getSnapshot().media;if(!media||media.stillImage)throw Error('Open a video before importing its review JSON.');
   if(options?.reviewTargetId&&options.reviewTargetId!==media.id)throw Error('The video changed before importing its review. Drop the JSON again.');
   if(!c.importReview)throw Error('Review import is unavailable.');await c.importReview(path);return true;
  }
  const comparisonIntent = !isStillImagePath(path) && (destination !== 'primary' || Boolean(options?.replaceActive || options?.insertionIndex !== undefined));
  if(comparisonIntent&&!options?.reviewPath&&duplicate(path)){c.p.report(Error(duplicateVideoMessage));return false;}
  const release=reserveSource(mediaSourceIdentity(path));
  try {
   if(destination==='primary'){
    const serial=primaryGeneration.current;
    const validate=(media:import('../shared/contracts').MediaInfo)=>{if(!options?.reviewPath&&alreadyLoaded(media.path,paths()))throw Error(duplicateVideoMessage);};
    const task=options?.replaceActive?c.tabs.replacePath(path,validate):c.tabs.openPath(path,comparisonIntent ? {...options,validate} : options);
    primary.current=task;
    try{const ready=await task;if(ready&&options?.reviewPath&&serial===primaryGeneration.current&&pathIdentity(current.current.p.getSnapshot().media?.path??'')===pathIdentity(path)){if(!current.current.importReview)throw Error('Review import is unavailable.');await current.current.importReview(options.reviewPath);}return ready;}
    finally{if(primary.current===task){primary.current=null;reserved.current=false;}}
   }
   const serial=generation.current,active=current.current.p;
   if(!active.media||active.pendingLoad?.phase==='decode'&&active.pendingLoad.mediaId===active.media.id){const ready=await(primary.current??active.pendingLoad?.done);if(ready!==true||serial!==generation.current||!current.current.p.media)return false;}
   return await (destination==='comparison'?current.current.comparison.openPath(path):current.current.comparison.replacePath(destination,path));
  }finally{release();}
 },[]);
 const enqueue=useFileOpenQueue(tabs.busy,openQueued,p.report);
 const cancel=useCallback((destination:FileOpenTarget)=>{if(destination==='comparison'){generation.current++;for(const slot of followerTargets)enqueue.cancel(slot);}else if(destination==='primary')primaryGeneration.current++;enqueue.cancel(destination);},[enqueue]);
 const feedback=useCallback((id:string,x:number,y:number)=>{
  const media=current.current.tabs.tabs.find(tab=>tab.id===id)?.media,hit=hitTest({x,y});
  if(!media||!hit?.zone)return {allowed:false,label:'Drop on a video'};
  if(media.stillImage||current.current.p.media?.stillImage)return {allowed:false,label:'Drag within the tab bar'};
  if(duplicate(media.path))return {allowed:false,label:'Already loaded'};
  return {allowed:hit.zone.enabled,label:hit.zone.label};
 },[hitTest]);
 const dropTab=useCallback(async(id:string,x:number,y:number)=>{
  const c=current.current,media=c.tabs.tabs.find(tab=>tab.id===id)?.media,hit=hitTest({x,y});show();
  if(!media||!hit?.zone||media.stillImage||c.p.media?.stillImage)return;
  if(duplicate(media.path)){c.p.report(Error(duplicateVideoMessage));return;}
  if(!hit.zone.enabled){c.p.report(Error('Comparison supports four videos including the primary.'));return;}
  const release=reserveSource(mediaSourceIdentity(media.path));
  try{const d=hit.zone.destination;if(d.kind==='add')await c.comparison.choose(media);else if(d.slot==='primary')await c.tabs.replaceWith(media);else await c.comparison.replaceWith(d.slot,media);}
  catch(reason){c.p.report(reason);}finally{release();}
 },[hitTest,show]);
 useEffect(()=>{
  let stopped=false,dispose:(()=>void)|undefined;
  void onFileDrop((incoming,point)=>{
   const imageDrop=incoming.some(isStillImagePath);
   const hit=hitTest(point,imageDrop);show();if(!hit)return;const plan=reviewDropPlan(incoming),c=current.current;
   if(plan.kind==='error'){c.p.report(Error(plan.message));return;}
   if(plan.kind==='review'){if(plan.media)enqueue([plan.media],'primary',{reviewPath:plan.review});else{const media=c.p.getSnapshot().media;if(!media){c.p.report(Error('Open a video before importing its review JSON.'));return;}enqueue([plan.review],'primary',{reviewTargetId:media.id});}return;}
   if (c.p.media?.stillImage || imageDrop) {
    enqueue(incoming,'primary',{insertionIndex:hit.target==='tabs'?hit.insertion??undefined:undefined});
    return;
   }
   const valid=incoming.filter(path=>{if(!duplicate(path))return true;c.p.report(Error(duplicateVideoMessage));return false;});if(!valid.length)return;
   if(hit.target==='tabs'){enqueue(valid,'primary',{insertionIndex:hit.insertion??undefined});return;}
   if(hit.zone&&!hit.zone.enabled){c.p.report(Error('Comparison supports four videos including the primary.'));return;}
   const destination=hit.zone?.destination;
   if(destination?.kind==='add'){generation.current++;enqueue.cancel('comparison');c.comparison.cancelAddition();}
   if(destination?.kind==='replace'){
    const [first,...rest]=valid;if(destination.slot==='primary'){reserved.current=true;enqueue([first],'primary',{replaceActive:Boolean(c.p.media)});}else{enqueue.cancel(destination.slot);c.comparison.followers.find(f=>f.slot===destination.slot)?.cancelLoad();enqueue([first],destination.slot);}
    if(rest.length)enqueue(rest,'comparison');
   }else if(c.p.media||c.p.pendingLoad||reserved.current)enqueue(valid,'comparison');
   else{reserved.current=true;enqueue([valid[0]],'primary');if(valid.length>1)enqueue(valid.slice(1),'comparison');}
  },(active,point,incoming)=>{
   hoverPoint.current=active?point:undefined;
   if (!active || incoming) hoverImage.current = Boolean(active && incoming?.some(isStillImagePath));
   if(!active||point&&(point.x<0||point.y<0||point.x>=innerWidth||point.y>=innerHeight)){hoverPoint.current=undefined;show();setExternalTabs(false);current.current.hideSoon?.();return;}
   const atTop=Boolean(point&&point.y<=40);setExternalTabs(atTop);if(atTop)current.current.reveal();show(point,hoverImage.current);
  }).then(value=>{if(stopped)value();else dispose=value;}).catch(p.report);
  return()=>{stopped=true;dispose?.();};
 },[enqueue,hitTest,show,p.report]);
 const exposedQueue=useMemo(()=>Object.assign((...args:Parameters<typeof enqueue>)=>enqueue(...args),{cancel}),[enqueue,cancel]);
 return {enqueue:exposedQueue,target,insertion,setInsertion,externalTabs,overlay,dropTab,tabFeedback:feedback,
  hoverTab:(id:string|null,x?:number,y?:number)=>show(id&&x!==undefined&&y!==undefined?{x,y}:undefined),
  isMediaTarget:(x:number,y:number)=>Boolean(hitTest({x,y})?.zone)};
}
