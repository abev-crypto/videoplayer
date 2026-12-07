export interface SeekHistory {
  anchor: number | null;
  destination: number | null;
  changedAt: number;
}
export function emptySeekHistory(): SeekHistory {
  return { anchor: null, destination: null, changedAt: -Infinity };
}

/** Coalesce a continuous scrub into one reversible navigation operation. */
export function recordSeek(
  history: SeekHistory,
  from: number,
  to: number,
  now: number,
  coalesce = false,
): SeekHistory {
  if (![from, to, now].every(Number.isFinite) || Math.abs(from - to) < 0.00001)
    return history;
  const continuing =
    coalesce &&
    history.anchor !== null &&
    history.destination !== null &&
    now >= history.changedAt &&
    now - history.changedAt <= 450 &&
    Math.abs(from - history.destination) < 0.05;
  return {
    anchor: continuing ? history.anchor : Math.max(0, from),
    destination: Math.max(0, to),
    changedAt: now,
  };
}

/** Returning again swaps back, including elapsed playback since the previous jump. */
export function revertSeek(
  history: SeekHistory,
  current: number,
): { history: SeekHistory; time: number } | null {
  if (history.anchor === null || !Number.isFinite(current)) return null;
  return {
    time: history.anchor,
    history: {
      anchor: Math.max(0, current),
      destination: history.anchor,
      changedAt: -Infinity,
    },
  };
}
