const pad = (value: number, width = 2): string =>
  String(value).padStart(width, "0");

function frameRate(fps: number): number {
  return Number.isFinite(fps) && fps > 0 ? fps : 30;
}

export type TimeDisplayMode = "timecode" | "frames";

/** Frame labels are a zero-based timebase, not decoded VFR frame indices. */
export function displayFrame(seconds: number, fps = 30, duration = false): number {
  const frames = positiveSeconds(seconds) * frameRate(fps);
  return duration ? Math.ceil(frames - 1e-7) : Math.floor(frames + 1e-7);
}

export function formatDisplayTime(seconds: number, mode: TimeDisplayMode, fps = 30, duration = false): string {
  return mode === "frames" ? String(displayFrame(seconds, fps, duration)) : formatTime(seconds, fps);
}

export function parseDisplayTime(input: string, mode: TimeDisplayMode, fps = 30): number | null {
  if (mode === "timecode") return parseTime(input, fps);
  if (!/^\d+$/.test(input.trim())) return null;
  const frames = Number(input.trim());
  return Number.isSafeInteger(frames) ? frames / frameRate(fps) : null;
}

function positiveSeconds(seconds: number): number {
  return Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
}

export function clamp(value: number, min: number, max: number): number {
  return Number.isNaN(value) ? min : Math.min(max, Math.max(min, value));
}

/** Non-drop timecode: frame labels advance at the rounded nominal frame rate. */
export function formatTime(seconds: number, fps = 30): string {
  const rate = frameRate(fps);
  const nominal = Math.max(1, Math.round(rate));
  const frames = Math.floor(positiveSeconds(seconds) * rate + 1e-7);
  const wholeSeconds = Math.floor(frames / nominal);
  return `${pad(Math.floor(wholeSeconds / 3600))}:${pad(Math.floor(wholeSeconds / 60) % 60)}:${pad(wholeSeconds % 60)}:${pad(frames % nominal)}`;
}

export function formatSeconds(seconds: number): string {
  const milliseconds = Math.round(positiveSeconds(seconds) * 1000);
  const wholeSeconds = Math.floor(milliseconds / 1000);
  return `${pad(Math.floor(wholeSeconds / 3600))}:${pad(Math.floor(wholeSeconds / 60) % 60)}:${pad(wholeSeconds % 60)}.${pad(milliseconds % 1000, 3)}`;
}

export function formatShortTime(seconds: number): string {
  const wholeSeconds = Math.floor(positiveSeconds(seconds));
  const minutes = Math.floor(wholeSeconds / 60);
  return wholeSeconds >= 3600
    ? `${Math.floor(wholeSeconds / 3600)}:${pad(minutes % 60)}:${pad(wholeSeconds % 60)}`
    : `${minutes}:${pad(wholeSeconds % 60)}`;
}

/** Accept seconds, elapsed-time clocks, and four-part non-drop frame timecodes. */
export function parseTime(input: string, fps = 30): number | null {
  const value = input.trim();
  if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)) {
    const seconds = Number(value);
    return Number.isFinite(seconds) ? seconds : null;
  }

  const timecode = /^(\d+):(\d{1,2}):(\d{1,2}):(\d+)$/.exec(value);
  if (timecode) {
    const [, hours, minutes, seconds, frames] = timecode.map(Number);
    const rate = frameRate(fps);
    const nominal = Math.max(1, Math.round(rate));
    if (minutes >= 60 || seconds >= 60 || frames >= nominal) return null;
    const frameCount =
      ((hours * 60 + minutes) * 60 + seconds) * nominal + frames;
    const result = frameCount / rate;
    return Number.isFinite(result) ? result : null;
  }

  const clock = /^(?:(\d+):)?(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(value);
  if (!clock) return null;
  const [, hours, minutesText, secondsText] = clock;
  const minutes = Number(minutesText);
  const seconds = Number(secondsText);
  if (seconds >= 60 || (hours !== undefined && minutes >= 60)) return null;
  const result = Number(hours ?? 0) * 3600 + minutes * 60 + seconds;
  return Number.isFinite(result) ? result : null;
}
