export const panels = ["explorer", "canvas"] as const;
export const edges = ["left", "right", "bottom"] as const;
export type Panel = typeof panels[number];
export type Edge = typeof edges[number];
export type DockLayout = {
  slots: Record<Panel, Edge | null>;
  sizes: Record<Edge, number>;
};

export function readDockLayout(json: string | null): DockLayout {
  const layout: DockLayout = { slots: { explorer: null, canvas: null }, sizes: { left: 296, right: 350, bottom: 276 } };
  try {
    const data = JSON.parse(json ?? "null");
    for (const view of panels) {
      const edge = data?.slots?.[view];
      if (edges.includes(edge) && !Object.values(layout.slots).includes(edge)) layout.slots[view] = edge;
    }
    for (const edge of edges) {
      const size = data?.sizes?.[edge];
      if (Number.isFinite(size) && size > 0) layout.sizes[edge] = size;
    }
  } catch { /* Ignore malformed preferences. */ }
  return layout;
}

// Moving onto another panel exchanges their places. An incoming window takes
// its requested edge and leaves the existing panel on the other side.
export function placePanel(layout: DockLayout, view: Panel, edge: Edge | null): DockLayout {
  const other = view === "canvas" ? "explorer" : "canvas";
  const slots = { ...layout.slots, [view]: edge };
  if (edge && slots[other] === edge)
    slots[other] = layout.slots[view] ?? (edge === "left" ? "right" : "left");
  return { ...layout, slots };
}

export function dockSize(layout: DockLayout, edge: Edge, extent: number, size = layout.sizes[edge]) {
  const both = Object.values(layout.slots).includes("left") && Object.values(layout.slots).includes("right");
  const min = edge === "bottom" ? 170 : 225;
  const max = edge === "bottom" ? extent * .62 : extent * (both ? .34 : .64);
  return Math.round(Math.min(max, Math.max(min, size)));
}

export function dropEdge(x: number, y: number, width: number, height: number): Edge | null {
  if (x < 0 || y < 0 || x > width || y > height || !width || !height) return null;
  if (y > height * .68 && x > width * .21 && x < width * .79) return "bottom";
  return x < width / 2 ? "left" : "right";
}
