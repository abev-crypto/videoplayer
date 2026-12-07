import { useCallback, useEffect, useRef, useState } from "react";
import type { ScreenshotPreferences } from "../shared/contracts";
import { desktop } from "../infrastructure/desktop";
import { defaultScreenshotPreferences } from "../domain/screenshotNaming";

/** One Settings editor queues durable writes; exports read the native value at capture time. */
export function useScreenshotPreferences(report: (reason: unknown) => void) {
  const [value, setValue] = useState(defaultScreenshotPreferences), [loaded, setLoaded] = useState(false);
  const current = useRef(value), revision = useRef(0), saved = useRef(0), ready = useRef(Promise.resolve()), writes = useRef(Promise.resolve());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    ready.current = desktop.getScreenshotPreferences().then(value => { current.current = value; if (mounted.current) { setValue(value); setLoaded(true); } });
    void ready.current.catch(report);
    return () => { mounted.current = false; };
  }, [report]);
  const drain = useCallback(async () => {
    await ready.current;
    while (saved.current < revision.current) {
      const version = revision.current, value = current.current;
      const persisted = await desktop.setScreenshotPreferences(value); saved.current = version;
      if (version === revision.current) { current.current = persisted; if (mounted.current) setValue(persisted); }
    }
  }, []);
  const update = useCallback((patch: Partial<ScreenshotPreferences>) => {
    current.current = { ...current.current, ...patch }; revision.current++; setValue(current.current);
    writes.current = writes.current.catch(() => {}).then(drain); void writes.current.catch(report);
  }, [drain, report]);
  const flush = useCallback(async () => { await writes.current.catch(() => {}); if (saved.current < revision.current) await drain(); }, [drain]);
  return { value, loaded, update, flush };
}
