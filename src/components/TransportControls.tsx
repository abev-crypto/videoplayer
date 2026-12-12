import type { RefObject, ReactNode } from "react";
import type { Player } from "../hooks/usePlayer";
import type { FolderNavigation } from "../hooks/useFolderNavigation";
import { CommandButton } from './Controls';
import type { IconName } from "./Icon";
import { WheelSelect } from "./WheelSelect";
import { VolumeControl } from "./VolumeControl";
import { TimeControl } from "./TimeControl";
import { useConfiguredSeek,useInteractionSettings } from "../hooks/useInteractionPreferences";
import { useShortcuts } from "./ShortcutProvider";
import type { ShortcutAction } from "../domain/shortcuts";
import "./video-check.css";

function Action({ icon, label, action, disabled, active, className = "",shortcut,sourceChange }: {
  icon: IconName; label: string; action(): void; disabled?: boolean; active?: boolean; className?: string;shortcut?:ShortcutAction;sourceChange?:boolean;
}) { const shortcuts=useShortcuts(),name=label.replace(/\s*\([^)]*\)$/,'');return <CommandButton icon={icon} label={name} data-source-change={sourceChange||undefined} shortcut={shortcut?shortcuts.label(shortcut):undefined} className={`tool ${active ? "active" : ""} ${className}`} aria-label={shortcut&&label.endsWith(')')?`${name} (${shortcuts.label(shortcut)})`:label} aria-pressed={active === undefined ? undefined : active} disabled={disabled} onClick={action}/>; }

interface Props {
  viewControls?: ReactNode;
  videoCheck?: Player["videoCheck"];
  player: Player; folder: FolderNavigation; compact?: boolean; skip: number; onSkip(value: number): void;
  inputRef: RefObject<HTMLInputElement | null>; onToggleTimeMode(): void; onAnnotations(): void;
  onTools(): void; toolsOpen: boolean; onFullscreen(): void; fullscreen: boolean;
}
/** Both styles compose the same playback and file actions, with no second transport. */
export function TransportControls({ player: p, folder, compact = false, skip, onSkip, inputRef, onToggleTimeMode, onAnnotations, onFullscreen, fullscreen, viewControls, videoCheck }: Props) {
  const unavailable = !p.media, fileBusy = unavailable || Boolean(p.pendingLoad);
  const settings=useInteractionSettings(),configuredSeek=useConfiguredSeek(p,skip),unit=settings?.seekUnit==='frames'?'f':'s';
  return <>
    {!compact&&<div className="file-transport" role="group" aria-label="File navigation">
      <Action sourceChange icon="filePrevious" shortcut="previousFile" label="Previous file (PgUp)" disabled={fileBusy || !folder.previous} action={() => folder.openAdjacent(-1).catch(p.report)}/>
      <Action icon="home" shortcut="start" label="Selection start (Home)" disabled={unavailable} action={() => p.goBoundary("start")}/>
    </div>}
    <div className="frame-transport" role="group" aria-label="Frame navigation">
      <Action icon="back" shortcut="stepBack" label="Previous frame (←)" disabled={unavailable} action={() => p.step(-1)}/>
      <Action icon={p.playing ? "pause" : "play"} shortcut="play" label={p.playing ? "Pause" : "Play"} active={p.playing} disabled={unavailable} action={p.togglePlay} className="play-control"/>
      <Action icon="next" shortcut="stepForward" label="Next frame (→)" disabled={unavailable} action={() => p.step(1)}/>
    </div>
    {!compact&&<div className="file-transport" role="group" aria-label="File navigation end">
      <Action icon="end" shortcut="end" label="Selection end (End)" disabled={unavailable} action={() => p.goBoundary("end")}/>
      <Action sourceChange icon="fileNext" shortcut="nextFile" label="Next file (PgDn)" disabled={fileBusy || !folder.next} action={() => folder.openAdjacent(1).catch(p.report)}/>
    </div>}
    {!compact && <>
      <Action icon="reverse" shortcut="reverse" label="Reverse playback (R)" active={p.direction === "reverse"} disabled={unavailable} action={() => p.toggleReverse()}/>
      <div className="skip-transport" role="group" aria-label="Seconds navigation">
        <Action icon="rewind" shortcut="seekBack" label={`Back ${skip}${unit}`} disabled={unavailable} action={() => configuredSeek(-1)}/>
        <WheelSelect className="skip-select" aria-label={settings?'Seek step':'Skip seconds'} value={skip} onValueChange={onSkip} onReset={() => onSkip(5)} resetLabel={`5${unit}`} numeric={settings?{min:unit==='f'?1:.01,max:unit==='f'?10000:3600,integer:unit==='f',unit,defaultValue:5,displayDecimals:unit==='f'?0:2,inputDecimals:unit==='f'?0:2}:{ min: 1, max: 3600, integer: true, unit: "s",defaultValue:5 }}>
          {Array.from(new Set([1, 3, 5, 10, 15, 30, 60, skip])).sort((a,b)=>a-b).map(value => <option key={value} value={value}>{value}{unit}</option>)}
        </WheelSelect>
        <Action icon="forward" shortcut="seekForward" label={`Forward ${skip}${unit}`} disabled={unavailable} action={() => configuredSeek(1)}/>
      </div>
    </>}
    <WheelSelect className="speed-select" aria-label="Playback speed" disabled={unavailable} scopeKey={p.media?.id} value={p.speed} onValueChange={p.setSpeed} onReset={() => p.setSpeed(1)} resetLabel="1×" numeric={{ min: .05, max: 8, unit: "×", step: .05,defaultValue:1,displayDecimals:3,inputDecimals:3 }}>
      {Array.from(new Set([.25,.5,.75,1,1.25,1.5,2,3,4,8,p.speed])).sort((a,b)=>a-b).map(value => <option key={value} value={value}>{value}×</option>)}
    </WheelSelect>
    <TimeControl player={p} skip={skip} inputRef={inputRef} onToggleMode={onToggleTimeMode}/>
    <span className="transport-space"/>
    {!compact &&
      <Action icon="undo" shortcut="revertSeek" label="Return to previous position (Shift+Backspace)" disabled={unavailable || !p.canRevertSeek} action={p.revertSeek} className="compact-secondary"/>
    }
    {(!compact || videoCheck) && <>
      <Action icon="markerPrevious" shortcut="markerPrevious" label="Previous marker" disabled={unavailable || !p.hasPreviousMarker} action={() => p.jumpMarker(-1)}/>
      <Action icon="markerNext" shortcut="markerNext" label="Next marker" disabled={unavailable || !p.hasNextMarker} action={() => p.jumpMarker(1)}/>
    </>}
    {videoCheck && <CommandButton label={videoCheck.scan ? "Cancel video check" : "Check video"} className="video-check-button"
      data-video-check aria-haspopup="menu" aria-busy={Boolean(videoCheck.scan)} disabled={!videoCheck.available}
      onClick={videoCheck.run}>
      {!videoCheck.scan ? "Check" : videoCheck.scan.progress === null ? "…" : `${Math.floor(videoCheck.scan.progress * 100)}%`}
      {videoCheck.scan && <span className="video-check-progress" aria-hidden="true"
        style={{ width: videoCheck.scan.progress === null ? "25%" : `${videoCheck.scan.progress * 100}%` }}/>}
    </CommandButton>}
    {!compact&&<Action icon="loop" shortcut="loop" label="Loop (L)" active={p.review.loop.enabled} disabled={unavailable} action={p.toggleLoop}/>}
    {!compact && <>
      <Action icon="marker" shortcut="markerAdd" label="Add marker (M)" disabled={unavailable} action={() => p.addMarker("", "amber")} className="compact-secondary"/>
      <Action icon="annotationPrevious" shortcut="annotationPrevious" label="Previous annotation" disabled={unavailable || !p.hasPreviousAnnotation} action={() => { onAnnotations(); p.jumpAnnotation(-1); }} className="compact-secondary"/>
      <Action icon="annotationNext" shortcut="annotationNext" label="Next annotation" disabled={unavailable || !p.hasNextAnnotation} action={() => { onAnnotations(); p.jumpAnnotation(1); }} className="compact-secondary"/>
    </>}
    {viewControls}
    <VolumeControl volume={p.volume} muted={p.muted} onVolumeChange={p.setVolume} onMutedChange={p.setMuted}/>
    <Action icon={fullscreen ? "restore" : "expand"} shortcut="fullscreen" label={fullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"} action={onFullscreen}/>
  </>;
}

