import { describe, expect, it } from 'vitest';
import { deployment, networkPolicy, SHOP } from '@/model/fixtures/shop';
import { SHOP_ROWS, SHOP_TRAFFIC } from '@/model/fixtures/traffic';
import { toFlow, type Flow, type FlowNode } from '@/model/flow';
import { clusterGraph, defaultHidden } from '@/model/graph';
import { placedOnMap, type Point, type Rect } from '@/model/label-spots';
import type { PromSample } from '@/model/prometheus-answer';
import { trafficModel } from '@/model/traffic';
import { trafficLayout } from '@/model/traffic-flow';
import type { TrafficSnapshot } from '@/model/traffic-status';
import type { ClusterResources } from '@/model/types';
import { layoutFlow, type PositionedFlow, type PositionedNode } from './layout';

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

  // The Policy map gives the layout no call, so laying out calls must leave its places as they were (measured at 11c9148).
  it('lays out a flow with no call where it did before calls were laid out', async () => {
    const f = await shop();

    expect([f.nodes.map((n) => [n.id, Math.round(n.x), Math.round(n.y), Math.round(n.width), Math.round(n.height)]), Math.round(f.width), Math.round(f.height)]).toStrictEqual([
      [
        ['namespace:ingress', 24, 173, 208, 124],
        ['ingress/Deployment/gateway', 16, 44, 176, 64],
        ['namespace:payments', 24, 745, 237, 268],
        ['payments/Deployment/api', 16, 44, 176, 64],
        ['payments/Deployment/postgres', 45, 188, 176, 64],
        ['namespace:shop', 24, 387, 416, 268],
        ['shop/Deployment/cart', 16, 188, 176, 64],
        ['shop/Deployment/frontend', 16, 44, 176, 64],
        ['shop/Deployment/recommender', 224, 188, 176, 64],
        ['outside', 40, 24, 176, 64],
      ],
      464,
      1037,
    ]);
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
  const f = toFlow(clusterGraph(ATLAS_B), { hidden: defaultHidden(ATLAS_B), show: { networkpolicy: true, istio: true }, outside: true });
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
 * Where a line's route starts and ends, and each box it passes over, namespace boxes aside: a call's route by its
 * pair from `routes` unless another is given, such as a Policy map edge's own.
 */
function lineOf(p: PositionedFlow, call: { readonly source: string; readonly target: string }, route = p.routes[JSON.stringify([call.source, call.target])]): string {
  if (!route?.length) return 'no route';
  const boxes = placedOnMap(p.nodes), box = (id: string) => boxes.get(id) ?? { x: 0, y: 0, width: 0, height: 0 };
  const over = p.nodes.filter((n) => n.type !== 'namespace' && n.id !== call.source && n.id !== call.target && pointsAlong(route).some((pt) => within(pt, box(n.id)))).map((n) => n.id);
  const start = onEdgeOf(route[0] ?? { x: -1, y: -1 }, box(call.source)) ? 'starts on its caller' : 'starts elsewhere';
  const end = onEdgeOf(route.at(-1) ?? { x: -1, y: -1 }, box(call.target)) ? 'ends on its callee' : 'ends elsewhere';
  return `${start}, ${end}, over [${over.join(', ')}]`;
}

it("routes each call of atlas-b's Traffic map from its caller's box to its callee's, over no other box", async () => {
  const p = await layoutFlow(atlasB(), CALLS);

  expect(CALLS.map((c) => [c.source, c.target, lineOf(p, c)])).toStrictEqual(CALLS.map((c) => [c.source, c.target, 'starts on its caller, ends on its callee, over []']));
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

// postgres's calls to recommender: no policy allows the pair, so the model has an edge for it only while it has figures.
// The 24-hour query names it, so the Traffic map is laid out with it whether it has figures now or not, and the boxes
// stay where they are when it gains or loses them on a poll. So does the box of the callers outside the mesh, which the
// 24-hour query names as calling frontend. Its places are measured (elkjs 0.12.1).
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
  const m = trafficModel(SHOP, traffic);
  const laid = m && trafficLayout(toFlow(clusterGraph(SHOP), { hidden: defaultHidden(SHOP), show: { networkpolicy: true, istio: true }, outside: true }), m);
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
      ['namespace:ingress', 144, 1193],
      ['ingress/Deployment/gateway', 16, 44],
      ['namespace:payments', 45, 691],
      ['payments/Deployment/api', 97, 44],
      ['payments/Deployment/postgres', 16, 188],
      ['namespace:shop', 137, 189],
      ['shop/Deployment/cart', 132, 188],
      ['shop/Deployment/frontend', 75, 44],
      ['shop/Deployment/recommender', 16, 332],
      ['outside', 160, 1044],
      ['outside-mesh', 241, 24],
      ['unseen:shop/search', 366, 691],
    ],
  });
});
