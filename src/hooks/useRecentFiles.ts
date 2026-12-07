import { useCallback, useEffect, useRef, useState } from "react";
import { desktop } from "../infrastructure/desktop";
import type { MediaInfo, RecentFile } from "../shared/contracts";

/** Only successfully presented sources enter durable path history. */
export function useRecentFiles(media: MediaInfo | null, ready: boolean, report: (reason: unknown) => void) {
  const [items, setItems] = useState<RecentFile[]>([]);
  const revision = useRef(0), pending = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef(report); latest.current = report;
  const recordedId = useRef<string | null>(null);
  const refresh = useCallback(async () => { const version = revision.current; const files = await desktop.getRecentFiles(); if (version === revision.current) setItems(files); }, []);
  useEffect(() => { void refresh().catch(reason => latest.current(reason)); }, [refresh]);
  useEffect(() => {
    if (!media || !ready || recordedId.current === media.id) return;
    recordedId.current = media.id;
    const version = ++revision.current;
    const work = desktop.rememberRecent(media.id).then(files => { if (version === revision.current) setItems(files); });
    pending.current = Promise.allSettled([pending.current, work]);
    void work.catch(reason => latest.current(reason));
  }, [media?.id, ready]);
  const clear = useCallback(async () => {
    const version = ++revision.current;
    await pending.current; await desktop.clearRecentFiles();
    if (version === revision.current) setItems([]);
  }, []);
  return { items, clear, refresh };
}
