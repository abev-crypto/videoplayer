export interface WheelGesture {
  direction: -1 | 0 | 1;
  remainder: number;
  lastEvent: number;
}
export function emptyWheelGesture(): WheelGesture {
  return { direction: 0, remainder: 0, lastEvent: -Infinity };
}

/** Mouse notches are never throttled away; high-resolution input retains its remainder. */
export function consumeWheel(
  gesture: WheelGesture,
  deltaY: number,
  deltaMode: number,
  now: number,
  threshold = 12,
) {
  if (!Number.isFinite(deltaY) || deltaY === 0 || !Number.isFinite(now))
    return { gesture, direction: 0 as const, steps: 0 };
  const direction = deltaY < 0 ? (1 as const) : (-1 as const);
  const pixels =
    Math.abs(deltaY) * (deltaMode === 1 ? 16 : deltaMode === 2 ? 120 : 1);
  const limit = Math.max(1, threshold);
  const fresh =
    direction !== gesture.direction ||
    now - gesture.lastEvent > 180 ||
    now < gesture.lastEvent;
  if (deltaMode !== 0 || pixels >= 60) {
    const steps = Math.min(8, Math.max(1, Math.round(pixels / 120)));
    return {
      gesture: { direction, remainder: 0, lastEvent: now },
      direction,
      steps,
    };
  }
  if (fresh)
    return {
      gesture: { direction, remainder: 0, lastEvent: now },
      direction,
      steps: 1,
    };
  const accumulated = gesture.remainder + pixels;
  const steps = Math.min(8, Math.floor(accumulated / limit));
  return {
    gesture: {
      direction,
      remainder: accumulated - steps * limit,
      lastEvent: now,
    },
    direction,
    steps,
  };
}
