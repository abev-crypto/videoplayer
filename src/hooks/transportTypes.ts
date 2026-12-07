import type { PlaybackDirection } from "../domain/playbackDirection";

/** Canonical clocks and operations shared by real video and image-sequence transports. */
export interface PlaybackTransport {
  buffered?:import('../shared/buffered').BufferedInfo|null;
  kind: "video" | "sequence" | "native";
  time: number;
  duration: number;
  fps: number;
  ready: boolean;
  playing: boolean;
  /** Native pause waits for its last presented picture, never a predicted clock. */
  settling?: boolean;
  /** App-local intent notification; followers hold before a delayed decoder acknowledgement. */
  subscribePauseIntent?(listener:()=>void):()=>void;
  buffering: boolean;
  ended: boolean;
  direction: PlaybackDirection;
  getCurrentTime(): number;
  seek(time: number): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  step(direction: -1 | 1): Promise<void>;
  setDirection(direction: PlaybackDirection): Promise<void>;
}
