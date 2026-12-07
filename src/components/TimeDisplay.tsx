import {TextField} from './Controls';
import { createContext, forwardRef, useContext, useMemo } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { formatDisplayTime, parseDisplayTime } from "../domain/time";
import type { TimeDisplayMode } from "../domain/time";

interface DisplayOptions { duration?: boolean }
interface TimeDisplay {
  mode: TimeDisplayMode;
  unit: "frames" | "timecode";
  title: string;
  format(seconds: number, options?: DisplayOptions): string;
  formatDuration(seconds: number): string;
  parse(input: string): number | null;
}
function makeDisplay(mode: TimeDisplayMode, fps: number, frameCount?: number): TimeDisplay {
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const format = (seconds: number, options?: DisplayOptions) => formatDisplayTime(seconds, mode, rate, options?.duration);
  return {
    mode, unit: mode,
    title: mode === "frames" ? frameCount === undefined
      ? `Zero-based frames at ${rate} FPS (timebase; VFR frame indices may differ)`
      : `Zero-based image-sequence frames at ${rate} FPS` : `Non-drop-frame timecode at ${rate} FPS`,
    format, formatDuration: seconds => format(seconds, { duration: true }),
    parse: input => parseDisplayTime(input, mode, rate),
  };
}
const DisplayContext = createContext<TimeDisplay>(makeDisplay("timecode", 30));
export function TimeDisplayProvider({ mode, fps, frameCount, children }: {
  mode: TimeDisplayMode; fps: number; frameCount?: number; children: ReactNode;
}) {
  const value = useMemo(() => makeDisplay(mode, fps, frameCount), [mode, fps, frameCount]);
  return <DisplayContext.Provider value={value}>{children}</DisplayContext.Provider>;
}
export const useTimeDisplay = () => useContext(DisplayContext);
export function TimeValue({ seconds, duration = false, className }: { seconds: number; duration?: boolean; className?: string }) {
  const display = useTimeDisplay();
  return <span className={className}>{display.format(seconds, { duration })}{display.mode === "frames" ? " f" : ""}</span>;
}
/** Controlled draft input; the owning action applies the parsed canonical seconds. */
export const TimeInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TimeInput(props, ref) {
  const display = useTimeDisplay();
  return <TextField variant="numeric" {...props} ref={ref} inputMode={display.mode === "frames" ? "numeric" : "decimal"} />;
});

