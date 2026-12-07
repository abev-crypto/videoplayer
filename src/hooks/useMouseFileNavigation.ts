import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { FolderNavigation } from "./useFolderNavigation";

/** Consume browser back/forward inside the player, even at a folder boundary. */
export function useMouseFileNavigation(ref: RefObject<HTMLElement | null>, folder: FolderNavigation, report: (reason: unknown) => void) {
  const current = useRef({ folder, report }); current.current = { folder, report };
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let pressed: number | null = null;
    const down = (event: MouseEvent) => { if (event.button !== 3 && event.button !== 4) return; event.preventDefault(); event.stopPropagation(); pressed = event.button; };
    const up = (event: MouseEvent) => {
      if (event.button !== 3 && event.button !== 4) return;
      event.preventDefault(); event.stopPropagation();
      if (pressed === event.button) void current.current.folder.openAdjacent(event.button === 3 ? -1 : 1).catch(current.current.report);
      pressed = null;
    };
    const auxiliary = (event: MouseEvent) => { if (event.button === 3 || event.button === 4) { event.preventDefault(); event.stopPropagation(); } };
    const cancel = () => { pressed = null; };
    element.addEventListener("mousedown", down, true); element.addEventListener("mouseup", up, true); element.addEventListener("auxclick", auxiliary, true);
    window.addEventListener("blur", cancel);
    return () => { element.removeEventListener("mousedown", down, true); element.removeEventListener("mouseup", up, true); element.removeEventListener("auxclick", auxiliary, true); window.removeEventListener("blur", cancel); };
  }, [ref]);
}
