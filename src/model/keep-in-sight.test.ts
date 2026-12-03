import { describe, expect, it } from 'vitest';
import { moveIntoSight } from './keep-in-sight';

/** The canvas: 1100 by 600 from the top left corner. */
const AREA = { x: 0, y: 0, width: 1100, height: 600 };
const boxAt = (x: number, y: number) => ({ x, y, width: 176, height: 64 });

describe('moveIntoSight', () => {
  // An open drawer covers the canvas from 800 px across, so the box at 900 moves left until it ends 24 px before the drawer.
  it('moves a box out from under the part of the canvas that is covered', () => {
    expect(moveIntoSight(boxAt(900, 100), AREA, 800)).toStrictEqual({ dx: -300, dy: 0 });
  });

  it('moves a box the least it takes to lie 24 px inside the canvas, and not at all when it already does', () => {
    expect([moveIntoSight(boxAt(100, 100), AREA), moveIntoSight(boxAt(100, 700), AREA), moveIntoSight(boxAt(-50, 100), AREA)]).toStrictEqual([null, { dx: 0, dy: -188 }, { dx: 74, dy: 0 }]);
  });

  // Covered from its left edge, the canvas has no room in sight for the box, so it is not moved.
  it('does not move a box when the sight is narrower than the box', () => {
    expect(moveIntoSight(boxAt(100, 100), AREA, 0)).toBe(null);
  });
});
