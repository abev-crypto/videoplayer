import { useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { ComparisonController } from "../hooks/useComparison";
import type { ReviewTab } from "../hooks/useTabs";
import {LoadingMark} from "./BrandMark";
import { Icon } from "./Icon";
import { CommandButton, Choice, DisclosureTrigger } from "./Controls";
import { NumericSlider } from "./NumericSlider";
import { SequencePicture } from "./SequencePicture";
import { useViewport } from "../hooks/useViewport";
import { createPortal } from "react-dom";
import { useDragTransaction } from "../hooks/useDragTransaction";
import { HudShell } from "./HudShell";
import { useHudPreference } from "./HudPreferences";
import { VideoGrid } from "./VideoGrid";
import { ContextMenu } from "./ContextMenu";
import { useVideoSurfaceGestures } from "../hooks/useVideoSurfaceGestures";
import { usePopupDismiss } from "../hooks/usePopupDismiss";
import { LetterboxBackdrop } from "./LetterboxBackdrop";
import { layoutStyle } from "../hooks/useComparisonLayout";
import type { Point } from "../domain/geometry";
import type { ComparisonComposition, ComparisonMode } from "../domain/comparisonLayout";
import {mediaDisplayAspectRatio} from '../domain/mediaGeometry';
import {usePopoverClamp} from '../hooks/usePopoverClamp';
import {comparisonSourceLabel} from './comparisonSourceLabels';
import "./render.css";

export function ComparisonModeControl({ comparison:c,portalRoot }: { comparison: ComparisonController; onSelect?: (mode: ComparisonMode) => void;portalRoot?:Element|null }) {
  return <CompositionControl comparison={c} portalRoot={portalRoot} global/>;
}
function CompositionControl({ comparison:c,global=false,portalRoot }: { comparison:ComparisonController;global?:boolean;portalRoot?:Element|null }) {
  const anchor=useRef<HTMLButtonElement>(null),[menu,setMenu]=useState<Point|null>(null);
  const methods:Array<[ComparisonComposition,string]>=[["overlay","Overlay"],["difference","Difference"],["wipe","Wipe"]];
  return <>
    <CommandButton ref={anchor} icon="split" label={global?"Comparison":"Comparison composition"} className="comparison-composition-toggle"
      aria-pressed={c.enabled&&(global||c.composition.enabled)} onClick={global?c.toggle:c.toggleComposition}
      disabled={!global&&!c.compositionAvailable} onContextMenu={event=>{event.preventDefault();event.stopPropagation();if(c.compositionAvailable)setMenu({x:event.clientX,y:event.clientY});}}/>
    {menu&&<ContextMenu at={menu} label="Comparison composition" portalRoot={portalRoot??anchor.current?.closest('.app')} onClose={()=>setMenu(null)} items={methods.map(([method,label])=>({label,icon:"split",checked:c.composition.method===method,action:()=>c.setCompositionMethod(method)}))}/>}
  </>;
}
function ComparisonLayoutControl({ comparison:c }:{comparison:ComparisonController}) {
  const anchor=useRef<HTMLButtonElement>(null),[menu,setMenu]=useState<Point|null>(null);
  return <>
    <CommandButton ref={anchor} icon="window" label="Comparison layout" className="comparison-layout-toggle" aria-pressed={c.enabled&&!c.composition.enabled} onClick={c.toggleLayout}
      onContextMenu={event=>{event.preventDefault();event.stopPropagation();setMenu({x:event.clientX,y:event.clientY});}}/>
    {menu&&<ContextMenu at={menu} label="Comparison layouts" portalRoot={anchor.current?.closest('.app')} onClose={()=>setMenu(null)} items={([["side","Side by side"],["stack","Stacked"],["pip","Picture in picture"]] as const).map(([kind,label])=>({label,icon:"window",checked:c.layout.kind===kind,action:()=>c.layout.setKind(kind)}))}/>}
  </>;
}

interface Props {
  label?:string;grouped?:boolean;showControls?:boolean;onActivate?():void;onAdd?():void;swapBefore?():void;swapAfter?():void;onBrowserRetry?():void;
  comparison: ComparisonController;
  tabs: ReviewTab[];
  primaryId?: string;
  zoom: number;
  setZoom: (value: number) => void;
  focus: Point;
  setFocus: (value: Point) => void;
  flipX?: boolean;
  fullView?: boolean;
  gridDivisions?: number;
  gridColor?: string;
  gridLineWidth?: number;
  effectsEnabled?: boolean;
}

function AlignmentControl({ comparison: c,label="B" }: { comparison: ComparisonController;label?:string }) {
  const details=useRef<HTMLDetailsElement>(null),panel=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState(false);
  usePopupDismiss({open,regions:()=>[details.current,panel.current],dismissOnEscape:true,onClose:()=>{if(details.current)details.current.open=false;}});
  const shiftPanel=usePopoverClamp(open,details,panel);
  return <details ref={details} className="comparison-alignment" style={{ position: "relative" }} onToggle={event=>setOpen(event.currentTarget.open)}>
    <DisclosureTrigger aria-label="Comparison time alignment" title="Comparison time alignment">Δt</DisclosureTrigger>
    <div ref={panel} className="comparison-alignment-panel" style={{transform:`translate(${shiftPanel.x}px,${shiftPanel.y}px)`}}>
      <span>{label} time = A time + offset</span>
      <div className="comparison-offset-row">
        <CommandButton icon="back" label="Move comparison back one frame" disabled={!c.pairKey||c.busy} onClick={()=>c.shiftOffsetFrames(-1)}/>
        <NumericSlider label="Comparison time offset (seconds)" value={c.offset} spec={{min:-c.offsetExtent,max:c.offsetExtent,step:1/c.frameRate,unit:"s",defaultValue:0,displayDecimals:3,inputDecimals:3}} onChange={c.setOffset} onPreview={c.setOffset} onReset={()=>c.setOffset(0)} scopeKey={c.pairKey??"empty"} disabled={!c.pairKey||c.busy}/>
        <CommandButton icon="next" label="Move comparison forward one frame" disabled={!c.pairKey||c.busy} onClick={()=>c.shiftOffsetFrames(1)}/>
      </div>
      {c.hold && <p className="comparison-offset-hold">{c.hold === "before" ? `Holding ${label}'s first frame` : `Holding ${label}'s last frame`}</p>}
    </div>
  </details>;
}

export function Comparison({ comparison: c, tabs, primaryId, zoom, setZoom, focus, setFocus, flipX = false, gridDivisions = 0, gridColor, gridLineWidth,effectsEnabled=true,label='B',grouped=false,showControls=true,onActivate,onAdd,swapBefore,swapAfter,onBrowserRetry }: Props) {
  const container = useRef<HTMLElement>(null);
  const picture = c.pictureRef;
  const wipeOrigin = useRef(c.wipe);
  const wipeDrag = useDragTransaction({value:c.wipe,scopeKey:`${c.mode}|${c.source?.id}`,onPreview:value=>c.setWipe(value??wipeOrigin.current),onCommit:c.setWipe});
  const [hudPosition,setHudPosition] = useHudPreference(c.slot==='secondary'?"comparison-controls":`comparison-controls-${c.slot}`,{x:1,y:.45});
  const [intrinsic, setIntrinsic] = useState<{ source: string; ratio: number } | null>(null);
  const superimposed = Boolean(c.peek) || ["overlay","wipe","difference"].includes(c.mode);
  const ratio = c.sequenceFrame ? c.sequenceFrame.width / c.sequenceFrame.height
    : intrinsic && c.source && intrinsic.source === c.source.srcUrl ? intrinsic.ratio
    : mediaDisplayAspectRatio(c.source);
  const viewport = useViewport({ containerRef: picture, mediaId: c.source?.id, ratio, zoom, setZoom, focus, setFocus, flipX, wheelEnabled: c.primaryAvailable && Boolean(c.source) && !superimposed });
  const gestures = useVideoSurfaceGestures({ scopeKey:c.source?.id,enabled:c.primaryAvailable&&Boolean(c.source)&&!superimposed,playing:c.playing,onTogglePlay:c.togglePlay,onSetPlaying:c.setPlaying,onFit:()=>{setZoom(1);setFocus({x:.5,y:.5});} });
  const placement=c.layout.grip(()=>container.current?.parentElement?.getBoundingClientRect());
  const resize=c.layout.resize(()=>container.current?.parentElement?.getBoundingClientRect());
  const surfacePlacement=c.primaryAvailable&&Boolean(c.source)&&!superimposed&&zoom===1&&!grouped;
  if (c.mode === "off") return null;
  const alternatives = tabs;
  const moveWipe = (clientX: number) => {
    const bounds = container.current?.getBoundingClientRect();
    if (bounds?.width) wipeDrag.update((clientX - bounds.left) / bounds.width);
  };
  const pictureStyle: CSSProperties = {
    opacity: c.peek === "primary" ? 0 : !c.peek && c.mode === "overlay" ? c.opacity : 1, objectFit: "contain", position: "absolute", left: "50%", top: "50%",
    width: viewport.fit.width, height: viewport.fit.height,
    transform: `translate(-50%, -50%) translate(${viewport.paintPan.x}px, ${viewport.paintPan.y}px) scale(${viewport.paintZoom}) scaleX(${flipX?-1:1})`,
    background: !c.source?.sequence && (c.mode === "difference" || c.mode === "wipe") ? "black" : undefined,
  };
  return (
    <section
      ref={container}
      data-comparison-slot={c.slot} onPointerDownCapture={onActivate}
      className={`comparison is-${c.mode}`}
      aria-label="Comparison video"
      aria-busy={c.busy}
      style={{...c.layout.secondaryStyle,background:"transparent",pointerEvents:superimposed?"none":"auto",zIndex:!c.peek&&c.mode==="difference"?"auto":5}}
    >
      <div className="comparison-header">
        {!grouped&&<CommandButton className="comparison-placement-grip" label="Move comparison view" {...placement}>⠿</CommandButton>}
        {grouped&&<><CommandButton icon="back" label={`Move ${label} earlier`} disabled={!swapBefore} onClick={swapBefore}/><CommandButton icon="next" label={`Move ${label} later`} disabled={!swapAfter} onClick={swapAfter}/></>}
        <span className="comparison-badge">{c.peek === "primary" ? `A · ${c.peekLabels.primary}` : c.peek === "secondary" ? `${label} · ${c.peekLabels.secondary}` : label}</span>
        <span className="comparison-name">
          {c.source?.name || "Comparison video"}
        </span>
        <CommandButton icon="close" label="Remove comparison" onClick={c.clear}/>
      </div>
      <div ref={picture} className="comparison-picture" tabIndex={0} aria-label="Comparison viewer" style={{ position: "absolute", inset: 0, zIndex: 1, overflow: "hidden",background:!c.nativePicture&&(c.peek === "secondary"||c.mode==="pip")?"#070809":undefined,opacity:c.peek==="primary"?0:1, mixBlendMode: !c.peek&&c.mode === "difference" ? "difference" : undefined, clipPath: !c.peek&&c.mode === "wipe" ? `inset(0 ${(1 - c.wipe) * 100}% 0 0)` : undefined, cursor: !superimposed && zoom > 1 ? "grab" : undefined }}
        {...gestures}
        onPointerDown={event => { if(surfacePlacement){placement.onPointerDown(event);return;} if (superimposed || !c.primaryAvailable || !c.source || zoom <= 1 || event.button !== 0) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); viewport.startPan({ x: event.clientX, y: event.clientY }); }}
        onPointerMove={event=>{if(surfacePlacement)placement.onPointerMove(event);else viewport.movePan({x:event.clientX,y:event.clientY});}}
        onPointerUp={event=>{if(surfacePlacement)placement.onPointerUp(event);else viewport.endPan();}} onPointerCancel={()=>{placement.onPointerCancel();viewport.cancelPan();}} onLostPointerCapture={()=>{placement.onLostPointerCapture();viewport.cancelPan();}}>
        {c.primaryAvailable&&c.source&&<LetterboxBackdrop enabled={effectsEnabled&&!c.nativePicture&&!superimposed} video={c.videoRef} frame={c.sequenceFrame} sourceKey={c.source.srcUrl}
          view={viewport.size} image={{x:(viewport.size.width-viewport.fit.width*viewport.paintZoom)/2+viewport.paintPan.x,y:(viewport.size.height-viewport.fit.height*viewport.paintZoom)/2+viewport.paintPan.y,width:viewport.fit.width*viewport.paintZoom,height:viewport.fit.height*viewport.paintZoom}} flipX={flipX}/>}
        {!c.primaryAvailable ? <div className="comparison-empty" role="status" aria-label="No primary source"><Icon name="film" size={30}/><p>Open a primary video to compare</p></div> : c.source?.sequence ? <SequencePicture frame={c.sequenceFrame} label={`Comparison: ${c.source.name}`} style={pictureStyle}/> : c.source && (c.nativeEnabled || c.nativeBlocked) ? (
          <div className="native-video-picture" data-native-slot={c.slot} role="img" aria-label={`Comparison: ${c.source.name}`} style={{ ...pictureStyle, background: "transparent" }}/>
        ) : c.source ? (
          <video
            key={`${c.source.id}|${c.playbackVersion}`}
            ref={c.videoRef}
            src={c.source.srcUrl}
            muted
            playsInline
            preload="auto"
            aria-label={`Comparison: ${c.source.name}`}
            onLoadedMetadata={event => { const video = event.currentTarget; if (video.videoWidth && video.videoHeight) setIntrinsic({ source: video.currentSrc, ratio: video.videoWidth / video.videoHeight }); c.sync(); }}
            onLoadedData={c.onVideoReady}
            onError={c.onVideoError}
            style={pictureStyle}
          />
        ) : (
          <div className="comparison-empty" role="status" aria-label="No comparison source">
            <Icon name="film" size={30} />
            <p>Choose a tab or open a comparison source</p>
          </div>
        )}
        {c.primaryAvailable&&c.source&&(!superimposed||c.peek==="secondary")&&<div className="comparison-grid-plane" style={{position:"absolute",left:"50%",top:"50%",width:viewport.fit.width,height:viewport.fit.height,transform:`translate(-50%,-50%) translate(${viewport.paintPan.x}px,${viewport.paintPan.y}px) scale(${viewport.paintZoom})`,pointerEvents:"none"}}><VideoGrid divisions={gridDivisions} color={gridColor} lineWidth={gridLineWidth}/></div>}
      </div>
      {!c.peek&&c.mode==="pip"&&<CommandButton label="Resize comparison view" variant="handle" retainFocus className="comparison-resize-handle" {...resize}/>}
      {!c.peek&&c.mode === "wipe" && c.source && <CommandButton label="Wipe boundary" variant="handle" retainFocus tooltip={false} role="slider" className="comparison-wipe-handle"
        aria-label="Wipe boundary" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(c.wipe * 100)} aria-valuetext={`${Math.round(c.wipe * 100)}% B on the left`} aria-orientation="horizontal"
        style={{ position: "absolute", top: 0, bottom: 0, left: `${c.wipe * 100}%`, width: 20, height:"100%", padding: 0, background: "transparent", border: 0, transform: "translateX(-50%)", zIndex: 2, pointerEvents: "auto", cursor: "col-resize", touchAction: "none" }}
        onPointerDown={event => { wipeOrigin.current=c.wipe;if(wipeDrag.begin(event))moveWipe(event.clientX); }}
        onPointerMove={event => { if (wipeDrag.dragging) { event.stopPropagation(); moveWipe(event.clientX); } }}
        onPointerUp={event=>wipeDrag.finish(event)} onPointerCancel={wipeDrag.cancel} onLostPointerCapture={wipeDrag.cancel}
        onDoubleClick={()=>c.setWipe(.5)}
        onKeyDown={event => {
          const increment = event.shiftKey ? 0.1 : 0.01;
          if (["ArrowLeft", "ArrowDown"].includes(event.key)) c.setWipe(c.wipe - increment);
          else if (["ArrowRight", "ArrowUp"].includes(event.key)) c.setWipe(c.wipe + increment);
          else if (event.key === "Home") c.setWipe(0);
          else if (event.key === "End") c.setWipe(1);
          else return;
          event.preventDefault(); event.stopPropagation();
        }}>
        <span className="comparison-wipe-line" aria-hidden="true"/>
        <span className="comparison-wipe-knob" aria-hidden="true"><b>B</b><Icon name="split" size={15}/><b>A</b></span>
      </CommandButton>}
      {showControls&&createPortal(<HudShell label="Comparison controls" icon="split" className="comparison-controls" position={hudPosition} onPositionChange={setHudPosition} insets={{top:44,right:8,bottom:128,left:8}} scopeKey={c.source?.id} style={{position:"fixed",bottom:"auto",right:"auto",width:"max-content",transform:"none",zIndex:25}}>
        {grouped&&<span className="comparison-badge">{label}</span>}
        {!grouped&&<><ComparisonLayoutControl comparison={c}/><CompositionControl comparison={c}/></>}
        {onAdd&&<CommandButton icon="plus" label="Add comparison video" onClick={onAdd}/>}
        <Choice
          className="comparison-source-choice"
          aria-label="Comparison video"
          disabled={!alternatives.length}
          value={
            alternatives.find(tab => tab.media.path === c.source?.path)?.id ?? ""
          }
          onChange={(event) => {
            const tab = alternatives.find(
              (entry) => entry.id === event.target.value,
            );
            if (tab) c.choose(tab.media);
          }}
        >
          <option value="">Choose a tab</option>
          {alternatives.map((tab,index) => (
            <option key={tab.id} value={tab.id}>
              {comparisonSourceLabel(tab.name,index,tab.id===primaryId)}
            </option>
          ))}
        </Choice>
        <CommandButton icon="folder" label="Open comparison video" onClick={()=>void c.open()}/>
        <AlignmentControl key={c.pairKey ?? "empty"} comparison={c} label={label}/>
        {c.mode==="overlay"&&<NumericSlider label="Comparison opacity" value={c.opacity} spec={{min:0,max:1,step:.01,scale:100,unit:"%",defaultValue:.5,displayDecimals:0,inputDecimals:0}} onChange={c.setOpacity} onPreview={c.setOpacity} onReset={()=>c.setOpacity(.5)} scopeKey={c.source?.id}/>}
      </HudShell>,container.current?.closest(".app")??document.body)}
      {c.layout.preview&&container.current?.parentElement&&createPortal(<div className="comparison-dock-preview" aria-label={`Dock comparison ${c.layout.previewDock}`}><div style={layoutStyle(c.layout.preview.primary)}>A</div><div style={layoutStyle(c.layout.preview.secondary)}>B</div></div>,container.current.parentElement)}
      {c.busy && (
        <div className="comparison-status" role="status" aria-label={c.progress===null?'Loading comparison':`Loading comparison: ${Math.round(c.progress*100)}%`} style={{ zIndex: 4 }}>
          <LoadingMark compact/>
        </div>
      )}
      {c.error && (
        <div className="comparison-error" role="alert" style={{ zIndex: 4 }}>
          <span>{c.error}</span>
          {!c.source?.sequence && (
            <>
            <CommandButton label="Retry comparison" disabled={c.loading} onClick={()=>void c.retry()}/>
            {c.failedUrl&&onBrowserRetry&&<CommandButton label="Retry with browser sign-in" disabled={c.loading} onClick={onBrowserRetry}/>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
