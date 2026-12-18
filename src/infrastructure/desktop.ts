import {droppedUrls} from '../domain/remoteDrop';
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { togglePlayerMaximized } from "./windowPresentation";
import type {
  ConversionProgress,
  DesktopAPI,
  UiPreferencesSnapshot,
  MediaInfo,
  MediaSession,
  WaveformData,
  ShellIntegrationReport,
  ReversePlayback,
  SiblingVideo,
  SequenceInspection,
  SequenceFrame,
} from "../shared/contracts";

const source = (media: MediaInfo): MediaInfo => ({
  ...media,
  srcUrl: convertFileSrc(media.playbackPath || media.path),
});
const session = (value: MediaSession | null) =>
  value ? { ...value, media: source(value.media) } : null;
export const invokeDesktop = <T>(command: string, args?: Record<string, unknown>) => {
  if (!isTauri())
    return Promise.reject<T>(
      new Error(
        "File operations are available in the desktop app. Please launch Videotape.",
      ),
    );
  return invoke<T>(command, args);
};
const native = invokeDesktop;

export const desktop: DesktopAPI = {
  stepFrames:(id,time,count,start,end,operationId)=>native("step_frames",{id,time,count,start,end,operationId}),
  getRecentFiles: () => isTauri() ? native("get_recent_files") : Promise.resolve([]),
  rememberRecent: id => isTauri() ? native("remember_recent", { id }) : Promise.resolve([]),
  clearRecentFiles: () => isTauri() ? native("clear_recent_files") : Promise.resolve(),
  getUiPreferencesSnapshot: () => native("get_ui_preferences_snapshot"),
  patchUiPreferences: patch => native("patch_ui_preferences", { patch }),
  recoverUiPreferences:()=>native("recover_ui_preferences"),
  onUiPreferences: callback => isTauri()
    ? listen<UiPreferencesSnapshot>("interface-preferences-changed", event => callback(event.payload))
    : Promise.resolve(() => {}),
  openMedia: async (operationId, sequenceImages) =>
    session(await native<MediaSession | null>("open_media", { operationId, sequenceImages })),
  openPath: async (path, operationId, useBrowserSession) =>
    session(await native<MediaSession>("open_path", { path, operationId, useBrowserSession }))!,
  inspectSequence: (path, operationId, folderOnly) => native<SequenceInspection | null>("inspect_sequence", { path, operationId, folderOnly }),
  inspectSequenceFolder: (operationId) => native<SequenceInspection | null>("inspect_sequence_folder", { operationId }),
  openSequence: async (inspectionId, groupId, fps, operationId) => session(await native<MediaSession>("open_sequence", { inspectionId, groupId, fps, operationId }))!,
  sequenceFrame: async (id, index) => {
    const frame = await native<SequenceFrame>("sequence_frame", { id, index });
    return { ...frame, srcUrl: convertFileSrc(frame.path) };
  },
  setSequenceFps: async (id, fps) => source(await native<MediaInfo>("set_sequence_fps", { id, fps })),
  releaseSequence: (id) => native("release_sequence", { id }),
  makeDemo: async (operationId) => session(await native<MediaSession>("make_demo", { operationId }))!,
  preparePlayback: async (id, operationId) =>
    source(await native<MediaInfo>("prepare_playback", { id, operationId })),
  prepareReverse: async (id, operationId) => {
    const result = await native<ReversePlayback>("prepare_reverse", { id, operationId });
    return { ...result, srcUrl: convertFileSrc(result.path) };
  },
  cancelOperation: (operationId) => native("cancel_operation", { operationId }),
  releaseMedia: (id) => native("release_media", { id }),
  retainMedia: async id => source(await native<MediaInfo>("retain_media", { id })),
  listSiblingVideos: (id) => native<SiblingVideo[]>("list_sibling_videos", { id, mixed: true }),
  prepareNextImage: (id, name) => native("prepare_next_image", { id, name }),
  siblingThumbnail: async (id, name, operationId) =>
    convertFileSrc(await native<string>("sibling_thumbnail", { id, name, operationId })),
  pickSlideImages: () => native<string[]>("pick_slide_images"),
  revealMedia: id => native("reveal_media", { id }),
  setQuality: async (id, height, operationId) =>
    source(await native<MediaInfo>("set_quality", { id, height, operationId })),
  thumbnail: async (id, time, operationId) =>
    convertFileSrc(await native<string>("thumbnail", { id, time, operationId })),
  waveform: (id) => native<WaveformData>("waveform", { id }),
  checkVideo: (id, operationId) => native("check_video", { id, operationId }),
  getPosition: (id) => native<number>("get_position", { id }),
  savePosition: (id, time) => native("save_position", { id, time }),
  getSourceView: id => native("get_source_view", { id }),
  saveSourceView: (key, view) => native("save_source_view", { key, view }),
  getScreenshotPreferences: () => native("get_screenshot_preferences"),
  setScreenshotPreferences: preferences => native("set_screenshot_preferences", { preferences }),
  pickScreenshotFolder: () => native("pick_screenshot_folder"),
  screenshotContext: (request, includeFrame) => native("screenshot_context", { request, includeFrame, operationId: request.operationId }),
  saveScreenshot: (request, name, direct) => native("save_screenshot", { request, name, direct, operationId: request.operationId }),
  copyFrame: (request) => native("copy_frame", { request, operationId: request.operationId }),
  dragImage: (id) => native("drag_image", { id }),
  saveImage: (id, options, operationId) => native("save_image", { id, options, operationId }),
  getAlwaysOnTop: () =>
    isTauri() ? native<boolean>("get_always_on_top") : Promise.resolve(false),
  getUiPreferences: () => native("get_ui_preferences"),
  setUiPreferences: preferences => native("set_ui_preferences", { preferences }),
  setAlwaysOnTop: (enabled) =>
    native<boolean>("set_always_on_top", { enabled }),
  takePendingFiles: () =>
    isTauri() ? native<string[]>("take_pending_files") : Promise.resolve([]),
  registerFileTypes: () =>
    native<ShellIntegrationReport>("register_file_types"),
  setImageThumbnailProvider: (enabled, formats) => native("set_image_thumbnail_provider", { enabled, formats }),
  openDefaultApps: () => native("open_default_apps"),
  stepFrame: (id, time, direction) =>
    native("step_frame", { id, time, direction }),
  saveReview: (id, review) => native("save_review", { id, review }),
  exportReview: (id, review) => native("export_review", { id, review }),
  importReview: (id, path) => native("import_review", { id, path }),
  exportMedia: (request) => native("export_media", { request, operationId: request.operationId }),
  onProgress: (callback) => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    if (isTauri())
      void listen<ConversionProgress>("conversion-progress", (e) =>
        callback(e.payload),
      ).then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  },
  minimize: () => {
    if (isTauri()) void getCurrentWindow().minimize();
  },
  toggleMaximize: () => {
    return togglePlayerMaximized();
  },
  close: () => {
    if (isTauri()) void getCurrentWindow().close();
  },
};

export async function onFileDrop(
  callback: (paths: string[], point?: { x: number; y: number }) => void,
  hover: (active: boolean, point?: { x: number; y: number }, paths?: string[]) => void,
) {
  const over=(event:DragEvent)=>{if(event.dataTransfer&&[...event.dataTransfer.types].some(t=>t==='text/uri-list'||t==='text/plain')){event.preventDefault();hover(true,{x:event.clientX,y:event.clientY});}};
  const leave=(event:DragEvent)=>{if(!event.relatedTarget)hover(false);};
  const drop=(event:DragEvent)=>{const data=event.dataTransfer;if(!data)return;const urls=droppedUrls(data.getData('text/uri-list'),data.getData('text/plain'));if(!urls.length)return;event.preventDefault();event.stopPropagation();hover(false);callback(urls,{x:event.clientX,y:event.clientY});};
  document.addEventListener('dragover',over);document.addEventListener('dragleave',leave);document.addEventListener('drop',drop,true);
  let mediaOff=()=>{},nativeOff=()=>{};
  const cleanup=()=>{nativeOff();mediaOff();document.removeEventListener("dragover",over);document.removeEventListener("dragleave",leave);document.removeEventListener("drop",drop,true);};
  try {
  mediaOff=isTauri()?await listen<{type:string;paths:string[];position:{x:number;y:number}}>('native-media-drop',event=>{const payload=event.payload;const point={x:payload.position.x/(devicePixelRatio||1),y:payload.position.y/(devicePixelRatio||1)};if(payload.type==='enter'||payload.type==='over')hover(true,point,payload.type==='enter'?payload.paths:undefined);else if(payload.type==='leave')hover(false);else if(payload.type==='drop'){hover(false);callback(payload.paths,point);}}):()=>{};
  if(isTauri())await native('install_media_drop');
  nativeOff=!isTauri()?()=>{}:await getCurrentWindow().onDragDropEvent((event) => {
    if (event.payload.type === "over" || event.payload.type === "enter")
      hover(true, { x: event.payload.position.x / (window.devicePixelRatio || 1), y: event.payload.position.y / (window.devicePixelRatio || 1) },
        event.payload.type === "enter" ? event.payload.paths : undefined);
    if (event.payload.type === "leave") hover(false);
    if (event.payload.type === "drop") {
      hover(false);
      if (event.payload.paths.length) callback(event.payload.paths, {
        x: event.payload.position.x / (window.devicePixelRatio || 1),
        y: event.payload.position.y / (window.devicePixelRatio || 1),
      });
    }
  });
  return cleanup;
  }catch(reason){cleanup();throw reason;}
}

export async function onOpenMedia(callback: () => void) {
  if (!isTauri()) return () => {};
  return listen<string[]>("open-media", () => callback());
}

export async function onCloseRequest(
  flush: () => Promise<void>,
  error: (reason: unknown) => void,
) {
  if (!isTauri()) return () => {};
  let closing = false;
  return getCurrentWindow().onCloseRequested(async (event) => {
    event.preventDefault();
    if (closing) return;
    closing = true;
    try {
      await flush();
      await native("native_shutdown").catch(() => {});
      await getCurrentWindow().destroy();
    } catch (reason) {
      closing = false;
      error(reason);
    }
  });
}

export async function initialMedia(operationId?: string) {
  return isTauri()
    ? session(await native<MediaSession | null>("initial_media", { operationId }))
    : null;
}

export { observeWindowMaximized } from "./windowPresentation";
