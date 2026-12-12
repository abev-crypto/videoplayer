import { useEffect, useRef, useState } from "react";
import type { ImageExportOptions, MediaInfo } from "../shared/contracts";
import { Choice, CommandButton, ControlFocusProvider, TextField } from "./Controls";

type Props = {
  media: MediaInfo;
  onSave(options: ImageExportOptions): void;
  onClose(): void;
};

export function ImageExportDialog({ media, onSave, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [width, setWidth] = useState(String(media.width));
  const [height, setHeight] = useState(String(media.height));
  const [locked, setLocked] = useState(true);
  const [format, setFormat] = useState<ImageExportOptions["format"]>("png");
  const [quality, setQuality] = useState("92");
  const max = format === "webp" ? 16383 : 32768;
  const w = Number(width), h = Number(height);
  const valid = [w, h].every(n => Number.isInteger(n) && n > 0 && n <= max) && w * h <= 67108864;
  const scaled = (value: number) => String(Math.max(1, Math.round(value)));
  const update = (axis: "width" | "height", input: string, link = locked) => {
    const horizontal = axis === "width";
    (horizontal ? setWidth : setHeight)(input);
    if (link && Number(input) > 0) {
      if (horizontal) setHeight(scaled(Number(input) * media.height / media.width));
      else setWidth(scaled(Number(input) * media.width / media.height));
    }
  };
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <ControlFocusProvider target={() => dialog.current}>
    <dialog ref={dialog} className="image-export" aria-label="Resize / Convert" onCancel={onClose}>
      <form onSubmit={event => {
        event.preventDefault();
        if (valid) onSave({ width: w, height: h, format, quality: format === "jpeg" ? Number(quality) : 92 });
      }}>
        <header><strong>Resize / Convert</strong><span>{media.width} × {media.height} px</span></header>
        <div className="image-size">
          <label>Width (px)<TextField type="number" required min="1" max={max} value={width} onChange={e => update("width", e.target.value)}/></label>
          <span>×</span>
          <label>Height (px)<TextField type="number" required min="1" max={max} value={height} onChange={e => update("height", e.target.value)}/></label>
        </div>
        <div className="image-presets">
          <label><input type="checkbox" checked={locked} onChange={e => {
            setLocked(e.target.checked);
            if (e.target.checked) update("width", width, true);
          }}/>Keep aspect ratio</label>
          {[25, 50, 100].map(percent => <CommandButton key={percent} label={percent + "%"} onClick={() => {
            setWidth(scaled(media.width * percent / 100));
            setHeight(scaled(media.height * percent / 100));
          }}/>)}
        </div>
        <div className="image-formats">
          <label>Format<Choice value={format} onChange={e => setFormat(e.target.value as ImageExportOptions["format"])}>
            <option value="png">PNG</option><option value="jpeg">JPEG</option>
            <option value="webp">WebP · Lossless</option><option value="bmp">BMP</option><option value="tga">TGA</option>
          </Choice></label>
          {format === "jpeg" && <label>Quality<TextField type="number" min="1" max="100" required value={quality} onChange={e => setQuality(e.target.value)}/></label>}
        </div>
        <p>{!valid ? `Choose 1–${max} px per side, up to 67 megapixels.` : format === "jpeg"
          ? "Transparency is filled with white." : "Saves an 8-bit copy of the source image."}</p>
        <footer><CommandButton label="Cancel" onClick={onClose}/>
          <CommandButton label="Save as…" type="submit" className="primary" disabled={!valid}/></footer>
      </form>
    </dialog>
  </ControlFocusProvider>;
}
