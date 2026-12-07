import { useCallback, useEffect, useRef, useState } from "react";
import type { SequenceInspection } from "../shared/contracts";

export interface SequenceChoice { groupId: string; fps: number }
export function useSequencePicker() {
  const [inspection, setInspection] = useState<SequenceInspection | null>(null);
  const [fpsEditable, setFpsEditable] = useState(true);
  const resolver = useRef<((choice: SequenceChoice | null) => void) | null>(null);
  const choose = useCallback((value: SequenceChoice | null) => {
    const resolve = resolver.current;
    resolver.current = null;
    setInspection(null);
    resolve?.(value);
  }, []);
  const request = useCallback((value: SequenceInspection, options?: { fpsEditable?: boolean; signal?: AbortSignal }) => {
    resolver.current?.(null);
    setFpsEditable(options?.fpsEditable !== false);
    setInspection(value);
    return new Promise<SequenceChoice | null>(resolve => {
      const finish = (choice: SequenceChoice | null) => { options?.signal?.removeEventListener("abort", abort); resolve(choice); };
      const abort = () => { if (resolver.current === finish) choose(null); };
      resolver.current = finish;
      if (options?.signal?.aborted) abort(); else options?.signal?.addEventListener("abort", abort, { once: true });
    });
  }, [choose]);
  useEffect(() => () => { resolver.current?.(null); resolver.current = null; }, []);
  return { inspection, fpsEditable, request, choose };
}
