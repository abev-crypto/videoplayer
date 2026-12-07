import { useMemo } from "react";
import { useWaveform } from "../hooks/useWaveform";

export function AudioWaveform({
  mediaId,
  enabled,
  visible = enabled,
  start = 0,
  end,
}: {
  mediaId?: string;
  enabled: boolean;
  visible?: boolean;
  start?: number;
  end?: number;
}) {
  const { data, loading, error } = useWaveform(mediaId, enabled);
  const path = useMemo(() => {
    const values = data?.peaks ?? [];
    if (!values.length) return "";
    const points = values.map((peak, index) => ({ x: (index + .5) / values.length * 1000, y: 18 - Math.max(.1, Math.min(1, Math.abs(peak))) * 16 }));
    let line = `M${points[0].x.toFixed(2)},${points[0].y.toFixed(2)}`;
    for (let index = 1; index < points.length; index++) {
      const a = points[index - 1], b = points[index];
      line += `Q${a.x.toFixed(2)},${a.y.toFixed(2)} ${((a.x + b.x) / 2).toFixed(2)},${((a.y + b.y) / 2).toFixed(2)}`;
    }
    const last = points.at(-1)!;
    return `${line}T${last.x.toFixed(2)},${last.y.toFixed(2)}`;
  }, [data]);
  if (!enabled) return null;
  return (
    <div
      className="audio-waveform"
      hidden={!visible}
      role="img"
      aria-label={
        loading
          ? "Generating audio waveform"
          : error
            ? `Audio waveform unavailable: ${error}`
            : !path
              ? "No audio track"
              : "Audio waveform"
      }
      aria-busy={loading}
    >
      {path && (
        <svg
          viewBox={`${data?.duration ? start / data.duration * 1000 : 0} 0 ${data?.duration && end !== undefined ? (end - start) / data.duration * 1000 : 1000} 20`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d={`${path}L1000,20H0Z`} className="waveform-fill" />
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth=".8"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      {loading && <span className="waveform-loading" />}
      {error && <span className="waveform-state">Waveform unavailable</span>}
    </div>
  );
}
