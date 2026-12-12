import type { ContextMenuItem } from "../components/ContextMenu";
import type { ContextTarget } from "./usePartContextMenu";
import type { Player } from "./usePlayer";
import type { Tabs } from "./useTabs";
import type { ComparisonController } from "./useComparison";
import type { useUiPreferences } from "./useUiPreferences";
import { desktop } from "../infrastructure/desktop";
import {shortcutLabel} from '../domain/shortcuts';
import { timelineAutoScrollOptions } from "../domain/timeline";
interface Owners {
  p:Player;tabs:Tabs;comparison:ComparisonController;ui:ReturnType<typeof useUiPreferences>;fullscreen:boolean;flipX:boolean;
  flip():void;fit():void;open():void;copy():void;saveImage():void;settings():void;recover():void;
  editMarker(id:string):void;editAnnotation(id:string):void;addAnnotation(time:number):void;
  deleteAnnotation(id:string):void;
}
/** Context commands only route into the same player, tab and preference owners. */
export function playerMenuActions(target:ContextTarget,o:Owners):ContextMenuItem[]{
  const {p,tabs,ui}=o,unavailable=!p.media;
  const key=(id:Parameters<typeof shortcutLabel>[0])=>shortcutLabel(id,ui.value.shortcutBindings);
  const snapping:ContextMenuItem={label:'Snapping',icon:'marker',children:([['frame','Frames'],['second','1 second'],['tenth','0.1 seconds'],['off','Off']] as const).map(([value,label])=>({label,icon:'marker',checked:ui.value.snapStep===value,action:()=>ui.update({snapStep:value})}))};
  if(target.kind==='chrome')return[
    {label:'Classic controls',icon:'window',checked:(o.fullscreen?ui.value.fullscreenControlsStyle:ui.value.controlsStyle)==='classic',action:()=>ui.update(o.fullscreen?{fullscreenControlsStyle:'classic'}:{controlsStyle:'classic'})},
    {label:'Simple controls',icon:'layers',checked:(o.fullscreen?ui.value.fullscreenControlsStyle:ui.value.controlsStyle)==='floating',action:()=>ui.update(o.fullscreen?{fullscreenControlsStyle:'floating'}:{controlsStyle:'floating'})},
    ...(['always','hover'] as const).map(value=>({label:value==='always'?'Always show bars':'Show bars on hover',icon:'eye' as const,checked:(o.fullscreen?ui.value.fullscreenBarsVisibility:ui.value.controlsStyle==='floating'?ui.value.simpleBarsVisibility:ui.value.barsVisibility)===value,action:()=>ui.update(o.fullscreen?{fullscreenBarsVisibility:value}:ui.value.controlsStyle==='floating'?{simpleBarsVisibility:value}:{barsVisibility:value})})),
    {label:'Reset overlay positions',icon:'reset',action:()=>ui.update({hudPositions:{},floatingPosition:{x:.5,y:1}})},
    {label:'Restore display defaults',icon:'reset',action:o.recover,shortcut:'Ctrl 0'},
    {label:'Settings…',icon:'window',action:o.settings,shortcut:key('settings')},
  ];
  if(target.kind==='tab'){
    const tab=tabs.tabs.find(item=>item.id===target.id);
    return[
      {label:'Close tab',icon:'close',disabled:!tab||tabs.busy,action:()=>void tabs.close(target.id!)},
      {label:'Close other tabs',icon:'close',disabled:!tab||tabs.tabs.length<2||tabs.busy,action:()=>void(async()=>{for(const other of tabs.tabs)if(other.id!==target.id)await tabs.close(other.id);})().catch(p.report)},
      {label:'Restore closed tab',icon:'undo',disabled:!tabs.canRestoreClosed,action:()=>void tabs.restoreClosed().catch(p.report),shortcut:key('restoreTab')},
      {label:'Show in Explorer',icon:'folder',disabled:!tab,action:()=>void desktop.revealMedia(tab!.media.id).catch(p.report)},
    ];
  }
  if(target.kind==='io')return[
    {label:'Reset to whole video',icon:'reset',disabled:unavailable||!p.playbackRange.restricted,action:p.toggleIORange},
    {label:'Restore previous interval',icon:'undo',disabled:unavailable||!p.canRestoreIORange,action:p.toggleIORange},snapping,
  ];
  if(target.kind==='timeline')return[
    {label:'Add marker here',icon:'marker',disabled:target.time===undefined||!p.canNavigateTo(target.time),action:()=>p.addMarkerAt(target.time!)},
    {label:'Add annotation here',icon:'text',disabled:target.time===undefined||!p.canNavigateTo(target.time),action:()=>o.addAnnotation(target.time!)},snapping,
    {label:'Timeline auto-scroll',icon:'arrow',children:timelineAutoScrollOptions.map(({value,label})=>({
      label,icon:'arrow',checked:ui.value.timelineAutoScroll===value,action:()=>ui.update({timelineAutoScroll:value}),
    }))},
  ];
  if(target.kind==='marker'){
    const marker=p.review.markers.find(item=>item.id===target.id);
    return[{label:'Edit marker…',icon:'text',disabled:!marker,action:()=>o.editMarker(target.id!)},
      {label:'Go to marker',icon:'arrow',disabled:!marker||!p.canNavigateTo(marker.time),action:()=>p.seek(marker!.time)},
      {label:'Delete marker',icon:'trash',disabled:!marker,action:()=>p.deleteMarker(target.id!)}];
  }
  if(target.kind==='annotation'){
    const annotation=(p.review.annotations??[]).find(item=>item.id===target.id);
    const jumpTime=annotation?p.annotationJumpTime(annotation):null;
    return[{label:'Edit annotation…',icon:'text',disabled:!annotation,action:()=>o.editAnnotation(target.id!)},
      {label:'Go to annotation',icon:'arrow',disabled:jumpTime===null,action:()=>{if(jumpTime!==null)p.seek(jumpTime);}},
      {label:'Delete annotation',icon:'trash',disabled:!annotation,action:()=>o.deleteAnnotation(target.id!)}];
  }
  const openFile:ContextMenuItem={label:'Open video or image…',sourceChange:true,icon:'folder',action:o.open,shortcut:key('open')};
  if(unavailable)return[openFile,{label:'Settings…',icon:'window',action:o.settings}];
  if(p.media?.stillImage)return [
    openFile,
    {label:'Copy image',icon:'copy',disabled:Boolean(p.busy),shortcut:key('copy'),action:o.copy},
    {label:'Resize / Convert…',icon:'download',disabled:Boolean(p.busy),shortcut:key('saveImage'),action:o.saveImage},
    {label:'Previous image',icon:'filePrevious',sourceChange:true,disabled:!tabs.folder.previous||Boolean(p.busy),shortcut:key('previousFile'),action:()=>void tabs.folder.openAdjacent(-1).catch(p.report)},
    {label:'Next image',icon:'fileNext',sourceChange:true,disabled:!tabs.folder.next||Boolean(p.busy),shortcut:key('nextFile'),action:()=>void tabs.folder.openAdjacent(1).catch(p.report)},
    {label:'Flip horizontally',icon:'flip',checked:o.flipX,action:o.flip},
    {label:'Fit image',icon:'expand',action:o.fit},
    {label:'Show in Explorer',icon:'folder',action:()=>void desktop.revealMedia(p.media!.id).catch(p.report)},
  ];
  return[
    {label:p.playing?'Pause':'Play',icon:p.playing?'pause':'play',action:p.togglePlay,shortcut:key('play')},
    {label:'Comparison',icon:'split',children:[
      {label:'Comparison enabled',icon:'split',checked:o.comparison.enabled,action:o.comparison.toggle},
      {label:'Layout enabled',icon:'window',checked:o.comparison.enabled&&!o.comparison.composition.enabled,action:o.comparison.toggleLayout},
      ...([['side','Side by side','split'],['stack','Stacked','vertical'],['pip','Picture in picture','pip']] as const).map(([kind,label,icon])=>({label:'Layout: '+label,icon,disabled:!o.comparison.compositionAvailable,checked:o.comparison.layout.kind===kind,action:()=>o.comparison.layout.setKind(kind)})),
      {label:'Composition enabled',icon:'layers',disabled:!o.comparison.compositionAvailable,checked:o.comparison.enabled&&o.comparison.composition.enabled,action:o.comparison.toggleComposition},
      ...([['overlay','Overlay','layers'],['wipe','Wipe','wipe'],['difference','Difference','difference']] as const).map(([method,label,icon])=>({label,icon,disabled:!o.comparison.compositionAvailable,checked:o.comparison.composition.method===method,action:()=>o.comparison.setCompositionMethod(method)})),
      {label:'Open comparison video…',sourceChange:true,icon:'folder',action:()=>void o.comparison.open()},
      {label:'Remove comparison',icon:'close',disabled:!o.comparison.source,action:o.comparison.clear},
    ]},
    {label:'Flip horizontally',icon:'flip',checked:o.flipX,action:o.flip},
    {label:'Copy frame image',icon:'copy',action:o.copy,shortcut:key('copy')},
    {label:'Fit image',icon:'expand',action:o.fit},
    {label:'Restore display defaults',icon:'reset',action:o.recover,shortcut:'Ctrl 0'},
  ];
}
