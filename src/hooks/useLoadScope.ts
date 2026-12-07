import { useEffect, useRef, useState } from "react";
import { desktop } from "../infrastructure/desktop";
import { LoadScope } from "./loadOperation";

export function useLoadScope(target: "primary" | "comparison" | "export") {
  const [, refresh] = useState(0);
  const scope = useRef<LoadScope | null>(null);
  const lifetime = useRef(0);
  if (!scope.current) scope.current = new LoadScope(target, id => desktop.cancelOperation(id), () => refresh(value => value + 1));
  useEffect(() => {
    const generation = ++lifetime.current;
    return () => { queueMicrotask(() => { if (lifetime.current === generation) scope.current?.cancel(); }); };
  }, []);
  return scope.current;
}
