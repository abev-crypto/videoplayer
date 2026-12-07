import { clamp } from "./time.ts";

export interface Point {
  x: number;
  y: number;
}
export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}
export interface NormalizedCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface PixelCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Intersect a finite, positive crop rectangle with the normalized source image. */
export function clampCrop(crop: NormalizedCrop): NormalizedCrop | null {
  if (
    ![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) ||
    crop.width <= 0 ||
    crop.height <= 0
  )
    return null;
  const x = clamp(crop.x, 0, 1);
  const y = clamp(crop.y, 0, 1);
  const right = clamp(crop.x + crop.width, 0, 1);
  const bottom = clamp(crop.y + crop.height, 0, 1);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

/** The viewport is the displayed image bounds, excluding letterbox/pillarbox bars. */
export function cropFromDrag(
  start: Point,
  end: Point,
  viewport: ViewportRect,
): NormalizedCrop | null {
  if (
    ![
      start.x,
      start.y,
      end.x,
      end.y,
      viewport.left,
      viewport.top,
      viewport.width,
      viewport.height,
    ].every(Number.isFinite) ||
    viewport.width <= 0 ||
    viewport.height <= 0
  )
    return null;
  return clampCrop({
    x: (Math.min(start.x, end.x) - viewport.left) / viewport.width,
    y: (Math.min(start.y, end.y) - viewport.top) / viewport.height,
    width: Math.abs(end.x - start.x) / viewport.width,
    height: Math.abs(end.y - start.y) / viewport.height,
  });
}

/** Round outward to include all selected pixels; codec alignment belongs to export. */
export function cropToPixels(
  crop: NormalizedCrop,
  sourceWidth: number,
  sourceHeight: number,
): PixelCrop | null {
  if (
    !Number.isInteger(sourceWidth) ||
    !Number.isInteger(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  )
    return null;
  const normalized = clampCrop(crop);
  if (!normalized) return null;
  const x = Math.floor(normalized.x * sourceWidth);
  const y = Math.floor(normalized.y * sourceHeight);
  const right = Math.min(
    sourceWidth,
    Math.ceil((normalized.x + normalized.width) * sourceWidth),
  );
  const bottom = Math.min(
    sourceHeight,
    Math.ceil((normalized.y + normalized.height) * sourceHeight),
  );
  return { x, y, width: right - x, height: bottom - y };
}

export function isFullFrame(crop: NormalizedCrop | null): boolean {
  if (crop === null) return true;
  const normalized = clampCrop(crop);
  return (
    normalized !== null &&
    normalized.x <= 1e-6 &&
    normalized.y <= 1e-6 &&
    normalized.width >= 1 - 1e-6 &&
    normalized.height >= 1 - 1e-6
  );
}
