import { describe, expect, it } from 'vitest';
import { OUTSIDE } from './classes';
import { SHOP } from './fixtures/shop';
import { AMBIENT, SHOP_TRAFFIC, WAYPOINT, type TrafficCase } from './fixtures/traffic';
import { toFlow, type FlowEdge, type FlowNode } from './flow';
import { workloadText } from './format';
import { clusterGraph } from './graph';
import type { Point } from './label-spots';
import { LARGE_NAMESPACES, largeCallEdges, largeFlow, largeId } from './large-traffic.fixture';
import { readableNames } from './readable-names';
import { spanOf, type SpanKey } from './span';
import { trafficModel, type TrafficMark } from './traffic';
import { extraFlowNodes, trafficEdges } from './traffic-flow';
import { focusLine, focusOn, memberRoute, tieWords, type Focus, type Tie } from './traffic-focus';

/** What a choice keeps, in a form a failure prints whole: the lines by id and ends, the ties by box, the dimmed boxes sorted. */
const seen = (f: Focus | undefined) =>
  f && {
    edges: f.edges.map((e) => [e.id, e.source, e.target]),
    ties: Object.fromEntries(f.ties),
    faded: [...f.faded].toSorted(),
    measured: f.measured,
  };

const CLIENT = 'traffic/Deployment/client';
const SERVER = 'traffic/Deployment/server';
const OTHER = 'traffic/Deployment/other';

const box = (id: string): FlowNode => {
  const [namespace = '', , name = ''] = id.split('/');
  return { id, type: 'workload', parent: `namespace:${namespace}`, label: name, sub: '1 pod · in the mesh', tone: 'normal', lines: 2 };
};
const TRAFFIC_FRAME: FlowNode = { id: 'namespace:traffic', type: 'namespace', label: 'namespace traffic', sub: '', tone: 'normal' };
const INTERNET: FlowNode = { id: OUTSIDE, type: 'outside', label: 'Internet', sub: 'outside the cluster', tone: 'normal' };

/** A measured call as the Traffic map draws it: its figures in the label, and a mark only while it is compared with the policies. */
const call = (id: string, source: string, target: string, mark?: TrafficMark): FlowEdge => ({
  id,
  source,
  target,
  kind: 'traffic',
  label: mark === 'quiet' ? 'no traffic, 5 min' : '1.0 req/s',
  ariaLabel: '',
  ...(mark ? { mark } : {}),
});

const NODES = [TRAFFIC_FRAME, box(CLIENT), box(SERVER), box(OTHER), INTERNET];
const EDGES = [call('traffic-0', CLIENT, SERVER), call('traffic-1', CLIENT, OUTSIDE), call('traffic-2', OTHER, SERVER)];

describe('the calls a chosen workload keeps', () => {
  it('keeps every line when nothing is chosen', () => {
    expect(focusOn(undefined, NODES, EDGES, EDGES)).toBe(undefined);
  });

  it("keeps the chosen workload's lines, names the boxes it calls, and dims every other box", () => {
    expect(seen(focusOn(CLIENT, NODES, EDGES, EDGES))).toStrictEqual({
      edges: [
        ['traffic-0', CLIENT, SERVER],
        ['traffic-1', CLIENT, OUTSIDE],
      ],
      ties: { [SERVER]: 'called', [OUTSIDE]: 'called' },
      faded: [OTHER],
      measured: 2,
    });
  });

  it('names a box that calls the chosen workload and takes its calls too', () => {
    const edges = [call('traffic-0', CLIENT, SERVER), call('traffic-1', SERVER, CLIENT)];

    expect(seen(focusOn(CLIENT, [TRAFFIC_FRAME, box(CLIENT), box(SERVER)], edges, edges))).toStrictEqual({
      edges: [
        ['traffic-0', CLIENT, SERVER],
        ['traffic-1', SERVER, CLIENT],
      ],
      ties: { [SERVER]: 'both' },
      faded: [],
      measured: 2,
    });
  });

  it('lets the Internet be chosen, with the workloads that call it', () => {
    expect(seen(focusOn(OUTSIDE, NODES, EDGES, EDGES))).toStrictEqual({
      edges: [['traffic-1', CLIENT, OUTSIDE]],
      ties: { [CLIENT]: 'calls' },
      faded: [OTHER, SERVER],
      measured: 1,
    });
  });

  // A shared link may name a workload whose namespace is not shown, or one that is gone: the map is drawn as with no choice.
  it.each<[string, string]>([
    ['a workload in a namespace not shown', 'shop/Deployment/cart'],
    ['a workload that does not exist', 'traffic/Deployment/gone'],
    // A namespace frame is drawn as a box too, but its calls are its workloads'.
    ['a namespace frame', 'namespace:traffic'],
  ])('keeps every line when the address names %s', (_name, chosen) => {
    expect(focusOn(chosen, NODES, EDGES, EDGES)).toBe(undefined);
  });

  // Compared with the policies, an idle line is drawn too, but it carries no figures.
  it('counts an idle line it keeps as not measured', () => {
    const edges = [call('traffic-0', CLIENT, SERVER, 'quiet')];

    expect(seen(focusOn(CLIENT, [TRAFFIC_FRAME, box(CLIENT), box(SERVER)], edges, edges))).toStrictEqual({
      edges: [['traffic-0', CLIENT, SERVER]],
      ties: { [SERVER]: 'called' },
      faded: [],
      measured: 0,
    });
  });
});

// On the large cluster the 35 jobs of batch are one block, which draws one line to each of the three services they call.
describe('a chosen workload on a map with a block of alike jobs', () => {
  const BLOCK = 'rows:batch/Deployment/ad-feed';
  const JOB_IDS = (LARGE_NAMESPACES.batch ?? []).toSorted().map((n) => largeId('batch', n));
  const PEERS = [largeId('platform', 'config'), largeId('platform', 'telemetry'), largeId('messaging', 'queue')];
  const own = largeCallEdges();
  const bundled: FlowEdge[] = [
    ...own.filter((e) => !JOB_IDS.includes(e.source)),
    ...PEERS.map((target, i): FlowEdge => ({ id: `rows-${i}`, source: BLOCK, target, kind: 'traffic', label: '35 callers', ariaLabel: '', members: JOB_IDS })),
  ];
  const nodes = largeFlow().nodes;
  /** Every box of the large cluster but the ones named, sorted: what a choice dims. */
  const allBut = (kept: readonly string[]) =>
    nodes
      .filter((n) => n.type !== 'namespace' && !kept.includes(n.id))
      .map((n) => n.id)
      .toSorted();

  it("draws a chosen job's own three lines with its own rates, in place of its block's", () => {
    const fx = largeId('batch', 'fx-rates');

    expect(seen(focusOn(fx, nodes, bundled, own))).toStrictEqual({
      edges: [
        ['traffic-75', fx, PEERS[0]],
        ['traffic-76', fx, PEERS[1]],
        ['traffic-77', fx, PEERS[2]],
      ],
      ties: { [largeId('platform', 'config')]: 'called', [largeId('platform', 'telemetry')]: 'called', [largeId('messaging', 'queue')]: 'called' },
      faded: allBut([fx, ...PEERS]),
      measured: 3,
    });
  });

  it("keeps a chosen service's one line from the block, and names every job of the block as calling it", () => {
    const config = largeId('platform', 'config');

    expect(seen(focusOn(config, nodes, bundled, own))).toStrictEqual({
      edges: [['rows-0', BLOCK, config]],
      ties: Object.fromEntries(JOB_IDS.map((id) => [id, 'calls'])),
      faded: allBut([config, ...JOB_IDS]),
      measured: 1,
    });
  });
});

// netatlas says no call was made only where Istio would have named one: a workload of the shop in the mesh, a time
// with figures, and no kept line that carries figures or reads not measured. What Istio did not report is not the
// same as no call, so every other case says only which calls are shown.
describe('the line above the map while a workload is chosen', () => {
  const RECOMMENDER = 'shop/Deployment/recommender';
  const POSTGRES = 'payments/Deployment/postgres';
  const SHOP_FRAME: FlowNode = { id: 'namespace:shop', type: 'namespace', label: 'namespace shop', sub: '', tone: 'normal' };
  const PAYMENTS_FRAME: FlowNode = { id: 'namespace:payments', type: 'namespace', label: 'namespace payments', sub: '', tone: 'normal' };
  const alone = [SHOP_FRAME, box(RECOMMENDER)];
  const pair = [SHOP_FRAME, PAYMENTS_FRAME, box(RECOMMENDER), box(POSTGRES)];
  // The shop's recommender runs with a sidecar, so Istio names every call it makes or takes.
  const line = (nodes: readonly FlowNode[], edges: readonly FlowEdge[], figures: boolean) => {
    const f = focusOn(RECOMMENDER, nodes, edges, edges);
    return f ? focusLine(SHOP, 'shop / recommender', f, spanOf('1h'), figures) : 'no choice';
  };

  // Its peers' namespaces are not shown, so no line is drawn though Prometheus has figures for the hour.
  it('says Istio reported no calls with the workloads shown when no line is left', () => {
    expect(line(alone, [], true)).toBe('Istio reported no calls of shop / recommender with the workloads shown in the last hour.');
  });

  it('says only its calls are shown when one line is left', () => {
    expect(line(pair, [call('traffic-0', RECOMMENDER, POSTGRES)], true)).toBe('Showing only the calls of shop / recommender.');
  });

  // Prometheus cannot answer for the whole hour, so the line does not claim there was no call.
  it('never says Istio reported no calls when there are no figures for the time chosen', () => {
    expect(line(alone, [], false)).toBe('Showing only the calls of shop / recommender.');
  });

  it.each<[string, TrafficMark]>([
    ['one with no call in the time shown', 'quiet'],
    ['one with no call in the last 24 hours', 'unused'],
  ])('says Istio reported no calls when the only line left is an idle %s', (_name, mark) => {
    expect(line(pair, [call('traffic-0', RECOMMENDER, POSTGRES, mark)], true)).toBe('Istio reported no calls of shop / recommender with the workloads shown in the last hour.');
  });

  // A line that reads not measured is a call Istio could not count, not a line without calls.
  it('says only its calls are shown when the only line left reads not measured', () => {
    expect(line(pair, [call('traffic-0', RECOMMENDER, POSTGRES, 'not-measured')], true)).toBe('Showing only the calls of shop / recommender.');
  });

  // On 24 hours or 7 days, a pair the 24-hour pairs name with no figure in the time shown says calls were seen, so it is
  // not a line without calls, though its mark stays quiet.
  it('says only its calls are shown when the only line left says calls were seen in the last 24 hours', () => {
    const seen: FlowEdge = { ...call('traffic-0', RECOMMENDER, POSTGRES, 'quiet'), label: 'seen in the last 24 hours', seenInLastDay: true };

    expect(line(pair, [seen], true)).toBe('Showing only the calls of shop / recommender.');
  });
});

/** The Policy map's lines of every kind, as the Traffic page lays them out. */
const EVERY_POLICY_KIND = { networkpolicy: true, cilium: true, istio: true, observed: false, 'ways-in': false } as const;

/**
 * The line above the Traffic map of a fixture's cluster, with `chosen` chosen and the namespaces `hidden` not shown,
 * built in the page's steps: the boxes and the lines drawn, compared with the policies, and the chosen workload named
 * by its namespace and name.
 */
function chosenLine(c: TrafficCase, chosen: string, span: SpanKey, hidden: readonly string[] = []): string {
  const g = clusterGraph(c.resources);
  const m = trafficModel(c.resources, c.traffic, spanOf(span));
  const flow = toFlow(g, { hidden: new Set(hidden), show: EVERY_POLICY_KIND, outside: true, vulnerable: new Set() });
  const nodes = m ? [...flow.nodes, ...extraFlowNodes(m)] : flow.nodes;
  const workloads = g.namespaces.flatMap((n) => n.workloads);
  const short = readableNames(workloads);
  const names = new Map(nodes.filter((n) => n.type !== 'namespace').map((n) => [n.id, short.get(n.id) ?? n.label]));
  const edges = m ? trafficEdges(m, { compare: true, visible: new Set(names.keys()), names, span: spanOf(span) }) : [];
  const focus = focusOn(chosen, nodes, edges, edges);
  const workload = workloads.find((w) => w.id === chosen);
  return focus ? focusLine(c.resources, workload ? workloadText(workload.namespace, workload.name) : (names.get(chosen) ?? chosen), focus, spanOf(span), m !== undefined) : 'no choice';
}

const SHOP_CASE: TrafficCase = { resources: SHOP, traffic: SHOP_TRAFFIC };

describe('the line above the map for a chosen box whose calls Istio cannot all name', () => {
  it.each<[string, TrafficCase, string, SpanKey, readonly string[], string]>([
    // The api's one line to postgres had no call in the hour, and the recommender's lines are in a namespace not shown.
    ['a workload in the mesh whose only line had no call', SHOP_CASE, 'payments/Deployment/postgres', '1h', ['shop'], 'Istio reported no calls of payments / postgres with the workloads shown in the last hour.'],
    // The gateway has no proxy: a callee's proxy cannot name it, so its calls come from the callers outside the mesh.
    [
      'a workload not in the mesh',
      SHOP_CASE,
      'ingress/Deployment/gateway',
      '5m',
      [],
      'Showing only the calls of ingress / gateway. ingress / gateway is not in the mesh, so Istio cannot name the calls it makes.',
    ],
    // A workload outside the mesh can call the Internet with no figure.
    ['the Internet, with no line left', SHOP_CASE, 'outside', '5m', ['payments'], 'Showing only the calls of Internet.'],
    ['the callers outside the mesh, with no line left', SHOP_CASE, 'outside-mesh', '5m', ['shop'], 'Showing only the calls of Callers outside the mesh.'],
    // Its one line reads not measured: traffic through a waypoint is not attributed yet.
    ['a workload whose only line reads not measured', WAYPOINT, 'shop/Deployment/recommender', '5m', [], 'Showing only the calls of shop / recommender.'],
    // Calls to it name the waypoint as their destination, so none of them is drawn to its box.
    ['a workload behind a waypoint, with no line', WAYPOINT, 'shop/Deployment/cart', '5m', [], 'Showing only the calls of shop / cart.'],
  ])('%s', (_name, c, chosen, span, hidden, expected) => {
    expect(chosenLine(c, chosen, span, hidden)).toBe(expected);
  });
});

/** The shop with no figures for the time: Prometheus has not answered for it. */
const SHOP_WITHOUT_FIGURES: TrafficCase = { resources: SHOP, traffic: { ...SHOP_TRAFFIC, figures: undefined } };

describe('the line above the map for a chosen workload in ambient mode, and for one outside the mesh with no figures', () => {
  it.each<[string, TrafficCase, string, SpanKey, string]>([
    // ztunnel reports the connections of a workload in ambient mode, and with no waypoint in the cluster nothing takes
    // its calls in its place: Istio would have named them. frontend has no line in AMBIENT.
    ['a workload in ambient mode in a cluster with no waypoint', AMBIENT, 'shop/Deployment/frontend', '1h', 'Istio reported no calls of shop / frontend with the workloads shown in the last hour.'],
    // Whether the time has figures or not, the gateway has no proxy.
    [
      'a workload not in the mesh, on a time with no figures',
      SHOP_WITHOUT_FIGURES,
      'ingress/Deployment/gateway',
      '1h',
      'Showing only the calls of ingress / gateway. ingress / gateway is not in the mesh, so Istio cannot name the calls it makes.',
    ],
  ])('%s', (_name, c, chosen, span, expected) => {
    expect(chosenLine(c, chosen, span)).toBe(expected);
  });
});

// What a box at the other end adds to its spoken name.
it.each<[string, Tie, string]>([
  ['a box that calls the chosen workload', 'calls', ', calls the chosen workload'],
  ['a box the chosen workload calls', 'called', ', takes calls from the chosen workload'],
  ['a box that calls it and takes its calls', 'both', ', calls the chosen workload and takes calls from it'],
])('the words for %s', (_name, tie, expected) => {
  expect(tieWords(tie)).toBe(expected);
});

// A chosen job's own line leaves its box at the bottom middle, runs down and across to the gutter beside the box, inside
// the block's outline, then down to just above the block line's first bend and on along it.
it.each<[string, boolean, Point[]]>([
  [
    'a job that is not in the first column runs left of its box',
    false,
    [{ x: 188, y: 164 }, { x: 188, y: 170 }, { x: 84, y: 170 }, { x: 84, y: 412 }, { x: 700, y: 412 }, { x: 700, y: 500 }],
  ],
  [
    'a job in the first column runs right of its box',
    true,
    [{ x: 188, y: 164 }, { x: 188, y: 170 }, { x: 292, y: 170 }, { x: 292, y: 412 }, { x: 700, y: 412 }, { x: 700, y: 500 }],
  ],
])("a chosen job's line out of its block %#: %s", (_name, firstColumn, expected) => {
  expect(memberRoute({ x: 100, y: 100, width: 176, height: 64 }, firstColumn, [{ x: 380, y: 380 }, { x: 380, y: 420 }, { x: 700, y: 420 }, { x: 700, y: 500 }], 0, 1)).toStrictEqual(expected);
});
