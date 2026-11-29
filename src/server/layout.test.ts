import { describe, expect, it } from 'vitest';
import { SHOP } from '@/model/fixtures/shop';
import { toFlow, type FlowNode } from '@/model/flow';
import { clusterGraph, defaultHidden } from '@/model/graph';
import { layoutFlow, withExtraNodes, type PositionedFlow, type PositionedNode } from './layout';

const shop = () => layoutFlow(toFlow(clusterGraph(SHOP), { hidden: defaultHidden(SHOP), show: { networkpolicy: true, istio: true } }));

/** A child's position is relative to its namespace box, as React Flow reads it. */
const inside = (child: PositionedNode, parent: PositionedNode) => child.x >= 0 && child.y >= 0 && child.x + child.width <= parent.width && child.y + child.height <= parent.height;

describe('layoutFlow', () => {
  it("keeps toFlow's order and gives every workload and the Internet a 176 x 64 box", async () => {
    const f = await shop();

    expect(f.nodes.filter((n) => n.type !== 'namespace').map((n) => [n.id, n.width, n.height])).toStrictEqual([
      ['ingress/Deployment/gateway', 176, 64],
      ['payments/Deployment/api', 176, 64],
      ['payments/Deployment/postgres', 176, 64],
      ['shop/Deployment/cart', 176, 64],
      ['shop/Deployment/frontend', 176, 64],
      ['shop/Deployment/recommender', 176, 64],
      ['outside', 176, 64],
    ]);
  });

  it('puts each workload inside its namespace box, and the boxes inside the map', async () => {
    const f = await shop();
    const byId = new Map(f.nodes.map((n) => [n.id, n]));

    expect(
      f.nodes.map((n) => {
        const parent = n.parent === undefined ? { x: 0, y: 0, width: f.width, height: f.height } : byId.get(n.parent);
        return [n.id, parent !== undefined && inside(n, parent as PositionedNode)];
      }),
    ).toStrictEqual(f.nodes.map((n) => [n.id, true]));
  });

  it('lays the calls out from top to bottom: the Internet, then ingress, shop and payments', async () => {
    const f = await shop();

    expect(f.nodes.filter((n) => n.parent === undefined).sort((a, b) => a.y - b.y).map((n) => n.id)).toStrictEqual(['outside', 'namespace:ingress', 'namespace:shop', 'namespace:payments']);
  });

  // A workload's x and y are relative to its namespace box, so both ends of an edge are first placed on the map.
  it("puts every callee below its caller: the callee's top under the caller's bottom", async () => {
    const f = await shop();
    const byId = new Map(f.nodes.map((n) => [n.id, n]));
    const onMap = (id: string) => {
      const n = byId.get(id);
      const parent = n?.parent === undefined ? undefined : byId.get(n.parent);
      return { name: n?.label ?? id, top: (n?.y ?? 0) + (parent?.y ?? 0), height: n?.height ?? 0 };
    };
    /** Below: the callee's top is under the caller's bottom. Above: the other way round. Otherwise the two share a row. */
    const placeOf = (caller: ReturnType<typeof onMap>, callee: ReturnType<typeof onMap>) =>
      callee.top > caller.top + caller.height ? 'below' : callee.top + callee.height < caller.top ? 'above' : 'same row';

    expect(
      f.edges.map((e) => {
        const caller = onMap(e.source), callee = onMap(e.target);
        return [`${caller.name} to ${callee.name}`, placeOf(caller, callee)];
      }),
    ).toStrictEqual([
      ['gateway to frontend', 'below'],
      ['Internet to gateway', 'below'],
      ['api to postgres', 'below'],
      ['cart to api', 'below'],
      ['cart to api', 'below'],
      ['frontend to cart', 'below'],
      ['frontend to cart', 'below'],
      ['recommender to postgres', 'below'],
    ]);
  });
});

it('puts the extra nodes in a column right of the flow, 88 apart, and widens and heightens the flow to fit', () => {
  const cartBox: PositionedNode = { id: 'shop/Deployment/cart', type: 'workload', label: 'cart', sub: '3 pods · in the mesh', tone: 'normal', x: 24, y: 24, width: 176, height: 64 };
  const flow: PositionedFlow = { nodes: [cartBox], edges: [], counts: { workloads: 1, policies: 0, open: 0 }, width: 400, height: 100 };
  const extras: FlowNode[] = [
    { id: 'outside-mesh', type: 'outside', label: 'Callers outside the mesh', sub: 'no proxy, so no workload name', tone: 'normal' },
    { id: 'unseen:shop/search', type: 'outside', label: 'search', sub: 'shop · not running now', tone: 'normal' },
  ];

  const placed = withExtraNodes(flow, extras);

  expect({ nodes: placed.nodes, width: placed.width, height: placed.height }).toStrictEqual({
    nodes: [
      cartBox,
      { id: 'outside-mesh', type: 'outside', label: 'Callers outside the mesh', sub: 'no proxy, so no workload name', tone: 'normal', x: 448, y: 0, width: 176, height: 64 },
      { id: 'unseen:shop/search', type: 'outside', label: 'search', sub: 'shop · not running now', tone: 'normal', x: 448, y: 88, width: 176, height: 64 },
    ],
    width: 624,
    height: 152,
  });
});

/** A workload's box on its own, as the layout places it: its name, `sub` and `marks`, and the lines of both views when given. */
const workload = (sub: string, marks: readonly string[], lines?: number): FlowNode => ({
  id: 'shop/Deployment/recommender',
  type: 'workload',
  label: 'recommender',
  sub,
  tone: 'normal',
  ...(marks.length ? { marks } : {}),
  ...(lines === undefined ? {} : { lines }),
});

// A box keeps 64 px while its name, the line under it and one mark fit, and grows by one 16 px line for each line
// more. A workload's box holds the lines of whichever view shows more: the Traffic map draws this layout.
it.each<[string, FlowNode, number]>([
  ['lines that fit', workload('1 pod · 1 policy', ['may call anything']), 64],
  ['one line more', workload('1 pod · 1 policy', ['may call anything', 'any caller']), 80],
  ['three lines more', workload('1 pod · 1 policy', ['a', 'b', 'c', 'd']), 112],
  // Three lines on the Policy map (`2 pods · not in the mesh` wraps onto two), four on the Traffic map.
  ['the Traffic view shows more lines', workload('2 pods · not in the mesh', [], 4), 80],
])("a box's height from the lines it shows %#: %s", async (_n, node, expected) => {
  const f = await layoutFlow({ nodes: [node], edges: [], counts: { workloads: 1, policies: 0, open: 0 } });
  expect(f.nodes[0]?.height).toBe(expected);
});

it('stacks extra nodes of different heights without overlap', () => {
  const flow: PositionedFlow = { nodes: [], edges: [], counts: { workloads: 0, policies: 0, open: 0 }, width: 400, height: 100 };
  const extras: FlowNode[] = [
    { id: 'unseen:shop/search', type: 'outside', label: 'search', sub: 'shop · not running now', tone: 'normal', marks: ['a mark'] },
    { id: 'outside-mesh', type: 'outside', label: 'Callers outside the mesh', sub: 'no proxy, so no workload name', tone: 'normal' },
  ];
  // The first box shows four lines (its name, `shop · not running now` wrapped onto two, and its mark), so it is
  // 80 px tall, and the second starts 24 px under it.
  expect(withExtraNodes(flow, extras).nodes.map((n) => [n.id, n.y, n.height])).toStrictEqual([
    ['unseen:shop/search', 0, 80],
    ['outside-mesh', 104, 64],
  ]);
});

// Each probe renders an open map again; the same flow is laid out once.
it('lays out the same flow once', async () => {
  const [a, b] = [await shop(), await shop()];
  expect(a === b).toBe(true);
});
