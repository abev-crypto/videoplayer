import type { VideoCheckRegion } from "../shared/contracts";
import "./video-check.css";

interface Props {
  region: VideoCheckRegion;
  flipX: boolean;
  zoom: number;
  dimming: number;
  borderColor: string;
}

export function VideoCheckOverlay({ region, flipX, zoom, dimming, borderColor }: Props) {
  const x = flipX ? 1 - region.x - region.width : region.x;
  const left = `${x * 100}%`;
  const top = `${region.y * 100}%`;
  const right = `${(x + region.width) * 100}%`;
  const bottom = `${(region.y + region.height) * 100}%`;

  return <div className="video-check-overlay" aria-hidden="true">
    {dimming > 0 && <div className="video-check-shade" style={{
      opacity: dimming,
      clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left} ${top}, ${left} ${bottom}, ${right} ${bottom}, ${right} ${top}, ${left} ${top})`,
    }}/>}
    <div className="video-check-region" style={{
      left, top, width: `${region.width * 100}%`, height: `${region.height * 100}%`,
      borderWidth: 2 / zoom, color: borderColor,
    }}/>
  </div>;
}
