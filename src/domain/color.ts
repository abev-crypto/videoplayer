export function rgbChannels(value: string): [number, number, number] {
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff";
  return [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16)) as [number, number, number];
}
export function rgbHex(channels: readonly number[]): string {
  return "#" + channels.map(value => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, "0")).join("");
}
