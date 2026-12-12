import type { SiblingVideo } from "../shared/contracts.ts";
const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export type FolderSort = "name" | "modified" | "size" | "type";
export function orderedVideos(files: SiblingVideo[], by: FolderSort = "name", descending = false): SiblingVideo[] {
  const unique = new Map<string, SiblingVideo>();
  for (const file of files) unique.set(file.path.toLowerCase(), file);
  const extension = (name: string) => name.slice(name.lastIndexOf(".") + 1);
  return [...unique.values()].sort((a, b) => {
    const diff = by === "name" ? 0 : by === "type" ? names.compare(extension(a.name), extension(b.name))
      : (a[by] ?? 0) - (b[by] ?? 0);
    return (descending ? -1 : 1) * (diff || names.compare(a.name, b.name) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  });
}
export function adjacentVideo(files: SiblingVideo[], path: string, direction: -1 | 1): SiblingVideo | null {
  const index = files.findIndex(file => file.path.toLowerCase() === path.toLowerCase());
  return index < 0 ? null : files[index + direction] ?? null;
}
