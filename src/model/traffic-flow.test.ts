import { describe, expect, it } from 'vitest';
import type { AlikeSet } from './alike';
import { OUTSIDE } from './classes';
import { authorizationPolicy, RECOMMENDER_DENY, SHOP, withPolicies } from './fixtures/shop';
import { call, requests, SHOP_ROWS, SHOP_TRAFFIC, WAYPOINT, withFigures, type TrafficCase } from './fixtures/traffic';
import { toFlow, type Flow, type FlowEdge } from './flow';
import { clusterGraph, defaultHidden } from './graph';
import { LARGE_NAMESPACES, largeFlow, largeId } from './large-traffic.fixture';
import { spanOf, type Span, type SpanKey } from './span';
import { ERROR_SHARE, OUTSIDE_MESH, trafficModel, type EdgeFigures, type TrafficEdge, type TrafficMark, type TrafficModel } from './traffic';
import { ALIKE_LEGEND, extraFlowNodes, TRAFFIC_LEGEND, trafficEdges, trafficLayout, trafficNodes } from './traffic-flow';
import type { ClusterResources } from './types';

const frontend = 'shop/Deployment/frontend';
const cart = 'shop/Deployment/cart';
const recommender = 'shop/Deployment/recommender';
const api = 'payments/Deployment/api';
const postgres = 'payments/Deployment/postgres';
const search = 'unseen:shop/search';

const BOTH = { networkpolicy: true, cilium: true, istio: true, observed: false, 'ways-in': false };
/** The time a page shows with none chosen, which every row here reads unless it names another. */
const LAST_5_MINUTES = spanOf('5m');

const SHOP_CASE: TrafficCase = { resources: SHOP, traffic: SHOP_TRAFFIC };
/** postgres to recommender with its closed connections alone: no request and no byte read. */
const CONNECTIONS_ONLY: TrafficCase = { resources: SHOP, traffic: withFigures({ closed: [SHOP_ROWS.m] }) };

/** postgres's requests to recommender, 4 a second, each answered 200. */
const postgresToRecommender = requests(call('source', 'payments/postgres', 'shop/recommender'), '200', '-', 4);
/** recommender's only Istio policy a DENY of one address on one port, and no figures: postgres to recommender had no calls in 24 hours. */
const ONLY_A_DENY_IDLE: TrafficCase = { resources: withPolicies(SHOP, RECOMMENDER_DENY), traffic: withFigures({}) };
/** The same policy, and postgres's requests to recommender. */
const ONLY_A_DENY_CALLED: TrafficCase = { resources: withPolicies(SHOP, RECOMMENDER_DENY), traffic: withFigures({ requests: [postgresToRecommender] }) };
/** recommender's only Istio policy a DENY of frontend's calls, which does not name postgres, and postgres's requests to recommender. */
const A_DENY_OF_ANOTHER_CALLED: TrafficCase = {
  resources: withPolicies(
    SHOP,
    authorizationPolicy('shop', 'recommender-refuses-frontend', {
      selector: { matchLabels: { app: 'recommender' } },
      action: 'DENY',
      rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'] } }] }],
    }),
  ),
  traffic: withFigures({ requests: [postgresToRecommender] }),
};

/** A case's traffic model over a time; each case here carries figures, so the model exists. */
function modelOf({ resources, traffic }: TrafficCase, span: Span = LAST_5_MINUTES): TrafficModel {
  const m = trafficModel(resources, traffic, span);
  if (!m) throw new Error('the case carries figures, so trafficModel gives a model');
  return m;
}

const shopModel = () => modelOf(SHOP_CASE);

/** Every node of the cluster drawn: each workload by its name, the Internet, and the model's extra nodes by their labels. */
function everyName(r: ClusterResources, m: TrafficModel): ReadonlyMap<string, string> {
  return new Map([
    ...clusterGraph(r).namespaces.flatMap((n) => n.workloads.map((w) => [w.id, w.name] as const)),
    [OUTSIDE, 'Internet'] as const,
    ...m.extraNodes.map((n) => [n.id, n.label] as const),
  ]);
}

/** A case's traffic edges over a time, with every node drawn but the workloads of namespace `hidden`, as the page leaves them out. */
function edgesOf(c: TrafficCase, compare: boolean, hidden?: string, span: Span = LAST_5_MINUTES) {
  const m = modelOf(c, span);
  const names = new Map([...everyName(c.resources, m)].filter(([id]) => hidden === undefined || !id.startsWith(`${hidden}/`)));
  return trafficEdges(m, { compare, visible: new Set(names.keys()), names, span });
}

const shopEdges = (compare: boolean) => edgesOf(SHOP_CASE, compare);

describe('trafficEdges', () => {
  it.each<[boolean, string, string, string, string, TrafficCase?]>([
    [true, cart, api, 'From cart to api, 6 requests a second, 2.1 percent errors, allowed by a policy', '6 req/s · 2.1% errors'],
    [true, postgres, recommender, 'From postgres to recommender, 18 kilobytes a second over TCP, covered by no policy', '18 kB/s'],
    [true, recommender, postgres, 'From recommender to postgres, allowed by a policy, no calls recorded in the last 24 hours', 'no traffic, 24 h'],
    [true, api, postgres, 'From api to postgres, allowed by a policy, no calls in the last 5 minutes', 'no traffic, 5 min'],
    [
      true,
      OUTSIDE_MESH,
      frontend,
      'From Callers outside the mesh to frontend, 52 requests a second, the callers are outside the mesh, so netatlas cannot tell which workloads they are',
      '52 req/s',
    ],
    [true, api, OUTSIDE, 'From api to Internet, 0.5 requests a second, leaves the cluster: see Outbound', '0.5 req/s'],
    [true, cart, recommender, 'From cart to recommender, 1 request a second, 100 percent errors, refused by the network', '1 req/s · 100% errors'],
    [true, frontend, search, 'From frontend to search, 1 request a second, not running now', '1 req/s'],
    // Without the comparison an edge says only what was measured.
    [false, cart, api, 'From cart to api, 6 requests a second, 2.1 percent errors', '6 req/s · 2.1% errors'],
    // Closed connections are the one figure read, so they are what the edge says.
    [true, postgres, recommender, 'From postgres to recommender, 0.2 connections a second, covered by no policy', '0.2 conn/s', CONNECTIONS_ONLY],
    // Behind a waypoint an idle edge does not claim there was no traffic. (frontend to cart has no idle edge there:
    // ztunnel cannot read cart-callers' HTTP rule, so Istio refuses the pair.)
    [true, recommender, postgres, 'From recommender to postgres, allowed by a policy, traffic not measured, depends: traffic through waypoints is not attributed yet', 'not measured', WAYPOINT],
    // recommender's only Istio policies are DENY policies, which allow nothing: Istio lets postgres in because no ALLOW
    // policy selects recommender (istio/api security/v1beta1/authorization_policy.proto:31 at 97748e4). The edge says
    // so, and never that a policy allows the call, idle or called, whether or not the DENY policy could refuse postgres.
    [
      true,
      postgres,
      recommender,
      'From postgres to recommender, no ALLOW policy selects recommender, so Istio lets in every request that recommender-deny does not refuse, no calls recorded in the last 24 hours',
      'no traffic, 24 h',
      ONLY_A_DENY_IDLE,
    ],
    [
      true,
      postgres,
      recommender,
      'From postgres to recommender, 4 requests a second, no ALLOW policy selects recommender, so Istio lets in every request that recommender-deny does not refuse',
      '4 req/s',
      ONLY_A_DENY_CALLED,
    ],
    [
      true,
      postgres,
      recommender,
      'From postgres to recommender, 4 requests a second, no ALLOW policy selects recommender, so Istio lets in every request that recommender-refuses-frontend does not refuse',
      '4 req/s',
      A_DENY_OF_ANOTHER_CALLED,
    ],
  ])('labels the edge %#: compare %s, from %s to %s', (compare, from, to, ariaLabel, label, c = SHOP_CASE) => {
    const drawn = edgesOf(c, compare).filter((e) => e.source === from && e.target === to);
    expect(drawn.map((e) => ({ kind: e.kind, ariaLabel: e.ariaLabel, label: e.label }))).toStrictEqual([{ kind: 'traffic', ariaLabel, label }]);
  });

  // A quiet edge had no call over the time chosen, so its words name that time. An unused edge had none in the 24 hours
  // the 24-hour query reads, which stays true at 7 days, so its words stay.
  it.each<[SpanKey, string, string, string, string]>([
    ['6h', api, postgres, 'From api to postgres, allowed by a policy, no calls in the last 6 hours', 'no traffic, 6 h'],
    ['7d', recommender, postgres, 'From recommender to postgres, allowed by a policy, no calls recorded in the last 24 hours', 'no traffic, 24 h'],
  ])('labels an idle edge over a chosen time %#: %s, from %s to %s', (span, from, to, ariaLabel, label) => {
    const drawn = edgesOf(SHOP_CASE, true, undefined, spanOf(span)).filter((e) => e.source === from && e.target === to);
    expect(drawn.map((e) => ({ kind: e.kind, ariaLabel: e.ariaLabel, label: e.label }))).toStrictEqual([{ kind: 'traffic', ariaLabel, label }]);
  });

  it('leaves out the idle edges without the comparison: 9 edges, against 11 with it', () => {
    const pairs = (compare: boolean) => shopEdges(compare).map((e) => `${e.source} to ${e.target}`);
    const off = pairs(false), on = pairs(true);
    expect({ off: off.length, on: on.length, leftOut: on.filter((p) => !off.includes(p)).sort() }).toStrictEqual({
      off: 9,
      on: 11,
      leftOut: [`${api} to ${postgres}`, `${recommender} to ${postgres}`],
    });
  });

  // cart to api crosses from shop to payments. The Internet and the model's extra nodes, search among them, are always drawn.
  it.each<[string, string, string[]]>([
    // cart to api and recommender to postgres lose their callee; api's and postgres's own edges lose their caller.
    ['the callee\'s side of cart to api', 'payments', [`${OUTSIDE_MESH} to ${frontend}`, `${cart} to ${recommender}`, `${frontend} to ${cart}`, `${frontend} to ${recommender}`, `${frontend} to ${search}`]],
    // cart's, frontend's and recommender's edges lose their caller; the edges into frontend, cart and recommender lose their callee.
    ['the caller\'s side of cart to api', 'shop', [`${api} to ${OUTSIDE}`, `${api} to ${postgres}`]],
  ])('leaves out an edge with either end in a hidden namespace %#: %s, %s hidden', (_side, hidden, expected) => {
    expect(edgesOf(SHOP_CASE, true, hidden).map((e) => `${e.source} to ${e.target}`)).toStrictEqual(expected);
  });
});

it('explains every look of the comparison in eight lines, the grey one last', () => {
  expect(TRAFFIC_LEGEND).toStrictEqual([
    { mark: 'allowed', text: 'traffic seen, and a policy allows it' },
    { mark: 'uncovered', text: 'traffic seen, no policy covers it' },
    { mark: 'unused', text: 'allowed by a policy, no traffic seen' },
    { mark: 'refused-istio', text: 'refused by Istio' },
    { mark: 'refused-network', text: 'refused by the network' },
    { mark: 'answered-denied', text: 'answered though the policies now deny it' },
    { mark: 'outbound', text: 'leaves the cluster, to the Internet node' },
    { mark: 'not-evaluated', text: 'not compared with the policies, or not measured' },
  ]);
});

// The dashed outline around a block of alike workloads has no words on the map, so the legend says what it stands for.
it('explains the outline of alike workloads in the legend', () => {
  expect(ALIKE_LEGEND).toBe('alike workloads of a namespace: one line stands for all that make the call');
});

describe('trafficNodes', () => {
  // kube-system, which holds coredns, is hidden by default, so every namespace is shown here.
  const shop = (r: ClusterResources = SHOP, vulnerable: ReadonlySet<string> = new Set()) => {
    const g = clusterGraph(r);
    const nodes = toFlow(g, { hidden: new Set(), show: BOTH, vulnerable }).nodes;
    return { nodes, drawn: trafficNodes(nodes, g) };
  };

  it.each<[string, string, ClusterResources?]>([
    ['frontend', '2 pods · in the mesh'],
    ['gateway', '2 pods · not in the mesh'],
    ['coredns', '2 pods · not in the mesh · open'],
    ['recommender', '1 pod · open'],
    // A DENY policy alone leaves recommender open: no ALLOW policy selects it.
    ['recommender', '1 pod · open', withPolicies(SHOP, RECOMMENDER_DENY)],
  ])('says whether the workload is in the mesh, and whether it is open %#: %s, %s', (label, expected, r) => {
    expect(shop(r).drawn.find((n) => n.label === label)?.sub).toBe(expected);
  });

  // The map's marks, then the traffic view's, of one workload.
  it.each<[string, string, ClusterResources, ReadonlySet<string>, [readonly string[] | undefined, readonly string[] | undefined]]>([
    // The map marks postgres's open egress; the traffic view does not.
    ['postgres, whose policy leaves its egress open', 'postgres', SHOP, new Set(), [['may call anything'], undefined]],
    // Being open and vulnerable is about the workload, not its policies, so that mark stays.
    [
      'recommender, open and vulnerable',
      'recommender',
      withPolicies(SHOP, RECOMMENDER_DENY),
      new Set([recommender]),
      [['any caller recommender-deny does not refuse', 'may call anything', 'open and vulnerable'], ['open and vulnerable']],
    ],
  ])("drops the marks of what a workload's policies leave open %#: %s", (_n, label, r, vulnerable, expected) => {
    const { nodes, drawn } = shop(r, vulnerable);
    const marksOf = (list: typeof nodes) => list.find((n) => n.label === label)?.marks;
    expect([marksOf(nodes), marksOf(drawn)]).toStrictEqual(expected);
  });
});

// The Traffic map keeps today's look: a box restricted both ways is drawn as any other, and says nothing of it there.
it('draws a workload restricted both ways on the Traffic map in the plain tone, with no mark', () => {
  const g = clusterGraph(SHOP);
  const nodes = toFlow(g, { hidden: defaultHidden(SHOP), show: BOTH }).nodes;
  const onMap = nodes.find((n) => n.label === 'cart'), drawn = trafficNodes(nodes, g).find((n) => n.label === 'cart');
  // The Policy map's cart first, so the row reads a box that is restricted there. No mark at all, left out or empty.
  expect([onMap?.tone, drawn?.tone, drawn?.marks ?? []]).toStrictEqual(['restricted', 'normal', []]);
});

it("draws the model's extra nodes as the Internet node is drawn", () => {
  expect(extraFlowNodes(shopModel())).toStrictEqual([
    { id: OUTSIDE_MESH, type: 'outside', label: 'Callers outside the mesh', sub: 'no proxy, so no workload name', tone: 'normal' },
    { id: search, type: 'outside', label: 'search', sub: 'shop · not running now', tone: 'normal' },
  ]);
});

describe('trafficLayout', () => {
  const a = 'shop/Deployment/a';
  const b = 'shop/Deployment/b';
  const c = 'shop/Deployment/c';
  const POLICY_MAP: Flow = { nodes: [], edges: [], counts: { workloads: 0, policies: 0, open: 0 } };
  const FIGURES: EdgeFigures = { requests: 2, errors: 0, requestBytes: 0, responseBytes: 0, connections: 0 };
  const called = (from: string, to: string): TrafficEdge => ({ from, to, figures: FIGURES, mark: 'allowed', notes: [], label: '', via: [] });
  const model = (edges: readonly TrafficEdge[], recentCalls: readonly { from: string; to: string }[]): TrafficModel => ({ edges, extraNodes: [], recentCalls, standsOut: [], notes: [] });

  /** The last 5 minutes: a to b called, and c to a called within the 24 hours the 24-hour query reads. */
  const FIVE_MINUTES = model([called(a, b)], [{ from: c, to: a }]);
  /** The last 7 days: a call from a to c, older than the 24-hour query reaches, beside the same calls. */
  const SEVEN_DAYS = model([called(a, b), called(a, c), called(c, a)], [{ from: c, to: a }]);
  /** The last hour: no pair the 5 minutes and the 24-hour query do not have already. */
  const ONE_HOUR = model([called(a, b), called(c, a)], [{ from: c, to: a }]);

  // 7 days can reach a pair the 24-hour query does not, so its pairs are laid out too and the line between them is routed.
  it('lays the map out with the pairs of 7 days beside the 5 minutes, each once and in id order', () => {
    expect([trafficLayout(POLICY_MAP, [FIVE_MINUTES]).calls, trafficLayout(POLICY_MAP, [FIVE_MINUTES, SEVEN_DAYS]).calls]).toStrictEqual([
      [
        { source: a, target: b },
        { source: c, target: a },
      ],
      [
        { source: a, target: b },
        { source: a, target: c },
        { source: c, target: a },
      ],
    ]);
  });

  // So a choice of time from 15 minutes to 24 hours moves no box.
  it('lays the map out as for the 5 minutes alone when the last hour has no other pair', () => {
    expect(trafficLayout(POLICY_MAP, [FIVE_MINUTES, ONE_HOUR]).calls).toStrictEqual([
      { source: a, target: b },
      { source: c, target: a },
    ]);
  });

  // The polled model comes first, so a box both models name keeps the words of the figures polled every 30 seconds.
  it("lays out a box two models both name once, with the first model's words, beside the second's own box", () => {
    const search = 'unseen:shop/search';
    const first = { ...FIVE_MINUTES, extraNodes: [{ id: search, label: 'search', sub: 'shop · not running now' }] };
    const second = { ...SEVEN_DAYS, extraNodes: [{ id: search, label: 'search', sub: 'shop · gone for a week' }, { id: 'unseen:shop/archive', label: 'archive', sub: 'shop · not running now' }] };

    expect(trafficLayout(POLICY_MAP, [first, second]).flow.nodes).toStrictEqual([
      { id: 'unseen:shop/archive', type: 'outside', label: 'archive', sub: 'shop · not running now', tone: 'normal' },
      { id: search, type: 'outside', label: 'search', sub: 'shop · not running now', tone: 'normal' },
    ]);
  });
});

/** A call measured at `requests` a second, `errors` of them failed, and no byte or connection figure. */
const measured = (from: string, to: string, requests: number, mark: TrafficMark = 'allowed', errors = 0): TrafficEdge => ({
  from,
  to,
  figures: { requests, errors, requestBytes: 0, responseBytes: 0, connections: 0 },
  mark,
  notes: [],
  label: '',
  via: [],
});
const modelWith = (edges: readonly TrafficEdge[]): TrafficModel => ({ edges, extraNodes: [], recentCalls: [], standsOut: [], notes: [] });

// A set of alike workloads is drawn as one block of rows, so their calls to or from one peer are one line from or to
// the block, which says how many workloads it stands for and the sum of their figures.
describe('one line from a block of alike workloads to each peer', () => {
  const BLOCK = 'rows:batch/Deployment/ad-feed';
  const JOBS = (LARGE_NAMESPACES.batch ?? []).toSorted().map((n) => largeId('batch', n));
  const config = largeId('platform', 'config');
  const web = largeId('store', 'web');
  const BATCH: AlikeSet = { id: BLOCK, namespace: 'batch', members: JOBS };
  /** The six store workloads web calls, by name. */
  const STORE_SIX = ['cart', 'catalog', 'checkout', 'reviews', 'search', 'suggest'].map((n) => largeId('store', n));
  const STORE: AlikeSet = { id: 'rows:store/Deployment/cart', namespace: 'store', members: STORE_SIX };

  /** Every workload of the large cluster drawn, each named by its name. */
  const names = new Map(largeFlow().nodes.filter((n) => n.type === 'workload').map((n) => [n.id, n.label]));
  const drawn = (edges: readonly TrafficEdge[], compare: boolean, sets?: readonly AlikeSet[]) =>
    trafficEdges(modelWith(edges), { compare, visible: new Set(names.keys()), names, span: LAST_5_MINUTES, ...(sets ? { sets } : {}) });
  const read = (e: FlowEdge) => ({ id: e.id, source: e.source, target: e.target, label: e.label, ariaLabel: e.ariaLabel, members: e.members, title: e.title });

  it('draws the calls of 35 jobs to one service as one line from their block, with the count and the sum', () => {
    expect(drawn(JOBS.map((j) => measured(j, config, 2)), false, [BATCH]).map(read)).toStrictEqual([
      {
        id: 'traffic-rows-0',
        source: BLOCK,
        target: config,
        label: '35 callers · 70 req/s',
        ariaLabel: 'From 35 workloads of batch to config, 70 requests a second in all',
        members: JOBS,
        // Over ten, the title names the first ten by the block's order and counts the rest.
        title: 'ad-feed, audit-trail, cart-cleanup, catalog-export, catalog-import, churn-model, coupon-expiry, feed-export, fraud-score, fx-rates and 25 more',
      },
    ]);
  });

  // A person who points at a line's label reads which workloads it stands for: every name up to ten, then the first ten
  // and how many more.
  it.each<[string, number, string]>([
    ['ten jobs', 10, 'ad-feed, audit-trail, cart-cleanup, catalog-export, catalog-import, churn-model, coupon-expiry, feed-export, fraud-score and fx-rates'],
    ['eleven jobs', 11, 'ad-feed, audit-trail, cart-cleanup, catalog-export, catalog-import, churn-model, coupon-expiry, feed-export, fraud-score, fx-rates and 1 more'],
  ])("names the workloads of a line in its label's title %#: %s of the block call", (_n, callers, title) => {
    expect(drawn(JOBS.slice(0, callers).map((j) => measured(j, config, 2)), false, [BATCH]).map((e) => [e.label, e.title])).toStrictEqual([[`${callers} callers · ${callers * 2} req/s`, title]]);
  });

  // Compared with the policies, the calls a policy allows and the ones no policy covers are two lines, each with its own
  // count and sum, and each says its mark as a line of one workload does.
  it('draws one line per mark from the block when the policies are compared', () => {
    const edges = JOBS.map((j, i) => measured(j, config, 2, i < 20 ? 'allowed' : 'uncovered'));

    expect(drawn(edges, true, [BATCH]).map((e) => [e.id, e.label, e.ariaLabel, e.mark, e.members?.length])).toStrictEqual([
      ['traffic-rows-0', '20 callers · 40 req/s', 'From 20 workloads of batch to config, 40 requests a second in all, allowed by a policy', 'allowed', 20],
      ['traffic-rows-1', '15 callers · 30 req/s', 'From 15 workloads of batch to config, 30 requests a second in all, covered by no policy', 'uncovered', 15],
    ]);
  });

  // The layout draws the lines of one pair side by side in the order it gets them, so a poll that lists the calls in
  // another order must not swap them: the marks come in the order the legend lists them, allowed before no policy.
  it('gives the lines of one pair in the same order whatever order the calls come in', () => {
    const edges = JOBS.map((j, i) => measured(j, config, 2, i < 20 ? 'allowed' : 'uncovered'));
    const listed = (list: readonly TrafficEdge[]) => drawn(list, true, [BATCH]).map((e) => [e.id, e.label]);

    expect([listed(edges), listed(edges.toReversed())]).toStrictEqual([
      [
        ['traffic-rows-0', '20 callers · 40 req/s'],
        ['traffic-rows-1', '15 callers · 30 req/s'],
      ],
      [
        ['traffic-rows-0', '20 callers · 40 req/s'],
        ['traffic-rows-1', '15 callers · 30 req/s'],
      ],
    ]);
  });

  it('draws the calls of one workload to six alike workloads as one line to their block', () => {
    expect(drawn(STORE_SIX.map((s) => measured(web, s, 1)), false, [STORE]).map(read)).toStrictEqual([
      {
        id: 'traffic-rows-0',
        source: web,
        target: 'rows:store/Deployment/cart',
        label: '6 called · 6 req/s',
        ariaLabel: 'From web to 6 workloads of store, 6 requests a second in all',
        members: STORE_SIX,
        title: 'cart, catalog, checkout, reviews, search and suggest',
      },
    ]);
  });

  // With no set given, as on a map that folds nothing, each call keeps its own line.
  it('keeps one line per call when no set is given', () => {
    const lines = drawn(JOBS.slice(0, 3).map((j) => measured(j, config, 2)), false);

    expect(lines.map((e) => [e.id, e.source, e.label, e.members])).toStrictEqual([
      ['traffic-0', JOBS[0], '2 req/s', undefined],
      ['traffic-1', JOBS[1], '2 req/s', undefined],
      ['traffic-2', JOBS[2], '2 req/s', undefined],
    ]);
  });
});

// A bundled line speaks for every call it joins, so it joins only calls of which it says the same: the same mark (with
// the policies compared), the same policy words, the same notes, and the same side of the share of failed requests from
// which What stands out lists a call under Errors. A call that differs gets a line of its own, or one with the calls that
// share its words. The lines of one pair and one mark come in the order of their first workload in the block.
describe('the calls one line from a block stands for', () => {
  const NAMES = ['j1', 'j2', 'j3', 'j4', 'j5', 'j6', 'j7'];
  const job = (name: string): string => `batch/Deployment/${name}`;
  const JOBS = NAMES.map(job);
  const [j1 = '', j2 = '', j3 = '', j4 = '', j5 = '', j6 = '', j7 = ''] = JOBS;
  const BATCH: AlikeSet = { id: `rows:${j1}`, namespace: 'batch', members: JOBS };
  const config = 'platform/Deployment/config';
  const web = 'store/Deployment/web';
  const STORE_SIX = ['cart', 'catalog', 'checkout', 'reviews', 'search', 'suggest'].map((n) => `store/Deployment/${n}`);
  const STORE: AlikeSet = { id: `rows:${STORE_SIX[0] ?? ''}`, namespace: 'store', members: STORE_SIX };
  const catalog = 'store/Deployment/catalog';
  const names = new Map([...JOBS, config, web, ...STORE_SIX].map((id) => [id, id.split('/').at(-1) ?? id]));
  const lines = (edges: readonly TrafficEdge[], compare: boolean, sets: readonly AlikeSet[] = [BATCH]) =>
    trafficEdges(modelWith(edges), { compare, visible: new Set(names.keys()), names, span: LAST_5_MINUTES, sets });
  /** A line as a person meets it: its label, its title, what it says, its mark and the workloads it stands for. */
  const read = (e: FlowEdge) => ({ id: e.id, label: e.label, title: e.title, ariaLabel: e.ariaLabel, mark: e.mark, members: e.members });

  /** config's only Istio policy a DENY of a caller from elsewhere, so no ALLOW policy selects config and Istio lets the jobs in. */
  const NO_ALLOW_POLICY = { refusers: [{ kind: 'AuthorizationPolicy' as const, namespace: 'platform', name: 'config-deny-other' }], networkPolicy: false };
  /** Why netatlas cannot tell whether the network lets one job's call through: a field of its policy netatlas does not know. */
  const CANNOT_TELL = 'netatlas cannot tell whether the network lets it through: it uses toWidget, which netatlas does not know';

  // Seven jobs call config, which only a DENY policy selects. A NetworkPolicy allows j1's calls; no policy allows the
  // other six, which Istio lets in because no ALLOW policy selects config. Both marks read allowed.
  it('draws a job a policy allows apart from six that Istio lets in for want of an ALLOW policy, each line with its own words', () => {
    const edges = JOBS.map((j) => (j === j1 ? measured(j, config, 2) : { ...measured(j, config, 2), noAllowPolicy: NO_ALLOW_POLICY }));

    expect(lines(edges, true).map(read)).toStrictEqual([
      { id: 'traffic-rows-0', label: 'j1 · 2 req/s', title: 'j1', ariaLabel: 'From j1 of batch to config, 2 requests a second, allowed by a policy', mark: 'allowed', members: [j1] },
      {
        id: 'traffic-rows-1',
        label: '6 callers · 12 req/s',
        title: 'j2, j3, j4, j5, j6 and j7',
        ariaLabel: 'From 6 workloads of batch to config, 12 requests a second in all, no ALLOW policy selects config, so Istio lets in every request that config-deny-other does not refuse',
        mark: 'allowed',
        members: [j2, j3, j4, j5, j6, j7],
      },
    ]);
  });

  // Without the comparison the marks are not drawn, but a note is still said, so the one call it is about keeps it.
  it("keeps the call netatlas cannot tell on a line of its own with Compare off, and says nothing of it on the other six's", () => {
    const edges = JOBS.map((j) => (j === j1 ? { ...measured(j, config, 2, 'not-evaluated'), notes: [CANNOT_TELL] } : measured(j, config, 2)));

    expect(lines(edges, false).map(read)).toStrictEqual([
      { id: 'traffic-rows-0', label: 'j1 · 2 req/s', title: 'j1', ariaLabel: `From j1 of batch to config, 2 requests a second, ${CANNOT_TELL}`, mark: undefined, members: [j1] },
      { id: 'traffic-rows-1', label: '6 callers · 12 req/s', title: 'j2, j3, j4, j5, j6 and j7', ariaLabel: 'From 6 workloads of batch to config, 12 requests a second in all', mark: undefined, members: [j2, j3, j4, j5, j6, j7] },
    ]);
  });

  // The note is on j4, not the first job, so a line that took its notes from its first call alone would lose it.
  it('keeps a note on one job of seven on a line of its own when the policies are compared', () => {
    const edges = JOBS.map((j) => (j === j4 ? { ...measured(j, config, 2), notes: [CANNOT_TELL] } : measured(j, config, 2)));

    expect(lines(edges, true).map(read)).toStrictEqual([
      {
        id: 'traffic-rows-0',
        label: '6 callers · 12 req/s',
        title: 'j1, j2, j3, j5, j6 and j7',
        ariaLabel: 'From 6 workloads of batch to config, 12 requests a second in all, allowed by a policy',
        mark: 'allowed',
        members: [j1, j2, j3, j5, j6, j7],
      },
      { id: 'traffic-rows-1', label: 'j4 · 2 req/s', title: 'j4', ariaLabel: `From j4 of batch to config, 2 requests a second, allowed by a policy, ${CANNOT_TELL}`, mark: 'allowed', members: [j4] },
    ]);
  });

  // Summed with six that never fail, j3's failures read as 14 percent of the block's line; What stands out lists j3
  // alone, at 100 percent.
  it('draws a job that fails every request apart, with its own share, and the other six with their own sum', () => {
    const edges = JOBS.map((j) => measured(j, config, 2, 'allowed', j === j3 ? 2 : 0));

    expect(lines(edges, true).map(read)).toStrictEqual([
      {
        id: 'traffic-rows-0',
        label: '6 callers · 12 req/s',
        title: 'j1, j2, j4, j5, j6 and j7',
        ariaLabel: 'From 6 workloads of batch to config, 12 requests a second in all, allowed by a policy',
        mark: 'allowed',
        members: [j1, j2, j4, j5, j6, j7],
      },
      { id: 'traffic-rows-1', label: 'j3 · 2 req/s · 100% errors', title: 'j3', ariaLabel: 'From j3 of batch to config, 2 requests a second, 100 percent errors, allowed by a policy', mark: 'allowed', members: [j3] },
    ]);
  });

  // The share is compared with the one What stands out lists a call under Errors from, read from where that rule keeps
  // it, so the two never disagree. Calls on one side of it stay one line, whatever their shares.
  it.each<[string, (job: string) => number, string[][]]>([
    ['three fail every request and four half of them', (j) => ([j1, j2, j3].includes(j) ? 2 : 1), [JOBS]],
    ['one fails a share under the threshold', (j) => (j === j3 ? ERROR_SHARE : 0), [JOBS]],
    ['one fails a share right at the threshold', (j) => (j === j3 ? 2 * ERROR_SHARE : 0), [[j1, j2, j4, j5, j6, j7], [j3]]],
  ])('joins the calls that sit on one side of the Errors threshold and parts the ones that do not %#: %s', (_n, errors, expected) => {
    expect(lines(JOBS.map((j) => measured(j, config, 2, 'allowed', errors(j))), true).map((e) => e.members)).toStrictEqual(expected);
  });

  // A line from part of a block says which jobs make the calls: by name while they are one to three, by count beyond.
  it.each<[string, TrafficEdge[], AlikeSet, ReturnType<typeof read>]>([
    [
      'one job of seven calls',
      [measured(j5, config, 2)],
      BATCH,
      { id: 'traffic-rows-0', label: 'j5 · 2 req/s', title: 'j5', ariaLabel: 'From j5 of batch to config, 2 requests a second', mark: undefined, members: [j5] },
    ],
    [
      'one of six alike workloads is called',
      [measured(web, catalog, 1)],
      STORE,
      { id: 'traffic-rows-0', label: 'catalog · 1 req/s', title: 'catalog', ariaLabel: 'From web to catalog of store, 1 request a second', mark: undefined, members: [catalog] },
    ],
    [
      'two jobs call',
      [j1, j2].map((j) => measured(j, config, 2)),
      BATCH,
      { id: 'traffic-rows-0', label: '2 callers · 4 req/s', title: 'j1 and j2', ariaLabel: 'From j1 and j2 of batch to config, 4 requests a second in all', mark: undefined, members: [j1, j2] },
    ],
    [
      'three jobs call',
      [j1, j2, j3].map((j) => measured(j, config, 2)),
      BATCH,
      { id: 'traffic-rows-0', label: '3 callers · 6 req/s', title: 'j1, j2 and j3', ariaLabel: 'From j1, j2 and j3 of batch to config, 6 requests a second in all', mark: undefined, members: [j1, j2, j3] },
    ],
    [
      'four jobs call',
      [j1, j2, j3, j4].map((j) => measured(j, config, 2)),
      BATCH,
      { id: 'traffic-rows-0', label: '4 callers · 8 req/s', title: 'j1, j2, j3 and j4', ariaLabel: 'From 4 workloads of batch to config, 8 requests a second in all', mark: undefined, members: [j1, j2, j3, j4] },
    ],
  ])('names the workloads a line from part of a block stands for %#: %s', (_n, edges, set, expected) => {
    expect(lines(edges, false, [set]).map(read)).toStrictEqual([expected]);
  });

  // Without the comparison no mark is said, so calls that differ only in their mark say the same and stay one line.
  it('draws the calls of seven jobs with different marks as one line with Compare off', () => {
    const edges = JOBS.map((j) => measured(j, config, 2, [j1, j2, j3].includes(j) ? 'uncovered' : 'allowed'));

    expect(lines(edges, false).map((e) => [e.id, e.label, e.ariaLabel, e.mark, e.members])).toStrictEqual([
      ['traffic-rows-0', '7 callers · 14 req/s', 'From 7 workloads of batch to config, 14 requests a second in all', undefined, JOBS],
    ]);
  });

  // Four jobs of the batch block call five of the store block's six: the line runs from block to block, and it is the
  // callers it counts and names, as on a line from a block to one workload.
  it('counts the callers of a line from one block to another', () => {
    const edges = [j1, j2, j3, j4].flatMap((j) => STORE_SIX.slice(0, 5).map((s) => measured(j, s, 1)));

    expect(lines(edges, false, [BATCH, STORE]).map((e) => [e.source, e.target, e.label, e.ariaLabel, e.members])).toStrictEqual([
      [BATCH.id, STORE.id, '4 callers · 20 req/s', 'From 4 workloads of batch to 5 workloads of store, 20 requests a second in all', [j1, j2, j3, j4]],
    ]);
  });

  // A pair a policy allows and no job called reads as an idle line of one workload does: how long nothing was seen.
  it.each<[TrafficMark, string, string]>([
    ['unused', '7 callers · no traffic, 24 h', 'From 7 workloads of batch to config, allowed by a policy, no calls recorded in the last 24 hours'],
    ['quiet', '7 callers · no traffic, 5 min', 'From 7 workloads of batch to config, allowed by a policy, no calls in the last 5 minutes'],
  ])('labels a line from a block none of whose jobs made a call %#: %s', (mark, label, ariaLabel) => {
    const edges = JOBS.map((j): TrafficEdge => ({ ...measured(j, config, 0, mark), figures: null }));

    expect(lines(edges, true).map((e) => [e.label, e.ariaLabel, e.mark, e.members])).toStrictEqual([[label, ariaLabel, mark, JOBS]]);
  });
});

// On 24 hours or 7 days, a pair the 24-hour pairs name with no figure in the time shown called within the time: its
// drawn line is marked so, for the line above the map, which must not call it a line without calls. On a shorter time
// both "called in the last 24 hours" and "no call in the time shown" can be true, and pairs netatlas cannot judge by
// name nothing, so those lines carry no such mark.
describe('the drawn line of an allowed pair the 24-hour pairs name, with no figure in the time shown', () => {
  const { recent: _pairs, ...WITHOUT_PAIRS } = SHOP_TRAFFIC;
  const names = new Map([
    [api, 'api'],
    [postgres, 'postgres'],
  ]);
  const drawn = (traffic: typeof SHOP_TRAFFIC, span: SpanKey) => {
    const m = trafficModel(SHOP, traffic, spanOf(span));
    return m ? trafficEdges(m, { compare: true, visible: new Set([api, postgres]), names, span: spanOf(span) }) : [];
  };
  const line = (label: string, said: string) => ({ id: 'traffic-0', source: api, target: postgres, kind: 'traffic', label, ariaLabel: `From api to postgres, allowed by a policy, ${said}`, mark: 'quiet' });

  it.each<[string, typeof SHOP_TRAFFIC, SpanKey, object]>([
    [
      'on the last 7 days, marked seen in the last 24 hours',
      SHOP_TRAFFIC,
      '7d',
      { ...line('seen in the last 24 hours', 'calls seen in the last 24 hours, not yet in the figures for the last 7 days'), seenInLastDay: true },
    ],
    [
      'on the last 24 hours, marked seen in the last 24 hours',
      SHOP_TRAFFIC,
      '24h',
      { ...line('seen in the last 24 hours', 'calls seen in the last 24 hours, not yet in the figures for the last 24 hours'), seenInLastDay: true },
    ],
    ['on the last 6 hours, with no mark', SHOP_TRAFFIC, '6h', line('no traffic, 6 h', 'no calls in the last 6 hours')],
    ['on the last 7 days with no 24-hour pairs to judge by, with no mark', WITHOUT_PAIRS, '7d', line('no traffic, 7 days', 'no calls in the last 7 days')],
  ])('%s', (_name, traffic, span, expected) => {
    expect(drawn(traffic, span)).toStrictEqual([expected]);
  });
});
