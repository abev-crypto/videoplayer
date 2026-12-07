export const pathIdentity = (path: string) => /^https?:\/\//i.test(path)?new URL(path).href:path.replaceAll("/", "\\").toLocaleLowerCase("en-US");

/** Unknown/duplicate IDs cannot remove a document during a reorder. */
export function orderTabs<T extends { id: string }>(tabs: T[], ids: string[]): T[] {
  const remaining = new Map(tabs.map(tab => [tab.id, tab]));
  const ordered: T[] = [];
  for (const id of ids) { const tab = remaining.get(id); if (tab) { ordered.push(tab); remaining.delete(id); } }
  return [...ordered, ...remaining.values()];
}
export function insertTab<T extends { id: string }>(tabs: T[], id: string, index: number): T[] {
  const tab = tabs.find(item => item.id === id);
  if (!tab) return tabs;
  const rest = tabs.filter(item => item.id !== id);
  rest.splice(Math.max(0, Math.min(rest.length, Math.floor(index))), 0, tab);
  return rest;
}

export function adjacentTab(ids: string[], active: string | null, direction: -1 | 1): string | null {
  const index = active ? ids.indexOf(active) : -1;
  return index < 0 ? null : ids[index + direction] ?? null;
}

/** Snapshot positions are strip-content coordinates, unaffected by preview transforms. */
export interface TabReorderSlot { id: string; left: number; width: number }
export function tabReorderIndex(slots: TabReorderSlot[], movingId: string, position: number): number {
  return slots.filter(slot => slot.id !== movingId && position >= slot.left + slot.width / 2).length;
}
export function tabReorderOffsets(slots: TabReorderSlot[], ids: string[]): Map<string, number> {
  const offsets = new Map<string, number>();
  const gap = slots.length > 1 ? slots[1].left - slots[0].left - slots[0].width : 0;
  let left = slots[0]?.left ?? 0;
  for (const slot of orderTabs(slots, ids)) {
    offsets.set(slot.id, left - slot.left);
    left += slot.width + gap;
  }
  return offsets;
}
