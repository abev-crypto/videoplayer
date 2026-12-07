import type { TimelineRange } from "./timeline.ts";

type LoopMode = "all" | "range";
interface Selection { range: TimelineRange; mode: LoopMode }
interface Entry { saved: Selection; expected: TimelineRange }
const same = (a: TimelineRange, b: TimelineRange) => Math.abs(a.start-b.start)<1e-7 && Math.abs(a.end-b.end)<1e-7;
/** Per-source transient state; canonical IO remains solely in the review. */
export class IORestoreHistory {
  private entries = new Map<string, Entry>();
  observe(key: string, range: TimelineRange) {
    const entry = this.entries.get(key); if (entry && !same(entry.expected,range)) this.entries.delete(key);
  }
  invalidate(key: string) { this.entries.delete(key); }
  canRestore(key: string, current: TimelineRange, duration: number): boolean {
    const entry = this.entries.get(key);
    return Boolean(entry && same(current, entry.expected) && same(current, { start: 0, end: duration }));
  }
  toggle(key: string, current: TimelineRange, duration: number, mode: LoopMode = "all"): Selection {
    const whole = { start: 0, end: duration }, entry = this.entries.get(key);
    if (entry && same(current,entry.expected) && same(current,whole)) { this.entries.delete(key); return { range:{...entry.saved.range},mode:entry.saved.mode }; }
    this.entries.delete(key);
    if (!same(current,whole) && current.start>=0 && current.end>current.start && current.end<=duration) {
      this.entries.set(key,{ saved:{range:{...current},mode}, expected:whole });
      if (this.entries.size>64) this.entries.delete(this.entries.keys().next().value!);
    }
    return {range:whole,mode:"all"};
  }
}
