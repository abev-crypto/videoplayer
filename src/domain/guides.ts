export interface SourceGuide { id: string; axis: "x" | "y"; position: number }
export const maximumGuides = 32;
export function normalizeGuides(input: unknown): SourceGuide[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  return input.filter((g): g is SourceGuide => Boolean(g && typeof g.id === "string" && g.id.length > 0 && g.id.length <= 64
    && !seen.has(g.id) && (g.axis === "x" || g.axis === "y") && Number.isFinite(g.position) && g.position >= 0 && g.position <= 1 && seen.add(g.id))).slice(0, maximumGuides);
}
export function guidePosition(position: number, pixels: number, bypass = false): number {
  if (bypass || position < 0 || position > 1) return position;
  const candidates = [...Array.from({ length: 21 }, (_, index) => index / 20), 1 / 3, 2 / 3];
  const nearest = candidates.reduce((best, value) => Math.abs(value - position) < Math.abs(best - position) ? value : best);
  return Math.abs(nearest - position) * pixels <= 6 ? nearest : position;
}
export function replaceGuide(guides: readonly SourceGuide[], guide: SourceGuide): SourceGuide[] {
  const remaining = guides.filter(item => item.id !== guide.id);
  return guide.position >= 0 && guide.position <= 1 ? normalizeGuides([...remaining, guide]) : remaining;
}
