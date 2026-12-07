import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import { consumeWheel, emptyWheelGesture } from "../domain/wheel";

interface Options {
  disabled?: boolean;
  threshold?: number;
  shouldHandle?: (event: WheelEvent) => boolean;
  maxSteps?: number;
}

export function useWheelSteps<T extends HTMLElement>(
  ref: RefObject<T | null>,
  onStep: (direction: -1 | 1, event: WheelEvent) => void,
  { disabled = false, threshold = 12, shouldHandle, maxSteps = 8 }: Options = {},
) {
  const latest = useRef({ onStep, disabled, shouldHandle, maxSteps });
  latest.current = { onStep, disabled, shouldHandle, maxSteps };
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let gesture = emptyWheelGesture();
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY || latest.current.shouldHandle?.(event) === false) return;
      event.preventDefault();
      event.stopPropagation();
      if (latest.current.disabled) return;
      const result = consumeWheel(
        gesture,
        event.deltaY,
        event.deltaMode,
        performance.now(),
        threshold,
      );
      gesture = result.gesture;
      if (result.direction)
        for (let index = 0; index < Math.min(result.steps, latest.current.maxSteps); index++)
          latest.current.onStep(result.direction, event);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [ref, threshold]);
}
