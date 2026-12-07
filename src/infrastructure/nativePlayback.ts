import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { NativePlaybackAPI, NativePlaybackState, NativeSceneState } from "../shared/nativePlayback";
import { invokeDesktop } from "./desktop";

/** Only compact commands, geometry and state cross this bridge; picture pixels stay native. */
export const nativePlayback: NativePlaybackAPI = {
  capabilities: () => isTauri()
    ? invokeDesktop("native_capabilities")
    : Promise.resolve({ available: false }),
  load: request => invokeDesktop("native_load", { request }),
  control: request => invokeDesktop("native_control", { request }),
  scene: request => invokeDesktop("native_scene", { request }),
  release: (slot, requestId) => invokeDesktop("native_release", { slot, requestId }),
  subscribe: async callback => isTauri()
    ? listen<NativePlaybackState>("native-playback-state", event => callback(event.payload))
    : () => {},
  subscribeScene: async callback => isTauri()
    ? listen<NativeSceneState>("native-scene-state", event => callback(event.payload))
    : () => {},
};
