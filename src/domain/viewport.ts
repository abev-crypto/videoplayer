import type { Point } from "./geometry.ts";
import { clamp } from "./time.ts";

export interface Size {
  width: number;
  height: number;
}

export interface ViewportGeometry {
  viewport: Size;
  fit: Size;
  zoom: number;
}

/** Normalized image point intended to remain under the viewport center. */
export function imageFocus(pan: Point, geometry: ViewportGeometry, flipX = false): Point {
  const width = geometry.fit.width * geometry.zoom;
  const height = geometry.fit.height * geometry.zoom;
  return {
    x: width > 0 ? clamp(0.5 - (flipX ? -pan.x : pan.x) / width, 0, 1) : 0.5,
    y: height > 0 ? clamp(0.5 - pan.y / height, 0, 1) : 0.5,
  };
}

/** Each viewer clamps its own visible pan without changing the shared intent. */
export function panForFocus(focus: Point, geometry: ViewportGeometry, flipX = false): Point {
  return clampPan({
    x: (0.5 - (flipX ? 1 - focus.x : focus.x)) * geometry.fit.width * geometry.zoom,
    y: (0.5 - focus.y) * geometry.fit.height * geometry.zoom,
  }, geometry);
}

export function sourcePoint(point: Point, flipX = false): Point { return { x: flipX ? 1 - point.x : point.x, y: point.y }; }

export function fitMedia(viewport: Size, ratio: number): Size {
  if (
    ![viewport.width, viewport.height, ratio].every(Number.isFinite) ||
    viewport.width <= 0 || viewport.height <= 0 || ratio <= 0
  ) return { width: 0, height: 0 };
  const height = Math.min(viewport.height, viewport.width / ratio);
  return { width: height * ratio, height };
}

export function clampPan(pan: Point, geometry: ViewportGeometry): Point {
  const maxX = Math.max(0, (geometry.fit.width * geometry.zoom - geometry.viewport.width) / 2);
  const maxY = Math.max(0, (geometry.fit.height * geometry.zoom - geometry.viewport.height) / 2);
  return {
    x: maxX === 0 ? 0 : clamp(Number.isFinite(pan.x) ? pan.x : 0, -maxX, maxX),
    y: maxY === 0 ? 0 : clamp(Number.isFinite(pan.y) ? pan.y : 0, -maxY, maxY),
  };
}

/** Anchor coordinates are CSS pixels relative to the viewport center. */
export function reframePan(
  pan: Point,
  before: ViewportGeometry,
  after: ViewportGeometry,
  anchor: Point = { x: 0, y: 0 },
): Point {
  const oldWidth = before.fit.width * before.zoom;
  const oldHeight = before.fit.height * before.zoom;
  if (oldWidth <= 0 || oldHeight <= 0) return clampPan(pan, after);
  return clampPan({
    x: anchor.x - (anchor.x - pan.x) * after.fit.width * after.zoom / oldWidth,
    y: anchor.y - (anchor.y - pan.y) * after.fit.height * after.zoom / oldHeight,
  }, after);
}
