import type { Rect } from './label-spots';

export type { Rect };

/** How far inside the canvas's edges a box is brought, so its focus ring and a little of what is around it show too. */
const MARGIN = 24;

/**
 * The least move of the map that puts `box` wholly in sight in `area`, keeping MARGIN from its edges and from where
 * something covers the area from `coveredFromX` rightwards. Null when the box is in sight already, and when the sight
 * is too small to hold it, since no move would then show it whole.
 */
export function moveIntoSight(box: Rect, area: Rect, coveredFromX?: number): { readonly dx: number; readonly dy: number } | null {
  const left = area.x + MARGIN;
  const right = Math.min(area.x + area.width, coveredFromX ?? Infinity) - MARGIN;
  const top = area.y + MARGIN;
  const bottom = area.y + area.height - MARGIN;
  if (right - left < box.width || bottom - top < box.height) return null;
  const dx = box.x < left ? left - box.x : box.x + box.width > right ? right - (box.x + box.width) : 0;
  const dy = box.y < top ? top - box.y : box.y + box.height > bottom ? bottom - (box.y + box.height) : 0;
  return dx === 0 && dy === 0 ? null : { dx, dy };
}
