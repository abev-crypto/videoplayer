import { useLayoutEffect, useRef } from "react";

/** A native text selection boundary keeps drag and Select All inside the message. */
export function NotificationText({ text, error }: { text: string; error: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const resize = () => { element.style.height = "0px"; element.style.height = `${element.scrollHeight}px`; };
    resize();
    const observer = new ResizeObserver(() => {
      // Only width changes require remeasuring wrapped lines.
      if (element.clientWidth !== width) { width = element.clientWidth; resize(); }
    });
    let width = element.clientWidth;
    observer.observe(element);
    return () => observer.disconnect();
  }, [text]);
  const columns = Math.min(64, Math.max(12, ...text.split("\n").map(line => line.length)));
  return <textarea ref={ref} className="notification-text" cols={columns} aria-label={error ? "Error message" : "Notification message"}
    readOnly value={text} rows={1} spellCheck={false} onPointerDown={event => event.stopPropagation()}/>;
}
