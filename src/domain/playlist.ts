import type { SiblingVideo } from "../shared/contracts.ts";
const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export function orderedVideos(files: SiblingVideo[]): SiblingVideo[] {
  const unique = new Map<string, SiblingVideo>();
  for (const file of files) unique.set(file.path.toLowerCase(), file);
  return [...unique.values()].sort((a, b) => names.compare(a.name, b.name) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
export function adjacentVideo(files: SiblingVideo[], path: string, direction: -1 | 1): SiblingVideo | null {
  const index = files.findIndex(file => file.path.toLowerCase() === path.toLowerCase());
  return index < 0 ? null : files[index + direction] ?? null;
}
