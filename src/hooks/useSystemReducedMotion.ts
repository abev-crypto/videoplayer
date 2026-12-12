import { useSyncExternalStore } from "react";

const query = typeof window === "undefined" ? undefined : window.matchMedia("(prefers-reduced-motion: reduce)");

function subscribe(onChange: () => void) {
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

function getSnapshot() {
  return query?.matches ?? false;
}

export function useSystemReducedMotion() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
