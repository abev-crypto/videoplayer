export type NativeSlot = "primary" | "secondary" | "tertiary" | "quaternary";
export interface NativeCapabilities { available: boolean; error?: string | null }
export interface NativeRect { x: number; y: number; width: number; height: number }
export interface NativeLoad {
  slot: NativeSlot;
  mediaId: string;
  requestId: number;
  time: number;
  paused: boolean;
  muted: boolean;
  reverse?: boolean;
  operationId?: string;
}
export interface NativePlaybackState {
  buffered?:import('./buffered').BufferedInfo|null;
  slot: NativeSlot;
  mediaId: string;
  requestId: number;
  time: number;
  duration: number;
  fps: number;
  playing: boolean;
  settling?: boolean;
  buffering: boolean;
  ended: boolean;
  ready: boolean;
  error?: string | null;
  revision: number;
  ackId?: number | null;
}
export interface NativeControl {
  slot: NativeSlot;
  requestId: number;
  commandId: number;
  action: "pause" | "seek" | "step" | "speed" | "volume" | "mute" | "loop" | "direction" | "range";
  value?: number;
  enabled?: boolean;
  start?: number;
  end?: number;
}
export interface NativePicturePlane {
  slot: NativeSlot;
  requestId: number;
  imageRect: NativeRect;
  clipRect: NativeRect;
  image?: { mediaId: string; index: number };
  maxHeight?: number;
}
export interface NativePictureScene {
  sceneId: number;
  viewport: NativeRect;
  scale: number;
  planes: NativePicturePlane[];
  mode: "single" | "split" | "overlay" | "wipe" | "difference";
  opacity: number;
  wipe: number;
  flipX?: boolean;
  monochrome?: boolean;
  letterbox?: boolean;
  solo?: NativeSlot | null;
  glass?: { regions: NativeRect[]; radius: number };
}
export interface NativeSceneState { sceneId: number; ready: boolean; error?: string | null }
export interface NativePlaybackAPI {
  capabilities(): Promise<NativeCapabilities>;
  load(request: NativeLoad): Promise<void>;
  control(request: NativeControl): Promise<void>;
  scene(request: NativePictureScene): Promise<void>;
  release(slot: NativeSlot, requestId: number): Promise<void>;
  subscribe(callback: (state: NativePlaybackState) => void): Promise<() => void>;
  subscribeScene(callback: (state: NativeSceneState) => void): Promise<() => void>;
}
