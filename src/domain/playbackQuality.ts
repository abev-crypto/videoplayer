/** Preview heights are relative to the original source, never an upscale. */
export function playbackQuality(sourceHeight: number, currentHeight = 0) {
  const height = Number.isFinite(sourceHeight) ? Math.max(0, Math.floor(sourceHeight)) : 0;
  const value = currentHeight > 0 && currentHeight < height ? currentHeight : 0;
  const options = [{ height: 0, label: 'Full', disabled: false }];
  for (const divisor of [2, 4]) {
    const target = Math.max(1, Math.floor(height / divisor));
    if (target >= height || options.some(option => option.height === target)) continue;
    options.push({ height: target, label: `1/${divisor}`, disabled: target > 4320 });
  }
  // Retain an older absolute-height selection until the user changes it.
  if (value && !options.some(option => option.height === value)) {
    options.push({ height: value, label: `${Math.round(value / height * 100)}%`, disabled: value > 4320 });
    options.sort((a, b) => (b.height || Infinity) - (a.height || Infinity));
  }
  return { value, options };
}
