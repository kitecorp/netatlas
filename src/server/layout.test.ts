import { describe, expect, it } from 'vitest';
import { edgeLabelBoxes } from '@/components/map/edge-labels';
import { alikeSets, type AlikeSet } from '@/model/alike';
import { deployment, networkPolicy, SHOP } from '@/model/fixtures/shop';
import { SHOP_ROWS, SHOP_TRAFFIC } from '@/model/fixtures/traffic';
import { toFlow, type Flow, type FlowEdge, type FlowNode } from '@/model/flow';
import { clusterGraph, defaultHidden } from '@/model/graph';
import { placedOnMap, type Point, type Rect } from '@/model/label-spots';
import { LARGE_CALLS, largeFlow, largeId } from '@/model/large-traffic.fixture';
import type { PromSample } from '@/model/prometheus-answer';
import { spanOf } from '@/model/span';
import { trafficModel } from '@/model/traffic';
import { trafficLayout } from '@/model/traffic-flow';
import type { TrafficSnapshot } from '@/model/traffic-status';
import type { ClusterResources } from '@/model/types';
import { foldedSets, layoutFlow, layoutGroups, linesOfChosen, withRoutes, type PositionedFlow, type PositionedNode } from './layout';

const shopFlow = () => toFlow(clusterGraph(SHOP), { hidden: defaultHidden(SHOP), show: { networkpolicy: true, cilium: true, istio: true, observed: false, 'ways-in': false } });
const shop = () => layoutFlow(shopFlow());

/** Where the shop's boxes are laid out, rounded, in toFlow's order: [id, x, y, width, height] (measured at c77abe0). */
const SHOP_PLACES = [
  ['namespace:ingress', 24, 189, 208, 124],
  ['ingress/Deployment/gateway', 16, 44, 176, 64],
  ['namespace:payments', 24, 809, 237, 284],
  ['payments/Deployment/api', 16, 44, 176, 64],
  ['payments/Deployment/postgres', 45, 204, 176, 64],
  ['namespace:shop', 24, 419, 416, 284],
  ['shop/Deployment/cart', 16, 204, 176, 64],
  ['shop/Deployment/frontend', 16, 44, 176, 64],
  ['shop/Deployment/recommender', 224, 204, 176, 64],
  ['outside', 40, 24, 176, 64],
];
const rounded = (n: PositionedNode) => [n.id, Math.round(n.x), Math.round(n.y), Math.round(n.width), Math.round(n.height)];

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

  // The Policy map gives the layout no call, so laying out calls must leave its places as they were (measured at c77abe0).
  it('lays out a flow with no call where it did before calls were laid out', async () => {
    const f = await shop();

    expect([f.nodes.map(rounded), Math.round(f.width), Math.round(f.height)]).toStrictEqual([SHOP_PLACES, 464, 1117]);
  });
});

/** A namespace's frame and its workloads `<namespace>/<name>`, as toFlow gives them. */
const namespaceWith = (name: string, workloads: readonly string[]): FlowNode[] => [
  { id: `namespace:${name}`, type: 'namespace', label: `namespace ${name}`, sub: '', tone: 'normal' },
  ...workloads.map((w): FlowNode => ({ id: `${name}/${w}`, type: 'workload', parent: `namespace:${name}`, label: w, sub: '1 pod · 1 policy', tone: 'normal', lines: 3 })),
];
const INTERNET: FlowNode = { id: 'outside', type: 'outside', label: 'Internet', sub: 'outside the cluster', tone: 'normal' };

describe('layoutGroups', () => {
  // a and b are joined by a line, so they are laid out together; c has no line and the Internet none either.
  it('groups the namespaces a line joins, and keeps a namespace with no line and an Internet with no line apart', async () => {
    const f: Flow = {
      nodes: [...namespaceWith('a', ['x', 'y']), ...namespaceWith('b', ['z']), ...namespaceWith('c', ['q']), INTERNET],
      edges: [{ id: 'edge-0', source: 'a/x', target: 'b/z', kind: 'networkpolicy', label: 'TCP 8080', ariaLabel: 'From x to z, TCP 8080, allowed by a NetworkPolicy' }],
      counts: { workloads: 4, policies: 1, open: 0 },
    };
    const g = await layoutGroups(f);

    expect({
      order: g.order,
      groups: g.groups.map((x) => [x.roots, x.edgeIds]),
      loose: g.loose.map((l) => [l.frame.id, l.boxes.map((b) => [b.id, b.height])]),
      lonely: g.lonely.map((n) => [n.id, n.width, n.height]),
    }).toStrictEqual({
      order: ['namespace:a', 'a/x', 'a/y', 'namespace:b', 'b/z', 'namespace:c', 'c/q', 'outside'],
      groups: [[['namespace:a', 'namespace:b'], ['edge-0']]],
      loose: [['namespace:c', [['c/q', 64]]]],
      lonely: [['outside', 176, 64]],
    });
  });

  // Every namespace of the shop and the Internet are joined by lines, so the one group is laid out as the whole map is.
  it("lays the shop out as one group, each box where the whole map's layout puts it", async () => {
    const g = await layoutGroups(shopFlow());

    expect({
      groups: g.groups.map((x) => ({ roots: x.roots, nodes: x.nodes.map(rounded), edgeIds: x.edgeIds })),
      loose: g.loose,
      lonely: g.lonely,
      routed: g.edges.map((e) => [e.id, (e.route?.length ?? 0) > 1]),
    }).toStrictEqual({
      groups: [
        {
          roots: ['namespace:ingress', 'namespace:payments', 'namespace:shop', 'outside'],
          nodes: SHOP_PLACES,
          edgeIds: ['edge-0', 'edge-1', 'edge-2', 'edge-3', 'edge-4', 'edge-5', 'edge-6', 'edge-7'],
        },
      ],
      loose: [],
      lonely: [],
      routed: ['edge-0', 'edge-1', 'edge-2', 'edge-3', 'edge-4', 'edge-5', 'edge-6', 'edge-7'].map((id) => [id, true]),
    });
  });

  // Each probe renders an open map again; the same flow is grouped and laid out once.
  it('groups the same flow once', async () => {
    const f = shopFlow();
    const [a, b] = [await layoutGroups(f), await layoutGroups(f)];
    expect(a === b).toBe(true);
  });
});

/** A workload's box on its own, as the layout places it: its `sub` and `marks`, the lines of both views when given, and its name, recommender unless given. */
const workload = (sub: string, marks: readonly string[], lines?: number, label = 'recommender'): FlowNode => ({
  id: 'shop/Deployment/recommender',
  type: 'workload',
  label,
  sub,
  tone: 'normal',
  ...(marks.length ? { marks } : {}),
  ...(lines === undefined ? {} : { lines }),
});

// A box keeps 64 px while its name, the line under it and one mark fit, and grows by one 16 px line for each line
// more. A workload's box holds the lines of whichever view shows more (FlowNode.lines).
it.each<[string, FlowNode, number]>([
  ['lines that fit', workload('1 pod · 1 policy', ['may call anything']), 64],
  ['one line more', workload('1 pod · 1 policy', ['may call anything', 'any caller']), 80],
  ['three lines more', workload('1 pod · 1 policy', ['a', 'b', 'c', 'd']), 112],
  // Three lines on the Policy map (`2 pods · not in the mesh` wraps onto two), four on the Traffic map.
  ['the Traffic view shows more lines', workload('2 pods · not in the mesh', [], 4), 80],
  // atlas-b's local-path-provisioner: 22 characters, one more than a line holds, so its name takes two lines.
  ['a name one character longer than a line', workload('1 pod · 1 policy', ['may call anything'], undefined, 'local-path-provisioner'), 80],
  ['a name that just fits its line', workload('1 pod · 1 policy', ['may call anything'], undefined, 'recommender-v2-canary'), 64],
])("a box's height from the lines it shows %#: %s", async (_n, node, expected) => {
  const f = await layoutFlow({ nodes: [node], edges: [], counts: { workloads: 1, policies: 0, open: 0 } });
  expect(f.nodes[0]?.height).toBe(expected);
});

// Each probe renders an open map again; the same flow is laid out once.
it('lays out the same flow once', async () => {
  const [a, b] = [await shop(), await shop()];
  expect(a === b).toBe(true);
});

// atlas-b as the example cluster runs it: the shop, the traffic namespace's client and server, kind's provisioner and
// Kubescape's storage, with the calls its Traffic map draws, each way between client and server, from postgres up to
// client, and to a service nobody answered, a node the Policy map has none of. Drawn as curves on the Policy map's
// layout, client's line to recommender crossed gateway and server, its line to the Internet crossed
// local-path-provisioner, and recommender's line to postgres crossed api.
const ATLAS_B: ClusterResources = {
  ...SHOP,
  namespaces: [
    ...SHOP.namespaces,
    { name: 'traffic', labels: { 'kubernetes.io/metadata.name': 'traffic' } },
    { name: 'local-path-storage', labels: { 'kubernetes.io/metadata.name': 'local-path-storage' } },
    { name: 'kubescape', labels: { 'kubernetes.io/metadata.name': 'kubescape' } },
  ],
  pods: [
    ...SHOP.pods,
    ...deployment('traffic', 'client', ['client-1'], []).map((p) => ({ ...p, mesh: 'sidecar' as const })),
    ...deployment('traffic', 'server', ['server-1'], [{ name: 'http', port: 8080, protocol: 'TCP' }]).map((p) => ({ ...p, mesh: 'sidecar' as const })),
    ...deployment('local-path-storage', 'local-path-provisioner', ['local-path-provisioner-1'], []),
    ...deployment('kubescape', 'storage', ['storage-1'], [{ name: 'https', port: 8443, protocol: 'TCP' }]),
  ],
  networkPolicies: [
    ...SHOP.networkPolicies,
    networkPolicy('traffic', 'server-allow', { podSelector: { matchLabels: { app: 'server' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: { matchLabels: { app: 'client' } } }], ports: [{ protocol: 'TCP', port: 8080 }] }] }),
    networkPolicy('kubescape', 'storage', { podSelector: { matchLabels: { app: 'storage' } }, policyTypes: ['Ingress'], ingress: [{ ports: [{ protocol: 'TCP', port: 8443 }] }] }),
  ],
};
const UNANSWERED: FlowNode = { id: 'service:recommender.shop.svc.cluster.local', type: 'outside', label: 'recommender', sub: 'no workload answered', tone: 'normal' };
const CALLS = [
  ['traffic/Deployment/client', 'traffic/Deployment/server'],
  ['traffic/Deployment/client', 'shop/Deployment/recommender'],
  ['traffic/Deployment/client', 'outside'],
  ['shop/Deployment/frontend', 'shop/Deployment/cart'],
  ['shop/Deployment/cart', 'payments/Deployment/api'],
  ['payments/Deployment/api', 'payments/Deployment/postgres'],
  ['shop/Deployment/recommender', 'payments/Deployment/postgres'],
  ['traffic/Deployment/server', 'traffic/Deployment/client'],
  ['payments/Deployment/postgres', 'traffic/Deployment/client'],
  ['traffic/Deployment/client', UNANSWERED.id],
].map(([source, target]) => ({ source: source ?? '', target: target ?? '' }));
const atlasB = (): Flow => {
  const f = toFlow(clusterGraph(ATLAS_B), { hidden: defaultHidden(ATLAS_B), show: { networkpolicy: true, cilium: true, istio: true, observed: false, 'ways-in': false }, outside: true });
  return { ...f, nodes: [...f.nodes, UNANSWERED] };
};

/** Every point along a route, 1 px or less apart. */
const pointsAlong = (route: readonly Point[]): Point[] =>
  route.slice(1).flatMap((to, i) => {
    const from = route[i] ?? to, steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y)));
    return Array.from({ length: steps + 1 }, (_, k) => ({ x: from.x + ((to.x - from.x) * k) / steps, y: from.y + ((to.y - from.y) * k) / steps }));
  });
/** Strictly inside a rectangle; the file's own `inside` (:12) compares a child box with its namespace box. */
const within = (p: Point, r: Rect) => p.x > r.x && p.x < r.x + r.width && p.y > r.y && p.y < r.y + r.height;
/** On the box's edge, half a pixel either way: where a route starts and ends. */
const onEdgeOf = (p: Point, r: Rect) =>
  p.x >= r.x - 0.5 && p.x <= r.x + r.width + 0.5 && p.y >= r.y - 0.5 && p.y <= r.y + r.height + 0.5 && !within(p, { x: r.x + 0.5, y: r.y + 0.5, width: r.width - 1, height: r.height - 1 });

/**
 * Each block of alike workloads on the whole map. A block stands inside its members' namespace frame, and its x and y
 * are relative to that frame, as its members' are.
 */
const blockBoxesOf = (p: PositionedFlow): [string, Rect][] => {
  const onMap = placedOnMap(p.nodes);
  return (p.blocks ?? []).map((b) => {
    const frame = onMap.get(p.nodes.find((n) => n.id === b.members[0])?.parent ?? '') ?? { x: 0, y: 0 };
    return [b.id, { x: frame.x + b.x, y: frame.y + b.y, width: b.width, height: b.height }];
  });
};

/**
 * Where a line's route starts and ends, and each box it passes over, namespace boxes aside: a call's route by its
 * pair from `routes` unless another is given, such as a Policy map edge's own. A line from a block of alike workloads
 * starts on the block's outline.
 */
function lineOf(p: PositionedFlow, call: { readonly source: string; readonly target: string }, route = p.routes[JSON.stringify([call.source, call.target])]): string {
  if (!route?.length) return 'no route';
  const boxes = new Map([...placedOnMap(p.nodes), ...blockBoxesOf(p)]), box = (id: string) => boxes.get(id) ?? { x: 0, y: 0, width: 0, height: 0 };
  const over = p.nodes.filter((n) => n.type !== 'namespace' && n.id !== call.source && n.id !== call.target && pointsAlong(route).some((pt) => within(pt, box(n.id)))).map((n) => n.id);
  const start = onEdgeOf(route[0] ?? { x: -1, y: -1 }, box(call.source)) ? 'starts on its caller' : 'starts elsewhere';
  const end = onEdgeOf(route.at(-1) ?? { x: -1, y: -1 }, box(call.target)) ? 'ends on its callee' : 'ends elsewhere';
  return `${start}, ${end}, over [${over.join(', ')}]`;
}

it("routes each call of atlas-b's Traffic map from its caller's box to its callee's, over no other box", async () => {
  const p = await layoutFlow(atlasB(), CALLS);

  expect(CALLS.map((c) => [c.source, c.target, lineOf(p, c)])).toStrictEqual(CALLS.map((c) => [c.source, c.target, 'starts on its caller, ends on its callee, over []']));
});

// No namespace of atlas-b holds more workloads that make the same calls than a row holds, so its Traffic map keeps every box.
it("finds no alike workloads to gather on atlas-b's Traffic map", () => {
  expect(alikeSets(atlasB(), CALLS, 5)).toStrictEqual([]);
});

// The Policy map gives the layout no call: each of its own lines is routed as an edge of the flow. Drawn as curves,
// recommender's line to postgres crossed api. An edge without a route is passed as `[]`, so it reads `no route`
// rather than falling back to a call's route by its pair.
it("routes each line of atlas-b's Policy map from its box to the box it points at, over no other box", async () => {
  const p = await layoutFlow(atlasB());

  expect(p.edges.length).toBe(9);
  expect(p.edges.map((e) => [e.id, lineOf(p, e, e.route ?? [])])).toStrictEqual(p.edges.map((e) => [e.id, 'starts on its caller, ends on its callee, over []']));
});

// A NetworkPolicy's line and an Istio policy's line between the same two boxes are two lines: each is read by its own
// id, so the two start apart. The distance between their starts is measured, in whole pixels (elkjs 0.12.1).
it('gives two lines between the same two boxes two routes', async () => {
  const p = await layoutFlow(atlasB());
  const pairs = Map.groupBy(p.edges, (e) => `${e.source} to ${e.target}`);
  const startsApart = ([a, b]: readonly { readonly route?: readonly Point[] }[]) => {
    const s = a?.route?.[0], t = b?.route?.[0];
    return s && t ? Math.round(Math.hypot(s.x - t.x, s.y - t.y)) : 'no route';
  };

  expect([...pairs].filter(([, edges]) => edges.length > 1).map(([pair, edges]) => [pair, startsApart(edges)])).toStrictEqual([
    ['shop/Deployment/cart to payments/Deployment/api', 59],
    ['shop/Deployment/frontend to shop/Deployment/cart', 59],
  ]);
});

// #47, read on the picture of atlas-b's Policy map: `TCP 5432` sat on the top right corner of the namespace payments,
// `TCP 8443` just under shop's bottom edge, and the line from recommender to postgres ran a few pixels beside a
// namespace box's side. Each row below lists what breaks its rule, so a failure names the parts; each number is the
// least the layout must keep.

/** Each namespace box of a laid-out flow on the whole map, with its namespace's name from its node id `namespace:<name>`. */
const namespaceBoxesOf = (p: PositionedFlow): { readonly name: string; readonly box: Rect }[] => {
  const onMap = placedOnMap(p.nodes);
  return p.nodes.flatMap((n) => {
    const box = onMap.get(n.id);
    return n.type === 'namespace' && box ? [{ name: n.id.replace(/^namespace:/, ''), box }] : [];
  });
};

/**
 * How far a label's box keeps from a namespace box's border: from inside when it lies wholly inside, from outside when it
 * lies wholly outside (its largest gap across or down, so the label grown by that much on every side would just touch the
 * box), and undefined when it lies across the border.
 */
const clearOfBorder = (label: Rect, box: Rect): number | undefined => {
  const inside = Math.min(label.x - box.x, box.x + box.width - (label.x + label.width), label.y - box.y, box.y + box.height - (label.y + label.height));
  if (inside >= 0) return inside;
  const outside = Math.max(box.x - (label.x + label.width), label.x - (box.x + box.width), box.y - (label.y + label.height), label.y - (box.y + box.height));
  return outside >= 0 ? outside : undefined;
};

// A label lies wholly inside a namespace box or wholly outside it, with 8 px between its box and the border either way:
// the room the layout gives a label on each side between two namespaces, so no label hides a border or crowds it. The box
// is the one the label placement uses; React Flow draws the label's background as tall, 24 px (its text with 4 px above
// and below), and journey 02 holds the same rule on the box as drawn.
it("keeps every label of atlas-b's Policy map 8 px clear of each namespace frame's border", async () => {
  const p = await layoutFlow(atlasB());
  const labels = edgeLabelBoxes(p), frames = namespaceBoxesOf(p);

  expect(
    p.edges.flatMap((e) => {
      const label = labels.get(e.id);
      // A labelled edge the answer leaves out would pass unread, so it is named.
      if (!label) return e.label ? [`${e.label} has no label box`] : [];
      return frames.flatMap(({ name, box }) => {
        const clear = clearOfBorder(label, box);
        if (clear === undefined) return [`${e.label} across namespace ${name}'s border`];
        return clear < 8 ? [`${e.label} ${Math.round(clear)} px from namespace ${name}'s border`] : [];
      });
    }),
  ).toStrictEqual([]);
});

/** How far apart two boxes are: the larger of their gaps across and down, 0 when they overlap both ways. */
const gapBetween = (a: Rect, b: Rect): number => Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width), b.y - (a.y + a.height), a.y - (b.y + b.height), 0);

// Two labels keep 4 px apart: a label that meets another crowds it, as `TCP 8080` and `GET /cart` between frontend and
// cart met at a corner (#47), though neither lay on the other's line. Journey 02 holds the same rule on the labels as drawn.
it("keeps every two labels of atlas-b's Policy map 4 px apart", async () => {
  const p = await layoutFlow(atlasB());
  const labels = edgeLabelBoxes(p);
  const placed = p.edges.flatMap((e) => {
    const box = labels.get(e.id);
    return e.label ? [{ label: e.label, box }] : [];
  });

  expect(
    placed.flatMap((a, i) => {
      // A labelled edge the answer leaves out would pass unread, so it is named.
      if (!a.box) return [`${a.label} has no label box`];
      const box = a.box;
      return placed.slice(i + 1).flatMap((b) => {
        const gap = b.box ? gapBetween(box, b.box) : Number.POSITIVE_INFINITY;
        return gap < 4 ? [`${a.label} and ${b.label} ${Math.round(gap)} px apart`] : [];
      });
    }),
  ).toStrictEqual([]);
});

/** How far a straight leg runs from the box's nearest side along it; undefined when it runs beside neither. */
const besideBy = (from: Point, to: Point, box: Rect): number | undefined => {
  if (from.x === to.x && from.y !== to.y && Math.min(from.y, to.y) < box.y + box.height && Math.max(from.y, to.y) > box.y) return Math.min(Math.abs(from.x - box.x), Math.abs(from.x - (box.x + box.width)));
  if (from.y === to.y && from.x !== to.x && Math.min(from.x, to.x) < box.x + box.width && Math.max(from.x, to.x) > box.x) return Math.min(Math.abs(from.y - box.y), Math.abs(from.y - (box.y + box.height)));
  return undefined;
};

// The room a namespace box leaves inside its own sides (NAMESPACE_OPTIONS in layout.ts): a line running beside a side,
// inside the box or outside it, keeps at least that far from it.
it('keeps every stretch of a line that runs beside a namespace frame at least 16 px from it', async () => {
  const p = await layoutFlow(atlasB());
  const frames = namespaceBoxesOf(p);

  expect(
    p.edges.flatMap((e) => {
      const route = e.route ?? [];
      return route.slice(1).flatMap((to, i) => {
        const from = route[i] ?? to;
        return frames.flatMap(({ name, box }) => {
          const distance = besideBy(from, to, box);
          return distance !== undefined && distance < 16 ? [`${e.id} runs ${Math.round(distance)} px beside namespace ${name}`] : [];
        });
      });
    }),
  ).toStrictEqual([]);
});

// The same room on the Traffic map, where ELK routes the calls: a line passing a box of a layer keeps elk.spacing.edgeNode
// from it, and ELK's own default, 10 px, would read as the box's border. client's line to recommender runs up beside
// kubescape's namespace box, the nearest any line comes to a frame here (measured with elkjs 0.12.1).
it("keeps the Traffic map's line nearest to a namespace frame 16 px from it", async () => {
  const p = await layoutFlow(atlasB(), CALLS);
  const frames = namespaceBoxesOf(p);
  const beside = CALLS.flatMap((c) => {
    const route = p.routes[JSON.stringify([c.source, c.target])] ?? [];
    return route.slice(1).flatMap((to, i) =>
      frames.flatMap(({ name, box }) => {
        const px = besideBy(route[i] ?? to, to, box);
        return px === undefined ? [] : [{ call: `${c.source} to ${c.target}`, namespace: name, px }];
      }),
    );
  });

  expect(beside.toSorted((a, b) => a.px - b.px)[0]).toStrictEqual({ call: 'traffic/Deployment/client to shop/Deployment/recommender', namespace: 'kubescape', px: 16 });
});

// postgres's calls to recommender: no policy allows the pair, so the model has an edge for it only while it has figures.
// The 24-hour query names it, so the Traffic map is laid out with it whether it has figures now or not, and the boxes
// stay where they are when it gains or loses them on a poll. So does the box of the callers outside the mesh, which the
// 24-hour query names as calling frontend. Its places are measured at c77abe0 (elkjs 0.12.1).
const POSTGRES_TO_RECOMMENDER = { reporter: 'source', source_workload: 'postgres', source_workload_namespace: 'payments', destination_workload: 'recommender', destination_workload_namespace: 'shop' };
const OUTSIDE_MESH_TO_FRONTEND = { reporter: 'destination', source_workload: 'unknown', source_workload_namespace: 'unknown', destination_workload: 'frontend', destination_workload_namespace: 'shop' };
const WITH_RECENT_CALL: TrafficSnapshot = {
  ...SHOP_TRAFFIC,
  recent: { at: SHOP_TRAFFIC.recent?.at ?? new Date(0), pairs: [...(SHOP_TRAFFIC.recent?.pairs ?? []), { labels: POSTGRES_TO_RECOMMENDER, value: 60 }, { labels: OUTSIDE_MESH_TO_FRONTEND, value: 600 }] },
};
const figuresOf = (requests: readonly PromSample[], tcp: readonly PromSample[]): TrafficSnapshot['figures'] => ({ at: SHOP_TRAFFIC.figures?.at ?? new Date(0), requests, requestBytes: tcp, responseBytes: tcp, closed: [] });
/** The same, with no figures for postgres's call: the shop's request rows only, none of which is postgres's. */
const WITHOUT_ITS_FIGURES: TrafficSnapshot = { ...WITH_RECENT_CALL, figures: figuresOf(SHOP_TRAFFIC.figures?.requests ?? [], []) };
/** The same, with no call from outside the mesh now: the shop's rows but `h`, the one from a caller with no proxy. */
const NO_CALLER_OUTSIDE_THE_MESH: TrafficSnapshot = { ...WITH_RECENT_CALL, figures: figuresOf((SHOP_TRAFFIC.figures?.requests ?? []).filter((s) => s !== SHOP_ROWS.h), [SHOP_ROWS.l]) };

it.each<[string, TrafficSnapshot, { postgresToRecommender: boolean; outsideMesh: boolean }]>([
  ['with figures for both calls', WITH_RECENT_CALL, { postgresToRecommender: true, outsideMesh: true }],
  ["without postgres's", WITHOUT_ITS_FIGURES, { postgresToRecommender: false, outsideMesh: true }],
  ['without the call from outside the mesh', NO_CALLER_OUTSIDE_THE_MESH, { postgresToRecommender: true, outsideMesh: false }],
])("lays the Traffic map out with the calls of the last 24 hours, so a call among them moves no box %#: %s", async (_n, traffic, drawn) => {
  const m = trafficModel(SHOP, traffic, spanOf('5m'));
  const laid = m && trafficLayout(toFlow(clusterGraph(SHOP), { hidden: defaultHidden(SHOP), show: { networkpolicy: true, cilium: true, istio: true, observed: false, 'ways-in': false }, outside: true }), [m]);
  const p = laid && (await layoutFlow(laid.flow, laid.calls));

  expect({
    drawn: {
      postgresToRecommender: m?.edges.some((e) => e.from === 'payments/Deployment/postgres' && e.to === 'shop/Deployment/recommender'),
      outsideMesh: m?.extraNodes.some((n) => n.id === 'outside-mesh'),
    },
    places: p?.nodes.map((n) => [n.id, Math.round(n.x), Math.round(n.y)]),
  }).toStrictEqual({
    drawn,
    places: [
      ['namespace:ingress', 156, 1305],
      ['ingress/Deployment/gateway', 16, 44],
      ['namespace:payments', 51, 755],
      ['payments/Deployment/api', 103, 44],
      ['payments/Deployment/postgres', 16, 204],
      ['namespace:shop', 137, 205],
      ['shop/Deployment/cart', 138, 204],
      ['shop/Deployment/frontend', 75, 44],
      ['shop/Deployment/recommender', 16, 364],
      ['outside', 172, 1140],
      ['outside-mesh', 241, 24],
      ['unseen:shop/search', 378, 755],
    ],
  });
});

// The large cluster's 35 jobs call the same three services. Laid out one box beside the other, they made the map
// 9117 px wide; gathered into one block of rows, five a row, the map is 2802 by 1480. The same flow and calls with a row
// that holds all 35 is laid out again, not read from the layout kept for five a row.
it('lays the large cluster out with its alike jobs in rows, and as one long row when a row holds them all', async () => {
  const size = (p: PositionedFlow) => [Math.round(p.width), Math.round(p.height)];
  const five = await layoutFlow(largeFlow(), LARGE_CALLS, 5);
  const all = await layoutFlow(largeFlow(), LARGE_CALLS, 35);

  expect({ five: size(five), all: { size: size(all), blocks: all.blocks } }).toStrictEqual({ five: [2802, 1480], all: { size: [9117, 2637], blocks: [] } });
});

/** The large cluster laid out five boxes a row. */
const largeInRows = () => layoutFlow(largeFlow(), LARGE_CALLS, 5);
const job = (name: string) => largeId('batch', name);

it("gathers the large cluster's 35 jobs into one block 1032 by 592, in 7 rows of 5 boxes inside its outline", async () => {
  const p = await largeInRows();
  const block = p.blocks?.[0];
  const members = p.nodes.filter((n) => block?.members.includes(n.id));
  const rows = Map.groupBy(members, (n) => n.y);
  // The outline keeps 12 px around its rows, so a line that leaves it never leaves a box.
  const outside = block ? members.filter((n) => n.x < block.x + 12 || n.y < block.y + 12 || n.x + n.width > block.x + block.width - 12 || n.y + n.height > block.y + block.height - 12).map((n) => n.id) : ['no block'];

  expect({
    blocks: p.blocks?.map((b) => [b.id, b.members.length, Math.round(b.width), Math.round(b.height)]),
    boxesPerRow: [...rows.values()].map((row) => row.length),
    outside,
  }).toStrictEqual({ blocks: [['rows:batch/Deployment/ad-feed', 35, 1032, 592]], boxesPerRow: [5, 5, 5, 5, 5, 5, 5], outside: [] });
});

// The boxes are placed by name from the block's corner plus its 12 px outline, a box and the room after it to each
// column, and each 64 px row and the room under it to each row.
it("places the large cluster's jobs by name in rows of five from the corner of their block", async () => {
  const p = await largeInRows();
  const block = p.blocks?.[0] ?? { x: Number.NaN, y: Number.NaN };
  const at = (name: string) => {
    const n = p.nodes.find((x) => x.id === job(name));
    return [name, n ? Math.round(n.x - block.x) : 'not placed', n ? Math.round(n.y - block.y) : 'not placed'];
  };

  expect(['ad-feed', 'audit-trail', 'catalog-import', 'churn-model', 'warehouse-sync'].map(at)).toStrictEqual([
    ['ad-feed', 12, 12],
    ['audit-trail', 220, 12],
    ['catalog-import', 844, 12],
    ['churn-model', 12, 96],
    ['warehouse-sync', 844, 516],
  ]);
});

// 144 calls, of which the jobs' 105 become one line from their block to each of the three services they call.
it("routes one line from the block to each service its jobs call, each from the block's outline to its callee over no box", async () => {
  const p = await largeInRows();
  const keys = Object.keys(p.routes);
  const fromBlock = ['platform/Deployment/config', 'platform/Deployment/telemetry', 'messaging/Deployment/queue'].map((to) => JSON.stringify(['rows:batch/Deployment/ad-feed', to]));
  const calls = keys.map((k): { source: string; target: string } => {
    const [source = '', target = ''] = JSON.parse(k) as string[];
    return { source, target };
  });

  expect({
    routes: keys.length,
    fromBlock: fromBlock.filter((k) => keys.includes(k)),
    lines: calls.filter((c) => lineOf(p, c) !== 'starts on its caller, ends on its callee, over []').map((c) => `${c.source} to ${c.target}: ${lineOf(p, c)}`),
  }).toStrictEqual({ routes: 42, fromBlock, lines: [] });
});

// atlas-b has no set of alike workloads larger than a row, so asking for rows of five changes no place (measured on
// today's layout, elkjs 0.12.1).
it("lays atlas-b's Traffic map out as before when rows of five are asked for", async () => {
  const p = await layoutFlow(atlasB(), CALLS, 5);

  expect({ places: p.nodes.map(rounded), size: [Math.round(p.width), Math.round(p.height)], blocks: p.blocks }).toStrictEqual({
    places: [
      ['namespace:ingress', 439, 1375, 208, 124],
      ['ingress/Deployment/gateway', 16, 44, 176, 64],
      ['namespace:kubescape', 40, 109, 208, 156],
      ['kubescape/Deployment/storage', 16, 44, 176, 96],
      ['namespace:local-path-storage', 728, 117, 234, 140],
      ['local-path-storage/Deployment/local-path-provisioner', 16, 44, 176, 80],
      ['namespace:payments', 339, 435, 236, 284],
      ['payments/Deployment/api', 44, 44, 176, 64],
      ['payments/Deployment/postgres', 21, 204, 176, 64],
      ['namespace:shop', 280, 45, 416, 284],
      ['shop/Deployment/cart', 224, 204, 176, 64],
      ['shop/Deployment/frontend', 224, 44, 176, 64],
      ['shop/Deployment/recommender', 16, 44, 176, 64],
      ['namespace:traffic', 324, 825, 247, 284],
      ['traffic/Deployment/client', 35, 44, 176, 64],
      ['traffic/Deployment/server', 16, 204, 176, 64],
      ['outside', 455, 1210, 176, 64],
      ['service:recommender.shop.svc.cluster.local', 663, 1210, 176, 64],
    ],
    size: [1003, 1544],
    blocks: [],
  });
});

// A block's calls to one peer that carry different marks are drawn as one line per mark on the one route the layout
// gave, each 6 px beside the last; a line of a pair the layout did not route keeps no route.
it('gives the lines of a block to one peer the routed line and the ones beside it, in turn', () => {
  const route = [{ x: 400, y: 600 }, { x: 400, y: 700 }, { x: 900, y: 700 }, { x: 900, y: 800 }];
  const p: PositionedFlow = {
    nodes: [],
    edges: [],
    counts: { workloads: 0, policies: 0, open: 0 },
    width: 0,
    height: 0,
    routes: { [JSON.stringify(['rows:batch/Deployment/ad-feed', 'platform/Deployment/config'])]: route },
  };
  const members = [job('ad-feed'), job('audit-trail')];
  const line = (id: string, target: string, mark: 'allowed' | 'uncovered'): FlowEdge => ({
    id,
    source: 'rows:batch/Deployment/ad-feed',
    target,
    kind: 'traffic',
    label: '2 callers',
    ariaLabel: '',
    mark,
    members,
  });

  expect(withRoutes(p, [line('a', 'platform/Deployment/config', 'allowed'), line('b', 'platform/Deployment/config', 'uncovered'), line('c', 'messaging/Deployment/queue', 'allowed')]).map((e) => [e.id, e.route])).toStrictEqual([
    ['a', route],
    ['b', [{ x: 406, y: 600 }, { x: 406, y: 706 }, { x: 906, y: 706 }, { x: 906, y: 800 }]],
    ['c', undefined],
  ]);
});

// The model marks a pair seen in the last 24 hours with no figure in the time shown so the line above the map can tell
// it from a line without calls. Its label and spoken name already say it, and nothing in the browser reads the mark, so
// the lines the page sends carry it no further, whether the layout routed them or not.
it('sends the browser no mark of a line seen in the last 24 hours', () => {
  const route = [{ x: 400, y: 600 }, { x: 400, y: 700 }];
  const p: PositionedFlow = {
    nodes: [],
    edges: [],
    counts: { workloads: 0, policies: 0, open: 0 },
    width: 0,
    height: 0,
    routes: { [JSON.stringify(['payments/Deployment/api', 'payments/Deployment/postgres'])]: route },
  };
  const seen = (id: string, source: string): FlowEdge => ({
    id,
    source,
    target: 'payments/Deployment/postgres',
    kind: 'traffic',
    label: 'seen in the last 24 hours',
    ariaLabel: 'From api to postgres, allowed by a policy, calls seen in the last 24 hours, not yet in the figures for the last 7 days',
    mark: 'quiet',
    seenInLastDay: true,
  });
  const sent = (id: string, source: string) => ({
    id,
    source,
    target: 'payments/Deployment/postgres',
    kind: 'traffic',
    label: 'seen in the last 24 hours',
    ariaLabel: 'From api to postgres, allowed by a policy, calls seen in the last 24 hours, not yet in the figures for the last 7 days',
    mark: 'quiet',
  });

  expect(withRoutes(p, [seen('a', 'payments/Deployment/api'), seen('b', 'shop/Deployment/recommender')])).toStrictEqual([
    { ...sent('a', 'payments/Deployment/api'), route },
    sent('b', 'shop/Deployment/recommender'),
  ]);
});

// While a workload is chosen the Traffic map draws only its lines. A job in a block of alike workloads has no route of its
// own, since the layout routed the block's one line to each peer, so each of its lines is drawn from its box to that line.
// The places below are the block's as the layout gives them: the block 16 px across and 44 px down in its namespace frame,
// its jobs five a row from the block's corner plus 12 px, 208 px apart across and 84 px down.
describe('the lines of a chosen workload', () => {
  const BATCH_JOBS = (largeFlow().nodes.filter((n) => n.parent === 'namespace:batch').map((n) => n.id)).toSorted();
  const BATCH: AlikeSet = { id: 'rows:batch/Deployment/ad-feed', namespace: 'batch', members: BATCH_JOBS };
  const STORE_SIX = ['cart', 'catalog', 'checkout', 'reviews', 'search', 'suggest'].map((n) => largeId('store', n));
  const STORE: AlikeSet = { id: 'rows:store/Deployment/cart', namespace: 'store', members: STORE_SIX };
  const config = largeId('platform', 'config');
  const telemetry = largeId('platform', 'telemetry');
  const web = largeId('store', 'web');
  const catalog = largeId('store', 'catalog');

  /** A namespace frame at (x, y) on the map, and its members in rows of five inside their block, relative to the frame. */
  const framed = (ns: string, x: number, y: number, members: readonly string[]): PositionedNode[] => [
    { id: `namespace:${ns}`, type: 'namespace', label: `namespace ${ns}`, sub: '', tone: 'normal', x, y, width: 1064, height: 652 },
    ...members.map((id, i): PositionedNode => ({ id, type: 'workload', parent: `namespace:${ns}`, label: id, sub: '', tone: 'open', x: 28 + (i % 5) * 208, y: 56 + Math.floor(i / 5) * 84, width: 176, height: 64 })),
  ];
  /** The block of batch's line to config, ending at x 600, and to telemetry, ending further right at x 1000. */
  const TO_CONFIG = [{ x: 300, y: 736 }, { x: 300, y: 800 }, { x: 600, y: 800 }, { x: 600, y: 900 }];
  const TO_TELEMETRY = [{ x: 500, y: 736 }, { x: 500, y: 780 }, { x: 1000, y: 780 }, { x: 1000, y: 900 }];
  /** web's line down to the block of store's six, ending on the block's top. */
  const WEB_TO_STORE = [{ x: 900, y: 100 }, { x: 900, y: 200 }, { x: 500, y: 200 }, { x: 500, y: 304 }];
  const CATALOG_TO_TELEMETRY = [{ x: 130, y: 1200 }, { x: 130, y: 1300 }, { x: 1000, y: 1300 }, { x: 1000, y: 1500 }];
  const PLACED: PositionedFlow = {
    nodes: [...framed('batch', 24, 100, BATCH_JOBS), ...framed('store', 24, 1300, STORE_SIX)],
    edges: [],
    counts: { workloads: 41, policies: 0, open: 0 },
    width: 2802,
    height: 1480,
    routes: {
      [JSON.stringify([BATCH.id, config])]: TO_CONFIG,
      [JSON.stringify([BATCH.id, telemetry])]: TO_TELEMETRY,
      [JSON.stringify([web, STORE.id])]: WEB_TO_STORE,
      [JSON.stringify([catalog, telemetry])]: CATALOG_TO_TELEMETRY,
    },
  };
  /** One workload's own measured call, as the map draws it while its workload is chosen. */
  const own = (id: string, source: string, target: string): FlowEdge => ({ id, source, target, kind: 'traffic', label: '2 req/s', ariaLabel: '' });
  const routesOf = (edges: readonly FlowEdge[]) => Object.fromEntries(edges.map((e) => [e.id, e.route]));

  // ad-feed is first by name, so it stands in the first column at (52, 156) on the map: its lines run in the gutter right
  // of it. Its two lines leave the box 30 px apart and run 8 px apart, the one to config first, since config's line ends
  // further left. That line runs furthest right under the box, so it turns lowest, under the other's turn.
  it("draws a chosen job's lines from its box in the first column to its block's line to each peer", () => {
    const adFeed = largeId('batch', 'ad-feed');

    expect(routesOf(linesOfChosen(PLACED, [own('a', adFeed, config), own('b', adFeed, telemetry)], adFeed, [BATCH]))).toStrictEqual({
      a: [{ x: 125, y: 220 }, { x: 125, y: 230 }, { x: 240, y: 230 }, { x: 240, y: 792 }, { x: 600, y: 792 }, { x: 600, y: 900 }],
      b: [{ x: 155, y: 220 }, { x: 155, y: 226 }, { x: 248, y: 226 }, { x: 248, y: 772 }, { x: 1000, y: 772 }, { x: 1000, y: 900 }],
    });
  });

  // audit-trail stands in the second column at (260, 156): its lines run in the gutter left of it.
  it("draws a chosen job's lines from its box in another column through the gutter left of it", () => {
    const auditTrail = largeId('batch', 'audit-trail');

    expect(routesOf(linesOfChosen(PLACED, [own('a', auditTrail, config), own('b', auditTrail, telemetry)], auditTrail, [BATCH]))).toStrictEqual({
      a: [{ x: 333, y: 220 }, { x: 333, y: 226 }, { x: 240, y: 226 }, { x: 240, y: 792 }, { x: 600, y: 792 }, { x: 600, y: 900 }],
      b: [{ x: 363, y: 220 }, { x: 363, y: 230 }, { x: 248, y: 230 }, { x: 248, y: 772 }, { x: 1000, y: 772 }, { x: 1000, y: 900 }],
    });
  });

  // The lines are numbered by where they end, left to right, so they do not cross: given in either order, the line to
  // config, which ends further left, leaves the box first and, in the first column, turns lowest under it.
  it("numbers a chosen job's lines by where they end, whatever order they come in", () => {
    const adFeed = largeId('batch', 'ad-feed');
    const lines = [own('a', adFeed, config), own('b', adFeed, telemetry)];

    expect([routesOf(linesOfChosen(PLACED, lines, adFeed, [BATCH])), routesOf(linesOfChosen(PLACED, lines.toReversed(), adFeed, [BATCH]))]).toStrictEqual([
      {
        a: [{ x: 125, y: 220 }, { x: 125, y: 230 }, { x: 240, y: 230 }, { x: 240, y: 792 }, { x: 600, y: 792 }, { x: 600, y: 900 }],
        b: [{ x: 155, y: 220 }, { x: 155, y: 226 }, { x: 248, y: 226 }, { x: 248, y: 772 }, { x: 1000, y: 772 }, { x: 1000, y: 900 }],
      },
      {
        a: [{ x: 125, y: 220 }, { x: 125, y: 230 }, { x: 240, y: 230 }, { x: 240, y: 792 }, { x: 600, y: 792 }, { x: 600, y: 900 }],
        b: [{ x: 155, y: 220 }, { x: 155, y: 226 }, { x: 248, y: 226 }, { x: 248, y: 772 }, { x: 1000, y: 772 }, { x: 1000, y: 900 }],
      },
    ]);
  });

  // web calls six store workloads, which are one block. cart, first by name, stands in the first column at (52, 1356):
  // its line from web is drawn as a line out of the block on web's route reversed, then reversed back, so it starts at web.
  it("draws a call into a block to the chosen job on the block's route reversed, then reversed back", () => {
    const cart = largeId('store', 'cart');

    expect(routesOf(linesOfChosen(PLACED, [own('a', web, cart)], cart, [BATCH, STORE]))).toStrictEqual({
      a: [{ x: 900, y: 100 }, { x: 900, y: 192 }, { x: 244, y: 192 }, { x: 244, y: 1426 }, { x: 140, y: 1426 }, { x: 140, y: 1420 }],
    });
  });

  // A box in no block has the layout's own routes; a block's line to a chosen peer keeps the block's route too.
  it('keeps the routes the map has with no choice for a chosen box in no block', () => {
    const lines = [{ ...own('rows', BATCH.id, telemetry), members: BATCH_JOBS }, own('b', catalog, telemetry)];

    expect([routesOf(linesOfChosen(PLACED, lines, telemetry, [BATCH, STORE])), routesOf(withRoutes(PLACED, lines))]).toStrictEqual([
      { rows: TO_TELEMETRY, b: CATALOG_TO_TELEMETRY },
      { rows: TO_TELEMETRY, b: CATALOG_TO_TELEMETRY },
    ]);
  });
});

/**
 * Where two routes cross: a stretch of one that runs across the map meets a stretch of the other that runs down it,
 * strictly inside both. The layout turns lines only at right angles, so two lines that touch at a corner or an end, or
 * run along each other, do not cross.
 */
const crossingsOf = (a: readonly Point[], b: readonly Point[]): Point[] => {
  const stretches = (r: readonly Point[]) => r.slice(1).map((to, i): [Point, Point] => [r[i] ?? to, to]);
  const between = (v: number, p: number, q: number) => v > Math.min(p, q) && v < Math.max(p, q);
  return stretches(a).flatMap(([p, q]) =>
    stretches(b).flatMap(([u, v]): Point[] => {
      const across = p.y === q.y ? [p, q] : u.y === v.y ? [u, v] : undefined;
      const down = p.x === q.x && p.y !== q.y ? [p, q] : u.x === v.x && u.y !== v.y ? [u, v] : undefined;
      if (!across || !down) return [];
      const [f1, f2] = across as [Point, Point], [d1, d2] = down as [Point, Point];
      return between(d1.x, f1.x, f2.x) && between(f1.y, d1.y, d2.y) ? [{ x: d1.x, y: f1.y }] : [];
    }),
  );
};

// Seven jobs, four a row, each call the same four services, so they are one block with one line to each service. While
// the first job is chosen its own four lines leave its box, turn under it into the gutter on its right and join the
// block's lines: the line that leaves furthest left turns lowest, so no line's turn runs across another's way down.
it('draws the four lines of the first box of a block so that no two of them cross', async () => {
  const jobs = ['j1', 'j2', 'j3', 'j4', 'j5', 'j6', 'j7'], services = ['s1', 's2', 's3', 's4'];
  const f: Flow = { nodes: [...namespaceWith('batch', jobs), ...namespaceWith('platform', services)], edges: [], counts: { workloads: 11, policies: 0, open: 0 } };
  const calls = jobs.flatMap((j) => services.map((s) => ({ source: `batch/${j}`, target: `platform/${s}` })));
  const placed = await layoutFlow(f, calls, 4);
  const sets = foldedSets(f, calls, 4);
  const own = services.map((s): FlowEdge => ({ id: s, source: 'batch/j1', target: `platform/${s}`, kind: 'traffic', label: '1 req/s', ariaLabel: '' }));
  const lines = linesOfChosen(placed, own, 'batch/j1', sets);
  const leftmost = placed.nodes.filter((n) => n.parent === 'namespace:batch').toSorted((a, b) => a.x - b.x || a.y - b.y)[0]?.id;

  expect({
    sets: sets.map((s) => s.members.length),
    leftmost,
    routed: lines.map((e) => [e.id, (e.route?.length ?? 0) > 2]),
    crossings: lines.flatMap((a, i) => lines.slice(i + 1).flatMap((b) => crossingsOf(a.route ?? [], b.route ?? []).map((p) => `${a.id} and ${b.id} at (${p.x}, ${p.y})`))),
  }).toStrictEqual({ sets: [7], leftmost: 'batch/j1', routed: services.map((s) => [s, true]), crossings: [] });
});

// A call to a box the map does not draw is not laid out, so it makes a workload neither alike another nor apart from it:
// six workloads that each call config are one block, though one of them also called a workload no longer running.
it('folds workloads alike by the calls the map draws, whatever their calls to boxes it does not draw', () => {
  const workers = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'];
  const f: Flow = { nodes: [...namespaceWith('batch', workers), ...namespaceWith('platform', ['config'])], edges: [], counts: { workloads: 7, policies: 0, open: 0 } };
  const calls = [...workers.map((w) => ({ source: `batch/${w}`, target: 'platform/config' })), { source: 'batch/w1', target: 'unseen:batch/retired' }];

  expect(foldedSets(f, calls, 5)).toStrictEqual([{ id: 'rows:batch/w1', namespace: 'batch', members: workers.map((w) => `batch/${w}`) }]);
});

// A map with no call drawn is the Policy map's, whose namespaces with no line the packer lays out in rows already, so it
// folds none of its idle workloads into a block, also when it was given calls to boxes it does not draw.
it.each<[string, { source: string; target: string }[]]>([
  ['no call at all', []],
  ['calls only to boxes the map does not draw', [{ source: 'batch/w1', target: 'unseen:batch/retired' }]],
])('folds no workload of a map with no call drawn %#: %s', (_n, calls) => {
  const f: Flow = { nodes: namespaceWith('batch', ['w1', 'w2', 'w3', 'w4', 'w5', 'w6']), edges: [], counts: { workloads: 6, policies: 0, open: 0 } };

  expect(foldedSets(f, calls, 5)).toStrictEqual([]);
});
