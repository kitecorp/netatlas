import { expect, it } from 'vitest';
import type { ReachNode, ReachView } from '@/model/access-reach';
import { placeReach, type PlacedReach } from './reach-layout';

const box = (text: string): ReachNode => ({ text, start: null });

/** What a service account reaches in three steps: two roles, the one rule they share, then three namespaces. */
const VIEW: ReachView = {
  start: 'ServiceAccount legacy / client',
  columns: [
    { nodes: [box('ClusterRole wide-admin'), box('Role shop / deployer')], more: null },
    { nodes: [box('* * (*)')], more: null },
    { nodes: [box('shop'), box('billing'), box('every namespace')], more: null },
  ],
};

type Placed = PlacedReach['nodes'][number];

const overlap = (a: Placed, b: Placed) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// The drawing reads left to right, a step per column, so every box of a column lies wholly right of every box of the
// column before, and no box hides another.
it('places the start and each step a column right of the one before, with no two boxes overlapping', async () => {
  const placed = await placeReach(VIEW);
  const column = (c: number) => placed.nodes.filter((n) => n.column === c);
  const rightOfTheOneBefore = (c: number) => Math.min(...column(c).map((n) => n.x)) > Math.max(...column(c - 1).map((n) => n.x + n.width));
  const pairs = placed.nodes.flatMap((a, i) => placed.nodes.slice(i + 1).map((b): [Placed, Placed] => [a, b]));

  expect({
    columns: placed.nodes.map((n) => n.column).sort(),
    rightOfTheOneBefore: [1, 2, 3].map(rightOfTheOneBefore),
    overlaps: pairs.map(([a, b]) => overlap(a, b)),
  }).toStrictEqual({
    columns: [0, 1, 1, 2, 3, 3, 3],
    rightOfTheOneBefore: [true, true, true],
    // Seven boxes make 21 pairs.
    overlaps: [false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false],
  });
});

// A page lays out each view once: the same view object asked again gives back what was placed the first time.
it('gives the same placing back for the same view object', async () => {
  const first = await placeReach(VIEW);

  expect(await placeReach(VIEW)).toBe(first);
});

// The drawing has no lines between boxes: the view says which boxes a step holds, not which box leads to which, so
// every line would state a pairing netatlas did not compute.
it('gives no line between boxes', async () => {
  const placed = await placeReach(VIEW);

  expect(placed.edges).toStrictEqual([]);
});

/** A role text of 300 words; the second view adds 40 more at its end, so the same start gives a different number of wrapped lines. */
const LONG_ROLE = `ClusterRole ${'a-long-resource-name '.repeat(300)}`;
const viewWithRole = (text: string): ReachView => ({ start: 'ServiceAccount legacy / client', columns: [{ nodes: [box(text)], more: null }] });
const heightOfTheRoleBox = (placed: PlacedReach) => placed.nodes.find((n) => n.id === '1:0')?.height;

// A long text is a box of its own height, so two views that differ only at the far end of a long text are two layouts:
// the cache must tell them apart however it keys them, and must not stop at a prefix of the text.
it('places two views that differ only at the end of a long text as two layouts, the longer text taller', async () => {
  const shorter = await placeReach(viewWithRole(LONG_ROLE));
  const longer = await placeReach(viewWithRole(`${LONG_ROLE}${'another-long-resource-name '.repeat(40)}`));

  expect({ same: longer === shorter, longerIsTaller: (heightOfTheRoleBox(longer) ?? 0) > (heightOfTheRoleBox(shorter) ?? 0) }).toStrictEqual({ same: false, longerIsTaller: true });
});
