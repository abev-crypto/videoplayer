import { clamp } from "./time.ts";
import type { Point } from "./geometry.ts";

export type ComparisonMode = "off" | "split" | "vertical" | "overlay" | "wipe" | "difference" | "pip";
export type ComparisonLayoutKind = "side" | "stack" | "pip";
export type ComparisonComposition = "overlay" | "wipe" | "difference";
export type ComparisonDock = "left" | "right" | "top" | "bottom" | "pip";
export interface LayoutRect { x: number; y: number; width: number; height: number }
export const defaultPip: LayoutRect = { x: .66, y: .64, width: .32, height: .32 };
const full: LayoutRect = { x: 0, y: 0, width: 1, height: 1 };
export function clampPip(rect: LayoutRect): LayoutRect {
  const width = clamp(rect.width, .18, .6), height = clamp(rect.height, .18, .6);
  return { x: clamp(rect.x, 0, 1 - width), y: clamp(rect.y, 0, 1 - height), width, height };
}
/** Resize around the same top-left corner; the source picture still fits inside. */
export function resizePip(rect:LayoutRect,delta:Point):LayoutRect {
  const original=clampPip(rect);
  return {...original,width:clamp(original.width+delta.x,.18,Math.min(.6,1-original.x)),height:clamp(original.height+delta.y,.18,Math.min(.6,1-original.y))};
}
export function comparisonLayout(mode: ComparisonMode, dock: ComparisonDock, pip: LayoutRect = defaultPip, peek = false) {
  if (peek || !["split", "vertical", "pip"].includes(mode)) return { primary: full, secondary: full };
  if (mode === "pip") return { primary: full, secondary: clampPip(pip) };
  if (mode === "vertical") return dock === "top"
    ? { primary: { x: 0, y: .5, width: 1, height: .5 }, secondary: { x: 0, y: 0, width: 1, height: .5 } }
    : { primary: { x: 0, y: 0, width: 1, height: .5 }, secondary: { x: 0, y: .5, width: 1, height: .5 } };
  return dock === "left"
    ? { primary: { x: .5, y: 0, width: .5, height: 1 }, secondary: { x: 0, y: 0, width: .5, height: 1 } }
    : { primary: { x: 0, y: 0, width: .5, height: 1 }, secondary: { x: .5, y: 0, width: .5, height: 1 } };
}
export function dockAt(point: Point): ComparisonDock {
  if (point.x < .18) return "left";
  if (point.x > .82) return "right";
  if (point.y < .18) return "top";
  if (point.y > .82) return "bottom";
  return "pip";
}
export function dockMode(dock: ComparisonDock): ComparisonMode {
  return dock === "pip" ? "pip" : dock === "top" || dock === "bottom" ? "vertical" : "split";
}

export function layoutKind(dock: ComparisonDock): ComparisonLayoutKind {
  return dock === "pip" ? "pip" : dock === "top" || dock === "bottom" ? "stack" : "side";
}

/** The legacy mode is a derived rendering adapter, never a second layout owner. */
export function renderedComparisonMode(present: boolean, dock: ComparisonDock, composition: { enabled: boolean; method: ComparisonComposition }): ComparisonMode {
  return !present ? "off" : composition.enabled ? composition.method : dockMode(dock);
}
