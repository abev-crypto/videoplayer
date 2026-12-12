import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import type { Player } from "../hooks/usePlayer";
import { clamp } from "../domain/time";
import {clampPlaybackTime} from '../domain/playbackRange';
import { sortedMarkers } from "../domain/review";
import { checkMarkerLabel, videoCheckKinds, type CheckMarker } from "../domain/videoCheck";
import type { Marker } from "../shared/contracts";
import { buildTimelineRuler, selectedIORange, timelineInterval, timelinePercent, timelineTime, panTimeline } from "../domain/timeline";
import type { TimelineAutoScroll, TimelineRange } from "../domain/timeline";
import { useThumbnail } from "../hooks/useThumbnail";
import { useWheelSteps } from "../hooks/useWheelSteps";
import { AudioWaveform } from "./AudioWaveform";
import {LoadingMark} from './BrandMark';
import { useTimelineViewport } from "../hooks/useTimelineViewport";
import {CommandButton,RangeField} from './Controls';
import { RangeSlider } from "./RangeSlider";
import "./timeline.css";
import { useDragTransaction } from "../hooks/useDragTransaction";
import { snapTime } from "../domain/snapping";
import type { SnapCandidate,SnapStep } from "../domain/snapping";
import { useTimeDisplay } from "./TimeDisplay";
import { useConfiguredSeek } from "../hooks/useInteractionPreferences";
import {usePerformanceSettings} from '../hooks/usePerformanceSettings';
import {BufferedRanges} from './BufferedRanges';
import type {BufferedInfo} from '../shared/buffered';

interface Drag {
  id: string;
  pointerId: number;
  startX: number;
  origin: number;
  time: number;
  moved: boolean;
}

export function Timeline({
  player: p,
  skipSeconds = 5,
  snapStep="frame",
  autoScroll="page",
  secondaryBuffer,
  secondaryOffset=0,
  retainedMediaIds,
  checkMarkers,
}: {
  player: Player;
  skipSeconds?: number;
  snapStep?:SnapStep;
  autoScroll?: TimelineAutoScroll;
  secondaryBuffer?:BufferedInfo|null;
  secondaryOffset?:number;
  retainedMediaIds?:readonly string[];
  checkMarkers?: readonly CheckMarker[];
}) {
  const strip = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const pan = useRef<{ x: number; pointerId: number; range:TimelineRange } | null>(null);
  const hoverFraction = useRef<number | null>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<{ time: number; percent: number } | null>(
    null,
  );
  const [preview, setPreview] = useState<{ id: string; time: number } | null>(
    null,
  );
  const [rangePreview, setRangePreview] = useState<TimelineRange | null>(null);
  const [hovered, setHovered] = useState(false);
  const [waveformMedia, setWaveformMedia] = useState<string | undefined>();
  const duration = p.media?.duration || 0;
  const selection = selectedIORange(p.review.loop, duration, p.media?.fps);
  const isDragging = useCallback(() => pan.current !== null || drag.current !== null, []);
  const view = useTimelineViewport(p.media?.id, rangePreview ?? selection, {
    time: p.time, autoScroll, playback: p.playing ? p.direction : undefined, isDragging,
  });
  const span = view.range.end - view.range.start;
  const disabled = !p.media || !p.ready;
  const display=useTimeDisplay();
  const showBuffered=usePerformanceSettings().preferences.showBuffered;
  const configuredSeek=useConfiguredSeek(p,skipSeconds);
  const configuredWheelSeek=useConfiguredSeek(p,skipSeconds,'wheel');
  const candidates:SnapCandidate[]=[{time:p.time,priority:0},{time:selection.start,priority:1},{time:selection.end,priority:1},...p.review.markers.map(marker=>({time:marker.time,priority:2})),...(p.review.annotations??[]).map(note=>({time:note.time,priority:3}))];
  const scrubBypass=useRef(false),scrubCandidates=useRef<SnapCandidate[]>([]);
  const markerTransaction=useDragTransaction({value:{id:"",time:0},scopeKey:p.media?.id,enabled:!disabled,onPreview:value=>{setPreview(value);if(!value)drag.current=null},onCommit:value=>p.moveMarker(value.id,value.time)});
  const panTransaction=useDragTransaction({value:view.range,scopeKey:`${p.media?.id}|${selection.start}|${selection.end}`,enabled:!disabled,buttons:[0,1],onPreview:value=>{if(value)view.setRange(value);else pan.current=null},onCommit:value=>view.setRange(value),onCancel:original=>view.setRange(original)});
  const scrubTransaction=useDragTransaction({value:p.time,scopeKey:p.media?.id,enabled:!disabled,preventDefault:false,
    onCommit:()=>{void p.finishScrub();},onCancel:()=>{void p.cancelScrub();}});
  useWheelSteps(
    strip,
    (direction, event) => {
      if (event.altKey) {
        const bounds = strip.current?.getBoundingClientRect();
        if (bounds?.width) view.zoom(direction > 0 ? 2 : .5, (event.clientX - bounds.left) / bounds.width);
      } else if (!drag.current && !pan.current)
        configuredWheelSeek(direction,event);
    },
    { disabled },
  );
  const percent = (time: number) => timelinePercent(time, view.range);
  const snappedSeek=(time:number)=>clampPlaybackTime(snapTime(time,{range:view.range,pixels:width,fps:p.media?.fps??30,step:snapStep,candidates:scrubTransaction.current!==null?scrubCandidates.current:candidates,bypass:scrubBypass.current}),selection);
  const ruler = useMemo(
    () => buildTimelineRuler(duration, width, view.range),
    [duration, width, view.range.start, view.range.end],
  );
  const markers = useMemo(() => sortedMarkers(p.review.markers), [p.review.markers]);
  const checksByTime = useMemo(() => {
    const groups = new Map<number, CheckMarker[]>();
    for (const marker of checkMarkers ?? []) {
      const group = groups.get(marker.time);
      if (group) group.push(marker);
      else groups.set(marker.time, [marker]);
    }
    return Array.from(groups);
  }, [checkMarkers]);
  const thumbnail = useThumbnail(
    p.media?.id,
    preview ? null : (hover?.time ?? null),
    duration,
    retainedMediaIds,
  );
  const hasAudio = Boolean(p.media?.hasAudio && !p.media.sequence);
  useEffect(() => {
    if (!hovered || !hasAudio || waveformMedia === p.media?.id) return;
    const timer = window.setTimeout(() => setWaveformMedia(p.media?.id), 150);
    return () => window.clearTimeout(timer);
  }, [hovered, hasAudio, p.media?.id, waveformMedia]);

  useEffect(() => {
    if (!strip.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    );
    observer.observe(strip.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    drag.current = null;
    setPreview(null);
    setRangePreview(null);
    setHovered(Boolean(strip.current?.matches(":hover")));
  }, [p.media?.id, duration]);
  useEffect(() => {
    setHover(strip.current?.matches(":hover") && hoverFraction.current !== null && duration > 0
      ? { time: timelineTime(hoverFraction.current, view.range), percent: hoverFraction.current * 100 } : null);
  }, [p.media?.id, view.range.start, view.range.end, duration]);

  const previewTime = (_marker: Marker, time: number) => clamp(time, 0, duration);

  const markerDown = (
    event: PointerEvent<HTMLButtonElement>,
    marker: Marker,
  ) => {
    event.stopPropagation();
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    if(!markerTransaction.begin(event,{id:marker.id,time:marker.time}))return;
    drag.current = {
      id: marker.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      origin: marker.time,
      time: marker.time,
      moved: false,
    };
    setHover(null);
  };

  const markerMove = (
    event: PointerEvent<HTMLButtonElement>,
    marker: Marker,
  ) => {
    event.stopPropagation();
    const active = drag.current;
    const bounds = strip.current?.getBoundingClientRect();
    if (
      !active ||
      active.id !== marker.id ||
      active.pointerId !== event.pointerId ||
      !bounds?.width
    )
      return;
    const delta = event.clientX - active.startX;
    active.moved ||= Math.abs(delta) > 3;
    if (!active.moved) return;
    active.time = snapTime(previewTime(
      marker,
      clamp(active.origin + (delta / bounds.width) * span, view.range.start, view.range.end),
    ),{range:view.range,pixels:width,fps:p.media?.fps??30,step:snapStep,candidates:candidates.filter(value=>value.priority!==2||Math.abs(value.time-marker.time)>1e-7),bypass:event.shiftKey});
    markerTransaction.update({id:marker.id,time:active.time});
  };

  const markerUp = (event: PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (active.moved) markerTransaction.finish(event);
    else {markerTransaction.cancel();if(p.canNavigateTo(active.origin))p.seek(active.origin);}
  };

  const markerKey = (
    event: KeyboardEvent<HTMLButtonElement>,
    marker: Marker,
  ) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      event.stopPropagation();
      p.deleteMarker(marker.id);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      const increment = event.shiftKey ? 1 : 1 / (p.media?.fps || 30);
      p.moveMarker(
        marker.id,
        previewTime(
          marker,
          marker.time + (event.key === "ArrowRight" ? increment : -increment),
        ),
      );
    }
  };

  const seekKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (
      !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    const direction =
      event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : -1;
    configuredSeek(direction,event);
  };

  return (
    <div className="timeline" data-io-start={selection.start} data-io-end={selection.end}>
    <div
      ref={strip}
      className="seek-wrap timeline-strip"
      aria-label="Timeline"
      data-view-start={view.range.start}
      data-view-end={view.range.end}
      onDoubleClick={event => {
        if ((event.target as HTMLElement).closest("button")) return;
        view.reset();
      }}
      onPointerDownCapture={event => {
        if (disabled || (event.button !== 1 && !(event.button === 0 && event.altKey))) return;
        if ((event.target as HTMLElement).closest(".seek-marker,button")) return;
        event.preventDefault(); event.stopPropagation();
        if(!panTransaction.begin(event))return;
        pan.current = { x: event.clientX, pointerId: event.pointerId, range:view.range };
        setHover(null);
      }}
      onPointerUp={event => {
        if (pan.current?.pointerId === event.pointerId) panTransaction.finish(event);
      }}
      onPointerCancel={panTransaction.cancel}
      onLostPointerCapture={panTransaction.cancel}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => { setHovered(false); hoverFraction.current = null; setHover(null); }}
      onPointerMove={(event) => {
        if (pan.current) {
          const delta = event.clientX - pan.current.x;
          if (width) panTransaction.update(panTimeline(pan.current.range,selection,-delta/width*(pan.current.range.end-pan.current.range.start)));
          return;
        }
        if (
          !duration ||
          drag.current ||
          (event.target as HTMLElement).closest(".seek-marker,.seek-preview")
        )
          return;
        const bounds = event.currentTarget.getBoundingClientRect();
        const value = clamp((event.clientX - bounds.left) / bounds.width, 0, 1);
        hoverFraction.current = value;
        scrubBypass.current=event.shiftKey;
        const time=timelineTime(value,view.range),shown=scrubTransaction.current!==null?snappedSeek(time):time;
        setHover({time:shown,percent:percent(shown)});
      }}
    >
      <AudioWaveform mediaId={p.media?.id} enabled={hasAudio && waveformMedia === p.media?.id} visible={hovered} start={view.range.start} end={view.range.end}/>
      <div className="timeline-ruler" aria-hidden="true">
        {ruler.ticks.map((tick) => (
          <span
            key={tick.time}
            className={`ruler-tick ${tick.major ? "is-major" : ""}`}
            data-time={tick.time}
            style={{ left: `${tick.percent}%` }}
          >
            {tick.label !== null && (
              <span className="ruler-label">{display.format(tick.time)}</span>
            )}
          </span>
        ))}
      </div>
      <div className="seek-track" aria-hidden="true">
        <div
          className="seek-progress"
          style={{ width: `${percent(p.time)}%` }}
        />
      </div>
      {showBuffered&&<><BufferedRanges slot="A" info={p.buffered} start={view.range.start} end={view.range.end}/><BufferedRanges slot="B" info={secondaryBuffer} offset={secondaryOffset} start={view.range.start} end={view.range.end}/></>}
      <RangeField
        className="seek-input"
        aria-label="Playback position"
        aria-valuetext={display.format(p.time)}
        min={view.range.start}
        max={view.range.end || 1}
        step="0.001"
        value={clamp(p.time, view.range.start, view.range.end)}
        disabled={disabled}
        onPointerDown={event=>{
          if(event.button!==0||disabled||!p.beginScrub())return;
          scrubBypass.current=event.shiftKey;scrubCandidates.current=candidates;
          if(!scrubTransaction.begin(event))void p.cancelScrub();
        }}
        onPointerUp={event=>scrubTransaction.finish(event)}
        onPointerCancel={scrubTransaction.cancel}
        onLostPointerCapture={scrubTransaction.cancel}
        onBlur={scrubTransaction.cancel}
        onValueChange={value=>{
          if(scrubTransaction.nativeChangeBlocked)return;
          const next=snappedSeek(value);
          if(scrubTransaction.current!==null){scrubTransaction.update(next);p.previewScrub(next);}
          else p.seek(next,{coalesce:true});
          setHover({time:next,percent:percent(next)});
        }}
        onKeyDown={event=>{scrubTransaction.allowNativeKeyboard(event);seekKey(event);}}
      />
      <div className="seek-markers">
        {markers.map((marker) => {
          const time = preview?.id === marker.id ? preview.time : marker.time;
          if (time < view.range.start || time > view.range.end) return null;
          const label = `Marker ${marker.text || display.format(time)}`;
          return (
            <CommandButton label={label} variant="handle" retainFocus
              key={marker.id}
              className={`seek-marker color-${marker.color} ${preview?.id === marker.id ? "is-dragging" : ""}`}
              type="button"
              disabled={disabled}
              data-marker-id={marker.id}
              data-time={time}
              style={{ left: `${percent(time)}%` }}
              aria-label={label}
              onPointerEnter={() => { hoverFraction.current = null; setHover(null); }}
              onPointerDown={(event) => markerDown(event, marker)}
              onPointerMove={(event) => markerMove(event, marker)}
              onPointerUp={markerUp}
              onPointerCancel={markerTransaction.cancel}
              onLostPointerCapture={markerTransaction.cancel}
              onKeyDown={(event) => markerKey(event, marker)}
              onClick={(event) => {
                event.stopPropagation();
                if (event.detail === 0&&p.canNavigateTo(marker.time)) p.seek(marker.time);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                p.deleteMarker(marker.id);
              }}
            >
            </CommandButton>
          );
        })}
        {checksByTime.map(([time, group]) => {
          if (time < view.range.start || time > view.range.end) return null;
          const label = `${group.map(checkMarkerLabel).join(" / ")} · ${display.format(time)}`;
          return <CommandButton key={`check-${time}`} label={label} variant="handle" className="seek-marker video-check-marker"
            data-video-check-marker={group[0].id} data-time={time} style={{ left: `${percent(time)}%` }}
            disabled={disabled || !p.canNavigateTo(time)}
            onPointerEnter={() => { hoverFraction.current = null; setHover(null); }}
            onPointerDown={event => event.stopPropagation()}
            onClick={event => { event.stopPropagation(); p.jumpCheckMarker(time); }}>
            {group.map(marker => <span key={marker.id} aria-hidden="true" className={`video-check-pip color-${videoCheckKinds[marker.finding.kind].color}`}/>)}
          </CommandButton>;
        })}
      </div>
      <div className="seek-annotations">
        {(p.review.annotations ?? []).map(annotation => {
          const interval = timelineInterval(annotation.time, annotation.duration, view.range);
          if (!interval) return null;
          const label = annotation.text.trim() || "Pen annotation";
          return <div key={annotation.id} className="seek-annotation-interval" data-annotation-id={annotation.id}
            style={{ left: `${interval.left}%`, width: `${interval.width}%`, color: annotation.color }}>
            <span className="seek-annotation-band" aria-hidden="true"/>
            <CommandButton label={`Annotation ${label}`} variant="handle" className="seek-annotation" disabled={disabled}
              onPointerEnter={() => setHover(null)} onPointerDown={event => event.stopPropagation()}
              onDoubleClick={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); const target=p.annotationJumpTime(annotation);if(target!==null)p.seek(target); }}/>
          </div>;
        })}
      </div>
      <div className={`timeline-view-tools ${view.zoomed ? "is-zoomed" : ""}`}>
        <CommandButton variant="mini-icon" label="Zoom time axis out" icon="minus" disabled={disabled || !view.zoomed} onClick={() => view.zoom(.5)}/>
        <CommandButton variant="mini-icon" label="Fit selected interval" icon="expand" disabled={disabled || !view.zoomed} onClick={view.reset}/>
        <CommandButton variant="mini-icon" label="Zoom time axis in" icon="plus" shortcut="Alt+scroll" disabled={disabled || span <= .10001} onClick={() => view.zoom(2, percent(p.time) / 100)}/>
      </div>
      <span
        className="seek-playhead"
        style={{ left: `${percent(p.time)}%` }}
        aria-hidden="true"
      />
      {hover && p.media && !preview && (
        <div
          className="seek-preview"
          style={{ left: `clamp(95px, ${hover.percent}%, calc(100% - 95px))`, pointerEvents: "auto" }}
        >
          {thumbnail.src ? (
            <img key={thumbnail.src} src={thumbnail.src} data-preview-time={thumbnail.time ?? undefined} alt="Preview at seek position" onError={() => thumbnail.imageFailed(thumbnail.src!)} />
          ) : (
            <div className="thumbnail-placeholder" style={{ display: "grid", placeContent: "center", gap: 6 }}>
              {thumbnail.loading ? <span role="status" aria-label="Loading preview"><LoadingMark compact/></span> : <>
                <span>Preview unavailable</span>
                <CommandButton label="Retry preview" style={{ pointerEvents: "auto" }} onClick={event => { event.stopPropagation(); thumbnail.retry(); }}/>
              </>}
            </div>
          )}
          {thumbnail.src && thumbnail.error && <CommandButton label="Retry preview" style={{pointerEvents:"auto"}} onClick={event => { event.stopPropagation(); thumbnail.retry(); }}/ >}
          <span>{display.format(thumbnail.time ?? hover.time)}</span>
        </div>
      )}
    </div>
    <RangeSlider mediaKey={p.media?.id} duration={duration} fps={p.media?.fps || 30} range={selection} disabled={disabled}
      onPreviewChange={setRangePreview} onChange={p.setIORange} onReset={() => { p.toggleIORange(); view.reset(); }} snapStep={snapStep} candidates={candidates}/>
    </div>
  );
}

