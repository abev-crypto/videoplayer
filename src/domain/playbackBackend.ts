import type { MediaInfo } from "../shared/contracts.ts";

/** Missing FFprobe retains the browser metadata fallback instead of rejecting a playable file. */
export function nativeVideoEligible(media: MediaInfo | null | undefined): boolean {
  return Boolean(media && !media.sequence && media.canProbe
    && [media.duration, media.width, media.height].every(value => Number.isFinite(value) && value > 0));
}
