import type { CSSProperties } from "react";

const paths = {
  reverse: "M3 4h18v16H3V4Zm15 4-6 4 6 4V8Zm-7 0-6 4 6 4V8Z",
  filePrevious: "M14 3h6v18h-6M10 7l-5 5 5 5M5 12h10",
  fileNext: "M10 3H4v18h6m4-14 5 5-5 5m5-5H9",
  home: "M4 4v16m16-14L8 12l12 6V6Z",
  end: "M20 4v16M4 6l12 6-12 6V6Z",
  annotationPrevious: "M21 4h-9v8h2l2 3 2-3h3V4ZM8 6l-6 6 6 6",
  annotationNext: "M3 4h9v8h-2l-2 3-2-3H3V4Zm13 2 6 6-6 6",
  flip: "M12 2v20M8 5 2 19h6V5Zm8 0 6 14h-6V5Z",
  vertical: "M3 3h18v18H3V3Zm0 9h18",
  pip: "M3 4h18v16H3V4Zm10 8h7v7h-7v-7Z",
  pin: "m8 3 8 0-1 6 4 4H5l4-4-1-6Zm4 10v9",
  waveform: "M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4",
  copy: "M8 8h13v13H8V8ZM16 4V2H2v14h2",
  wipe: "M3 4h18v16H3V4Zm9-2v20m-5-10h10",
  difference: "M4 4h16v16H4V4Zm0 0 16 16M4 20 20 4",
  undo: "M4 10h9a7 7 0 0 1 0 12M4 10l6-6m-6 6 6 6",
  markerPrevious: "M20 3h-7v10l3.5-2 3.5 2V3ZM9 6l-6 6 6 6",
  markerNext: "M4 3h7v10l-3.5-2L4 13V3Zm11 3 6 6-6 6",
  restore: "M7 7h14v14H7V7ZM3 16V3h13",
  ruler: "M4 4h16v16H4V4Zm4 0v5m4-5v3m4-3v5M4 12h3m-3 4h5",
  gallery: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  grid: "M3 3h18v18H3V3Zm6 0v18m6-18v18M3 9h18M3 15h18",
  window: "M4 4h16v16H4V4Z",
  split: "M3 4h18v16H3V4Zm9 0v16",
  layers: "M3 3h13v13H3V3Zm5 13v5h13V8h-5",
  text: "M4 5h16M12 5v15M8 20h8",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  chevron: "m8 5 7 7-7 7",
  play: "m9 5 11 7-11 7V5Z",
  pause: "M8 5v14M16 5v14",
  back: "M6 5v14M19 5 8 12l11 7V5Z",
  next: "M18 5v14M5 5l11 7-11 7V5Z",
  rewind: "m11 6-8 6 8 6V6Zm10 0-8 6 8 6V6Z",
  forward: "m3 6 8 6-8 6V6Zm10 0 8 6-8 6V6Z",
  folder: "M3 7V5h6l2 2h10v13H3V7Zm0 3h18",
  plus: "M12 5v14M5 12h14",
  check: "m5 12 4 4L19 6",
  close: "m6 6 12 12M6 18 18 6",
  marker: "M6 3h12v18l-6-4-6 4V3Z",
  comment: "M21 4H3v14h5l4 4 4-4h5V4Z",
  loop: "M4 10V8a4 4 0 0 1 4-4h11m-4-3 4 3-4 3M20 14v2a4 4 0 0 1-4 4H5m4-3-4 3 4 3",
  camera: "M3 7h5l2-3h4l2 3h5v13H3V7Zm9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
  crop: "M6 2v16h16M2 6h16v16",
  expand: "M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6",
  volume: "M11 4 6 9H2v6h4l5 5V4Zm4 4a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14",
  mute: "M11 4 6 9H2v6h4l5 5V4Zm5 5 6 6m-6 0 6-6",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v6h16v-6",
  upload: "M12 16V4m-5 5 5-5 5 5M4 15v6h16v-6",
  key: "M3 5h18v14H3V5Zm4 4h.01M11 9h.01M15 9h.01M19 9h.01M7 13h.01M11 13h.01M15 13h4M7 16h8",
  info: "M12 16v-5m0-4v.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  search: "m21 21-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z",
  reset: "M3 4v6h6M3 10a9 9 0 1 1 1 8",
  minus: "M5 12h14",
  film: "M4 3h16v18H4V3Zm0 5h16M4 16h16M8 3v18M16 3v18",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  spark: "m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z",
} as const;
export type IconName = keyof typeof paths;
export function Icon({
  name,
  size = 18,
  style,
  className,
}: {
  name: IconName;
  size?: number;
  style?: CSSProperties;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
    >
      <path d={paths[name]} />
    </svg>
  );
}
