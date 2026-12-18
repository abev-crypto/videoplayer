export type MarkerColor = "lime" | "blue" | "amber" | "rose";

export interface Marker {
  id: string;
  time: number;
  text: string;
  color: MarkerColor;
  resolved: boolean;
  kind?: "marker";
}

export interface Annotation {
  id: string;
  time: number;
  duration: number;
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
  kind?: "pen";
  points?: Array<{ x: number; y: number }>;
  strokeWidth?: number;
}

export interface UiPreferences {
  controlsStyle: "classic" | "floating";
  fullscreenControlsStyle: "classic" | "floating";
  allowMotion: boolean;
  chromeAnimation: "none" | "slide" | "fade";
  smoothZoom: boolean;
  videoInfoEnabled: boolean;
  videoInfoFields: VideoInfoField[];
  floatingPosition: { x: number; y: number };
  accent: string;
  barsVisibility: "always" | "hover";
  simpleBarsVisibility: "always" | "hover";
  fullscreenBarsVisibility: "always" | "hover";
  visualEffects: boolean;
  windowOpacity: number;
  hudIdleOpacity: number;
  videoCheckDimming: number;
  videoCheckBorderColor: string;
  openPosition: 'resume' | 'start' | 'byLength';
  shortVideoSeconds: number;
  loopShortVideos: boolean;
  timeDisplay: "timecode" | "frames";
  snapStep: "frame" | "second" | "tenth" | "off";
  timelineAutoScroll: import("../domain/timeline").TimelineAutoScroll;
  hudPositions: Record<string, { x: number; y: number }>;
  shortcutBindings: import('../domain/shortcuts').ShortcutBindings;
}
export type VideoInfoField = "name" | "created" | "recorded" | "fps" | "resolution" | "codec" | "duration" | "size";

export type UiPreferencesPatch = Partial<UiPreferences> & { hudUpdates?: Record<string, { x: number; y: number }>; shortcutUpdates?:import('../domain/shortcuts').ShortcutBindings };
export interface UiPreferencesSnapshot { revision: number; preferences: UiPreferences }

export interface RecentFile { path: string; name: string; openedAt: number; sequence?: boolean }

export interface SourceView { zoom: number; focus: { x: number; y: number }; flipX: boolean; guides?:import('../domain/guides').SourceGuide[]; guidesVisible?:boolean }
export interface SourceViewSnapshot { key: string; view: SourceView }

export type ScreenshotToken = "source" | "sequence" | "capturedDate" | "capturedTime" | "sourceTime" | "sourceFrame" | "counter";
export interface ScreenshotPreferences { folder: string | null; tokens: ScreenshotToken[]; separator: "_" | "-" | " " | "."; counterDigits: number }
export interface ScreenshotContext { source: string; sequence: string | null; time: number; frame: number }
export interface ScreenshotName { template: string; counterDigits: number }

export interface Review {
  version: 1;
  markers: Marker[];
  loop: {
    start: number | null;
    end: number | null;
    enabled: boolean;
    mode?: "all" | "range";
  };
  annotations?: Annotation[];
}

export interface MediaInfo {
  id: string;
  name: string;
  /** Source locator: local path, or canonical input/share URL for a downloaded source. */
  path: string;
  /** Authorized local playback file; URL sources expose only a completed download here. */
  playbackPath: string;
  size: number;
  duration: number;
  width: number;
  height: number;
  /** Display geometry; source/export pixels remain width × height. */
  displayAspectRatio?: number;
  /** Original file facts; recorded metadata is distinct from filesystem dates. */
  fileDetails?: { createdAt?: number; modifiedAt?: number; recordedAt?: string; frameRate?: number };
  fps: number;
  codec: string;
  srcUrl: string;
  converted: boolean;
  hasAudio: boolean;
  canProbe: boolean;
  quality?: number;
  /** Original height retained by the player across compatible preview replacements. */
  qualitySourceHeight?: number;
  sequence?: SequenceInfo;
  stillImage?: boolean;
}
export interface SequenceInfo {
  frameCount: number;
  fps: number;
  startNumber: number;
  endNumber: number;
  gapCount: number;
}
export interface SequenceGroup extends Omit<SequenceInfo, "fps"> { id: string; name: string; fps?: number }
export interface SequenceInspection { id: string; groups: SequenceGroup[]; suggestedGroupId?: string }
export interface SequenceFrame { index: number; srcUrl: string; path: string; width: number; height: number; name: string; number: number }

export interface MediaSession {
  media: MediaInfo;
  review: Review;
  position?: number;
  reviewFps?: number;
}
export interface WaveformData {
  duration: number;
  peaks: number[];
}
export interface ReversePlayback {
  path: string;
  srcUrl: string;
  duration: number;
  anchor: number;
  fps: number;
  width: number;
  height: number;
}
export interface SiblingVideo { path: string; name: string; image?: boolean; size?: number; modified?: number }
export interface ShellIntegrationReport {
  fileTypes: string[];
  thumbnailHandlers: string[];
  preservedHandlers: string[];
}
export interface ConversionProgress {
  mediaId: string;
  progress: number;
}

export interface VideoCheckRegion { x: number; y: number; width: number; height: number }
export type VideoCheckFinding = { frame: number; time: number; seekTime: number } & (
  | { kind: "longInterval"; interval: number; typicalInterval: number }
  | { kind: "repeatedFrame"; repeats: number }
  | { kind: "partialDropout"; region: VideoCheckRegion; endTime: number }
);
export interface VideoCheckReport { framesScanned: number; findings: VideoCheckFinding[]; omitted: number }

export interface ImageExportOptions {
  width: number;
  height: number;
  format: "png" | "jpeg" | "webp" | "bmp" | "tga";
  quality: number;
}

export interface ExportRequest {
  mediaId: string;
  operationId?: string;
  kind: "png" | "gif" | "mp4";
  time: number;
  start: number | null;
  end: number | null;
  crop: { x: number; y: number; width: number; height: number } | null;
  annotations?: Annotation[];
}

export interface DesktopAPI {
  getRecentFiles(): Promise<RecentFile[]>;
  rememberRecent(id: string): Promise<RecentFile[]>;
  clearRecentFiles(): Promise<void>;
  getUiPreferences(): Promise<UiPreferences>;
  setUiPreferences(preferences: UiPreferences): Promise<UiPreferences>;
  getUiPreferencesSnapshot(): Promise<UiPreferencesSnapshot>;
  patchUiPreferences(patch: UiPreferencesPatch): Promise<UiPreferencesSnapshot>;
  recoverUiPreferences():Promise<UiPreferencesSnapshot>;
  onUiPreferences(callback: (snapshot: UiPreferencesSnapshot) => void): Promise<() => void>;
  openMedia(operationId?: string, sequenceImages?: boolean): Promise<MediaSession | null>;
  openPath(path: string, operationId?: string, useBrowserSession?: boolean): Promise<MediaSession>;
  inspectSequence(path?: string, operationId?: string, folderOnly?: boolean): Promise<SequenceInspection | null>;
  inspectSequenceFolder(operationId?: string): Promise<SequenceInspection | null>;
  openSequence(inspectionId: string, groupId: string, fps?: number, operationId?: string): Promise<MediaSession>;
  sequenceFrame(id: string, index: number): Promise<SequenceFrame>;
  setSequenceFps(id: string, fps: number): Promise<MediaInfo>;
  releaseSequence(id: string): Promise<void>;
  makeDemo(operationId?: string): Promise<MediaSession>;
  preparePlayback(id: string, operationId?: string): Promise<MediaInfo>;
  prepareReverse(id: string, operationId?: string): Promise<ReversePlayback>;
  cancelOperation(operationId: string): Promise<void>;
  releaseMedia(id: string): Promise<void>;
  retainMedia(id: string): Promise<MediaInfo>;
  prepareNextImage(id: string, name: string | null): Promise<void>;
  siblingThumbnail(id: string, name: string, operationId: string): Promise<string>;
  pickSlideImages(): Promise<string[]>;
  listSiblingVideos(id: string): Promise<SiblingVideo[]>;
  revealMedia(id:string):Promise<void>;
  setQuality(id: string, height: number, operationId?: string): Promise<MediaInfo>;
  thumbnail(id: string, time: number, operationId?: string): Promise<string>;
  waveform(id: string): Promise<WaveformData>;
  checkVideo(id: string, operationId: string): Promise<VideoCheckReport>;
  getPosition(id: string): Promise<number>;
  savePosition(id: string, time: number): Promise<void>;
  getSourceView(id: string): Promise<SourceViewSnapshot>;
  saveSourceView(key: string, view: SourceView): Promise<void>;
  getScreenshotPreferences(): Promise<ScreenshotPreferences>;
  setScreenshotPreferences(preferences: ScreenshotPreferences): Promise<ScreenshotPreferences>;
  pickScreenshotFolder(): Promise<string | null>;
  screenshotContext(request: ExportRequest, includeFrame: boolean): Promise<ScreenshotContext>;
  saveScreenshot(request: ExportRequest, name: ScreenshotName, direct: boolean): Promise<string | null>;
  copyFrame(request: ExportRequest): Promise<void>;
  dragImage(id: string): Promise<void>;
  saveImage(id: string, options: ImageExportOptions, operationId: string): Promise<string | null>;
  getAlwaysOnTop(): Promise<boolean>;
  setAlwaysOnTop(enabled: boolean): Promise<boolean>;
  takePendingFiles(): Promise<string[]>;
  registerFileTypes(): Promise<ShellIntegrationReport>;
  setImageThumbnailProvider(enabled: boolean, formats?: string): Promise<void>;
  openDefaultApps(): Promise<void>;
  stepFrame(id: string, time: number, direction: -1 | 1): Promise<number>;
  stepFrames(id:string,time:number,count:number,start:number,end:number,operationId?:string):Promise<number>;
  saveReview(id: string, review: Review): Promise<void>;
  exportReview(id: string, review: Review): Promise<boolean>;
  importReview(id: string, path?: string): Promise<Review | null>;
  exportMedia(request: ExportRequest): Promise<string | null>;
  onProgress(callback: (progress: ConversionProgress) => void): () => void;
  minimize(): void;
  toggleMaximize(): Promise<void>;
  close(): void;
}

declare global {
  interface Window {
    desktop?: DesktopAPI;
  }
}
