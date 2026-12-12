import { useEffect, useRef } from "react";
import { desktop } from "../infrastructure/desktop";
import type { MediaInfo } from "../shared/contracts";

/** Release a selected source only after every document/comparison reference is gone. */
export function useSequenceSessions(sources: Array<MediaInfo | null | undefined>, report: (reason: unknown) => void, onRelease?: (id: string) => void) {
  const ids = [...new Set(sources.filter(Boolean).map(source => source!.id))].sort();
  const currentKey = ids.join("|");
  const previous = useRef<string[]>([]);
  useEffect(() => {
    const active = new Set(currentKey ? currentKey.split("|") : []);
    const removed = previous.current.filter(id => !active.has(id));
    previous.current = [...active];
    removed.forEach(id => { onRelease?.(id); void desktop.releaseMedia(id).catch(report); });
  }, [currentKey, report, onRelease]);
}
