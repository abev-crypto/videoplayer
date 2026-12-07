import {BrowserSessionSettings} from './BrowserSessionSettings';
import {PerformanceSettings} from './PerformanceSettings';
import {CommandButton,Choice,ToggleField,ControlFocusProvider} from './Controls';
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useUiPreferences } from "../hooks/useUiPreferences";
import { ScopedInteractionProvider, useScopedInteraction } from "../hooks/useDragTransaction";
import { accentPalette } from "../domain/chromePreferences";
import { ShortcutSettings } from "./ShortcutSettings";
import {ScreenshotSettings} from './ScreenshotSettings';
import {InteractionSettings} from './InteractionSettings';
import {useInteractionPreferences} from '../hooks/useInteractionPreferences';
import { closeSettings, observeSettingsSection, onSettingsClose } from "../infrastructure/settingsWindow";
import type { SettingsSection } from "../infrastructure/settingsWindow";
import { dragPlayerWindow } from "../infrastructure/windowPresentation";
import { desktop } from "../infrastructure/desktop";
import { Icon } from "./Icon";
import { NumericSlider } from "./NumericSlider";
import type {VideoInfoField} from '../shared/contracts';
import {videoInfoFieldLabels} from '../domain/videoInfo';
import "./settings.css";

export function SettingsWindow(){return <ScopedInteractionProvider><SettingsPanel/></ScopedInteractionProvider>;}
function SettingsPanel(){
  const focusTarget=useRef<HTMLDivElement>(null);
  const [error,setError]=useState("");const report=useCallback((reason:unknown)=>setError(reason instanceof Error?reason.message:String(reason)),[]);
  const ui=useUiPreferences(report),value=ui.value;
  const steps=useInteractionPreferences(report);
  const childFlushers=useRef(new Set<()=>Promise<void>>());
  const registerFlush=useCallback((flush:()=>Promise<void>)=>{childFlushers.current.add(flush);return()=>{childFlushers.current.delete(flush);};},[]);
  const flushAll=useCallback(async()=>{await Promise.all([ui.flush(),steps.flush(),...Array.from(childFlushers.current,flush=>flush())]);},[ui.flush,steps.flush]);
  const interaction=useScopedInteraction();
  useEffect(()=>{
    const recover=(event:KeyboardEvent)=>{
      if(event.isComposing||!(event.ctrlKey||event.metaKey)||event.key!=="0")return;
      if(document.querySelector('.shortcut-binding[aria-pressed="true"]'))return;
      event.preventDefault();event.stopImmediatePropagation();interaction.cancelDrag();void ui.recover().catch(report);
    };
    window.addEventListener('keydown',recover,true);return()=>window.removeEventListener('keydown',recover,true);
  },[interaction.cancelDrag,ui.recover,report]);
  const [section,setSection]=useState<SettingsSection>(()=>{
    const initial=(window as Window&{__VIDEOTAPE_SETTINGS_SECTION__?:SettingsSection}).__VIDEOTAPE_SETTINGS_SECTION__??new URLSearchParams(location.search).get('section');
    return initial==='controls'||initial==='shortcuts'?initial:'appearance';
  });
  useEffect(()=>{let stopped=false,dispose:(()=>void)|undefined;void observeSettingsSection(setSection).then(next=>{if(stopped)next();else dispose=next;});return()=>{stopped=true;dispose?.();};},[]);
  useEffect(()=>{let stopped=false,dispose:(()=>void)|undefined;void onSettingsClose(flushAll,report).then(next=>{if(stopped)next();else dispose=next;}).catch(report);return()=>{stopped=true;dispose?.();};},[flushAll,report]);
  return <ControlFocusProvider target={()=>focusTarget.current}><div ref={focusTarget} tabIndex={-1} className={`settings-window ${value.visualEffects?'has-effects':'effects-off'}`} style={{'--accent':value.accent} as CSSProperties}
    onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented&&!(event.target as Element).closest('input,select,textarea,[contenteditable]'))void closeSettings();}}>
    <header className="settings-title" onPointerDown={event=>{if(event.button===0&&!(event.target as HTMLElement).closest('button'))void dragPlayerWindow().catch(report);}}>
      <span className="settings-brand">V</span><strong>Videotape</strong><span>Settings</span>
      <CommandButton label="Close settings" variant="icon" aria-label="Close settings" onClick={()=>void closeSettings()}><Icon name="close" size={16}/></CommandButton>
    </header>
    <nav className="settings-tabs" aria-label="Settings pages">{(['appearance','controls','shortcuts'] as const).map(page=><CommandButton variant="tab" label={page[0].toUpperCase()+page.slice(1)} key={page} aria-pressed={section===page} onClick={()=>setSection(page)}>{page[0].toUpperCase()+page.slice(1)}</CommandButton>)}</nav>
    <main className="settings-content">
      {section==='appearance'&&<section aria-label="Appearance settings">
        <label className="settings-row"><span>Player interface</span><Choice aria-label="Player interface" value={value.controlsStyle} onChange={event=>ui.update({controlsStyle:event.target.value as typeof value.controlsStyle})}><option value="classic">Classic</option><option value="floating">Simple</option></Choice></label>
        <label className="settings-row"><span>Fullscreen interface</span><Choice aria-label="Fullscreen interface" value={value.fullscreenControlsStyle} onChange={event=>ui.update({fullscreenControlsStyle:event.target.value as typeof value.fullscreenControlsStyle})}><option value="classic">Classic</option><option value="floating">Simple</option></Choice></label>
        <label className="settings-row"><span>Classic window bars</span><Choice aria-label="Window bars" value={value.barsVisibility} onChange={event=>ui.update({barsVisibility:event.target.value as typeof value.barsVisibility})}><option value="always">Always visible</option><option value="hover">Show on hover</option></Choice></label>
        <label className="settings-row"><span>Simple window bars</span><Choice aria-label="Simple window bars" value={value.simpleBarsVisibility} onChange={event=>ui.update({simpleBarsVisibility:event.target.value as typeof value.simpleBarsVisibility})}><option value="hover">Show on hover</option><option value="always">Always visible</option></Choice></label>
        <label className="settings-row"><span>Fullscreen bars</span><Choice aria-label="Fullscreen bars" value={value.fullscreenBarsVisibility} onChange={event=>ui.update({fullscreenBarsVisibility:event.target.value as typeof value.fullscreenBarsVisibility})}><option value="hover">Show on hover</option><option value="always">Always visible</option></Choice></label>
        <label className="settings-row"><span>Bar animation</span><Choice aria-label="Bar animation" value={value.chromeAnimation} onChange={event=>ui.update({chromeAnimation:event.target.value as typeof value.chromeAnimation})}><option value="none">Instant</option><option value="slide">Slide</option><option value="fade">Fade</option></Choice></label>
        <label className="settings-row"><span>Smooth zoom</span><ToggleField label="Smooth zoom" checked={value.smoothZoom} onChange={smoothZoom=>ui.update({smoothZoom})}/></label>
        <div className="settings-row"><span>HUD idle opacity<span className="setting-note">Full opacity while hovering or interacting</span></span><NumericSlider label="HUD idle opacity" value={value.hudIdleOpacity} spec={{min:.15,max:1,step:.05,scale:100,unit:'%',displayDecimals:0,inputDecimals:0,defaultValue:.6}} onChange={hudIdleOpacity=>ui.update({hudIdleOpacity})} onPreview={hudIdleOpacity=>ui.update({hudIdleOpacity})} onReset={()=>ui.update({hudIdleOpacity:.6})}/></div>
        <label className="settings-row"><span>Video information</span><ToggleField label="Video information" checked={value.videoInfoEnabled} onChange={videoInfoEnabled=>ui.update({videoInfoEnabled})}/></label>
        {value.videoInfoEnabled&&<div className="settings-info-fields" role="group" aria-label="Video information fields">{(Object.entries(videoInfoFieldLabels) as [VideoInfoField,string][]).map(([field,label])=><label key={field}><ToggleField label={`Show ${label}`} checked={value.videoInfoFields.includes(field)} onChange={enabled=>ui.update({videoInfoFields:enabled?[...value.videoInfoFields,field]:value.videoInfoFields.filter(item=>item!==field)})}/><span>{label}</span></label>)}</div>}
        <label className="settings-row"><span>Visual effects<span className="setting-note">Blurred chrome and focus shading</span></span><ToggleField label="Visual effects" checked={value.visualEffects} onChange={visualEffects=>ui.update({visualEffects})}/></label>
        <div className="settings-row"><span>Accent</span><div className="settings-colors">{accentPalette.map(color=><CommandButton variant="swatch" label={`Accent ${color}`} key={color} style={{background:color}} aria-label={`Accent ${color}`} aria-pressed={value.accent===color} onClick={()=>ui.update({accent:color})}/>)}<CommandButton label="Random" className="settings-text-action" onClick={ui.randomAccent}>Random</CommandButton></div></div>
        <div className="settings-row"><span>Recover display<span className="setting-note">Ctrl+0 · reviews and playback stay intact</span></span><CommandButton label="Restore display defaults" className="settings-action" onClick={()=>void ui.recover().catch(report)}>Restore display defaults</CommandButton></div>
      </section>}
      <section aria-label="Control settings" hidden={section!=='controls'}>
        <label className="settings-row"><span>Start playback</span><Choice value={value.openPosition} onChange={e=>ui.update({openPosition:e.target.value as typeof value.openPosition})}><option value="resume">Resume last position</option><option value="start">From start</option><option value="byLength">From start for short videos</option></Choice></label>
        <label className="settings-row"><span>Loop short videos on open</span><ToggleField label="Loop short videos on open" checked={value.loopShortVideos} onChange={loopShortVideos=>ui.update({loopShortVideos})}/></label>
        {(value.openPosition==='byLength'||value.loopShortVideos)&&<div className="settings-row"><span>Short video limit</span><NumericSlider label="Short video limit" value={value.shortVideoSeconds} spec={{min:1,max:3600,step:1,unit:'s',defaultValue:30}} onChange={shortVideoSeconds=>ui.update({shortVideoSeconds:Math.round(shortVideoSeconds)})} onReset={()=>ui.update({shortVideoSeconds:30})}/></div>}
        <PerformanceSettings registerFlush={registerFlush} report={report}/><BrowserSessionSettings registerFlush={registerFlush} report={report}/><InteractionSettings value={steps.value} onChange={steps.update}/>
        <ScreenshotSettings registerFlush={registerFlush}/>
        <label className="settings-row"><span>Timeline snapping</span><Choice aria-label="Timeline snapping" value={value.snapStep} onChange={event=>ui.update({snapStep:event.target.value as typeof value.snapStep})}><option value="frame">Frames</option><option value="second">1 second</option><option value="tenth">0.1 seconds</option><option value="off">Off</option></Choice></label>
        <div className="settings-hint">Right-click or double-click a number to enter a value. Scroll to adjust; middle-click to reset. Hold Shift while dragging to bypass snapping.</div>
        <div className="settings-row"><span>Windows default apps</span><CommandButton label="Open Windows settings" className="settings-action" onClick={()=>void desktop.openDefaultApps().catch(report)}>Open Windows settings</CommandButton></div>
        <div className="settings-row"><span>Open-with registration</span><CommandButton label="Register file types…" className="settings-action" onClick={()=>void desktop.registerFileTypes().then(()=>setError('Videotape is available in Windows Default Apps.')).catch(report)}>Register file types…</CommandButton></div>
      </section>
      {section==='shortcuts'&&<ShortcutSettings bindings={value.shortcutBindings} onChange={(id,chord)=>ui.update({shortcutUpdates:{[id]:chord}})} onReset={()=>ui.update({shortcutBindings:{}})}/>}
    </main>
    {error&&<div role="status" className="settings-status">{error}<CommandButton label="Dismiss settings message" variant="icon" aria-label="Dismiss settings message" onClick={()=>setError('')}><Icon name="close" size={12}/></CommandButton></div>}
    <footer className="settings-footer"><span>Videotape 1.10.1</span><span>Changes save automatically</span></footer>
  </div></ControlFocusProvider>;
}
