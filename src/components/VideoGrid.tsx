interface Props { divisions: number; color?: string; lineWidth?: number }

/** Presentation only: mounting inside the media plane makes the grid follow zoom and pan. */
export function VideoGrid({ divisions, color = "#ffffff", lineWidth = 1 }: Props) {
  if (!Number.isInteger(divisions) || divisions < 2 || divisions > 32) return null;
  return (
    <svg
      className="video-grid"
      data-divisions={divisions}
      aria-hidden="true"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", overflow: "hidden" }}
    >
      {Array.from({ length: divisions - 1 }, (_, index) => {
        const position = (index + 1) * 100 / divisions;
        return <g key={index} stroke={gridLineColor(color)} strokeOpacity="0.3" strokeWidth={Number.isFinite(lineWidth)?Math.max(.25,Math.min(6,lineWidth)):1}>
          <line x1={position} y1="0" x2={position} y2="100" vectorEffect="non-scaling-stroke" />
          <line x1="0" y1={position} x2="100" y2={position} vectorEffect="non-scaling-stroke" />
        </g>;
      })}
    </svg>
  );
}
import { gridLineColor } from "../domain/grid";

