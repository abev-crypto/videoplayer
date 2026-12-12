import type { MarkerColor, VideoCheckFinding } from "../shared/contracts";

export type CheckKind = VideoCheckFinding["kind"];
export type PartialDropout = Extract<VideoCheckFinding, { kind: "partialDropout" }>;

export const videoCheckKinds = {
  longInterval: { label: "Long frame interval", color: "amber" },
  repeatedFrame: { label: "Repeated frame", color: "blue" },
  partialDropout: { label: "Possible partial dropout", color: "rose" },
} as const satisfies Record<CheckKind, { label: string; color: MarkerColor }>;

export const checkKinds = Object.keys(videoCheckKinds) as CheckKind[];

export interface CheckMarker {
  id: string;
  time: number;
  finding: VideoCheckFinding;
}

export function checkMarker(finding: VideoCheckFinding): CheckMarker {
  return {
    id: `${finding.kind}-${finding.frame}`,
    // During a gap this is the actual frame held on screen.
    time: finding.kind === "longInterval" ? finding.seekTime : finding.time,
    finding,
  };
}

export function checkMarkerLabel({ finding }: CheckMarker): string {
  const name = videoCheckKinds[finding.kind].label;
  if (finding.kind === "longInterval") {
    return `${name} · ${Math.round(finding.interval * 1000)} ms (usual ${Math.round(finding.typicalInterval * 1000)} ms)`;
  }
  if (finding.kind === "repeatedFrame") {
    return `${name} · ${finding.repeats} ${finding.repeats === 1 ? "repeat" : "repeats"}`;
  }
  return name;
}

export function checkRegionAt(findings: readonly PartialDropout[], time: number) {
  const tolerance = 0.000002;
  for (const finding of findings) {
    if (time >= finding.time - tolerance && time < finding.endTime - tolerance) {
      return finding.region;
    }
  }
  return null;
}
