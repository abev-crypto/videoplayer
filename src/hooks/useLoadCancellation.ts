import { useEffect, useRef } from "react";
import type { LoadOperation } from "./loadOperation";
import type { FileOpenTarget } from "./useFileOpenQueue";
import { useScopedInteraction } from "./useDragTransaction";

interface Target { pendingLoad: LoadOperation | null; getPendingLoad?(): LoadOperation | null; cancelLoad(): boolean }
interface ExportTarget { getPendingExport(): LoadOperation | null; cancelExport(): boolean }
/** Active file work has Escape priority over chrome menus, fullscreen and viewport resets. */
export function useLoadCancellation(primary: Target, comparison: Target, clearQueue: (target: FileOpenTarget) => void, exporting?: ExportTarget) {
  const { getIsDragging } = useScopedInteraction();
  const latest = useRef({ primary, comparison, clearQueue, exporting }); latest.current = { primary, comparison, clearQueue, exporting };
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || getIsDragging() || (event.target instanceof Element && event.target.closest("[data-numeric-editor]"))) return;
      const { primary: a, comparison: b, clearQueue: clear, exporting: output } = latest.current;
      const pendingA = a.getPendingLoad ? a.getPendingLoad() : a.pendingLoad, pendingB = b.getPendingLoad ? b.getPendingLoad() : b.pendingLoad;
      const pendingExport = output?.getPendingExport();
      if (pendingExport && pendingExport.startedAt >= Math.max(pendingA?.startedAt ?? 0, pendingB?.startedAt ?? 0)) {
        output!.cancelExport(); event.preventDefault(); event.stopPropagation(); return;
      }
      const insideB = event.target instanceof Element && Boolean(event.target.closest(".comparison"));
      const target = insideB && pendingB ? "comparison"
        : pendingA && pendingB ? (pendingA.startedAt >= pendingB.startedAt ? "primary" : "comparison")
        : pendingA ? "primary" : pendingB ? "comparison" : null;
      if (!target) return;
      clear(target); (target === "primary" ? a : b).cancelLoad();
      event.preventDefault(); event.stopPropagation();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [getIsDragging]);
}
