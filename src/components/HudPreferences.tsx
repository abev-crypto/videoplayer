import { createContext, useCallback, useContext, useState } from "react";
import type { ReactNode } from "react";
import type { HudPosition } from "../hooks/useHudDrag";

interface Preferences {
  positions: Record<string, HudPosition>;
  idleOpacity?: number;
  onPositionChange(id: string, position: HudPosition): void;
}
export function useHudIdleOpacity(): number { return useContext(Context)?.idleOpacity ?? 0.6; }
const Context = createContext<Preferences | null>(null);

export function HudPreferencesProvider({ children, ...value }: Preferences & { children: ReactNode }) {
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** App-owned preferences, with an isolated fallback for standalone panels. */
export function useHudPreference(id: string, initial: HudPosition): [HudPosition, (position: HudPosition) => void] {
  const preferences = useContext(Context);
  const [local, setLocal] = useState(initial);
  const update = useCallback((position: HudPosition) => {
    if (preferences) preferences.onPositionChange(id, position);
    else setLocal(position);
  }, [preferences, id]);
  return [preferences?.positions[id] ?? local, update];
}
