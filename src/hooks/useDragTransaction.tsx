import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { PointerEvent, ReactNode } from "react";

interface Interaction {
  registerDrag(cancel: () => void): () => void;
  cancelDrag(): boolean;
  getIsDragging(): boolean;
  isDragging: boolean;
}
const Context = createContext<Interaction | null>(null);
function useInteractionOwner(): Interaction {
  const active = useRef<{ cancel(): void } | null>(null);
  const [isDragging, setDragging] = useState(false);
  const cancelDrag = useCallback(() => {
    const gesture = active.current; if (!gesture) return false;
    active.current = null; setDragging(false); gesture.cancel(); return true;
  }, []);
  const registerDrag = useCallback((cancel: () => void) => {
    cancelDrag(); const gesture = { cancel }; active.current = gesture; setDragging(true);
    return () => { if (active.current === gesture) { active.current = null; setDragging(false); } };
  }, [cancelDrag]);
  return { registerDrag, cancelDrag, getIsDragging: useCallback(() => active.current !== null, []), isDragging };
}
function useInteractionEvents(owner: Interaction, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || !owner.cancelDrag()) return;
      event.preventDefault(); event.stopImmediatePropagation();
    };
    const blur = () => { owner.cancelDrag(); };
    window.addEventListener("keydown", key, true); window.addEventListener("blur", blur);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("blur", blur); };
  }, [enabled, owner.cancelDrag]);
}
export function ScopedInteractionProvider({ children }: { children: ReactNode }) {
  const owner = useInteractionOwner(); useInteractionEvents(owner);
  return <Context.Provider value={owner}>{children}</Context.Provider>;
}
/** Components without an app provider still get an isolated, correctly cleaned-up gesture. */
export function useScopedInteraction(): Interaction {
  const shared = useContext(Context), local = useInteractionOwner();
  useInteractionEvents(local, shared === null);
  return shared ?? local;
}

interface DragOptions<T> {
  value: T;
  scopeKey?: string;
  enabled?: boolean;
  buttons?: readonly number[];
  preventDefault?: boolean;
  onPreview?(value: T | null): void;
  onCommit(value: T, original: T): void;
  onCancel?(original:T):void;
}
/** Local draft + one commit. Every non-commit end path rolls back before releasing capture. */
export function useDragTransaction<T>(options: DragOptions<T>) {
  const scope = useScopedInteraction(), latest = useRef(options); latest.current = options;
  const [preview, setPreview] = useState<T | null>(null);
  const nativeCancelledPointer = useRef<number | null>(null);
  const allowNativeKeyboard = useCallback((event?: {key:string}) => {
    if(event&&!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(event.key))return;
    nativeCancelledPointer.current = null;
  }, []);
  const active = useRef<{ original: T; value: T; moved: boolean; pointer: number; element: HTMLElement; scopeKey?:string; unregister(): void } | null>(null);
  const clear = useCallback((commit: boolean) => {
    const gesture = active.current; if (!gesture) return false;
    if (!commit && latest.current.preventDefault === false) nativeCancelledPointer.current = gesture.pointer;
    active.current = null; gesture.unregister(); setPreview(null); latest.current.onPreview?.(null);
    if (gesture.element.hasPointerCapture(gesture.pointer)) gesture.element.releasePointerCapture(gesture.pointer);
    const sameScope = gesture.scopeKey === latest.current.scopeKey;
    if (sameScope && commit && latest.current.enabled !== false && gesture.moved) latest.current.onCommit(gesture.value, gesture.original);
    else if (sameScope && !commit) latest.current.onCancel?.(gesture.original);
    return true;
  }, []);
  const cancel = useCallback(() => { clear(false); }, [clear]);
  // Native ranges can keep emitting input after capture is lost, even after pointer-up.
  // A new explicit pointer/keyboard gesture, rather than a timer, re-enables their input.
  useEffect(() => { cancel(); return cancel; }, [options.scopeKey, options.enabled, cancel]);
  const begin = useCallback((event: PointerEvent<HTMLElement>, original = latest.current.value, captureElement = event.currentTarget) => {
    if (latest.current.enabled === false || active.current || !(latest.current.buttons??[0]).includes(event.button)) return false;
    allowNativeKeyboard();
    if (latest.current.preventDefault !== false) event.preventDefault();
    event.stopPropagation();
    const element = captureElement; element.setPointerCapture(event.pointerId);
    active.current = { original, value: original, moved: false, pointer: event.pointerId, element, scopeKey:latest.current.scopeKey, unregister: () => {} };
    active.current.unregister = scope.registerDrag(cancel); return true;
  }, [cancel, scope.registerDrag, allowNativeKeyboard]);
  const update = useCallback((value: T) => {
    const gesture = active.current;
    if (!gesture || gesture.scopeKey !== latest.current.scopeKey || latest.current.enabled === false) return;
    gesture.value = value; gesture.moved = true; setPreview(value); latest.current.onPreview?.(value);
  }, []);
  return { preview:active.current && active.current.scopeKey===options.scopeKey?preview:null, dragging: active.current !== null, begin, update, cancel,
    get nativeChangeBlocked() { return nativeCancelledPointer.current !== null; },
    allowNativeKeyboard,
    finish: (event?: PointerEvent<HTMLElement>) => { if (!event || active.current?.pointer === event.pointerId) clear(true); },
    get current() { return active.current?.value ?? null; },
  };
}
