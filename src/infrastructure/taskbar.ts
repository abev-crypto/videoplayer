import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { invokeDesktop } from "./desktop";

export type TaskbarAction = "previous-file" | "toggle-play" | "next-file" | "toggle-always-on-top";

export async function onTaskbarAction(action: (action: TaskbarAction) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  return listen<TaskbarAction>("taskbar-transport", event => action(event.payload));
}

export function updateTaskbarControls(enabled: boolean, playing: boolean, canPrevious = false, canNext = false,alwaysOnTop=false): Promise<void> {
  return isTauri() ? invokeDesktop("update_taskbar_controls", { enabled, playing, canPrevious, canNext,alwaysOnTop }) : Promise.resolve();
}
