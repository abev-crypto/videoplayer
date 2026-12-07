import { useLayoutEffect, useRef } from "react";
import type { SequenceImage } from "../hooks/sequenceTransport";

export function SequencePicture({ frame, label, onDoubleClick, style }: {
  frame: SequenceImage | null;
  label?: string;
  onDoubleClick?: () => void;
  style?: React.CSSProperties;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const context = target.getContext("2d");
    if (!context) return;
    if (!frame) { context.clearRect(0, 0, target.width, target.height); return; }
    target.width = frame.bitmap.width;
    target.height = frame.bitmap.height;
    context.clearRect(0, 0, target.width, target.height);
    context.drawImage(frame.bitmap, 0, 0);
  }, [frame]);
  return <canvas ref={canvas} className="sequence-picture" role="img" aria-label={label ?? "Image sequence frame"}
    data-frame-index={frame?.index} data-frame-number={frame?.number}
    onDoubleClick={onDoubleClick} style={style}/>;
}
