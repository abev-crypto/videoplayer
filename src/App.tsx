import {PerformanceProvider} from './hooks/usePerformanceSettings';
import {BrowserSessionRetry} from './components/BrowserSessionSettings';
import { Notification } from './components/Notification';
import { ImageExportDialog } from "./components/ImageExportDialog";
import {NotesHud} from './components/NotesHud';
import { useCallback, useEffect, useRef, useState } from "react";
import { useUiPreferences } from "./hooks/useUiPreferences";
import {useInteractionPreferences,InteractionPreferencesProvider} from './hooks/useInteractionPreferences';
import {interactionSeekRequest} from './domain/interaction';
import { useHudDrag } from "./hooks/useHudDrag";
import { ScopedInteractionProvider, useScopedInteraction } from "./hooks/useDragTransaction";
import { useMediaDropRouting } from "./hooks/useMediaDropRouting";
import { useMouseFileNavigation } from "./hooks/useMouseFileNavigation";
import { TimeDisplayProvider } from "./components/TimeDisplay";
import { HudPreferencesProvider } from "./components/HudPreferences";
import {MediaDropOverlay} from './components/MediaDropOverlay';
import {BrandMark} from './components/BrandMark';
import { ViewportControls } from "./components/ViewportControls";
import { TransportControls } from "./components/TransportControls";
import { TabsStrip } from "./components/TabsStrip";
import { dragPlayerWindow, exitWindowFullscreen, restorePlayerWindow, toggleWindowFullscreen } from "./infrastructure/windowPresentation";
import { useTaskbarControls } from "./hooks/useTaskbarControls";
import type { NormalizedCrop } from "./domain/geometry";
import { desktop, onCloseRequest } from "./infrastructure/desktop";
import { observeWorkspace, openWorkspace } from "./infrastructure/workspace";
import { DockArea, useDockLayout } from "./components/WorkspaceDock";
import { usePlayer } from "./hooks/usePlayer";
import { useReviewIO } from "./hooks/useReviewIO";
import { useAppUpdates } from "./hooks/useAppUpdates";
import { useTabs } from "./hooks/useTabs";
import { useSourceView } from "./hooks/useSourceView";
import { actionForShortcut,shortcutLabel } from "./domain/shortcuts";
import type { ShortcutAction } from "./domain/shortcuts";
import { ShortcutProvider,useShortcuts } from "./components/ShortcutProvider";
import { useComparisonGroup } from "./hooks/useComparisonGroup";
import { usePlayerChrome } from "./hooks/usePlayerChrome";
import { useDesktopPreferences } from "./hooks/useDesktopPreferences";
import { useLoadCancellation } from "./hooks/useLoadCancellation";
import { useChromeContextMenu } from "./hooks/useChromeContextMenu";
import { Icon } from "./components/Icon";
import type { IconName } from "./components/Icon";
import { FolderOverview, SlideControls } from "./components/FolderOverview";
import { PlayerSurface } from "./components/PlayerSurface";
import { Timeline } from "./components/Timeline";
import { Comparison, ComparisonModeControl } from "./components/Comparison";
import { WheelSelect } from "./components/WheelSelect";
import { GridControl } from "./components/GridControl";
import { ContextMenu } from "./components/ContextMenu";
import { usePartContextMenu } from "./hooks/usePartContextMenu";
import { playerMenuActions } from "./hooks/playerMenuActions";
import { MarkerEditor } from "./components/MarkerEditor";
import { useAttentionWindow } from "./hooks/useAttentionWindow";
import { openSettings, observeInterfaceRecovery } from "./infrastructure/settingsWindow";
import { useAnnotations } from "./hooks/useAnnotations";
import { MoreMenu } from "./components/MoreMenu";
import {PopupDetails} from './components/PopupDetails';
import type { MoreMenuItem } from "./components/MoreMenu";
import { SequencePicker } from "./components/SequencePicker";
import { SequenceFpsControl } from "./components/SequenceFpsControl";
import { useSequenceSessions } from "./hooks/useSequenceSessions";
import { useNativeScene } from "./hooks/useNativeScene";
import {CommandButton,ControlFocusProvider,DisclosureTrigger} from './components/Controls';
import {NumericSlider} from './components/NumericSlider';
import {numericLabel} from './domain/numeric';
import {playbackQuality} from './domain/playbackQuality';
import {VideoInformation} from './components/VideoInformation';
import { checkKinds, videoCheckKinds } from "./domain/videoCheck";
import {ThumbnailPaletteProvider} from './hooks/ThumbnailPaletteProvider';
import {ViewPresentationProvider} from './hooks/ViewPresentationProvider';
import {useSystemReducedMotion} from './hooks/useSystemReducedMotion';
import './components/chrome-motion.css';

function Tool({
  icon,
  label,
  action,
  disabled,
  active,
  className = "",
  shortcut,
  retainFocus,
  sourceChange,
}: {
  icon: IconName;
  label: string;
  action: () => void;
  disabled?: boolean;
  active?: boolean;
  className?: string;
  shortcut?:ShortcutAction;
  retainFocus?:boolean;
  sourceChange?:boolean;
}) {
  const keys=useShortcuts();
  return (
    <CommandButton data-source-change={sourceChange||undefined} label={label} aria-label={shortcut?`${label} (${keys.label(shortcut)})`:label} icon={icon} shortcut={shortcut?keys.label(shortcut):undefined} retainFocus={retainFocus}
      className={`tool ${active ? "active" : ""} ${className}`}
      disabled={disabled}
      aria-pressed={active || undefined}
      onClick={action}
    />
  );
}

export function App() { return <ScopedInteractionProvider><PerformanceProvider><Workspace/></PerformanceProvider></ScopedInteractionProvider>; }

const glassRegions = () => Array.from(document.querySelectorAll("[data-glass],.topbar,.bottom-chrome,.popover,.more-subpanel,.frame-context-menu,.bars-toggle,.window-drag-grip,dialog[open]"));

function Workspace() {
  const p = usePlayer(), interaction = useScopedInteraction();
  const stillImage = Boolean(p.media?.stillImage);
  const [focusView, setFocusView] = useState(false);
  const focused = stillImage && focusView;
  useEffect(() => { if (!stillImage) setFocusView(false); }, [stillImage]);
  const ui = useUiPreferences(p.report);
  const interactionSettings=useInteractionPreferences(p.report);
  const view=useSourceView(p.media,p.report,interaction.cancelDrag,interactionSettings.loaded?interactionSettings.value.zoomMax:64),tabs=useTabs(p,view.beforeSourceChange,ui.whenReady);
  const [browserRetry,setBrowserRetry]=useState<null|(()=>Promise<unknown>)>(null);
  const comparison = useComparisonGroup(p, tabs.sequencePicker.request,ui.value.shortcutBindings);
  const folder = tabs.folder;
  const canBrowse = comparison.mode === "off" && folder.canBrowse;
  const slideshow = () => {
    if (folder.sequence) { folder.stopSlides(); return; }
    const opened = tabs.tabs.filter(tab => tab.media.stillImage).map(tab => ({
      path: tab.media.path, name: tab.media.name, image: true,
    }));
    const selection = opened.length > 1 ? opened : folder.images;
    void (selection.length > 1 ? folder.startSlides(selection) : folder.chooseSlides()).catch(p.report);
  };
  const keyLabel=(id:ShortcutAction)=>shortcutLabel(id,ui.value.shortcutBindings);
  const annotationActions=useAnnotations(p);
  const appRef = useRef<HTMLDivElement>(null), floatingRef = useRef<HTMLDivElement>(null), newTabRef = useRef<HTMLSpanElement>(null), tabsRef = useRef<HTMLDivElement>(null);
  useMouseFileNavigation(appRef, tabs.folder, p.report);
  // Tabs share document handles. Comparison owners release their independent
  // aliases, including the previous source held until a replacement presents.
  useSequenceSessions([p.media, ...tabs.tabs.map(tab => tab.media)], p.report, p.videoCheck.forgetReport);
  const preferences = useDesktopPreferences(p.report);
  useTaskbarControls(p,tabs.folder,preferences);
  const onChromeContextMenu = useChromeContextMenu();
  const {zoom,setZoom,focus:viewFocus,setFocus:shareFocus,flipX,setFlipX}=view;
  const [selecting,setSelecting]=useState(false);
  const [windowDragging,setWindowDragging]=useState(false);
  const [crop, setCrop] = useState<NormalizedCrop | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [gridEnabled, setGridEnabled] = useState(false);
  const [gridCount, setGridCount] = useState(3);
  const [gridColor, setGridColor] = useState("#ffffff"), [gridLineWidth, setGridLineWidth] = useState(1);
  const [markerEditorId,setMarkerEditorId]=useState<string|null>(null);
  const [annotationEditRequest,setAnnotationEditRequest]=useState<{id?:string;time?:number;revision:number}>();
  const [annotationsEnabled, setAnnotationsEnabled] = useState(false),
    [annotationEditing, setAnnotationEditing] = useState(false);
  const skip=interactionSettings.value.seekStep;
  const setSkip=(seekStep:number)=>interactionSettings.update({seekStep});
  const chrome = usePlayerChrome({ floatingRef, locked: selecting || annotationEditing || interaction.isDragging || windowDragging, controlsStyle: ui.value.controlsStyle, fullscreenControlsStyle:ui.value.fullscreenControlsStyle, focusViewer:()=>surfaceRef.current?.focus({preventScroll:true}), barsVisibility: ui.value.barsVisibility, simpleBarsVisibility:ui.value.simpleBarsVisibility, fullscreenBarsVisibility:ui.value.fullscreenBarsVisibility });
  const floatingActive = !stillImage && chrome.controlsStyle === "floating";
  const floating = useHudDrag(floatingRef, ui.value.hudPositions.controls ?? ui.value.floatingPosition,
    value => ui.setHudPosition("controls", value), { enabled: floatingActive && !chrome.toolsOpen, defaultPosition: { x: .5, y: 1 }, insets: { bottom: 40, top: 44 } });
  const stageRef = useRef<HTMLElement>(null);
  const dock = useDockLayout(p.report);
  const io = useReviewIO(p, crop, annotationsEnabled);
  const [imageExportId, setImageExportId] = useState<string | null>(null);
  const openImageExport = () => {
    if (p.media?.stillImage && !p.busy) setImageExportId(p.media.id);
  };
  useEffect(() => setImageExportId(null), [p.media?.id]);
  const drop = useMediaDropRouting(p, tabs, comparison, tabsRef, newTabRef, chrome.revealHeader, io.importReview,chrome.hideSoon,stageRef), enqueueFiles = drop.enqueue;
  const previewFile = useRef<((path: string) => void) | null>(null);
  previewFile.current = path => {
    enqueueFiles.cancel("primary");
    void tabs.openPath(path).catch(p.report);
  };
  useEffect(() => observeWorkspace<string>("workspace-preview", path => previewFile.current?.(path), p.report), [p.report]);
  useLoadCancellation(p, comparison, enqueueFiles.cancel, io);
  const noteRef = useRef<HTMLTextAreaElement>(null),
    jumpRef = useRef<HTMLInputElement>(null),
    surfaceRef = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  const attention=useAttentionWindow(ui.value.visualEffects,p.report);
  const nativeImage = stillImage && p.imageBackend === "native" && !p.playbackError;
  const nativePictures = useNativeScene({
    available: p.nativeAvailable,
    wanted: Boolean(nativeImage || p.nativeActive || comparison.followers.some(f=>f.nativeEnabled)),
    stage: stageRef, root: appRef, flipX, monochrome:attention, solo: comparison.peek==='secondary'?comparison.slot:comparison.peek, effectsEnabled: ui.value.visualEffects, glassRegions,
    primary: {
      media: p.media, requestId: p.nativeRequestId, imageIndex: p.sequenceFrame?.index, maxHeight: p.quality,
      enabled: Boolean(p.media && (nativeImage || p.nativeActive || p.media.sequence)),
      element: () => p.mediaPlaneRef.current, viewport: () => surfaceRef.current,
    },
    secondary: {
      slot:comparison.slot,
      media: comparison.mode === "off" ? null : comparison.source,
      requestId: comparison.nativeRequestId, imageIndex: comparison.sequenceFrame?.index, maxHeight: comparison.source?.quality,
      enabled: comparison.mode !== "off" && Boolean(comparison.source && (comparison.nativeEnabled || comparison.source.sequence)),
      element: () => comparison.pictureRef.current?.firstElementChild ?? null, viewport: () => comparison.pictureRef.current,
    },
    additional:comparison.views.slice(1).map(({controller:f})=>({slot:f.slot,media:comparison.enabled?f.source:null,requestId:f.nativeRequestId,imageIndex:f.sequenceFrame?.index,maxHeight:f.source?.quality,enabled:comparison.enabled&&Boolean(f.source&&(f.nativeEnabled||f.source.sequence)),element:()=>f.pictureRef.current?.firstElementChild??null,viewport:()=>f.pictureRef.current})),
    mode: comparison.sceneMode,
    opacity: comparison.sceneOpacity, wipe: comparison.wipe, report: p.report, presentImage: p.presentImage,
  });
  const disabled = !p.media;
  const zoomSpec={min:1,max:interactionSettings.value.zoomMax,scale:100,unit:'%',step:interactionSettings.value.zoomStep,defaultValue:1,displayDecimals:0,inputDecimals:0};
  const frameDisabled = disabled || Boolean(p.media?.sequence && !p.ready);
  const open = () => {
    enqueueFiles.cancel("primary"); return tabs.open();
  };
  const fullScreen = () => { void toggleWindowFullscreen().catch(p.report); };
  const fitImage = () => { setZoom(1); shareFocus({x:.5,y:.5}); };
  const restoreWindow = () => { chrome.setToolsOpen(false); void restorePlayerWindow().catch(p.report); };
  const comment = () => {
    setNotesOpen(true);
    p.pause();
    window.setTimeout(() => noteRef.current?.focus(), 0);
  };
  useEffect(() => {
    setCrop(null);
    setSelecting(false);
    setAnnotationEditing(false);
    setMarkerEditorId(null);setAnnotationEditRequest(undefined);
  }, [p.media?.id]);
  useEffect(() => {
    if (!initialized.current) {
      initialized.current = true;
      void tabs.openInitial();
    }
  }, [tabs.openInitial]);
  const updates = useAppUpdates(p.setNotice, p.report);
  const { launchOnClose, cancelClose: cancelUpdateClose } = updates;
  const flushClose = useCallback(async () => {
    await io.beforeClose();
    await view.beforeSourceChange();
    await Promise.all([p.flushSession(), ui.flush(),interactionSettings.flush()]);
    await launchOnClose();
  }, [io.beforeClose,p.flushSession, ui.flush,view.beforeSourceChange,interactionSettings.flush,launchOnClose]);
  const closeError = useCallback((reason: unknown) => {
    cancelUpdateClose();
    io.cancelClose(); p.report(reason);
  }, [io.cancelClose, p.report, cancelUpdateClose]);
  useEffect(()=>{
    let stopped=false,dispose:(()=>void)|undefined;
    void observeInterfaceRecovery(()=>{
      interaction.cancelDrag();view.update({zoom:1,focus:{x:.5,y:.5},flipX:false});chrome.setToolsOpen(false);chrome.show();
    }).then(next=>{if(stopped)next();else dispose=next;}).catch(p.report);
    return()=>{stopped=true;dispose?.();};
  },[interaction.cancelDrag,view.update,chrome.setToolsOpen,chrome.show,p.report]);
  useEffect(()=>{
    const recover=(event:KeyboardEvent)=>{
      if(event.isComposing||!(event.ctrlKey||event.metaKey)||event.key!=="0")return;
      event.preventDefault();event.stopImmediatePropagation();interaction.cancelDrag();void ui.recover().catch(p.report);
    };
    window.addEventListener("keydown",recover,true);return()=>window.removeEventListener("keydown",recover,true);
  },[interaction.cancelDrag,ui.recover,p.report]);
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    void onCloseRequest(flushClose, closeError).then((fn) => {
      if (cancelled) fn();
      else cleanup = fn;
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [flushClose, closeError]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if(event.defaultPrevented||event.isComposing||document.querySelector("dialog[open],.frame-context-menu")||interaction.getIsDragging())return;
      const target=event.target instanceof Element?event.target:null;
      if(target?.closest('input,textarea,select,[contenteditable="true"],[role="menu"],details[open]'))return;
      if(target?.closest("button,summary")&&(event.key===" "||event.key==="Enter"))return;
      const action=actionForShortcut(event,ui.value.shortcutBindings);
      if(!action||action==="peekA"||action==="peekB")return;
      const selection=document.getSelection();
      if(action==="copy"&&selection&&!selection.isCollapsed&&selection.toString())return;
      if (action === "previousFile" || action === "nextFile" || (stillImage && (action === "stepBack" || action === "stepForward"))) {
        event.preventDefault();
        if (!event.repeat) void tabs.folder.openAdjacent(action === "previousFile" || action === "stepBack" ? -1 : 1).catch(p.report);
        return;
      }
      event.preventDefault();
      if(event.repeat&&!["stepBack","stepForward","seekBack","seekForward","seekLargeBack","seekLargeForward","speedDown","speedUp"].includes(action))return;
      switch(action){
        case "settings":void openSettings().catch(p.report);return;
        case "shortcuts":case "shortcutsAlternate":void openSettings("shortcuts").catch(p.report);return;
        case "bars":if(focused)setFocusView(false);else chrome.toggleBars();return;
        case "play":if(folder.sequence){folder.setPaused(!folder.paused);return;}break;
        case "fullscreen":fullScreen();return;
        case "open":case "newTab":open();return;
        case "closeTab":if(tabs.activeId){enqueueFiles.cancel("primary");void tabs.close(tabs.activeId);}return;
        case "restoreTab":void tabs.restoreClosed().catch(p.report);return;
        case "copy":if (p.media) void io.copyFrame(); return;
        case "saveImage":openImageExport(); return;
        case "nextTab":case "previousTab":{
          const index=tabs.tabs.findIndex(tab=>tab.id===tabs.activeId);
          if(tabs.tabs.length){enqueueFiles.cancel("primary");void tabs.select(tabs.tabs[(index+(action==="previousTab"?-1:1)+tabs.tabs.length)%tabs.tabs.length].id);}return;
        }
        case "undo":if(!stillImage)p.undoReview();return;
        case "redo":if(!stillImage)p.redoReview();return;
      }
      if(!p.media||stillImage)return;
      switch(action){
        case "play":p.togglePlay();break;
        case "reverse":void p.toggleReverse();break;
        case "stepBack":p.step(-1);break;
        case "stepForward":p.step(1);break;
        case "seekBack":case "seekForward":{
          const request=interactionSeekRequest(interactionSettings.value,action==='seekBack'?-1:1);
          if(request.unit==='frames')void p.stepFrames(request.amount);else p.seek(p.getCurrentTime()+request.amount,{coalesce:true});break;
        }
        case "seekLargeBack":p.seekSeconds(-60);break;
        case "seekLargeForward":p.seekSeconds(60);break;
        case "setIn":p.loopPoint("start");break;
        case "setOut":p.loopPoint("end");break;
        case "loop":p.toggleLoop();break;
        case "start":p.goBoundary("start");break;
        case "end":p.goBoundary("end");break;
        case "markerAdd":p.addMarker("","amber");break;
        case "markerNext":p.jumpMarker(1);break;
        case "markerPrevious":p.jumpMarker(-1);break;
        case "notes":comment();break;
        case "annotationNext":case "annotationPrevious":setAnnotationsEnabled(true);p.jumpAnnotation(action==="annotationNext"?1:-1);break;
        case "revertSeek":p.revertSeek();break;
        case "jump":chrome.show();requestAnimationFrame(()=>jumpRef.current?.focus());break;
        case "speedDown":p.setSpeed(value=>Math.max(.25,value/2));break;
        case "speedUp":p.setSpeed(value=>Math.min(8,value*2));break;
      }
    };
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=="Escape"||event.defaultPrevented||event.isComposing||document.querySelector("dialog[open],.frame-context-menu"))return;
      if(event.target instanceof Element&&event.target.closest('input,textarea,select,[contenteditable="true"]'))return;
      if (focused) { setFocusView(false); return; }
      if (folder.sequence) { folder.stopSlides(); return; }
      setSelecting(false);setCrop(null);setAnnotationEditing(false);setNotesOpen(false);
      if(chrome.fullscreen)void exitWindowFullscreen().catch(p.report);
    };
    window.addEventListener("keydown",handler);window.addEventListener("keydown",escape);
    return()=>{window.removeEventListener("keydown",handler);window.removeEventListener("keydown",escape);};
  });
  const exportAction = (kind: "png" | "gif" | "mp4") => {
    document
      .querySelectorAll("details[open]")
      .forEach((element) => element.removeAttribute("open"));
    void io.exportMedia(kind);
  };
  const editAnnotation=(id:string)=>{setAnnotationsEnabled(true);setAnnotationEditing(true);setAnnotationEditRequest(previous=>({id,revision:(previous?.revision??0)+1}));};
  const videoCheckOverlay = { label: "Show video check overlay", icon: "eye" as const, checked: p.videoCheck.showOverlay,
    disabled: !p.videoCheck.available, action: () => p.videoCheck.setShowOverlay(value => !value) };
  const menus=usePartContextMenu(p.media?.id,target=>{
    if (target.kind === "videoCheck") return checkKinds.map(kind => ({
      label: videoCheckKinds[kind].label, icon: "marker", iconClassName: `color-${videoCheckKinds[kind].color}`,
      checked: p.videoCheck.filters.has(kind), keepOpen: true, action: () => p.videoCheck.toggleFilter(kind),
    }));
    if (target.kind === "videoCheckMarker") {
      const marker = p.videoCheck.markers.find(item => item.id === target.id);
      return [{ label: "Go to check marker", icon: "arrow", disabled: !marker || !p.ready || !p.canNavigateTo(marker.time),
        action: () => { if (marker) p.jumpCheckMarker(marker.time); } }];
    }
    const items=playerMenuActions(target,{
    p,tabs,comparison,ui,fullscreen:chrome.fullscreen,flipX,
    flip:()=>setFlipX(value=>!value),fit:fitImage,open,saveImage:openImageExport,
    copy:()=>void io.copyFrame(),settings:()=>void openSettings().catch(p.report),recover:()=>void ui.recover().catch(p.report),editMarker:setMarkerEditorId,editAnnotation,deleteAnnotation:annotationActions.deleteAnnotation,
    addAnnotation:time=>{setAnnotationsEnabled(true);setAnnotationEditing(true);p.seek(time);setAnnotationEditRequest(previous=>({time,revision:(previous?.revision??0)+1}));},
  });return target.kind==='video'?[...items,
    {label:'Show rulers',icon:'ruler' as const,checked:view.value.guidesVisible!==false,disabled:!p.media,action:()=>view.update({guidesVisible:view.value.guidesVisible===false})},
    {label:'Clear rulers',icon:'trash' as const,disabled:!view.value.guides?.length,action:()=>view.update({guides:[]})},
    ...(!stillImage ? [videoCheckOverlay] : []),
  ]:items;});
  const moreItems: MoreMenuItem[] = [
    { label: "Workspace", icon: "layers", children: [
      { label: "Dock Explorer & Canvas", icon: "split", action: () => dock.both(true) },
      { label: "Open Explorer & Canvas", icon: "window", action: () => dock.both(false) },
      { label: "Explorer", icon: "folder", action: () => void openWorkspace("explorer").catch(p.report) },
      { label: "Canvas", icon: "layers", action: () => void openWorkspace("canvas").catch(p.report) },
      { label: stillImage ? "Pin image to Canvas" : "Pin frame to Canvas", icon: "pin", disabled: frameDisabled || !!p.busy, action: () => void io.prepareReference("png")?.() },
      { label: "Pin I/O as GIF", icon: "film", disabled: disabled || !!p.busy || !!p.media?.sequence || stillImage, action: () => void io.prepareReference("gif")?.() },
    ] },
    { label: "Recent files", icon: "folder", children: [
      ...tabs.recent.items.map(item => ({ label: `${item.name}${item.sequence ? " (sequence)" : ""} · ${item.path}`, buttonName:`Open ${item.name}${item.sequence ? " sequence" : ""}`, sourceChange:true, icon: "film" as const, action: () => { enqueueFiles.cancel("primary"); return tabs.openPath(item.path, {asSequence:item.sequence}).catch(p.report); } })),
      { label: "Clear recent files", icon: "trash", disabled: !tabs.recent.items.length, action: () => void tabs.recent.clear().catch(p.report) },
    ] },
    { label: "Restore closed tab", sourceChange:true, icon: "undo", disabled: !tabs.canRestoreClosed, shortcut: keyLabel('restoreTab'), action: () => tabs.restoreClosed().catch(p.report) },
    { label: "Open image sequence…", sourceChange:true, icon: "film", action: () => tabs.openSequence() },
    { label: "Choose slideshow images…", icon: "play", sourceChange: true, disabled: !!p.busy || comparison.mode !== "off",
      action: () => void folder.chooseSlides().catch(p.report) },
    { label: "Open sequence folder…", sourceChange:true, icon: "folder", action: () => tabs.openSequenceFolder() },
    ...(!stillImage ? ([
    { label: "Copy frame image", icon: "copy", disabled: frameDisabled, shortcut:keyLabel('copy'), action: () => void io.copyFrame() },
    {label:'Save screenshot to folder',icon:'camera',disabled:frameDisabled,action:()=>void io.saveScreenshot()},
    { label: "GIF", icon: "film", disabled: disabled || !!p.media?.sequence, action: () => exportAction("gif") },
    { label: "MP4", icon: "download", disabled: disabled || !!p.media?.sequence, action: () => exportAction("mp4") },
    { label: "Review notes", icon: "comment", children: [
      { label: "Undo review edit", icon: "undo", disabled: disabled || !p.canUndoReview, shortcut:keyLabel('undo'), action: p.undoReview },
      { label: "Redo review edit", icon: "forward", disabled: disabled || !p.canRedoReview, shortcut:keyLabel('redo'), action: p.redoReview },
      { label: comparison.mode!=="off"?`Import notes to A · ${p.media?.name}`:"Import notes", icon: "upload", disabled, action: () => void io.importReview() },
      { label: comparison.mode!=="off"?`Export notes from A · ${p.media?.name}`:"Export notes", icon: "download", disabled, action: () => void io.exportReview() },
    ] },
    ] satisfies MoreMenuItem[]) : []),
    { label: "View", icon: "eye", children: [
      { label: "Flip horizontally", icon: "flip", disabled, checked: flipX, action: () => setFlipX(!flipX) },
      { label: "Fit image", icon: "expand", disabled, action: fitImage },
      ...(!stillImage ? [videoCheckOverlay] : []),
      { label: "Reset HUD positions", icon: "reset", action: () => ui.update({ hudPositions: {}, floatingPosition: { x: .5, y: 1 } }) },
    ] },
    ...(!stillImage ? ([{ label: "Playback", icon: "play", children: [
      { label: "Return to previous position", icon: "undo", disabled: !p.canRevertSeek, shortcut:keyLabel('revertSeek'), action: p.revertSeek },
      { label: "Previous annotation", icon: "annotationPrevious", disabled: !p.hasPreviousAnnotation, shortcut:keyLabel('annotationPrevious'), action: () => { setAnnotationsEnabled(true); p.jumpAnnotation(-1); } },
      { label: "Next annotation", icon: "annotationNext", disabled: !p.hasNextAnnotation, shortcut:keyLabel('annotationNext'), action: () => { setAnnotationsEnabled(true); p.jumpAnnotation(1); } },
      { label: "Previous file", sourceChange:true, icon: "back", disabled: disabled || !tabs.folder.previous, shortcut:keyLabel('previousFile'), action: () => tabs.folder.openAdjacent(-1).catch(p.report) },
      { label: "Next file", sourceChange:true, icon: "next", disabled: disabled || !tabs.folder.next, shortcut:keyLabel('nextFile'), action: () => tabs.folder.openAdjacent(1).catch(p.report) },
      { label: "Continue to next video", icon: "forward", checked: tabs.folder.continuous, action: () => tabs.folder.setContinuous(!tabs.folder.continuous) },
      ...(!p.nativeActive ? [{ label: "Compatible playback", icon: "reset" as const, disabled: disabled || !!p.media?.sequence, action: () => void p.convert() }] : []),
    ] }] satisfies MoreMenuItem[]) : []),
    {label:"Shortcuts",icon:"key",shortcut:keyLabel('shortcuts'),action:()=>void openSettings("shortcuts").catch(p.report)},
    {label:"Restore display defaults",icon:"reset",shortcut:"Ctrl 0",action:()=>void ui.recover().catch(p.report)},
    ...(updates.enabled ? [{
      label: updates.action === "checking" ? "Checking for updates…"
        : updates.action === "downloading" ? "Downloading update…"
        : updates.action === "installing" ? "Starting installer…" : "Check for updates…",
      icon: "download" as const,
      disabled: updates.action !== null,
      action: () => void updates.check(true),
    }] : []),
    {label:"Settings…",icon:"window",shortcut:keyLabel('settings'),action:()=>void openSettings().catch(p.report)},
  ];

  const quality = playbackQuality(p.media?.qualitySourceHeight ?? p.media?.height ?? 0, p.quality ?? 0);
  const viewControls=<div className="view-controls" role="group" aria-label="Picture settings">{p.media?.sequence ? <SequenceFpsControl key={p.media.id} fps={p.media.fps} disabled={disabled} onChange={p.setSequenceFps}/> : <WheelSelect
            className="quality-select"
            aria-label="Playback quality"
            disabled={disabled}
            value={quality.value}
            onValueChange={(value) => void p.setQuality(value)}
            onReset={() => void p.setQuality(0)} resetLabel="Full"
            wheelOrder="listed"
          >
            {quality.options.map(option => <option key={option.height} value={option.height} disabled={option.disabled}>{option.label}</option>)}
          </WheelSelect>}
          <WheelSelect
            className="zoom-select"
            scopeKey={p.media?.id}
            numeric={zoomSpec}
            valueLabel={zoom>1&&numericLabel(zoom,zoomSpec)==='100'?'100%+':undefined}
            wheelStep={interactionSettings.value.zoomStep}
            aria-label="Zoom"
            disabled={disabled || selecting || annotationEditing}
            value={zoom}
            onValueChange={setZoom}
            onReset={() => setZoom(1)} resetLabel="Fit"
          >
            {[
              1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75, 4,8,16,32,64,
            ].filter(value=>value<=interactionSettings.value.zoomMax).map((value) => (
              <option key={value} value={value}>
                {value === 1 ? "Fit" : `${value * 100}%`}
              </option>
            ))}
          </WheelSelect></div>;
  const transportProps = { viewControls, videoCheck: p.videoCheck, player: p, folder: tabs.folder, skip, onSkip: setSkip, inputRef: jumpRef,
    onToggleTimeMode: () => ui.update({ timeDisplay: ui.value.timeDisplay === "frames" ? "timecode" : "frames" }),
    onAnnotations: () => setAnnotationsEnabled(true), onTools: () => chrome.setToolsOpen(!chrome.toolsOpen), toolsOpen: chrome.toolsOpen,
    onFullscreen: fullScreen, fullscreen: chrome.fullscreen };
  const reducedMotion = useSystemReducedMotion() && !ui.value.allowMotion;
  const motion = !reducedMotion && ui.value.chromeAnimation !== "none";
  return (
    <ControlFocusProvider playback target={()=>surfaceRef.current}><ViewPresentationProvider zoom={zoom} focus={viewFocus} enabled={ui.value.smoothZoom && !reducedMotion} scopeKey={p.media?.id}><ThumbnailPaletteProvider media={tabs.tabs.map(tab=>tab.media)}><InteractionPreferencesProvider value={interactionSettings.value}><ShortcutProvider bindings={ui.value.shortcutBindings}><TimeDisplayProvider mode={ui.value.timeDisplay} fps={p.media?.fps || 30} frameCount={p.media?.sequence?.frameCount}>
    <HudPreferencesProvider positions={ui.value.hudPositions} idleOpacity={ui.value.hudIdleOpacity} onPositionChange={ui.setHudPosition}>
    <div ref={appRef}
      data-chrome-animation={ui.value.chromeAnimation}
      data-allow-motion={ui.value.allowMotion ? "" : undefined}
      className={`app ${stillImage ? "is-still-image" : ""} ${focused ? "focus-view" : ""} ${chrome.overlay || focused ? "is-overlay" : ""} ${chrome.maximized ? "is-maximized" : ""} ${chrome.fullscreen ? "is-fullscreen" : ""} ${ui.value.visualEffects ? "has-effects" : "effects-off"} ${attention?"is-attention":""} ${drop.externalTabs ? "external-tabs" : ""} ${drop.target ? `drop-${drop.target}` : ""} ${floatingActive ? "is-floating" : ""} ${chrome.controlsVisible ? "controls-visible" : ""} ${chrome.headerVisible && !focused ? "header-visible" : ""} ${chrome.toolsOpen ? "tools-open" : ""}`}
      style={{"--accent":ui.value.accent} as React.CSSProperties}
      onContextMenuCapture={event => { if (!(event.target as Element).closest(".dock-pane")) menus.capture(event); }}
      onContextMenu={onChromeContextMenu}
    >
      <header
        ref={chrome.headerRef}
        className="topbar"
        inert={!chrome.headerVisible || focused}
        onPointerDown={event=>{if(chrome.fullscreen||event.button!==0||(event.target as Element).closest('button,input,select,summary,[role="tablist"]'))return;event.preventDefault();void dragPlayerWindow().catch(p.report);}}
        onPointerEnter={chrome.revealHeader}
        onPointerLeave={chrome.hideSoon}
      >
        <CommandButton label="Random accent color" type="button" aria-label="Random accent color" onClick={ui.randomAccent}
          className="brand"
        >
          <BrandMark/>
        </CommandButton>
        <TabsStrip tabs={tabs.tabs} activeId={tabs.activeId} activeImageReady={stillImage && p.ready} comparisonPaths={comparison.enabled?comparison.followers.flatMap(f=>f.source?[f.source.path]:[]):[]} comparisonPath={comparison.mode!=='off'?comparison.source?.path:undefined} onSelect={id => { enqueueFiles.cancel("primary"); void tabs.select(id); }}
          onClose={id => { enqueueFiles.cancel("primary"); void tabs.close(id); }} onReorder={tabs.reorder} onOpen={open}
          onCompare={(id,x,y)=>void drop.dropTab(id,x,y)}
          canCompare={(id,x,y)=>drop.tabFeedback(id,x,y).allowed} comparisonLabel={(id,x,y)=>drop.tabFeedback(id,x,y).label} onMediaHover={drop.hoverTab}
          comparisonTarget={drop.isMediaTarget}
          stripRef={tabsRef} newTabRef={newTabRef} insertionIndex={drop.insertion} onInsertionChange={drop.setInsertion}/>
        <div className="top-tools">
          {canBrowse && <Tool icon="gallery" label="Folder overview" disabled={!!p.busy || selecting || annotationEditing} action={() => folder.showOverview()}/>}
          <CommandButton icon="info" label={stillImage ? "Image information" : "Video information"} aria-label={stillImage ? "Toggle image information" : "Toggle video information"} className="tool" aria-pressed={ui.value.videoInfoEnabled} onClick={()=>ui.update({videoInfoEnabled:!ui.value.videoInfoEnabled})}/>
          <span className="separator" />
          {stillImage ? <>
            <Tool icon="filePrevious" label="Previous image" shortcut="previousFile" sourceChange disabled={Boolean(p.busy) || !tabs.folder.previous} action={() => void tabs.folder.openAdjacent(-1).catch(p.report)}/>
            <Tool icon="fileNext" label="Next image" shortcut="nextFile" sourceChange disabled={Boolean(p.busy) || !tabs.folder.next} action={() => void tabs.folder.openAdjacent(1).catch(p.report)}/>
            <Tool icon={folder.sequence ? "close" : "play"} label={folder.sequence ? "End slideshow" : "Start slideshow"} disabled={!!p.busy} action={slideshow}/>
            <Tool icon="expand" label="Fit image" action={fitImage}/>
            <Tool icon="copy" label="Copy image" shortcut="copy" disabled={Boolean(p.busy)} action={() => void io.copyFrame()}/>
            <Tool icon="download" label="Resize / Convert…" shortcut="saveImage" disabled={Boolean(p.busy)} action={openImageExport}/>
          </> : <ComparisonModeControl comparison={comparison} portalRoot={appRef.current}/>}
          <Tool icon="flip" label="Flip horizontally" disabled={disabled} active={flipX} action={() => setFlipX(!flipX)}/>
          {!stillImage && <>
          <Tool
            icon="text"
            label="Add or edit video annotations"
            disabled={frameDisabled}
            active={annotationEditing}
            action={() => {
              setAnnotationEditing(!annotationEditing);
              setAnnotationsEnabled(true);
              setSelecting(false);
              setZoom(1);
              p.pause();
            }}
          />
          <Tool
            icon="eye"
            label="Show annotations"
            disabled={disabled}
            active={annotationsEnabled}
            action={() => {
              setAnnotationsEnabled(!annotationsEnabled);
              setAnnotationEditing(false);
            }}
          />
          <Tool
            icon="comment"
            label="Notes" shortcut="notes"
            active={notesOpen}
            action={() => setNotesOpen(!notesOpen)}
          />
          <Tool
            icon="crop"
            label={crop ? "Clear crop" : "Select crop"}
            disabled={disabled}
            active={selecting || !!crop}
            action={() => {
              if (crop) {
                setCrop(null);
                setSelecting(false);
              } else setSelecting(!selecting);
              setZoom(1);
              setAnnotationEditing(false);
            }}
          />
          </>}
          <GridControl
            enabled={gridEnabled}
            divisions={gridCount}
            color={gridColor}
            lineWidth={gridLineWidth} onLineWidthChange={setGridLineWidth}
            onColorChange={setGridColor}
            onEnabledChange={setGridEnabled}
            onDivisionsChange={setGridCount}
          />
          {!stillImage && <Tool
            icon="camera"
            label="Save screenshot (PNG)"
            disabled={frameDisabled}
            action={() => exportAction("png")}
          />}
          <MoreMenu items={moreItems} label={stillImage ? "More options" : undefined}/>
          {!chrome.fullscreen&&<NumericSlider className="window-opacity" label="Window opacity" value={ui.value.windowOpacity} spec={{min:.4,max:1,step:.01,scale:100,unit:'%',defaultValue:1,displayDecimals:0,inputDecimals:0}} onChange={windowOpacity=>ui.update({windowOpacity})} onReset={()=>ui.update({windowOpacity:1})}/>}
          <Tool
            icon="pin"
            label="Always on top"
            active={preferences.alwaysOnTop}
            disabled={preferences.pending}
            action={preferences.toggleAlwaysOnTop}
          />
          <div className="window-controls">
            <Tool icon="minus" label="Minimize" action={desktop.minimize} />
            <Tool
              icon="window"
              label="Maximize or restore"
              action={()=>void desktop.toggleMaximize().catch(p.report)}
            />
            <Tool
              icon="close"
              label="Close"
              action={desktop.close}
              className="window-close"
            />
          </div>
        </div>
      </header>
      <DockArea dock={dock}>
      <main ref={stageRef} className={`video-stage compare-${comparison.mode}${comparison.peek ? ` peek-${comparison.peek}` : ""}${nativePictures.active ? " has-native-pictures" : ""}`}>
        {drop.overlay&&<MediaDropOverlay {...drop.overlay}/>}
        {p.media&&!focused&&ui.value.videoInfoEnabled&&<VideoInformation media={p.media} fields={ui.value.videoInfoFields}/>}
        <div className="primary-slot" style={comparison.layout.primaryStyle}>
          <PlayerSurface
            player={p}
            prepareFrame={() => io.prepareReference("png")}
            focused={focused} onFocusChange={setFocusView} motion={motion}
            folder={comparison.mode === "off" ? tabs.folder : undefined}
            zoom={zoom}
            setZoom={setZoom}
            focus={viewFocus}
            setFocus={shareFocus}
            selecting={!stillImage && selecting}
            crop={stillImage ? null : crop}
            setCrop={setCrop}
            annotationsEnabled={annotationsEnabled}
            annotationEditing={!stillImage && annotationEditing}
            editRequest={annotationEditRequest}
            annotationTargetLabel={comparison.mode!=="off"?`A · ${p.media?.name??"Video"}`:undefined}
            gridDivisions={!focused && gridEnabled && comparison.peek !== "secondary" ? gridCount : 0}
            gridColor={gridColor} gridLineWidth={gridLineWidth} flipX={flipX} nativePicture={nativePictures.active} effectsEnabled={ui.value.visualEffects}
            guides={view.value.guides} guidesVisible={!focused && view.value.guidesVisible} onGuidesChange={guides=>view.update({guides})}
            videoCheckDimming={ui.value.videoCheckDimming} videoCheckBorderColor={ui.value.videoCheckBorderColor}
            open={open}
            demo={() => void tabs.openDemo()}
            onContextMenu={menus.openVideo}
            containerRef={surfaceRef}
          />
        </div>
        {comparison.mode !== "off" && comparison.views.map(entry => (
          <Comparison
            key={entry.index} comparison={entry.controller} label={entry.label} grouped={comparison.multiple} showControls={comparison.selected===entry.index} onActivate={()=>comparison.select(entry.index)} onBrowserRetry={()=>setBrowserRetry(()=>entry.controller.retryWithBrowser)} onAdd={comparison.followers.filter(f=>f.source||f.busy).length<3?()=>void comparison.open():undefined} swapBefore={entry.swapBefore} swapAfter={entry.swapAfter} flipX={flipX} fullView={chrome.overlay} gridDivisions={gridEnabled ? gridCount : 0} gridColor={gridColor} gridLineWidth={gridLineWidth} effectsEnabled={ui.value.visualEffects}
            tabs={tabs.tabs.filter(tab => !tab.media.stillImage)}
            primaryId={p.media?.id}
            zoom={zoom}
            setZoom={setZoom}
            focus={viewFocus}
            setFocus={shareFocus}
          />
        ))}
        {!stillImage && notesOpen && <NotesHud player={p} noteRef={noteRef} position={ui.value.hudPositions.notes??{x:1,y:.1}} onPositionChange={value=>ui.setHudPosition('notes',value)} onClose={()=>setNotesOpen(false)}/>}

      </main>
      </DockArea>
      {!stillImage && <div
        ref={chrome.bottomRef}
        className="bottom-chrome"
        inert={chrome.immersive && !chrome.controlsVisible}
        onPointerEnter={chrome.revealBottom}
        onPointerLeave={chrome.hideSoon}
        onFocusCapture={chrome.revealBottom}
      >
        <Timeline player={p} checkMarkers={p.videoCheck.markers} retainedMediaIds={tabs.tabs.map(tab=>tab.id)} skipSeconds={skip} snapStep={ui.value.snapStep} autoScroll={ui.value.timelineAutoScroll} secondaryBuffer={comparison.mode!=="off"?comparison.buffered:null} secondaryOffset={comparison.offset}/>
        {(!floatingActive || chrome.toolsOpen) && <footer className="controlbar" aria-label="Playback controls"><TransportControls {...transportProps}/></footer>}
      </div>}
      {floatingActive && <div ref={floatingRef} className="floating-controls" aria-label="Floating playback controls" inert={!chrome.controlsVisible || chrome.toolsOpen}
        style={{ left: floating.point.x, top: floating.point.y }} onPointerEnter={chrome.revealBottom} onPointerLeave={chrome.hideSoon} onFocusCapture={chrome.revealBottom}>
        <CommandButton label="Move playback controls" variant="handle" retainFocus className="floating-grip" aria-label="Move playback controls" {...floating.gripProps}><span aria-hidden="true">⠿</span></CommandButton>
        {!chrome.toolsOpen && <><TransportControls {...transportProps} compact/>
          <PopupDetails className="window-actions"><DisclosureTrigger aria-label="Window actions" title="Window actions"><Icon name="window" size={16}/></DisclosureTrigger>
            <div className="popover"><CommandButton label="Minimize" onClick={desktop.minimize}>Minimize</CommandButton>
              <CommandButton label={chrome.fullscreen ? "Exit fullscreen" : chrome.maximized ? "Restore window" : "Maximize window"} onClick={chrome.fullscreen || chrome.maximized ? restoreWindow : desktop.toggleMaximize}/>
              <CommandButton label="Close window" onClick={desktop.close}/></div>
          </PopupDetails>
        </>}
      </div>}
      <CommandButton label={`${chrome.controlsVisible?"Hide":"Show"} bars`} aria-label={`${chrome.controlsVisible?"Hide":"Show"} bars (${keyLabel('bars')})`} shortcut={keyLabel('bars')} variant="icon" className="bars-toggle" onClick={chrome.toggleBars}><Icon name={chrome.controlsVisible ? "minus" : "plus"} size={11}/></CommandButton>
      {chrome.overlay&&!chrome.fullscreen && <CommandButton label="Move window" variant="handle" retainFocus className="window-drag-grip" onPointerDown={event => {if(event.button!==0||chrome.fullscreen)return;event.preventDefault();event.stopPropagation();setWindowDragging(true);void dragPlayerWindow().catch(p.report).finally(()=>setWindowDragging(false));}}><span aria-hidden="true">━</span></CommandButton>}
      {stillImage && <SlideControls folder={folder} player={p}/>}
      {folder.overview && canBrowse && p.media && <FolderOverview folder={folder} player={p} motion={motion} accent={ui.value.accent}/>}
      {!focused && <ViewportControls fullscreen={chrome.fullscreen} mediaId={p.media?.id} imageRef={p.mediaPlaneRef} viewportRef={surfaceRef} zoom={zoom} focus={viewFocus} flipX={flipX} onChange={value => { setZoom(value.zoom); shareFocus(value.focus); }}/>}
      {menus.menu && <ContextMenu at={menus.menu.at} items={menus.items} onClose={menus.close} label={menus.menu.target.kind === "videoCheck" ? "Video check marker filters"
        : menus.menu.target.kind === "videoCheckMarker" ? "Video check marker actions"
        : menus.menu.target.kind === "video" ? "Video actions" : `${menus.menu.target.kind} actions`} portalRoot={appRef.current}/>}
      {markerEditorId&&p.review.markers.some(marker=>marker.id===markerEditorId)&&<MarkerEditor key={markerEditorId} marker={p.review.markers.find(marker=>marker.id===markerEditorId)!} onSave={patch=>p.editMarker(markerEditorId,patch)} onClose={()=>setMarkerEditorId(null)}/>}
      {tabs.sequencePicker.inspection && <SequencePicker key={tabs.sequencePicker.inspection.id} inspection={tabs.sequencePicker.inspection} onChoose={tabs.sequencePicker.choose} fpsEditable={tabs.sequencePicker.fpsEditable}/>}
      {p.media?.stillImage && imageExportId === p.media.id && <ImageExportDialog media={p.media} onClose={() => setImageExportId(null)}
        onSave={options => { setImageExportId(null); void io.saveImage(options); }}/>}
      {browserRetry&&<BrowserSessionRetry onCancel={()=>setBrowserRetry(null)} onRetry={async()=>{const retry=browserRetry;setBrowserRetry(null);p.setError(null);await retry();}}/>}
      {(p.error || p.notice) && (
        <Notification text={p.error || p.notice || ''} error={Boolean(p.error)} revision={p.notificationRevision} onDismiss={()=>{p.setError(null);p.setNotice(null);}}>
          {p.error&&tabs.failedUrl&&<CommandButton label="Retry with browser sign-in" onClick={()=>setBrowserRetry(()=>tabs.retryUrlWithBrowser)}/>}
        </Notification>
      )}
    </div>
    </HudPreferencesProvider>
    </TimeDisplayProvider></ShortcutProvider></InteractionPreferencesProvider></ThumbnailPaletteProvider></ViewPresentationProvider></ControlFocusProvider>
  );
}
