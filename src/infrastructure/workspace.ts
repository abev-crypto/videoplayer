import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import type { ExportRequest } from "../shared/contracts";
import type { Edge, Panel } from "../domain/workspaceDock";
import { invokeDesktop } from "./desktop";

export type WorkspaceView = Panel;
export type Point = { x: number; y: number };
export type WorkspaceUpdate = { path: string; point: Point | null };
export interface ExplorerEntry { path: string; name: string; folder: string; image: boolean }
export interface Listing {
  root: string | null; recursive: boolean; entries: ExplorerEntry[]; limited: boolean; skipped: number;
}
export type DockEvent = { view: Panel; action: "open" | "dock" | "move" | "drop" | "cancel"; edge?: Edge; point?: Point };
export const sendDockEvent = (event: DockEvent) => emit("workspace-layout", event);
export const openWorkspace = (view: Panel) => sendDockEvent({ view, action: "open" });
export const setDetached = (view: Panel, detached: boolean) =>
  invokeDesktop<void>("open_workspace", { view, dock: !detached });
export const captureReference = (request: ExportRequest, point?: Point) => {
  const hit = point && document.elementFromPoint(point.x / devicePixelRatio, point.y / devicePixelRatio);
  const dockTarget = hit?.closest<HTMLElement>("[data-docked-view]")?.dataset.dockedView;
  return invokeDesktop<string>("workspace_capture", { request, point, dockTarget, operationId: request.operationId });
};
export const scanExplorer = (pick = false, recursive?: boolean) =>
  invokeDesktop<Listing>("explorer_scan", { pick, recursive });
export const previewFile = (path: string) => emit("workspace-preview", path);
export const pinImage = (path: string) => invokeDesktop<void>("canvas_import", { path });
export const canvasFiles = () => invokeDesktop<string[]>("canvas_files");
export const assetUrl = (path: string) => convertFileSrc(path);

export function observeWorkspace<T>(event: string, onUpdate: (value: T) => void, report: (reason: unknown) => void) {
  if (!isTauri()) return;
  let stopped = false;
  const dispose = listen<T>(event, e => { if (!stopped) onUpdate(e.payload); });
  void dispose.catch(report);
  return () => { stopped = true; void dispose.then(fn => fn()).catch(report); };
}

// Keep hidden tiles out of the native decoder queue and avoid spawning one FFmpeg per tile at once.
let running = 0;
const pending: (() => void)[] = [];
export function thumbnail(path: string, signal: AbortSignal, ready: (url: string) => void, failed: () => void) {
  const start = () => {
    if (signal.aborted) return;
    running++;
    void invokeDesktop<string>("explorer_thumbnail", { path })
      .then(url => { if (!signal.aborted) ready(assetUrl(url)); })
      .catch(() => { if (!signal.aborted) failed(); })
      .finally(() => { running--; while (running < 3 && pending.length) pending.shift()!(); });
  };
  if (running < 3) start();
  else pending.push(start);
}
