import { useCallback, useEffect, useRef, useState } from "react";

/** Serialize short save/commit work; probing and decoding never occupy this queue. */
export function useTabOperations() {
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const mounted = useRef(true);
  const [pending, setPending] = useState(0);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const operate = useCallback(<T,>(action: () => Promise<T>) => {
    setPending(value => value + 1);
    const next = queue.current.catch(() => {}).then(async () => {
      if (mounted.current) return action();
    });
    const settled = next.finally(() => { if (mounted.current) setPending(value => value - 1); });
    queue.current = settled;
    return settled;
  }, []);
  return { operate, busy: pending > 0 };
}
