/** Grid settings use the same opaque RGB value in the picker and SVG overlay. */
export function gridLineColor(value: string): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff";
}
