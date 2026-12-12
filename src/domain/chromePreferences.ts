import type { UiPreferences } from "../shared/contracts.ts";
import { hudBounds, hudPoint, normalizedHud } from "./hud.ts";
export const accentPalette = ["#bddeb0", "#8ebbed", "#ffc26b", "#e3a4b4", "#8ed8cc", "#c3b5ee"] as const;
export const defaultUiPreferences: UiPreferences = {
  controlsStyle: "classic", floatingPosition: { x: .5, y: 1 }, accent: accentPalette[0],
  fullscreenControlsStyle: "classic", allowMotion: false, chromeAnimation: "slide", smoothZoom: false,
  videoInfoEnabled: false, videoInfoFields: ["name", "created", "fps"],
  barsVisibility: "always", simpleBarsVisibility:"hover", fullscreenBarsVisibility: "hover", visualEffects: true, windowOpacity: 1, hudIdleOpacity: .6,
  videoCheckDimming: .25, videoCheckBorderColor: "#e3a4b4",
  openPosition: 'resume', shortVideoSeconds: 30, loopShortVideos: false,
  timeDisplay: "timecode", snapStep: "frame", hudPositions: {}, shortcutBindings:{},
  timelineAutoScroll: "page",
};
/** Old settings remain usable when optional fields were not present on disk. */
export function normalizeUiPreferences(input: Partial<UiPreferences>): UiPreferences {
  return { ...defaultUiPreferences, ...input,
    fullscreenControlsStyle: input.fullscreenControlsStyle ?? input.controlsStyle ?? "classic",
    allowMotion: input.allowMotion === true,
    timelineAutoScroll: input.timelineAutoScroll === "follow" ? "follow" : "page",
    videoInfoFields: input.videoInfoFields ?? defaultUiPreferences.videoInfoFields,
    hudPositions: input.hudPositions ?? {},shortcutBindings:input.shortcutBindings??{} };
}
export function nextAccent(previous: string, random = Math.random()): string {
  const choices = accentPalette.filter(value => value !== previous);
  return choices[Math.min(choices.length - 1, Math.max(0, Math.floor(random * choices.length)))];
}
export function floatingBounds(view: { width: number; height: number }, panel: { width: number; height: number }, top = 0, bottom = 32) {
  return hudBounds(view, panel, { top: top + 8, bottom: bottom + 8 });
}
export function floatingPoint(position: { x: number; y: number }, bounds: ReturnType<typeof floatingBounds>) {
  return hudPoint(position, bounds);
}
export function normalizedFloating(point: { x: number; y: number }, bounds: ReturnType<typeof floatingBounds>) {
  return normalizedHud(point, bounds);
}
export function droppedFiles(paths: string[], hasPrimary: boolean) {
  const files = paths.filter(Boolean);
  return { primary: hasPrimary ? null : files[0] ?? null, comparison: files.length > (hasPrimary ? 0 : 1) ? files.at(-1)! : null };
}
