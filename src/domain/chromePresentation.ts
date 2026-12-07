export type BarsVisibility = "always" | "hover";
export type BarsOverride = "shown" | "hidden" | null;
export type ControlsStyle = "classic" | "floating";
/** Fullscreen selects an independent saved style, never a size heuristic. */
export function windowControlsStyle(fullscreen:boolean, windowStyle:ControlsStyle="classic", fullscreenStyle:ControlsStyle=windowStyle):ControlsStyle {
  return fullscreen?fullscreenStyle:windowStyle;
}
/** Style remains independent; fullscreen has its own explicitly saved visibility. */
export function windowBarsVisibility(fullscreen:boolean,windowVisibility:BarsVisibility="always",fullscreenVisibility:BarsVisibility="hover"):BarsVisibility {
  return fullscreen?fullscreenVisibility:windowVisibility;
}
export function chromePresentation(style: "classic" | "floating", visibility: BarsVisibility, override: BarsOverride) {
  return { overlay: style === "floating" || visibility === "hover" || override === "hidden",
    automatic: visibility === "hover" && override === null,
    forcedVisible: override === "shown" || (visibility === "always" && override !== "hidden"), forcedHidden: override === "hidden" };
}
