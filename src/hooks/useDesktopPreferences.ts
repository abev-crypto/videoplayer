import { useCallback, useEffect, useRef, useState } from "react";
import { desktop } from "../infrastructure/desktop";
import {onAlwaysOnTop} from '../infrastructure/desktopPreferences';

export function useDesktopPreferences(report: (reason: unknown) => void) {
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [pending, setPending] = useState(false);
  const changing=useRef(false),current=useRef(false);
  useEffect(() => {
    let cancelled = false;
    let dispose:(()=>void)|undefined,revision=0;
    void(async()=>{const off=await onAlwaysOnTop(value=>{if(cancelled)return;revision++;current.current=value;setAlwaysOnTop(value);});if(cancelled){off();return;}dispose=off;const observed=revision,value=await desktop.getAlwaysOnTop();if(!cancelled&&observed===revision){current.current=value;setAlwaysOnTop(value);}})().catch(report);
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [report]);
  const toggleAlwaysOnTop = useCallback(async () => {
    if (changing.current) return;
    changing.current=true;setPending(true);
    try {
      const value=await desktop.setAlwaysOnTop(!current.current);current.current=value;setAlwaysOnTop(value);
    } catch (reason) {
      report(reason);
    } finally {
      changing.current=false;setPending(false);
    }
  }, [report]);
  return { alwaysOnTop, toggleAlwaysOnTop, pending };
}
