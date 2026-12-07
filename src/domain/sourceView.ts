import type { SourceView } from "../shared/contracts.ts";
import { clamp } from "./time.ts";
import {normalizeGuides} from './guides.ts';

export const defaultSourceView: SourceView = { zoom: 1, focus: { x: .5, y: .5 }, flipX: false };
/** Source-space intent stays independent of viewport size and application chrome. */
export function normalizeSourceView(input: Partial<SourceView>,maximum=64): SourceView {
  return {
    zoom: clamp(Number.isFinite(input.zoom) ? input.zoom! : 1, 1, clamp(maximum,1,64)),
    focus: {
      x: clamp(Number.isFinite(input.focus?.x) ? input.focus!.x : .5, 0, 1),
      y: clamp(Number.isFinite(input.focus?.y) ? input.focus!.y : .5, 0, 1),
    },
    flipX: input.flipX === true,
    ...(input.guides?.length?{guides:normalizeGuides(input.guides)}:{}),
    ...(input.guidesVisible===false?{guidesVisible:false}:{}),
  };
}
export function equalSourceView(a: SourceView, b: SourceView): boolean {
  return a.zoom === b.zoom && a.focus.x === b.focus.x && a.focus.y === b.focus.y && a.flipX === b.flipX
    && (a.guidesVisible!==false)===(b.guidesVisible!==false) && JSON.stringify(a.guides??[])===JSON.stringify(b.guides??[]);
}
