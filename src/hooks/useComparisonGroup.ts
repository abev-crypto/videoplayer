import {useRef,useState,useEffect} from 'react';
import {useComparison} from './useComparison';
import type {ComparisonController} from './useComparison';
import type {MediaInfo} from '../shared/contracts';
import {duplicateVideoMessage,alreadyLoaded} from '../domain/mediaDrop';
import {mediaSourceIdentity} from '../domain/mediaDrop';
import {comparisonAddition,comparisonTiles,comparisonTileStyle} from '../domain/comparisonGroup';

/** Three stable follower owners share A's clock and one group admission policy. */
export function useComparisonGroup(primary:Parameters<typeof useComparison>[0],sequence?:Parameters<typeof useComparison>[1],bindings:Parameters<typeof useComparison>[2]={}){
 const [comparisonEnabled,setEnabled]=useState(false),[order,setOrder]=useState([0,1,2]),[selected,setSelected]=useState(0);
 const enabled=comparisonEnabled&&!primary.media?.stillImage;
 const current=useRef<{primary:typeof primary;followers:ComparisonController[];order:number[]}>({primary,followers:[],order});
 const reserved=useRef(new Map<number,symbol>());
 const validate=(media:MediaInfo)=>{const c=current.current;if(media.stillImage||c.primary.media?.stillImage)throw Error('Choose a video or image sequence for comparison.');const paths=[c.primary.media?.path,...c.followers.map(f=>f.getSource()?.path)].filter((p):p is string=>Boolean(p));if(alreadyLoaded(media.path,paths))throw Error(duplicateVideoMessage);};
 const allowPeek=(index:number)=>()=>{const c=current.current,loaded=c.order.filter(i=>c.followers[i]?.source);return loaded.length===1&&loaded[0]===index;};
 const b=useComparison(primary,sequence,bindings,{slot:'secondary',enabled,onEnabledChange:setEnabled,validate,allowPeek:allowPeek(0)});
 const c=useComparison(primary,sequence,bindings,{slot:'tertiary',enabled,onEnabledChange:setEnabled,validate,allowPeek:allowPeek(1)});
 const d=useComparison(primary,sequence,bindings,{slot:'quaternary',enabled,onEnabledChange:setEnabled,validate,allowPeek:allowPeek(2)});
 const followers=[b,c,d];current.current={primary,followers,order};
 useEffect(()=>{const value=current.current;if(!value.primary.media)return;for(const f of value.followers)if(f.source&&mediaSourceIdentity(f.source.path)===mediaSourceIdentity(value.primary.media.path))f.removeSource();},[primary.media?.path]);
 const occupied=order.filter(i=>followers[i].source||followers[i].busy||followers[i].error),visible=occupied.length?occupied:[0];
 const hasMultiple=occupied.length>1,multiple=enabled&&hasMultiple,base=followers[visible[0]];
 const allocate=async(action:(owner:ComparisonController)=>Promise<unknown>)=>{
  const c=current.current,index=c.order.find(i=>!c.followers[i].getSource()&&!c.followers[i].getPendingLoad()&&!reserved.current.has(i));
  if(index===undefined){primary.report(new Error('Comparison supports four videos including the primary.'));return false;}
  const token=Symbol();reserved.current.set(index,token);setSelected(index);setEnabled(true);try{return await action(c.followers[index])!==false;}finally{if(reserved.current.get(index)===token)reserved.current.delete(index);}
 };
 const choose=async(media:MediaInfo)=>{const c=current.current,result=comparisonAddition(c.primary.media?.path,c.followers.flatMap(f=>{const source=f.getSource();return source?[source.path]:[];}),media.path);if(result!=='add'){primary.report(new Error(result==='full'?'Comparison supports four videos including the primary.':duplicateVideoMessage));return false;}return await allocate(f=>f.choose(media));};
 const remove=(index:number)=>{followers[index].removeSource();if(!followers.some((f,i)=>i!==index&&(f.source||f.busy||f.error)))setEnabled(false);};
 const swap=(index:number,direction:-1|1)=>setOrder(before=>{const selected=before.filter(i=>followers[i].source||followers[i].busy),from=selected.indexOf(index),other=selected[from+direction];if(other===undefined)return before;const next=[...before],a=next.indexOf(index),b=next.indexOf(other);[next[a],next[b]]=[next[b],next[a]];return next;});
 const pending=()=>followers.map(f=>({owner:f,load:f.getPendingLoad()})).filter(value=>value.load).sort((a,b)=>b.load!.startedAt-a.load!.startedAt)[0];
 const tiles=comparisonTiles(occupied.length+1);
 const views=visible.map((index,position)=>({index,label:String.fromCharCode(66+position),controller:{...followers[index],peek:multiple?null:followers[index].peek,compositionAvailable:!hasMultiple,clear:()=>remove(index),
  ...(multiple?{mode:'split' as const,layout:{...followers[index].layout,secondaryStyle:comparisonTileStyle(tiles[position+1])}}:{})},swapBefore:position>0?()=>swap(index,-1):undefined,swapAfter:position<visible.length-1?()=>swap(index,1):undefined}));
 return {...base,canAddNew:followers.filter(f=>f.getSource()||f.getPendingLoad()).length<3||reserved.current.size>0,
  cancelAddition:()=>{for(const index of reserved.current.keys()){followers[index].removeSource();reserved.current.delete(index);}},capacity:3,enabled,multiple,followers,views,select:setSelected,selected:visible.includes(selected)?selected:visible[0],composition:hasMultiple?{...base.composition,enabled:false}:base.composition,toggleLayout:hasMultiple?()=>setEnabled(value=>!value):base.toggleLayout,compositionAvailable:!hasMultiple,mode:enabled?(multiple?'split' as const:base.mode):'off' as const,
  layout:{...base.layout,primaryStyle:multiple?comparisonTileStyle(tiles[0]):base.layout.primaryStyle},sceneMode:multiple?'split' as const:base.sceneMode,peek:multiple?null:base.peek,
  canAdd:(media:MediaInfo)=>comparisonAddition(primary.media?.path,followers.flatMap(f=>{const source=f.getSource();return source?[source.path]:[];}),media.path)==='add'&&followers.filter((f,i)=>f.getSource()||f.getPendingLoad()||reserved.current.has(i)).length<3,
  toggle:()=>setEnabled(value=>!value),choose,open:()=>allocate(f=>f.open()),openPath:(path:string)=>allocate(f=>f.openPath(path)),
  replacePath:(slot:string,path:string)=>{const owner=followers.find(f=>f.slot===slot);return owner?owner.openPath(path):Promise.resolve(false);},
  replaceWith:(slot:string,media:MediaInfo)=>{const owner=followers.find(f=>f.slot===slot);return owner?owner.choose(media):Promise.resolve(false);},clear:()=>{followers.forEach(f=>f.removeSource());setEnabled(false);},
  pendingLoad:pending()?.load??null,getPendingLoad:()=>pending()?.load??null,cancelLoad:()=>{const value=pending();if(!value)return false;const index=followers.indexOf(value.owner);reserved.current.delete(index);return value.owner.cancelLoad();}};
}
