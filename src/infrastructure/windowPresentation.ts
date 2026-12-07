import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";

export interface WindowPresentation { maximized: boolean; fullscreen: boolean }

/** Coalesced native observation; UI style never follows a resize heuristic. */
export async function observeWindowPresentation(callback: (state: WindowPresentation) => void, onError: (reason: unknown) => void = () => {}): Promise<() => void> {
  if (!isTauri()) {
    const changed = () => callback({ maximized: false, fullscreen: Boolean(document.fullscreenElement) });
    changed(); document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }
  const windowHandle = getCurrentWindow();
  let closed = false, revision = 0, previous = "", frame: number | null = null, settled: number | null = null;
  const refresh = async () => {
    const request = ++revision;
    try {
      const [maximized, fullscreen] = await Promise.all([windowHandle.isMaximized(), windowHandle.isFullscreen()]);
      const key = `${maximized}:${fullscreen}`;
      if (!closed && request === revision && key !== previous) {
        previous = key; callback({ maximized: Boolean(maximized), fullscreen: Boolean(fullscreen) });
      }
    } catch (reason) { if (!closed && request === revision) onError(reason); }
  };
  const unlisten = await windowHandle.onResized(() => {
    revision++;
    if (frame === null) frame = requestAnimationFrame(() => { frame = null; void refresh(); });
    if (settled !== null) clearTimeout(settled);
    settled = window.setTimeout(() => { settled = null; void refresh(); }, 50);
  });
  const unlistenPresentation = await listen<WindowPresentation>("player-window-presentation", event => {
    if (closed) return;
    revision++;
    const state=event.payload,key=`${state.maximized}:${state.fullscreen}`;
    if(key!==previous){previous=key;callback(state);}
  });
  void refresh();
  return () => { closed = true; revision++; if (frame !== null) cancelAnimationFrame(frame); if (settled !== null) clearTimeout(settled); unlisten(); unlistenPresentation(); };
}

export function observeWindowMaximized(callback: (maximized: boolean) => void, onError?: (reason: unknown) => void) {
  return observeWindowPresentation(value => callback(value.maximized), onError);
}

export async function toggleWindowFullscreen() {
  if (isTauri()) {
    await invoke<WindowPresentation>("player_window_action",{action:"toggleFullscreen"});
  } else if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
}

export async function exitWindowFullscreen() {
  if (isTauri()) await invoke<WindowPresentation>("player_window_action",{action:"exitFullscreen"});
  else if (document.fullscreenElement) await document.exitFullscreen();
}

export async function togglePlayerMaximized() {
  if(isTauri())await invoke<WindowPresentation>("player_window_action",{action:"toggleMaximize"});
  else if(document.fullscreenElement)await document.exitFullscreen();
}

export async function restorePlayerWindow() {
  if(isTauri())await invoke<WindowPresentation>("player_window_action",{action:"restore"});
  else if(document.fullscreenElement)await document.exitFullscreen();
}

export async function dragPlayerWindow() {
  if (isTauri() && !await getCurrentWindow().isFullscreen()) await invoke<boolean>("drag_player_window");
}
