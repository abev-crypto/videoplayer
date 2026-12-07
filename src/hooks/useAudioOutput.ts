import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import { AudioOutputOwner } from "./audioOutput";

/** A single native media element remains the clock; Web Audio supplies gain above unity. */
export function useAudioOutput(
  videoRef: RefObject<HTMLVideoElement | null>,
  mediaId: string | undefined,
  volume: number,
  muted: boolean,
  report: (reason: unknown) => void,
) {
  const reportRef = useRef(report);
  reportRef.current = report;
  const output = useRef<AudioOutputOwner | null>(null);
  output.current ??= new AudioOutputOwner(() => new AudioContext(), reason => reportRef.current(reason));
  useEffect(() => {
    const video = videoRef.current;
    output.current!.apply(mediaId ? video : null, volume, muted);
    if (!video || !mediaId) return;
    const sync = output.current!.syncActivity;
    video.addEventListener("play", sync);
    video.addEventListener("pause", sync);
    video.addEventListener("ended", sync);
    return () => {
      video.removeEventListener("play", sync);
      video.removeEventListener("pause", sync);
      video.removeEventListener("ended", sync);
    };
  }, [videoRef, mediaId, volume, muted, report]);
  useEffect(() => output.current!.retain(), []);
}
