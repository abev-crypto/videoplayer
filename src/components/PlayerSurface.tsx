import {LoadingMark} from './BrandMark';
import {CommandButton} from './Controls';
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { cropFromDrag } from "../domain/geometry";
import type { NormalizedCrop, Point } from "../domain/geometry";
import { useViewport } from "../hooks/useViewport";
import { Icon } from "./Icon";
import { Annotations } from "./Annotations";
import { VideoGrid } from "./VideoGrid";
import {VideoGuides} from './VideoGuides';
import type {SourceGuide} from '../domain/guides';
import { SequencePicture } from "./SequencePicture";
import type { Player } from "../hooks/usePlayer";
import { useDragTransaction } from "../hooks/useDragTransaction";
import { useVideoSurfaceGestures } from "../hooks/useVideoSurfaceGestures";
import { LetterboxBackdrop } from "./LetterboxBackdrop";
import {mediaDisplayAspectRatio} from '../domain/mediaGeometry';

interface Props {
  player: Player;
  zoom: number;
  setZoom: (value: number) => void;
  focus?: Point;
  setFocus?: (value: Point) => void;
  selecting: boolean;
  crop: NormalizedCrop | null;
  setCrop: (crop: NormalizedCrop | null) => void;
  annotationsEnabled: boolean;
  annotationEditing: boolean;
  editRequest?: {id?:string;time?:number;revision:number};
  annotationTargetLabel?: string;
  gridDivisions: number;
  gridColor?: string;
  gridLineWidth?: number;
  guides?:SourceGuide[];guidesVisible?:boolean;onGuidesChange?(guides:SourceGuide[]):void;
  flipX?: boolean;
  nativePicture?: boolean;
  effectsEnabled?: boolean;
  open: () => void;
  demo: () => void;
  onContextMenu: (at: Point) => void;
  containerRef: RefObject<HTMLDivElement | null>;
}
export function PlayerSurface({
  player: p,
  zoom,
  setZoom,
  focus,
  setFocus,
  selecting,
  crop,
  setCrop,
  annotationsEnabled,
  annotationEditing,
  editRequest,
  annotationTargetLabel,
  gridDivisions,
  gridColor,
  gridLineWidth,
  guides=[],guidesVisible=true,onGuidesChange,
  flipX = false,
  nativePicture = p.nativeActive,
  effectsEnabled = true,
  open,
  demo,
  onContextMenu,
  containerRef,
}: Props) {
  const [intrinsic, setIntrinsic] = useState<{
    source: string;
    ratio: number;
  } | null>(null);
  const plane = p.mediaPlaneRef;
  const cropStart = useRef<Point | null>(null);
  const ratio =
    p.media?.sequence && p.sequenceFrame ? p.sequenceFrame.width / p.sequenceFrame.height : intrinsic && intrinsic.source === p.playbackUrl
      ? intrinsic.ratio
      : mediaDisplayAspectRatio(p.media);
  const viewport = useViewport({
    containerRef, mediaId: p.media?.id, ratio, zoom, setZoom,
    focus, setFocus,
    flipX,
    wheelEnabled: Boolean(p.media) && !selecting && !annotationEditing,
  });
  const { fit, paintPan:pan, paintZoom } = viewport;
  const cropDrag = useDragTransaction<NormalizedCrop | null>({ value: crop, scopeKey: p.media?.id, enabled: selecting, onCommit: setCrop });
  const gestures=useVideoSurfaceGestures({scopeKey:p.media?.id,enabled:Boolean(p.media)&&!selecting&&!annotationEditing,playing:p.playing,
    onTogglePlay:p.togglePlay,onSetPlaying:playing=>{if(playing)void p.play().catch(p.report);else p.pause();},onFit:()=>{setFocus?.({x:.5,y:.5});setZoom(1);}});
  const visibleCrop = cropDrag.dragging ? cropDrag.preview : crop;
  useEffect(() => {
    cropStart.current = null;
  }, [p.media?.id, selecting, annotationEditing]);
  return (
    <div
      ref={containerRef}
      tabIndex={0}
      role="group"
      aria-label="Video viewer"
      className={`preview ${selecting ? "is-selecting" : zoom > 1 && !annotationEditing ? "is-panning" : ""}`}
      {...gestures}
      onKeyDown={event => {
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        if (event.target !== event.currentTarget) return;
        event.preventDefault(); event.stopPropagation();
        const bounds = event.currentTarget.getBoundingClientRect();
        onContextMenu({ x: bounds.x + Math.min(100, bounds.width / 2), y: bounds.y + Math.min(100, bounds.height / 2) });
      }}
      onContextMenu={event => {
        if (event.target instanceof Element && event.target.closest("input,textarea,dialog,[contenteditable='true']")) return;
        event.preventDefault(); event.stopPropagation();
        onContextMenu({ x: event.clientX, y: event.clientY });
      }}
      onPointerDown={(event) => {
        if (!p.media || event.button !== 0 || annotationEditing || (!selecting && zoom === 1)) return;
        if (event.target instanceof Element && event.target.closest("button,input,textarea,select,dialog")) return;
        const point = { x: event.clientX, y: event.clientY };
        if (selecting) {
          if (!cropDrag.begin(event)) return;
          cropStart.current = point;
          p.pause();
        } else { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); viewport.startPan(point); }
      }}
      onPointerMove={(event) => {
        if (selecting && cropStart.current && plane.current)
          {const next = cropFromDrag(
              cropStart.current,
              { x: event.clientX, y: event.clientY },
              plane.current.getBoundingClientRect(),
            ); cropDrag.update(next && flipX ? {...next,x:1-next.x-next.width} : next);}
        else viewport.movePan({ x: event.clientX, y: event.clientY });
      }}
      onPointerUp={(event) => {
        cropStart.current = null;
        cropDrag.finish(event);
        viewport.endPan();
      }}
      onPointerCancel={() => {
        cropStart.current = null;
        cropDrag.cancel(); viewport.cancelPan();
      }}
      onLostPointerCapture={() => {
        cropStart.current = null;
        cropDrag.cancel(); viewport.cancelPan();
      }}
    >
      {p.media&&<LetterboxBackdrop enabled={effectsEnabled&&!nativePicture} video={p.videoRef} frame={p.sequenceFrame}
        sourceKey={p.playbackUrl} view={viewport.size} image={{x:(viewport.size.width-fit.width*paintZoom)/2+pan.x,y:(viewport.size.height-fit.height*paintZoom)/2+pan.y,width:fit.width*paintZoom,height:fit.height*paintZoom}} flipX={flipX}/>}
      {p.media ? (
        <div
          ref={plane}
          className="media-plane"
          style={{
            width: fit.width,
            height: fit.height,
            transform: `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px) scale(${paintZoom})`,
          }}
        >
          {p.media.sequence ? <SequencePicture frame={p.sequenceFrame} style={{transform:flipX?"scaleX(-1)":undefined}}/>
          : p.nativeActive ? <div
            className="native-video-picture" data-native-slot="primary" role="img" aria-label={p.media.name}/>
          : <video
            ref={p.videoRef}
            src={p.playbackUrl}
            crossOrigin="anonymous"
            preload="auto"
            playsInline
            aria-label={p.media.name}
            style={{transform:flipX?"scaleX(-1)":undefined}}
            onLoadedMetadata={(event) => {
              const video = event.currentTarget;
              if (video.videoWidth && video.videoHeight)
                setIntrinsic({
                  source: video.currentSrc,
                  ratio: video.videoWidth / video.videoHeight,
                });
            }}
          />}
          <VideoGrid divisions={gridDivisions} color={gridColor} lineWidth={gridLineWidth} />
          {onGuidesChange&&<VideoGuides guides={guides} enabled={guidesVisible&&!selecting&&!annotationEditing} scopeKey={p.media.id} zoom={paintZoom} flipX={flipX} onChange={onGuidesChange}/>}
          <Annotations
            player={p}
            enabled={annotationsEnabled}
            editing={annotationEditing}
            editRequest={editRequest}
            targetLabel={annotationTargetLabel}
            flipX={flipX}
          />
          {visibleCrop && (
            <div
              className="crop-region"
              style={{
                left: `${(flipX?1-visibleCrop.x-visibleCrop.width:visibleCrop.x) * 100}%`,
                top: `${visibleCrop.y * 100}%`,
                width: `${visibleCrop.width * 100}%`,
                height: `${visibleCrop.height * 100}%`,
              }}
            >
              <i />
              <i />
              <i />
              <i />
              <span>
                {Math.round(visibleCrop.width * p.media.width)} ×{" "}
                {Math.round(visibleCrop.height * p.media.height)}
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="empty-actions">
          <CommandButton label="Open video" variant="icon"
            aria-label="Open video"
            onClick={open}
          >
            <Icon name="folder" size={34} />
          </CommandButton>
          <CommandButton label="Open sample" variant="icon"
            aria-label="Open sample"
            onClick={demo}
          >
            <Icon name="film" size={20} />
          </CommandButton>
        </div>
      )}
      {(p.playbackError || (p.nativeActive && p.nativeState?.error)) && !p.busy && (
        <div className="playback-error">
          <CommandButton label={p.nativeActive || p.playbackCancelled ? "Retry original playback" : "Open compatible playback"}
            aria-label={p.nativeActive || p.playbackCancelled ? "Retry original playback" : "Open compatible playback"}
            onClick={() => void p.convert()}
          >
            <Icon name="reset" />
            {p.nativeActive || p.playbackCancelled ? "Retry playback" : "Compatible playback"}
          </CommandButton>
        </div>
      )}
      {p.busy && (
        <div className="busy-indicator" role="status" aria-label={p.progress===null?p.busy:`${p.busy}: ${Math.round(p.progress*100)}%`}>
          <LoadingMark/>
        </div>
      )}
      {p.media?.sequence && p.buffering && !p.busy && <div className="sequence-buffering" role="status" aria-label="Loading sequence frame"><LoadingMark compact/></div>}
    </div>
  );
}
