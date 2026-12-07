import { useCallback } from "react";
import type { MouseEvent } from "react";

/** Suppress WebView chrome menus after each target has handled its own actions. */
export function useChromeContextMenu() {
  return useCallback((event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    const editor = target?.closest("input,textarea,[contenteditable]");
    if (editor instanceof HTMLTextAreaElement ||
      editor instanceof HTMLInputElement && ["text", "search", "email", "url", "tel", "password", "number"].includes(editor.type) ||
      editor instanceof HTMLElement && editor.isContentEditable) return;
    event.preventDefault();
  }, []);
}
