import type { ScreenshotContext, ScreenshotName, ScreenshotPreferences, ScreenshotToken } from "../shared/contracts.ts";

export const screenshotTokens: ReadonlyArray<{ id: ScreenshotToken; label: string }> = [
  { id: "source", label: "Source filename" }, { id: "sequence", label: "Sequence name" },
  { id: "capturedDate", label: "Save date" }, { id: "capturedTime", label: "Save time" },
  { id: "sourceTime", label: "Video time" }, { id: "sourceFrame", label: "Source frame" }, { id: "counter", label: "Counter" },
];
export const defaultScreenshotPreferences: ScreenshotPreferences = { folder: null, tokens: ["source", "sourceTime"], separator: "_", counterDigits: 3 };
const pad = (value: number, count = 2) => String(value).padStart(count, "0");

/** Keep Unicode names while removing Windows path syntax, device names and template syntax. */
export function safeScreenshotPart(value: string): string {
  const cleaned = value.replace(/[<>:"/\\|?*\u0000-\u001f{}]/g, "_").replace(/[. ]+$/g, "").trim().slice(0, 64);
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned) ? `_${cleaned}` : cleaned;
}
const stem = (value: string) => safeScreenshotPart(value.replace(/\.[^.]+$/, ""));

export function screenshotName(preferences: ScreenshotPreferences, context: ScreenshotContext, date = new Date()): ScreenshotName {
  const milliseconds = Math.floor(Math.max(0, context.time) * 1000 + 1e-6), seconds = Math.floor(milliseconds / 1000);
  const values: Record<ScreenshotToken, string> = {
    source: stem(context.source), sequence: context.sequence ? stem(context.sequence) : "",
    capturedDate: `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`,
    capturedTime: `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}${pad(date.getMilliseconds(), 3)}`,
    sourceTime: `${pad(Math.floor(seconds / 3600))}-${pad(Math.floor(seconds / 60) % 60)}-${pad(seconds % 60)}.${pad(milliseconds % 1000, 3)}`,
    sourceFrame: `f${Math.max(0, Math.floor(context.frame))}`, counter: "{counter}",
  };
  const parts = [...new Set(preferences.tokens)].map(token => values[token]).filter(Boolean);
  const limit = Math.floor(180 / Math.max(1, parts.length)) - preferences.separator.length;
  return { template: `${parts.map(part => part.slice(0, limit)).join(preferences.separator) || "frame"}.png`, counterDigits: preferences.counterDigits };
}
export function screenshotPreview(name: ScreenshotName, counter = 1): string {
  return name.template.replace("{counter}", pad(counter, name.counterDigits));
}
