export interface HudPosition { x: number; y: number }
export interface HudSize { width: number; height: number }
export interface HudInsets { top: number; right: number; bottom: number; left: number }
export interface HudBounds { left: number; top: number; width: number; height: number }

const unit = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : .5;

/** Placement stores a fraction of the available travel, independent of window size. */
export function hudBounds(view: HudSize, panel: HudSize, insets: Partial<HudInsets> = {}): HudBounds {
  const padding = { top: 8, right: 8, bottom: 8, left: 8, ...insets };
  return {
    left: padding.left,
    top: padding.top,
    width: Math.max(0, view.width - panel.width - padding.left - padding.right),
    height: Math.max(0, view.height - panel.height - padding.top - padding.bottom),
  };
}

export function hudPoint(position: HudPosition, bounds: HudBounds): HudPosition {
  return { x: bounds.left + unit(position.x) * bounds.width, y: bounds.top + unit(position.y) * bounds.height };
}

export function normalizedHud(point: HudPosition, bounds: HudBounds): HudPosition {
  return {
    x: bounds.width ? unit((point.x - bounds.left) / bounds.width) : .5,
    y: bounds.height ? unit((point.y - bounds.top) / bounds.height) : 1,
  };
}
