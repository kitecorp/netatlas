import { describe, expect, it } from 'vitest';
import { ccnp, CILIUM, cnp, withCilium, withNodeAgent, withSettings } from './fixtures/cilium';
import {
  AMBIENT_SHOP,
  app,
  authorizationPolicy,
  deployment,
  gateway as gatewayObject,
  MESH_DENY_ADMIN,
  networkPolicy,
  RECOMMENDER_AT_SERVICE,
  RECOMMENDER_DENY,
  REQUIRE_WAYPOINT,
  service,
  SHOP,
  WAYPOINT_SHOP,
  withGateways,
  withPolicies,
  withServices,
} from './fixtures/shop';
import { AMBIENT, bytes, call, closed, EGRESS_GATEWAY, INGRESS, requests, SHOP_ROWS, SHOP_TRAFFIC, WAYPOINT, withFigures, type TrafficCase } from './fixtures/traffic';
import { spanOf, type SpanKey } from './span';
import { measuredPairs, trafficModel, type EdgeFigures, type ExtraNode, type StandsOutGroup, type TrafficEdge, type TrafficMark } from './traffic';
import { trafficEdges } from './traffic-flow';
import type { TrafficSnapshot } from './traffic-status';
import type { CiliumEgressRule, ClusterResources, Mesh, PolicyRef } from './types';

const gateway = 'ingress/Deployment/gateway';
const frontend = 'shop/Deployment/frontend';
const cart = 'shop/Deployment/cart';
const recommender = 'shop/Deployment/recommender';
const api = 'payments/Deployment/api';
const postgres = 'payments/Deployment/postgres';
const egressGateway = 'istio-system/Deployment/istio-egressgateway';

/** The time a page shows with none chosen, which every row here reads unless it names another. */
const LAST_5_MINUTES = spanOf('5m');

const np = (namespace: string, name: string): PolicyRef => ({ kind: 'NetworkPolicy', namespace, name });
const requestsOnly = (requests: number, errors = 0) => ({ requests, errors, requestBytes: 0, responseBytes: 0, connections: 0 });
/** The id of an edge, which keys its item under What stands out: its two ends' ids as a JSON pair. */
const edgeId = (from: string, to: string) => JSON.stringify([from, to]);

/** SHOP_TRAFFIC with recommender's pod outside the mesh. */
const RECOMMENDER_UNMESHED: ClusterResources = { ...SHOP, pods: SHOP.pods.map((p) => (p.workload.name === 'recommender' ? { ...p, mesh: 'none' } : p)) };

it('edges of the shop\'s traffic', () => {
  // The gateway-to-frontend and every to-coredns edge are absent: the gateway is not meshed, and coredns is kube-dns.
  expect(trafficModel(SHOP, SHOP_TRAFFIC, LAST_5_MINUTES)?.edges.map((e) => [e.from, e.to, e.mark, e.figures, e.notes, e.label])).toStrictEqual([
    ['outside-mesh', frontend, 'not-evaluated', requestsOnly(52), ['the callers are outside the mesh, so netatlas cannot tell which workloads they are'], ''],
    [api, 'outside', 'outbound', requestsOnly(0.5), [], ''],
    [api, postgres, 'quiet', null, [], 'TCP 5432'],
    [api, cart, 'refused-istio', requestsOnly(0.5), [], ''],
    [postgres, recommender, 'uncovered', { requests: 0, errors: 0, requestBytes: 9000, responseBytes: 9000, connections: 0.2 }, [], ''],
    [cart, api, 'allowed', requestsOnly(6, 0.126), [], ''],
    [cart, recommender, 'refused-network', requestsOnly(1, 1), [], ''],
    [frontend, cart, 'allowed', requestsOnly(12), [], ''],
    [frontend, recommender, 'answered-denied', requestsOnly(3), [], ''],
    [frontend, 'unseen:shop/search', 'not-evaluated', requestsOnly(1), ['not running now'], ''],
    [recommender, postgres, 'unused', null, [], 'TCP 5432'],
  ]);
});

// Every group of What stands out, each in its tone: the open colour for traffic no policy covers, the
// warning one for refusals and denied answers.
it('what stands out in the shop\'s traffic', () => {
  const model = trafficModel(SHOP, SHOP_TRAFFIC, LAST_5_MINUTES);
  expect({ standsOut: model?.standsOut, extraNodes: model?.extraNodes }).toStrictEqual({
    standsOut: [
      {
        title: 'Traffic no policy covers',
        tone: 'open',
        items: [{ id: edgeId(postgres, recommender), text: 'postgres calls recommender, 18 kilobytes a second over TCP.', reason: 'No policy restricts calls out of postgres or into recommender.' }],
      },
      {
        title: 'Allowed, not used',
        tone: 'normal',
        items: [{ id: edgeId(recommender, postgres), text: 'recommender may call postgres on TCP 5432.', reason: 'Allowed by postgres-allow. No calls recorded in the last 24 hours.' }],
      },
      { title: 'Errors', tone: 'normal', items: [{ id: edgeId(cart, api), text: 'cart calls api: 2.1% of requests fail.', reason: '6 requests a second over the last 5 minutes.' }] },
      {
        title: 'Refused calls',
        tone: 'warn',
        items: [
          { id: edgeId(api, cart), text: 'api calls cart: refused by Istio.', reason: 'Every answer was a 403, and the Istio policies on cart do not allow api.' },
          { id: edgeId(cart, recommender), text: 'cart calls recommender: refused by the network.', reason: 'No call got an answer: the connection failed, or no upstream was healthy.' },
        ],
      },
      {
        title: 'Answered though the policies deny it',
        tone: 'warn',
        items: [
          {
            id: edgeId(frontend, recommender),
            text: 'frontend calls recommender, 3 requests a second.',
            reason: 'The policies deny this call, yet it was answered: an enforcer may be missing, or a policy is newer than the figures.',
          },
        ],
      },
    ],
    extraNodes: [
      { id: 'outside-mesh', label: 'Callers outside the mesh', sub: 'no proxy, so no workload name' },
      { id: 'unseen:shop/search', label: 'search', sub: 'shop · not running now' },
    ],
  });
});

// An error share is measured over the time chosen, so its reason names that time.
it("names the time chosen in the reason of an Errors item", () => {
  const errorsOver = (span: string) => trafficModel(SHOP, SHOP_TRAFFIC, spanOf(span))?.standsOut.find((g) => g.title === 'Errors');
  expect([errorsOver('5m'), errorsOver('1h')]).toStrictEqual([
    { title: 'Errors', tone: 'normal', items: [{ id: edgeId(cart, api), text: 'cart calls api: 2.1% of requests fail.', reason: '6 requests a second over the last 5 minutes.' }] },
    { title: 'Errors', tone: 'normal', items: [{ id: edgeId(cart, api), text: 'cart calls api: 2.1% of requests fail.', reason: '6 requests a second over the last hour.' }] },
  ]);
});

const TCP_ONLY = 'TCP only: no waypoint';
const THROUGH_WAYPOINT = "through a waypoint: figures per destination need the waypoint's metrics, not read yet";
const OUTSIDE_MESH_NODE = { id: 'outside-mesh', label: 'Callers outside the mesh', sub: 'no proxy, so no workload name' };
const tcp = (requestBytes: number, responseBytes: number, connections: number) => ({ requests: 0, errors: 0, requestBytes, responseBytes, connections });
const meshOf = (r: ClusterResources, workload: string, mesh: Mesh): ClusterResources => ({ ...r, pods: r.pods.map((p) => (p.workload.name === workload ? { ...p, mesh } : p)) });

/** WAYPOINT with its waypoint's pod carrying no gateway label, its proxy run as `waypoint`. */
const ROLE_WAYPOINT: TrafficCase = {
  resources: { ...WAYPOINT.resources, pods: WAYPOINT.resources.pods.map((p) => (p.workload.name === 'waypoint' ? { ...p, labels: { app: 'waypoint' }, proxyRole: 'waypoint' } : p)) },
  traffic: WAYPOINT.traffic,
};

const fromGatewayNoProxy = bytes(call('destination', 'ingress/gateway', 'shop/frontend'), 2000);
const postgresToRecommender200 = requests(call('source', 'payments/postgres', 'shop/recommender'), '200', '-', 4);

const client = 'traffic/Deployment/client';

/** SHOP plus the kind battery's load generator, client, in namespace traffic and in the mesh. */
const WITH_CLIENT: ClusterResources = {
  ...SHOP,
  namespaces: [...SHOP.namespaces, { name: 'traffic', labels: { 'kubernetes.io/metadata.name': 'traffic', 'istio-injection': 'enabled' } }],
  pods: [...SHOP.pods, ...deployment('traffic', 'client', ['client-6f9c8d7b5-v4n2x'], []).map((p) => ({ ...p, mesh: 'sidecar' as const }))],
};

/**
 * client's HTTP to the ServiceEntry traffic/outside-http (STATIC, one endpoint), as its sidecar reported it on
 * the kind battery: the destination workload is the entry's endpoint, which Istio names `<entry name>-<index>`.
 */
const toServiceEntry = call('source', 'traffic/client', 'traffic/outside-http-0', { destination_service: 'outside-http.example', destination_service_name: 'outside-http.example' });

type Drawn = { edges: [string, string, TrafficMark, EdgeFigures | null, string[]][]; extraNodes: ExtraNode[] };

// Each list is in edge order: by from, then to.
it.each<[string, TrafficCase, Drawn]>([
  [
    'AMBIENT',
    AMBIENT,
    {
      edges: [
        [api, postgres, 'allowed', tcp(300, 300, 0.1), [TCP_ONLY]],
        // The callee's DENY report is not counted again: the 0.3 is the caller's CONNECT report.
        [api, cart, 'refused-istio', tcp(0, 0, 0.3), [TCP_ONLY]],
        [cart, recommender, 'refused-network', tcp(0, 0, 0.2), [TCP_ONLY]],
        [recommender, 'outside', 'outbound', tcp(500, 500, 0), []],
      ],
      extraNodes: [],
    },
  ],
  // One row: the waypoint's own copy is dropped, and a waypoint is no ingress gateway, so no edge from outside reaches it.
  ['WAYPOINT', WAYPOINT, { edges: [[frontend, 'shop/Deployment/waypoint', 'not-evaluated', tcp(1000, 1000, 0), [THROUGH_WAYPOINT]]], extraNodes: [] }],
  // No gateway label on its pod: its proxy's role alone says waypoint, and it is marked as the labelled one is.
  ['the waypoint known by its role alone', ROLE_WAYPOINT, { edges: [[frontend, 'shop/Deployment/waypoint', 'not-evaluated', tcp(1000, 1000, 0), [THROUGH_WAYPOINT]]], extraNodes: [] }],
  [
    'EGRESS_GATEWAY',
    EGRESS_GATEWAY,
    {
      edges: [
        [egressGateway, 'outside', 'outbound', requestsOnly(2), []],
        [cart, egressGateway, 'answered-denied', requestsOnly(2), ['through the egress gateway: Istio splits this link in two']],
      ],
      extraNodes: [],
    },
  ],
  // The edge from outside carries what the gateway forwarded.
  [
    'INGRESS',
    INGRESS,
    {
      edges: [
        [gateway, frontend, 'allowed', requestsOnly(52), []],
        ['outside', gateway, 'not-evaluated', requestsOnly(52), ['what the gateway forwarded: Istio records nothing for the hop into a gateway']],
      ],
      extraNodes: [],
    },
  ],
  // ztunnel names the unmeshed gateway in the callee's report, the only report of the call.
  ['AMBIENT, a caller outside the mesh', { resources: AMBIENT.resources, traffic: withFigures({ requestBytes: [fromGatewayNoProxy], responseBytes: [fromGatewayNoProxy] }) }, { edges: [[gateway, frontend, 'allowed', tcp(2000, 2000, 0), [TCP_ONLY]]], extraNodes: [] }],
  // A gateway with no proxy reports nothing, so no edge from outside invents its figures; its calls arrive as callers outside the mesh.
  [
    'an ingress gateway outside the mesh',
    { resources: meshOf(INGRESS.resources, 'gateway', 'none'), traffic: withFigures({ requests: [SHOP_ROWS.h] }) },
    { edges: [['outside-mesh', frontend, 'not-evaluated', requestsOnly(52), ['the callers are outside the mesh, so netatlas cannot tell which workloads they are']]], extraNodes: [OUTSIDE_MESH_NODE] },
  ],
  // Requests were read, so the edge is not TCP only.
  ["a sidecar caller's requests into an ambient workload", { resources: meshOf(SHOP, 'recommender', 'ambient'), traffic: withFigures({ requests: [postgresToRecommender200] }) }, { edges: [[postgres, recommender, 'uncovered', requestsOnly(4), []]], extraNodes: [] }],
  [
    'a service no workload answered',
    {
      resources: SHOP,
      traffic: withFigures({ requests: [requests(call('source', 'shop/frontend', 'unknown/unknown', { destination_service: 'search.shop.svc.cluster.local', destination_service_name: 'search.shop.svc.cluster.local' }), '200', '-', 1)] }),
    },
    {
      edges: [[frontend, 'service:search.shop.svc.cluster.local', 'not-evaluated', requestsOnly(1), []]],
      extraNodes: [{ id: 'service:search.shop.svc.cluster.local', label: 'search', sub: 'no workload answered' }],
    },
  ],
  // cart's report of a call from shop/frontend in cluster-2: frontend runs here too, and its own report is in
  // cluster-2's Prometheus. Drawn from the Internet node, as a call into another cluster is drawn to it, and
  // not compared with this cluster's policies; no edge from the local frontend.
  [
    'a caller in another cluster that has the name of a local workload',
    { resources: SHOP, traffic: withFigures({ requests: [requests(call('destination', 'shop/frontend', 'shop/cart', { source_cluster: 'cluster-2' }), '200', '-', 2)] }) },
    { edges: [['outside', cart, 'not-evaluated', requestsOnly(2), ["the callers are in another cluster of the mesh, so netatlas does not compare the call with this cluster's policies"]]], extraNodes: [] },
  ],
  // Not a node for the endpoint: the call goes to the Internet node.
  ['a call to a ServiceEntry host, its endpoint named as Istio names it', { resources: WITH_CLIENT, traffic: withFigures({ requests: [requests(toServiceEntry, '200', '-', 0.499)] }) }, { edges: [[client, 'outside', 'outbound', requestsOnly(0.499), []]], extraNodes: [] }],
])('edges with figures, and extra nodes, in other meshes %#: %s', (_name, { resources, traffic }, expected) => {
  const model = trafficModel(resources, traffic, LAST_5_MINUTES);
  expect({ edges: model?.edges.filter((e) => e.figures).map((e) => [e.from, e.to, e.mark, e.figures, e.notes]), extraNodes: model?.extraNodes }).toStrictEqual(expected);
});

// TCP only says no waypoint reads the requests, so it shows only where netatlas knows the callee takes none. Where its
// waypoint cannot be told, the note is left out, and a refused kind says what the edge depends on instead.
describe('the note TCP only on a call into a workload in ambient mode', () => {
  const postgresToRecommender = bytes(call('source', 'payments/postgres', 'shop/recommender'), 1000);
  /** WAYPOINT_SHOP with recommender's Service naming shop/edge-gw, a Gateway with an address of a class istiod's waypoint controller does not run. */
  const NAMES_EDGE_GATEWAY: ClusterResources = {
    ...withServices(
      withGateways(WAYPOINT_SHOP, gatewayObject('shop', 'edge-gw', { className: 'edge', labels: {}, listeners: [{ name: 'http', port: 80, protocol: 'HTTP', from: 'Same' }] })),
      service('shop', 'recommender', { app: 'recommender' }, { 'istio.io/use-waypoint': 'edge-gw' }),
    ),
    gatewayClasses: [{ name: 'istio-waypoint', controllerName: 'istio.io/mesh-controller', labels: {} }, { name: 'edge', controllerName: 'example.net/edge-controller', labels: {} }],
  };
  it.each<[string, ClusterResources, string[]]>([
    // The cluster serves the Gateway API and has no waypoint: recommender takes none.
    ['recommender takes no waypoint', AMBIENT_SHOP, [TCP_ONLY]],
    ['Gateways refused', { ...WAYPOINT_SHOP, gateways: [], readErrors: [{ kind: 'gateways', reason: 'forbidden' }] }, ["depends: netatlas's role may not read Gateways"]],
    ["recommender's Service names a Gateway of another class", NAMES_EDGE_GATEWAY, []],
    // A waypoint takes some calls to recommender, so the note would say what is not true, though this call named
    // recommender itself and so went straight to its pods.
    ["recommender's Service uses the waypoint", WAYPOINT_SHOP, []],
    // The waypoint takes workload traffic only, so it takes the calls to recommender's pods and none to its Service.
    ["recommender's pods use the waypoint", withGateways(WAYPOINT_SHOP, gatewayObject('shop', 'waypoint', { labels: { 'istio.io/waypoint-for': 'workload' } })), []],
    // The waypoint the namespace names has no address, so ztunnel sends the calls straight on, and no Gateway that has
    // one is there for a label netatlas cannot read to name: recommender takes no waypoint. The refused Services still
    // say what the edge rests on.
    [
      'Services refused, and the waypoint the namespace names has no address',
      { ...withGateways(WAYPOINT_SHOP, gatewayObject('shop', 'waypoint', { addresses: [] })), services: [], readErrors: [{ kind: 'services', reason: 'forbidden' }] },
      [TCP_ONLY, "depends: netatlas's role may not read Services"],
    ],
  ])('postgres to recommender: %s', (_name, r, expected) => {
    const model = trafficModel(r, withFigures({ requestBytes: [postgresToRecommender], responseBytes: [postgresToRecommender] }), LAST_5_MINUTES);
    expect(model?.edges.find((e) => e.from === postgres && e.to === recommender)?.notes).toStrictEqual(expected);
  });
});

const { recent: _recent, ...WITHOUT_RECENT } = SHOP_TRAFFIC;

/** No figures, and a 24-hour query that answered with no pairs: every allowed pair is unused. */
const NOTHING_IN_24_HOURS: TrafficSnapshot = { ...withFigures({}), recent: { at: new Date('2026-11-28T10:00:00Z'), pairs: [] } };

/** SHOP_TRAFFIC with its 24-hour pairs read at `at`; the figures were read at 2026-11-28T10:00:00Z. */
const pairsReadAt = (at: string): TrafficSnapshot => ({ ...SHOP_TRAFFIC, recent: { at: new Date(at), pairs: SHOP_TRAFFIC.recent?.pairs ?? [] } });

/** SHOP with one more rule: frontend may call recommender on UDP 8125, as a StatsD client does, and on nothing else. */
const FRONTEND_STATSD: ClusterResources = withPolicies(
  SHOP,
  networkPolicy('shop', 'frontend-statsd', {
    podSelector: { matchLabels: { app: 'frontend' } },
    policyTypes: ['Egress'],
    egress: [{ to: [{ podSelector: { matchLabels: { app: 'recommender' } } }], ports: [{ protocol: 'UDP', port: 8125 }] }],
  }),
);

/** An ALLOW policy for every workload of shop that admits every caller in shop, a common policy. */
const SAME_NAMESPACE = authorizationPolicy('shop', 'same-namespace', { rules: [{ from: [{ source: { namespaces: ['shop'] } }] }] });

it.each<[string, ClusterResources, TrafficSnapshot, TrafficEdge]>([
  [
    'without the 24-hour pairs, an allowed pair with no traffic is quiet',
    SHOP,
    WITHOUT_RECENT,
    { from: recommender, to: postgres, figures: null, mark: 'quiet', notes: [], label: 'TCP 5432', via: [np('payments', 'postgres-allow')] },
  ],
  // WAYPOINT's 24-hour pairs lack recommender to postgres, which would read unused without the waypoint. (frontend to
  // cart is no idle edge: cart-callers names a method and a path, which ztunnel cannot read, so ztunnel refuses every
  // call to cart, through the waypoint as straight to its pods.)
  [
    'behind a waypoint, an idle edge to an ambient workload is not measured and says why',
    WAYPOINT.resources,
    WAYPOINT.traffic,
    { from: recommender, to: postgres, figures: null, mark: 'not-measured', notes: ['depends: traffic through waypoints is not attributed yet'], label: 'TCP 5432', via: [np('payments', 'postgres-allow')] },
  ],
  // The 24-hour query kept failing while the figures went on: pairs more than 30 minutes older than the figures say nothing.
  [
    'with 24-hour pairs read 30 minutes and 1 second before the figures, an allowed pair with no traffic is quiet',
    SHOP,
    pairsReadAt('2026-11-28T09:29:59Z'),
    { from: recommender, to: postgres, figures: null, mark: 'quiet', notes: [], label: 'TCP 5432', via: [np('payments', 'postgres-allow')] },
  ],
  [
    'with 24-hour pairs read 30 minutes before the figures, an allowed pair missing from them is unused',
    SHOP,
    pairsReadAt('2026-11-28T09:30:00Z'),
    { from: recommender, to: postgres, figures: null, mark: 'unused', notes: [], label: 'TCP 5432', via: [np('payments', 'postgres-allow')] },
  ],
  // Istio measures no UDP (pkg/config/protocol/instance.go:48-50), so no calls recorded is no sign of no calls.
  [
    'a pair allowed on UDP only is not measured and says why',
    FRONTEND_STATSD,
    NOTHING_IN_24_HOURS,
    { from: frontend, to: recommender, figures: null, mark: 'not-measured', notes: ['UDP only: Istio does not measure UDP'], label: 'UDP 8125', via: [np('shop', 'frontend-statsd')] },
  ],
  // The NetworkPolicies decide what the network lets through whatever Istio edge the pair has: only UDP can pass, so
  // an ALLOW policy for the whole namespace leaves the pair not measured. "Allowed, not used" lists unused edges only.
  [
    'a pair allowed on UDP only, which an ALLOW policy for the whole namespace also admits, is not measured and says why',
    withPolicies(FRONTEND_STATSD, SAME_NAMESPACE),
    NOTHING_IN_24_HOURS,
    {
      from: frontend,
      to: recommender,
      figures: null,
      mark: 'not-measured',
      notes: ['UDP only: Istio does not measure UDP'],
      label: 'UDP 8125',
      via: [np('shop', 'frontend-statsd'), { kind: 'AuthorizationPolicy', namespace: 'shop', name: 'same-namespace' }],
    },
  ],
])('idle edges without the 24-hour pairs, and behind waypoints %#: %s', (_name, resources, traffic, expected) => {
  expect(trafficModel(resources, traffic, LAST_5_MINUTES)?.edges.find((e) => e.from === expected.from && e.to === expected.to)).toStrictEqual(expected);
});

// SHOP_TRAFFIC's 24-hour pairs name api to postgres, which has no figure. A time of 24 hours or 7 days holds the last
// 24 hours, so there "no calls in the time shown" and "called in the last 24 hours" cannot both be true: the time's
// answer is older than the pairs (it is kept up to 30 minutes, the pairs 10), and the line says the call was seen. On a
// shorter time both can be true, and the line keeps saying no traffic in that time. Pairs netatlas does not judge by,
// none yet or too old, name nothing.
describe('an allowed pair the 24-hour pairs name, with no figure in the time shown', () => {
  /** The api's line to postgres on the Traffic map, compared with the policies: its label and its spoken words. */
  const lineOf = (t: TrafficSnapshot, span: SpanKey): [string, string] | undefined => {
    const m = trafficModel(SHOP, t, spanOf(span));
    const names = new Map([
      [api, 'api'],
      [postgres, 'postgres'],
    ]);
    const e = m && trafficEdges(m, { compare: true, visible: new Set([api, postgres]), names, span: spanOf(span) }).find((x) => x.source === api && x.target === postgres);
    return e && [e.label, e.ariaLabel];
  };

  it.each<[string, TrafficSnapshot, SpanKey, [string, string]]>([
    ['the last 5 minutes', SHOP_TRAFFIC, '5m', ['no traffic, 5 min', 'From api to postgres, allowed by a policy, no calls in the last 5 minutes']],
    ['the last 6 hours', SHOP_TRAFFIC, '6h', ['no traffic, 6 h', 'From api to postgres, allowed by a policy, no calls in the last 6 hours']],
    [
      'the last 24 hours',
      SHOP_TRAFFIC,
      '24h',
      ['seen in the last 24 hours', 'From api to postgres, allowed by a policy, calls seen in the last 24 hours, not yet in the figures for the last 24 hours'],
    ],
    [
      'the last 7 days',
      SHOP_TRAFFIC,
      '7d',
      ['seen in the last 24 hours', 'From api to postgres, allowed by a policy, calls seen in the last 24 hours, not yet in the figures for the last 7 days'],
    ],
    ['the last 7 days, with no 24-hour pairs yet', WITHOUT_RECENT, '7d', ['no traffic, 7 days', 'From api to postgres, allowed by a policy, no calls in the last 7 days']],
    [
      'the last 7 days, with 24-hour pairs read 30 minutes and 1 second before the figures',
      pairsReadAt('2026-11-28T09:29:59Z'),
      '7d',
      ['no traffic, 7 days', 'From api to postgres, allowed by a policy, no calls in the last 7 days'],
    ],
  ])('what its line says on %s', (_name, traffic, span, expected) => {
    expect(lineOf(traffic, span)).toStrictEqual(expected);
  });
});

/** SHOP_TRAFFIC's one 24-hour pair, by the ids of its two workloads. */
const API_TO_POSTGRES = [{ from: 'payments/Deployment/api', to: 'payments/Deployment/postgres' }];

// What a draft policy is judged against claims which measured calls it would refuse, and an empty list
// reads as "none". So the pairs follow the age rule of the idle edges above (the same two times), and an answer too
// old, or none yet, gives null: no measurement, as without Prometheus.
it.each<[string, TrafficSnapshot, { from: string; to: string }[] | null]>([
  ['a 24-hour answer read with the figures gives its pairs', SHOP_TRAFFIC, API_TO_POSTGRES],
  ['one read 30 minutes before the figures, at the limit, still gives them', pairsReadAt('2026-11-28T09:30:00Z'), API_TO_POSTGRES],
  ['one read 30 minutes and 1 second before the figures gives null', pairsReadAt('2026-11-28T09:29:59Z'), null],
  ['no 24-hour answer yet gives null', WITHOUT_RECENT, null],
  // Istio reports a call at both ends, so the 24-hour answer has a series for each reporter: still one pair.
  [
    'a pair both of whose ends reported it is one pair',
    {
      ...SHOP_TRAFFIC,
      recent: {
        at: SHOP_TRAFFIC.recent?.at ?? new Date(0),
        pairs: (SHOP_TRAFFIC.recent?.pairs ?? []).flatMap((pair) => [pair, { ...pair, labels: { ...pair.labels, reporter: 'destination' } }]),
      },
    },
    API_TO_POSTGRES,
  ],
])('measuredPairs %#: %s', (_name, traffic, expected) => {
  expect(measuredPairs(SHOP, traffic)).toStrictEqual(expected);
});

// The layout claims nothing, so it keeps the calls of an answer of any age: a call that comes and goes moves no box.
it('the Traffic map is still laid out with the calls of a 24-hour answer too old to judge a policy by', () => {
  expect(trafficModel(SHOP, pairsReadAt('2026-11-28T09:29:59Z'), LAST_5_MINUTES)?.recentCalls).toStrictEqual(API_TO_POSTGRES);
});

it.each<[string, ClusterResources, string[]]>([
  // The gateway and coredns are outside the mesh too, but no edge with figures reaches them.
  ['every workload the figures reach is in the mesh', SHOP, ['Callers outside the mesh are drawn as one node: they have no proxy, so Istio cannot name them.']],
  [
    'recommender is outside the mesh, and edges 5, 7 and 9 reach it with figures',
    RECOMMENDER_UNMESHED,
    ["recommender is not in the mesh, so its traffic is measured from the callers' side only.", 'Callers outside the mesh are drawn as one node: they have no proxy, so Istio cannot name them.'],
  ],
])('notes %#: %s', (_name, resources, expected) => {
  expect(trafficModel(resources, SHOP_TRAFFIC, LAST_5_MINUTES)?.notes).toStrictEqual(expected);
});

it('is undefined until the first figures', () => {
  expect(trafficModel(SHOP, { status: { state: 'connecting' }, clusterDomain: 'cluster.local' }, LAST_5_MINUTES)).toBe(undefined);
});

// postgres has no egress policy and recommender no NetworkPolicy, so between them only an Istio policy on
// recommender decides: an ALLOW that admits frontend alone denies postgres, one that admits postgres allows it;
// a DENY decides only for the caller it names.
const onRecommender = (action: 'ALLOW' | 'DENY', namespace: string, account: string) =>
  withPolicies(
    SHOP,
    authorizationPolicy('shop', `recommender-${action === 'ALLOW' ? 'admits' : 'refuses'}-${account}`, {
      selector: { matchLabels: { app: 'recommender' } },
      action,
      rules: [{ from: [{ source: { principals: [`cluster.local/ns/${namespace}/sa/${account}`] } }] }],
    }),
  );

/** Figures without the 24-hour pairs, so that idle edges read quiet and only the traffic edge can stand out. */
const figuresOnly = (figures: Parameters<typeof withFigures>[0]): TrafficSnapshot => {
  const { recent: _pairs, ...rest } = withFigures(figures);
  return rest;
};
const { recent: _ambientPairs, ...AMBIENT_FIGURES_ONLY } = AMBIENT.traffic;

const CART_REFUSED_BY_NETWORK = { id: edgeId(cart, recommender), text: 'cart calls recommender: refused by the network.', reason: 'No call got an answer: the connection failed, or no upstream was healthy.' };
const ANSWERED_DENIED_REASON = 'The policies deny this call, yet it was answered: an enforcer may be missing, or a policy is newer than the figures.';
const NOT_USED = 'No calls recorded in the last 24 hours.';

/** postgres calls recommender, which the policies deny: the one item of the group of denied answers. */
const POSTGRES_ANSWERED: StandsOutGroup = {
  title: 'Answered though the policies deny it',
  tone: 'warn',
  items: [{ id: edgeId(postgres, recommender), text: 'postgres calls recommender, 4 requests a second.', reason: ANSWERED_DENIED_REASON }],
};

const tcp5432 = [{ protocol: 'TCP' as const, port: 5432 }];

/** An Istio ALLOW policy on postgres that admits api alone, so Istio refuses recommender, which postgres-allow admits. */
const POSTGRES_ADMITS_API = authorizationPolicy('payments', 'postgres-admits-api', {
  selector: { matchLabels: { app: 'postgres' } },
  action: 'ALLOW',
  rules: [{ from: [{ source: { principals: ['cluster.local/ns/payments/sa/api'] } }] }],
});

/** A DENY of one address, the only Istio policy of postgres: no ALLOW policy selects postgres, and netatlas, which knows no pod's address, cannot tell whose requests it refuses. */
const POSTGRES_DENY_ADDRESS = authorizationPolicy('payments', 'postgres-deny-address', {
  selector: { matchLabels: { app: 'postgres' } },
  action: 'DENY',
  rules: [{ from: [{ source: { ipBlocks: ['10.244.0.16/32'] } }] }],
});

/** SHOP plus namespace billing, in the mesh, with an api and a postgres of its own: billing's api may call its postgres on TCP 5432. */
const TWO_APIS: ClusterResources = withPolicies(
  {
    ...SHOP,
    namespaces: [...SHOP.namespaces, { name: 'billing', labels: { 'kubernetes.io/metadata.name': 'billing', 'istio-injection': 'enabled' } }],
    pods: [
      ...SHOP.pods,
      ...[
        ...deployment('billing', 'api', ['api-5f7d8c9b6-k3m8q'], [{ name: 'https', port: 8443, protocol: 'TCP' }]),
        ...deployment('billing', 'postgres', ['postgres-6c9b8d7f5-v2n4x'], [{ name: 'postgres', port: 5432, protocol: 'TCP' }]),
      ].map((p) => ({ ...p, mesh: 'sidecar' as const })),
    ],
  },
  networkPolicy('billing', 'api-allow', { podSelector: { matchLabels: { app: 'api' } }, policyTypes: ['Egress'], egress: [{ to: [{ podSelector: { matchLabels: { app: 'postgres' } } }], ports: tcp5432 }] }),
  networkPolicy('billing', 'postgres-allow', { podSelector: { matchLabels: { app: 'postgres' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: { matchLabels: { app: 'api' } } }], ports: tcp5432 }] }),
);

// `mark` is undefined where the model draws no edge at all between the two workloads.
it.each<[string, ClusterResources, TrafficSnapshot, string, string, { mark: TrafficMark | undefined; standsOut: StandsOutGroup[] }]>([
  // An application may answer 403 itself, and Envoy has no flag for an RBAC denial.
  [
    'every request a 403, which the policies allow, is no refusal by Istio',
    SHOP,
    figuresOnly({ requests: [requests(call('source', 'shop/frontend', 'shop/cart'), '403', '-', 2)] }),
    frontend,
    cart,
    { mark: 'allowed', standsOut: [] },
  ],
  // A connection held open, as one fortio TCP load keeps it, has bytes and no closed connection yet.
  [
    'bytes and no closed connection is no refusal by Istio',
    AMBIENT.resources,
    figuresOnly({ requestBytes: [bytes(call('source', 'payments/api', 'payments/postgres'), 300)], responseBytes: [bytes(call('source', 'payments/api', 'payments/postgres'), 300)] }),
    api,
    postgres,
    { mark: 'allowed', standsOut: [] },
  ],
  [
    'every request a 503 without UF, UH or URX is no refusal by the network',
    SHOP,
    figuresOnly({ requests: [SHOP_ROWS.d] }),
    cart,
    api,
    { mark: 'allowed', standsOut: [{ title: 'Errors', tone: 'normal', items: [{ id: edgeId(cart, api), text: 'cart calls api: 100% of requests fail.', reason: '0.1 requests a second over the last 5 minutes.' }] }] },
  ],
  ['calls an Istio ALLOW policy denies, answered 200', onRecommender('ALLOW', 'shop', 'frontend'), figuresOnly({ requests: [postgresToRecommender200] }), postgres, recommender, { mark: 'answered-denied', standsOut: [POSTGRES_ANSWERED] }],
  ['a pair only an Istio policy covers, which admits the caller', onRecommender('ALLOW', 'payments', 'postgres'), figuresOnly({ requests: [postgresToRecommender200] }), postgres, recommender, { mark: 'allowed', standsOut: [] }],
  [
    'a pair only the callee\'s ingress NetworkPolicy covers',
    SHOP,
    figuresOnly({ requests: [requests(call('source', 'shop/recommender', 'payments/postgres'), '200', '-', 4)] }),
    recommender,
    postgres,
    { mark: 'allowed', standsOut: [] },
  ],
  // Istio allows every caller a DENY rule does not name.
  ['a callee with only a DENY policy, called by a caller it does not name', onRecommender('DENY', 'shop', 'frontend'), figuresOnly({ requests: [postgresToRecommender200] }), postgres, recommender, { mark: 'allowed', standsOut: [] }],
  ['the caller a DENY rule names, answered 200', onRecommender('DENY', 'payments', 'postgres'), figuresOnly({ requests: [postgresToRecommender200] }), postgres, recommender, { mark: 'answered-denied', standsOut: [POSTGRES_ANSWERED] }],
  // The callee's DENY marks api to cart; cart to recommender has the caller's CONNECT only.
  [
    "ztunnel's DENY on the callee's side is a refusal by Istio",
    AMBIENT.resources,
    AMBIENT_FIGURES_ONLY,
    api,
    cart,
    {
      mark: 'refused-istio',
      standsOut: [
        {
          title: 'Refused calls',
          tone: 'warn',
          items: [
            { id: edgeId(api, cart), text: 'api calls cart: refused by Istio.', reason: 'ztunnel closed every connection with DENY.' },
            { id: edgeId(cart, recommender), text: 'cart calls recommender: refused by the network.', reason: 'No call got an answer: the connection failed, or no upstream was healthy.' },
          ],
        },
      ],
    },
  ],
  // The sidecar's requests failed as no upstream answered, but the callee's ztunnel says why: it refused every connection.
  [
    "ztunnel's DENY on the callee's side is read whatever the caller's requests",
    meshOf(SHOP, 'recommender', 'ambient'),
    figuresOnly({
      requests: [requests(call('source', 'payments/postgres', 'shop/recommender'), '503', 'UF', 1)],
      closed: [closed(call('destination', 'payments/postgres', 'shop/recommender'), 'DENY', 1)],
    }),
    postgres,
    recommender,
    {
      mark: 'refused-istio',
      standsOut: [{ title: 'Refused calls', tone: 'warn', items: [{ id: edgeId(postgres, recommender), text: 'postgres calls recommender: refused by Istio.', reason: 'ztunnel closed every connection with DENY.' }] }],
    },
  ],
  // ztunnel's other flags for a connection that failed before the callee answered (ztunnel src/proxy/metrics.rs:97-104, 825-860).
  ...['TLS_FAILURE', 'H2_HANDSHAKE_FAILURE', 'IDENTITY_ERROR', 'CERT_REVOKED'].map((flag): [string, ClusterResources, TrafficSnapshot, string, string, { mark: TrafficMark; standsOut: StandsOutGroup[] }] => [
    `every connection closed with ${flag} is a refusal by the network`,
    AMBIENT.resources,
    figuresOnly({ closed: [closed(call('source', 'shop/cart', 'shop/recommender'), flag, 0.2)] }),
    cart,
    recommender,
    { mark: 'refused-network', standsOut: [{ title: 'Refused calls', tone: 'warn', items: [CART_REFUSED_BY_NETWORK] }] },
  ]),
  // The figures measured on a kind cluster with Istio 1.32, over 128 plain TCP connections a DENY policy refused
  // between two sidecars: the caller's sidecar wrote flag `-`, 24 request bytes and no response byte for each
  // connection; the callee's wrote `-` with no byte either way; no DENY or UF anywhere. The rates are those 128
  // connections over 5 minutes. The measured call went to a pod address, so Istio named neither end; this pair
  // is named, as a call to a Service with a TCP port is.
  [
    'TCP between sidecars that Istio denies, every connection closed with nothing sent back',
    SHOP,
    figuresOnly({
      requestBytes: [bytes(call('source', 'payments/api', 'shop/cart'), 10.24)],
      closed: [closed(call('source', 'payments/api', 'shop/cart'), '-', 0.4267), closed(call('destination', 'payments/api', 'shop/cart'), '-', 0.4267)],
    }),
    api,
    cart,
    {
      mark: 'refused-istio',
      standsOut: [
        {
          title: 'Refused calls',
          tone: 'warn',
          items: [{ id: edgeId(api, cart), text: 'api calls cart: refused by Istio.', reason: 'Every connection closed with nothing sent back, and the Istio policies on cart do not allow api.' }],
        },
      ],
    },
  ],
  // Bytes came back, so the call was answered.
  [
    'TCP between sidecars that Istio denies, with bytes sent back',
    SHOP,
    figuresOnly({
      requestBytes: [bytes(call('source', 'payments/api', 'shop/cart'), 10.24)],
      responseBytes: [bytes(call('source', 'payments/api', 'shop/cart'), 10.24)],
      closed: [closed(call('source', 'payments/api', 'shop/cart'), '-', 0.4267), closed(call('destination', 'payments/api', 'shop/cart'), '-', 0.4267)],
    }),
    api,
    cart,
    {
      mark: 'answered-denied',
      standsOut: [{ title: 'Answered though the policies deny it', tone: 'warn', items: [{ id: edgeId(api, cart), text: 'api calls cart, 20 bytes a second over TCP.', reason: ANSWERED_DENIED_REASON }] }],
    },
  ],
  // postgres to recommender has only an Istio edge, so it is named by its requests; the others by their ports.
  [
    'an allowed pair with no calls in 24 hours, in the Istio form and the NetworkPolicy form',
    onRecommender('ALLOW', 'payments', 'postgres'),
    withFigures({}),
    postgres,
    recommender,
    {
      mark: 'unused',
      standsOut: [
        {
          title: 'Allowed, not used',
          tone: 'normal',
          items: [
            { id: edgeId(postgres, recommender), text: 'postgres may call recommender: any request.', reason: `Allowed by recommender-admits-postgres. ${NOT_USED}` },
            { id: edgeId(cart, api), text: 'cart may call api on TCP 8443.', reason: `Allowed by api-allow, api-callers and cart-allow. ${NOT_USED}` },
            { id: edgeId(frontend, cart), text: 'frontend may call cart on TCP 8080.', reason: `Allowed by cart-allow, cart-callers and frontend-allow. ${NOT_USED}` },
            { id: edgeId(recommender, postgres), text: 'recommender may call postgres on TCP 5432.', reason: `Allowed by postgres-allow. ${NOT_USED}` },
          ],
        },
      ],
    },
  ],
  // recommender's only Istio policy is a DENY of one address on one port. Istio lets the other callers in because no
  // ALLOW policy selects recommender (istio/api security/v1beta1/authorization_policy.proto:31 at 97748e4), so
  // postgres's line says that, and names the DENY policy only as not refusing the call. api, cart and frontend get no
  // line and no idle edge: their egress NetworkPolicies do not admit recommender, so one layer refuses each pair.
  [
    'a callee only a DENY policy selects, with no calls in 24 hours',
    withPolicies(SHOP, RECOMMENDER_DENY),
    withFigures({}),
    cart,
    recommender,
    {
      mark: undefined,
      standsOut: [
        {
          title: 'Allowed, not used',
          tone: 'normal',
          items: [
            {
              id: edgeId(postgres, recommender),
              text: 'postgres may call recommender: any request.',
              reason: 'No ALLOW policy selects recommender, so Istio lets in every request that recommender-deny does not refuse. No calls recorded in the last 24 hours.',
            },
            { id: edgeId(cart, api), text: 'cart may call api on TCP 8443.', reason: `Allowed by api-allow, api-callers and cart-allow. ${NOT_USED}` },
            { id: edgeId(frontend, cart), text: 'frontend may call cart on TCP 8080.', reason: `Allowed by cart-allow, cart-callers and frontend-allow. ${NOT_USED}` },
            { id: edgeId(recommender, postgres), text: 'recommender may call postgres on TCP 5432.', reason: `Allowed by postgres-allow. ${NOT_USED}` },
          ],
        },
      ],
    },
  ],
  // A DENY policy for the whole mesh, a common hardening: frontend to cart names cart's ALLOW policy and its
  // NetworkPolicies only. frontend's egress NetworkPolicy admits cart alone, so frontend to postgres and to
  // recommender, which Istio lets in because no ALLOW policy selects either, get no line.
  [
    'a DENY policy for the whole mesh, with no calls in 24 hours',
    withPolicies(SHOP, MESH_DENY_ADMIN),
    withFigures({}),
    frontend,
    cart,
    {
      mark: 'unused',
      standsOut: [
        {
          title: 'Allowed, not used',
          tone: 'normal',
          items: [
            { id: edgeId(cart, api), text: 'cart may call api on TCP 8443.', reason: `Allowed by api-allow, api-callers and cart-allow. ${NOT_USED}` },
            { id: edgeId(frontend, cart), text: 'frontend may call cart on TCP 8080.', reason: 'Allowed by cart-allow, cart-callers and frontend-allow. No calls recorded in the last 24 hours.' },
            { id: edgeId(recommender, postgres), text: 'recommender may call postgres on TCP 5432.', reason: `Allowed by postgres-allow. ${NOT_USED}` },
          ],
        },
      ],
    },
  ],
  // A pair is allowed and idle only when neither layer refuses it, as a call seen on it is judged by both. Istio's
  // ALLOW policy on recommender admits cart, but cart's egress NetworkPolicy admits api alone: no line, no idle edge.
  [
    "an Istio ALLOW policy admits a pair that a NetworkPolicy refuses, with no calls in 24 hours",
    onRecommender('ALLOW', 'shop', 'cart'),
    withFigures({}),
    cart,
    recommender,
    {
      mark: undefined,
      standsOut: [
        {
          title: 'Allowed, not used',
          tone: 'normal',
          items: [
            { id: edgeId(cart, api), text: 'cart may call api on TCP 8443.', reason: `Allowed by api-allow, api-callers and cart-allow. ${NOT_USED}` },
            { id: edgeId(frontend, cart), text: 'frontend may call cart on TCP 8080.', reason: `Allowed by cart-allow, cart-callers and frontend-allow. ${NOT_USED}` },
            { id: edgeId(recommender, postgres), text: 'recommender may call postgres on TCP 5432.', reason: `Allowed by postgres-allow. ${NOT_USED}` },
          ],
        },
      ],
    },
  ],
  // postgres-allow admits recommender, but Istio's ALLOW policy on postgres admits api alone: no line and no idle edge
  // for recommender to postgres. api to postgres, which both layers admit, is listed with the policies of both.
  [
    "a NetworkPolicy admits a pair that Istio's policies refuse, with no calls in 24 hours",
    withPolicies(SHOP, POSTGRES_ADMITS_API),
    NOTHING_IN_24_HOURS,
    recommender,
    postgres,
    {
      mark: undefined,
      standsOut: [
        {
          title: 'Allowed, not used',
          tone: 'normal',
          items: [
            { id: edgeId(api, postgres), text: 'api may call postgres on TCP 5432.', reason: `Allowed by api-allow, postgres-admits-api and postgres-allow. ${NOT_USED}` },
            { id: edgeId(cart, api), text: 'cart may call api on TCP 8443.', reason: `Allowed by api-allow, api-callers and cart-allow. ${NOT_USED}` },
            { id: edgeId(frontend, cart), text: 'frontend may call cart on TCP 8080.', reason: `Allowed by cart-allow, cart-callers and frontend-allow. ${NOT_USED}` },
          ],
        },
      ],
    },
  ],
  // recommender to postgres has an edge of each layer: postgres-allow admits it, and Istio lets it in because no ALLOW
  // policy selects postgres. One sentence names the NetworkPolicy, then says why Istio lets the call in. cart and
  // frontend, which Istio lets in too, are not listed: their egress NetworkPolicies do not admit postgres.
  [
    'a pair a NetworkPolicy admits and Istio lets in with no ALLOW policy, with no calls in 24 hours',
    withPolicies(SHOP, POSTGRES_DENY_ADDRESS),
    withFigures({}),
    recommender,
    postgres,
    {
      mark: 'unused',
      standsOut: [
        {
          title: 'Allowed, not used',
          tone: 'normal',
          items: [
            { id: edgeId(cart, api), text: 'cart may call api on TCP 8443.', reason: `Allowed by api-allow, api-callers and cart-allow. ${NOT_USED}` },
            { id: edgeId(frontend, cart), text: 'frontend may call cart on TCP 8080.', reason: `Allowed by cart-allow, cart-callers and frontend-allow. ${NOT_USED}` },
            {
              id: edgeId(recommender, postgres),
              text: 'recommender may call postgres on TCP 5432.',
              reason: 'Allowed by postgres-allow, and no ALLOW policy selects postgres, so Istio lets in every request that postgres-deny-address does not refuse. No calls recorded in the last 24 hours.',
            },
          ],
        },
      ],
    },
  ],
  // WAYPOINT's 24-hour pairs lack recommender to postgres, yet behind the waypoint it is not listed as allowed and not used.
  ['behind a waypoint, an idle edge is not measured, so not listed as unused', WAYPOINT.resources, WAYPOINT.traffic, recommender, postgres, { mark: 'not-measured', standsOut: [] }],
  // api and postgres each name two workloads, so they are named with their namespaces; the others by name alone.
  [
    'two namespaces that each hold an api and a postgres',
    TWO_APIS,
    NOTHING_IN_24_HOURS,
    'billing/Deployment/api',
    'billing/Deployment/postgres',
    {
      mark: 'unused',
      standsOut: [
        {
          title: 'Allowed, not used',
          tone: 'normal',
          items: [
            { id: edgeId('billing/Deployment/api', 'billing/Deployment/postgres'), text: 'billing / api may call billing / postgres on TCP 5432.', reason: `Allowed by api-allow and postgres-allow. ${NOT_USED}` },
            { id: edgeId(api, postgres), text: 'payments / api may call payments / postgres on TCP 5432.', reason: `Allowed by api-allow and postgres-allow. ${NOT_USED}` },
            { id: edgeId(cart, api), text: 'cart may call payments / api on TCP 8443.', reason: `Allowed by api-allow, api-callers and cart-allow. ${NOT_USED}` },
            { id: edgeId(frontend, cart), text: 'frontend may call cart on TCP 8080.', reason: `Allowed by cart-allow, cart-callers and frontend-allow. ${NOT_USED}` },
            { id: edgeId(recommender, postgres), text: 'recommender may call payments / postgres on TCP 5432.', reason: `Allowed by postgres-allow. ${NOT_USED}` },
          ],
        },
      ],
    },
  ],
])('marks by each clause of the rules %#: %s', (_name, resources, traffic, from, to, expected) => {
  const model = trafficModel(resources, traffic, LAST_5_MINUTES);
  expect({ mark: model?.edges.find((e) => e.from === from && e.to === to)?.mark, standsOut: model?.standsOut }).toStrictEqual(expected);
});

/** SHOP as the reader gives it when netatlas's role may not list one policy kind: none of that kind, and the kind in readErrors. */
const unreadable = (kind: 'networkpolicies' | 'authorizationpolicies'): ClusterResources => ({
  ...SHOP,
  ...(kind === 'networkpolicies' ? { networkPolicies: [] } : { authorizationPolicies: [] }),
  readErrors: [{ kind, reason: 'forbidden' }],
});
const NETWORK_POLICIES_UNREAD = "depends: netatlas's role may not read NetworkPolicies";
const AUTHORIZATION_POLICIES_UNREAD = "depends: netatlas's role may not read AuthorizationPolicies";
/** cart to api's 2.1% of failed requests: measured, so listed whether or not the policies could be read. */
const CART_API_ERRORS: StandsOutGroup = {
  title: 'Errors',
  tone: 'normal',
  items: [{ id: edgeId(cart, api), text: 'cart calls api: 2.1% of requests fail.', reason: '6 requests a second over the last 5 minutes.' }],
};

type Judged = { edges: [string, string, TrafficMark, string[]][]; standsOut: StandsOutGroup[] };

// A policy netatlas may not read could allow or deny any pair, so no pair is said to be allowed, uncovered or
// answered though denied, and no idle edge is drawn: each row compares every edge of the model, not only those with
// figures. The refusals stay: they are read from the figures. Edges in order: by from, then to.
it.each<[string, ClusterResources, TrafficSnapshot, Judged]>([
  // api to cart stays refused by Istio: its 403s and the AuthorizationPolicies, which netatlas could read, say so.
  [
    'NetworkPolicies unreadable',
    unreadable('networkpolicies'),
    SHOP_TRAFFIC,
    {
      edges: [
        ['outside-mesh', frontend, 'not-evaluated', ['the callers are outside the mesh, so netatlas cannot tell which workloads they are']],
        [api, 'outside', 'outbound', []],
        [api, cart, 'refused-istio', []],
        [postgres, recommender, 'not-evaluated', [NETWORK_POLICIES_UNREAD]],
        [cart, api, 'not-evaluated', [NETWORK_POLICIES_UNREAD]],
        [cart, recommender, 'refused-network', []],
        [frontend, cart, 'not-evaluated', [NETWORK_POLICIES_UNREAD]],
        [frontend, recommender, 'not-evaluated', [NETWORK_POLICIES_UNREAD]],
        [frontend, 'unseen:shop/search', 'not-evaluated', ['not running now']],
      ],
      standsOut: [
        CART_API_ERRORS,
        {
          title: 'Refused calls',
          tone: 'warn',
          items: [
            { id: edgeId(api, cart), text: 'api calls cart: refused by Istio.', reason: 'Every answer was a 403, and the Istio policies on cart do not allow api.' },
            CART_REFUSED_BY_NETWORK,
          ],
        },
      ],
    },
  ],
  // Without the AuthorizationPolicies api's 403s are no refusal by Istio; api to postgres and recommender to postgres,
  // which postgres-allow admits, had no calls, yet an AuthorizationPolicy netatlas could not read may refuse them, so
  // neither gets an idle edge, and recommender to postgres, with no calls in 24 hours, is not listed as allowed and not used.
  [
    'AuthorizationPolicies unreadable',
    unreadable('authorizationpolicies'),
    SHOP_TRAFFIC,
    {
      edges: [
        ['outside-mesh', frontend, 'not-evaluated', ['the callers are outside the mesh, so netatlas cannot tell which workloads they are']],
        [api, 'outside', 'outbound', []],
        [api, cart, 'not-evaluated', [AUTHORIZATION_POLICIES_UNREAD]],
        [postgres, recommender, 'not-evaluated', [AUTHORIZATION_POLICIES_UNREAD]],
        [cart, api, 'not-evaluated', [AUTHORIZATION_POLICIES_UNREAD]],
        [cart, recommender, 'refused-network', []],
        [frontend, cart, 'not-evaluated', [AUTHORIZATION_POLICIES_UNREAD]],
        [frontend, recommender, 'not-evaluated', [AUTHORIZATION_POLICIES_UNREAD]],
        [frontend, 'unseen:shop/search', 'not-evaluated', ['not running now']],
      ],
      standsOut: [CART_API_ERRORS, { title: 'Refused calls', tone: 'warn', items: [CART_REFUSED_BY_NETWORK] }],
    },
  ],
  // The Istio edges frontend to cart and cart to api had no calls in 24 hours, yet a NetworkPolicy netatlas
  // could not read may refuse them, so neither gets an idle edge, and neither is listed as allowed and not used.
  ['NetworkPolicies unreadable, no calls in 24 hours', unreadable('networkpolicies'), NOTHING_IN_24_HOURS, { edges: [], standsOut: [] }],
])('a policy kind netatlas may not read is not read as none %#: %s', (_name, resources, traffic, expected) => {
  const model = trafficModel(resources, traffic, LAST_5_MINUTES);
  expect({ edges: model?.edges.map((e) => [e.from, e.to, e.mark, e.notes]), standsOut: model?.standsOut }).toStrictEqual(expected);
});

// A kind netatlas may not read could place a waypoint between two workloads in ambient mode, so their edge says what
// it depends on, naming the first refused kind of Gateways, GatewayClasses, Services, EndpointSlices and
// ServiceEntries; a Gateway API served without v1 is said the same way. With no Gateway API there is no waypoint, so
// refused Services change nothing there, while an EndpointSlice netatlas may not read may still list a pod's address
// and take a call there with no identity; a caller outside ambient mode takes no such way.
// The call's requests are measured, so the edge carries no note on connections measured alone, only this one.
describe('an edge between workloads in ambient mode, where a waypoint cannot be told', () => {
  const postgresToRecommender = requests(call('source', 'payments/postgres', 'shop/recommender'), '200', '-', 1);
  /** WAYPOINT_SHOP as the reader gives it when the role may not list these kinds: none of them, and each in readErrors. */
  const refusing = (r: ClusterResources, ...kinds: ('services' | 'gateways' | 'gatewayclasses' | 'endpointslices' | 'serviceentries')[]): ClusterResources => ({
    ...r,
    ...(kinds.includes('services') ? { services: [] } : {}),
    ...(kinds.includes('gateways') ? { gateways: [] } : {}),
    ...(kinds.includes('gatewayclasses') ? { gatewayClasses: [] } : {}),
    ...(kinds.includes('serviceentries') ? { serviceEntries: [] } : {}),
    readErrors: kinds.map((kind) => ({ kind, reason: 'forbidden' as const })),
  });
  /** postgres outside ambient mode: its pod runs a sidecar. */
  const postgresSidecar = (r: ClusterResources): ClusterResources => ({ ...r, pods: r.pods.map((p) => (p.workload.name === 'postgres' ? { ...p, mesh: 'sidecar' as const } : p)) });
  const NO_GATEWAY_API: ClusterResources = { ...AMBIENT_SHOP, gateways: 'not-installed', gatewayClasses: 'not-installed' };

  it.each<[string, ClusterResources, string[]]>([
    ['Gateways refused', refusing(WAYPOINT_SHOP, 'gateways'), ["depends: netatlas's role may not read Gateways"]],
    ['GatewayClasses refused', refusing(WAYPOINT_SHOP, 'gatewayclasses'), ["depends: netatlas's role may not read GatewayClasses"]],
    ['Services refused', refusing(WAYPOINT_SHOP, 'services'), ["depends: netatlas's role may not read Services"]],
    ['EndpointSlices refused', refusing(WAYPOINT_SHOP, 'endpointslices'), ["depends: netatlas's role may not read EndpointSlices"]],
    ['ServiceEntries refused', refusing(WAYPOINT_SHOP, 'serviceentries'), ["depends: netatlas's role may not read ServiceEntries"]],
    ['Services and GatewayClasses refused: GatewayClasses comes first', refusing(WAYPOINT_SHOP, 'services', 'gatewayclasses'), ["depends: netatlas's role may not read GatewayClasses"]],
    ['the Gateway API served without v1', { ...WAYPOINT_SHOP, gateways: 'no-v1', gatewayClasses: 'no-v1' }, ['depends: the cluster serves the Gateway API without version v1, which netatlas reads']],
    ['no Gateway API, Services refused', refusing(NO_GATEWAY_API, 'services'), []],
    ['no Gateway API, EndpointSlices refused', refusing(NO_GATEWAY_API, 'endpointslices'), ["depends: netatlas's role may not read EndpointSlices"]],
    [
      'no Gateway API, Services and EndpointSlices refused: EndpointSlices, since Services place no waypoint there',
      refusing(NO_GATEWAY_API, 'services', 'endpointslices'),
      ["depends: netatlas's role may not read EndpointSlices"],
    ],
    ['no Gateway API, EndpointSlices refused, the caller with a sidecar', postgresSidecar(refusing(NO_GATEWAY_API, 'endpointslices')), []],
    ['Gateways refused, the caller with a sidecar', postgresSidecar(refusing(WAYPOINT_SHOP, 'gateways')), []],
  ])('postgres to recommender: %s', (_name, r, expected) => {
    const model = trafficModel(r, withFigures({ requests: [postgresToRecommender] }), LAST_5_MINUTES);
    expect(model?.edges.find((e) => e.from === postgres && e.to === recommender)?.notes).toStrictEqual(expected);
  });

  // A drawn edge carries the note whether or not calls were measured on it. recommender to postgres is idle: no calls,
  // and postgres-allow admits it. Its first note is the one every idle edge into a workload in ambient mode carries in
  // a cluster with a waypoint.
  it('an idle edge carries it too', () => {
    const model = trafficModel(refusing(WAYPOINT_SHOP, 'gateways'), withFigures({}), LAST_5_MINUTES);
    expect(model?.edges.find((e) => e.from === recommender && e.to === postgres)).toStrictEqual({
      from: recommender,
      to: postgres,
      figures: null,
      mark: 'not-measured',
      notes: ['depends: traffic through waypoints is not attributed yet', "depends: netatlas's role may not read Gateways"],
      label: 'TCP 5432',
      via: [np('payments', 'postgres-allow')],
    });
  });

  // A waypoint's own pods take no waypoint, so nothing netatlas cannot read can place one before the waypoint. Istio
  // labels a waypoint's pod istio.io/dataplane-mode: none (istio-discovery files/waypoint.yaml:63 at 1.32.0), so the
  // CNI never marks it ambient.istio.io/redirection: enabled and the reader gives it mesh sidecar, as WAYPOINT_SHOP
  // does: the edge is not one between two workloads in ambient mode either.
  it('an edge into the waypoint itself carries none', () => {
    const model = trafficModel(refusing(WAYPOINT.resources, 'gateways'), WAYPOINT.traffic, LAST_5_MINUTES);
    expect(model?.edges.find((e) => e.from === frontend && e.to === 'shop/Deployment/waypoint')?.notes).toStrictEqual([THROUGH_WAYPOINT]);
  });
});

// ztunnel names the waypoint as the destination of a call through it, so a measured call that names recommender itself
// went straight to its pods, and is judged by what decides that way alone: the selector policies, never the policy at
// the waypoint. postgres's calls out and recommender's calls in are restricted by no NetworkPolicy.
describe('a measured call straight to the pods of a workload behind a waypoint', () => {
  const postgresToRecommender = bytes(call('source', 'payments/postgres', 'shop/recommender'), 1000);
  const recommenderForPostgres = authorizationPolicy('shop', 'recommender-for-postgres', {
    targetRefs: [{ group: '', kind: 'Service', name: 'recommender' }],
    rules: [{ from: [{ source: { principals: ['cluster.local/ns/payments/sa/postgres'] } }] }],
  });
  it.each<[string, ClusterResources, TrafficMark]>([
    ['covered by no policy that way: the policy at the waypoint covers only calls through it', withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE), 'uncovered'],
    // require-waypoint refuses postgres straight to the pods, whatever happens to its calls through the waypoint.
    ['refused that way, though answered', withPolicies(WAYPOINT_SHOP, recommenderForPostgres, REQUIRE_WAYPOINT), 'answered-denied'],
  ])('%s', (_name, r, expected) => {
    const model = trafficModel(r, withFigures({ requestBytes: [postgresToRecommender], responseBytes: [postgresToRecommender] }), LAST_5_MINUTES);
    expect(model?.edges.find((e) => e.from === postgres && e.to === recommender)?.mark).toBe(expected);
  });

  // recommender-deny is recommender's only selector policy and may refuse any caller's request, and the policy at the
  // Service lets postgres in through the waypoint. The measured call went straight to the pods, where no ALLOW policy
  // selects recommender, so that is why it gets in, whatever lets it in through the waypoint.
  it('allowed that way because no ALLOW policy selects it, though a policy at the waypoint lets it in through the waypoint', () => {
    const model = trafficModel(withPolicies(WAYPOINT_SHOP, recommenderForPostgres, RECOMMENDER_DENY), withFigures({ requestBytes: [postgresToRecommender], responseBytes: [postgresToRecommender] }), LAST_5_MINUTES);
    const edge = model?.edges.find((e) => e.from === postgres && e.to === recommender);
    expect({ mark: edge?.mark, noAllowPolicy: edge?.noAllowPolicy }).toStrictEqual({
      mark: 'allowed',
      noAllowPolicy: { refusers: [{ kind: 'AuthorizationPolicy', namespace: 'shop', name: 'recommender-deny' }], networkPolicy: false },
    });
  });
});

// INGRESS's gateway with no figures: nothing was forwarded, so nothing is drawn from the Internet to it.
it('draws no edge from the Internet to an ingress gateway that forwarded nothing', () => {
  expect(trafficModel(INGRESS.resources, withFigures({}), LAST_5_MINUTES)?.edges.filter((e) => e.from === 'outside')).toStrictEqual([]);
});

// Measured calls in a cluster that runs Cilium, judged against NetworkPolicies and Cilium's policies together.
describe('a measured call in a cluster that runs Cilium', () => {
  const shopClient = 'shop/Deployment/client';
  const legacyClient = 'legacy/Deployment/client';
  const tcp8080 = { ports: [{ port: '8080', protocol: 'TCP' }] };
  /** shop's client calling out through one egress rule of its own. */
  const clientOut = (entry: CiliumEgressRule) => cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [entry] } });
  /** A NetworkPolicy that lets every caller in legacy into cart on TCP 8080. */
  const cartFromLegacy = networkPolicy('shop', 'cart-from-legacy', {
    podSelector: app('cart'),
    policyTypes: ['Ingress'],
    ingress: [{ from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'legacy' } } }], ports: [{ protocol: 'TCP', port: 8080 }] }],
  });
  /** A cluster-wide deny of every caller in legacy to cart on TCP 8080. */
  const refuseLegacy = ccnp('refuse-legacy-to-cart', {
    spec: { endpointSelector: app('cart'), ingressDeny: [{ fromEndpoints: [{ matchLabels: { 'k8s:io.kubernetes.pod.namespace': 'legacy' } }], toPorts: [tcp8080] }] },
  });
  /**
   * The Cilium cluster with legacy let into cart by a NetworkPolicy and with no Istio policy on cart, whose cart-callers
   * would refuse legacy's client on its own: the Cilium deny alone then decides.
   */
  const legacyLetIn = withPolicies({ ...CILIUM, authorizationPolicies: (CILIUM.authorizationPolicies === 'not-installed' ? [] : CILIUM.authorizationPolicies).filter((p) => p.metadata.name !== 'cart-callers') }, cartFromLegacy);
  const edgeOf = (r: ClusterResources, figures: TrafficSnapshot, from: string, to: string) => {
    const e = trafficModel(r, figures, LAST_5_MINUTES)?.edges.find((x) => x.from === from && x.to === to);
    return { mark: e?.mark, notes: e?.notes };
  };

  it('marks a call whose caller may reach the callee only by a rule netatlas does not evaluate as not evaluated, with why, and allows it without that field', () => {
    const figures = withFigures({ requests: [requests(call('source', 'shop/client', 'shop/recommender'), '200', '-', 2)] });
    expect([
      edgeOf(withCilium(CILIUM, clientOut({ toEndpoints: [app('recommender')], toFoo: [] })), figures, shopClient, recommender),
      edgeOf(withCilium(CILIUM, clientOut({ toEndpoints: [app('recommender')] })), figures, shopClient, recommender),
    ]).toStrictEqual([
      { mark: 'not-evaluated', notes: ['netatlas cannot tell whether the network lets it through: it uses toFoo, which netatlas does not know'] },
      { mark: 'allowed', notes: [] },
    ]);
  });

  // legacy's client runs outside the mesh, so only cart's sidecar reports its calls.
  it('marks an answered call that a cluster-wide Cilium deny refuses on every port the policies let through as answered though denied, and allows it without the deny', () => {
    const figures = withFigures({ requests: [requests(call('destination', 'legacy/client', 'shop/cart'), '200', '-', 2)] });
    expect([edgeOf(withCilium(legacyLetIn, refuseLegacy), figures, legacyClient, cart), edgeOf(legacyLetIn, figures, legacyClient, cart)]).toStrictEqual([
      { mark: 'answered-denied', notes: [] },
      { mark: 'allowed', notes: [] },
    ]);
  });
});

// The map's lines in a cluster that runs Cilium as Traffic reads them: a line of a Cilium policy counts as a
// NetworkPolicy's does, and a line netatlas cannot tell lets nothing through for certain.
describe("the map's Cilium lines in Traffic", () => {
  const shopClient = 'shop/Deployment/client';
  const tcp8080 = { ports: [{ port: '8080', protocol: 'TCP' }] };
  /** shop's client calling out through one egress rule of its own. */
  const clientOut = (entry: CiliumEgressRule) => cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [entry] } });
  const toRecommender = clientOut({ toEndpoints: [app('recommender')], toPorts: [tcp8080] });

  // Unread settings could restrict recommender's ingress, which no policy selects, so the line to it is one netatlas cannot tell.
  it("marks a measured call over a line netatlas cannot tell because it cannot read Cilium's settings as not evaluated, with why, and allows it where it reads them", () => {
    const figures = withFigures({ requests: [requests(call('source', 'shop/client', 'shop/recommender'), '200', '-', 2)] });
    const edgeOf = (r: ClusterResources) => {
      const e = trafficModel(r, figures, LAST_5_MINUTES)?.edges.find((x) => x.from === shopClient && x.to === recommender);
      return { mark: e?.mark, notes: e?.notes };
    };
    expect([edgeOf(withSettings(withCilium(CILIUM, toRecommender), { state: 'forbidden' })), edgeOf(withCilium(CILIUM, toRecommender))]).toStrictEqual([
      { mark: 'not-evaluated', notes: ["netatlas cannot tell whether the network lets it through: netatlas cannot read Cilium's settings"] },
      { mark: 'allowed', notes: [] },
    ]);
  });

  // No call was measured, so each line from client the policies allow is an idle edge; one netatlas cannot tell allows nothing for certain.
  it("draws an idle edge for a Cilium policy's line with that line's ports, and none for a line netatlas cannot tell", () => {
    const idleFromClient = (r: ClusterResources) =>
      (trafficModel(r, withFigures({}), LAST_5_MINUTES)?.edges ?? []).filter((e) => e.from === shopClient && e.figures === null).map((e) => [e.to, e.mark, e.label]);
    expect([idleFromClient(withCilium(CILIUM, toRecommender)), idleFromClient(withCilium(CILIUM, clientOut({ toEndpoints: [app('recommender')], toPorts: [tcp8080], toFoo: [] })))]).toStrictEqual([
      [[recommender, 'unused', 'TCP 8080']],
      [],
    ]);
  });
});

// A role kept from an earlier release lists neither Cilium kind where the cluster serves cilium.io. A Cilium policy
// netatlas may not read could allow or deny any pair, so Traffic reads a refused Cilium kind as it reads refused
// NetworkPolicies: no measured call is judged, no idle edge is drawn, and each note names every policy kind it may not read.
describe('Traffic where netatlas may not read the Cilium kinds', () => {
  const shopClient = 'shop/Deployment/client';
  const tcp8080 = { ports: [{ port: '8080', protocol: 'TCP' }] };
  const toRecommender = cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toEndpoints: [app('recommender')], toPorts: [tcp8080] }] } });
  const READABLE = withCilium(CILIUM, toRecommender);
  type Refused = 'networkpolicies' | 'ciliumnetworkpolicies' | 'ciliumclusterwidenetworkpolicies';
  /** READABLE as the reader gives it when the role may not list these kinds: none of each, and each in readErrors. */
  const refusing = (...kinds: Refused[]): ClusterResources => ({
    ...READABLE,
    ...(kinds.includes('networkpolicies') ? { networkPolicies: [] } : {}),
    ciliumPolicies: [],
    readErrors: kinds.map((kind) => ({ kind, reason: 'forbidden' as const })),
  });
  const figures = withFigures({ requests: [requests(call('source', 'shop/client', 'shop/recommender'), '200', '-', 2)] });
  const edgeOf = (r: ClusterResources) => {
    const e = trafficModel(r, figures, LAST_5_MINUTES)?.edges.find((x) => x.from === shopClient && x.to === recommender);
    return { mark: e?.mark, notes: e?.notes };
  };

  it.each<[string, ClusterResources, { mark: TrafficMark | undefined; notes: string[] | undefined }]>([
    ['CiliumNetworkPolicies refused', refusing('ciliumnetworkpolicies'), { mark: 'not-evaluated', notes: ["depends: netatlas's role may not read CiliumNetworkPolicies"] }],
    [
      'both Cilium kinds refused, given cluster-wide first',
      refusing('ciliumclusterwidenetworkpolicies', 'ciliumnetworkpolicies'),
      { mark: 'not-evaluated', notes: ["depends: netatlas's role may not read CiliumNetworkPolicies and CiliumClusterwideNetworkPolicies"] },
    ],
    [
      'NetworkPolicies and both Cilium kinds refused, in another order',
      refusing('ciliumclusterwidenetworkpolicies', 'networkpolicies', 'ciliumnetworkpolicies'),
      { mark: 'not-evaluated', notes: ["depends: netatlas's role may not read NetworkPolicies, CiliumNetworkPolicies and CiliumClusterwideNetworkPolicies"] },
    ],
    ['every kind readable', READABLE, { mark: 'allowed', notes: [] }],
  ])('marks the measured call from client to recommender: %s', (_name, r, expected) => {
    expect(edgeOf(r)).toStrictEqual(expected);
  });

  // No call was measured: the line client-out draws is an idle edge only where every policy kind can be read.
  it('draws no idle edge from client where the role may not list CiliumNetworkPolicies, and the line to recommender where it may', () => {
    const idleFromClient = (r: ClusterResources) =>
      (trafficModel(r, withFigures({}), LAST_5_MINUTES)?.edges ?? []).filter((e) => e.from === shopClient && e.figures === null).map((e) => [e.to, e.mark, e.label]);
    expect([idleFromClient(refusing('ciliumnetworkpolicies')), idleFromClient(READABLE)]).toStrictEqual([[], [[recommender, 'unused', 'TCP 8080']]]);
  });
});

// Cilium lets a node reach the pods on it whatever policy restricts them (allow-localhost, on unless set to policy), and a
// pod on the node's network calls as its node: its call into a restricted pod is allowed on that pod's node and refused on
// any other, and netatlas does not know which node either runs on.
describe("a measured call from a workload on the node's network in a cluster that runs Cilium", () => {
  const nodeAgent = 'shop/Deployment/node-agent';
  /** The Cilium cluster with shop/node-agent and without cart-callers, so that the network alone decides who reaches cart. */
  const onNodeNetwork = (() => {
    const r = withNodeAgent(CILIUM);
    return { ...r, authorizationPolicies: (r.authorizationPolicies === 'not-installed' ? [] : r.authorizationPolicies).filter((p) => p.metadata.name !== 'cart-callers') };
  })();
  /** The same node-agent as an ordinary pod. */
  const asPod: ClusterResources = { ...onNodeNetwork, pods: onNodeNetwork.pods.map((p) => (p.workload.name === 'node-agent' ? { ...p, hostNetwork: false } : p)) };
  const figures = withFigures({ requests: [requests(call('source', 'shop/node-agent', 'shop/cart'), '200', '-', 2)] });
  const edgeOf = (r: ClusterResources) => {
    const e = trafficModel(r, figures, LAST_5_MINUTES)?.edges.find((x) => x.from === nodeAgent && x.to === cart);
    return { mark: e?.mark, notes: e?.notes };
  };

  // cart-allow lets in frontend only. With allow-localhost set to policy, only policy lets the node in, so the refusal is certain.
  it('marks an answered call into a restricted pod as not evaluated, with why, where the caller is on the node network, and as answered though denied where allow-localhost is policy or the caller is a pod', () => {
    expect([edgeOf(onNodeNetwork), edgeOf(withSettings(onNodeNetwork, { allowLocalhost: 'policy' })), edgeOf(asPod)]).toStrictEqual([
      { mark: 'not-evaluated', notes: ["netatlas cannot tell whether the network lets it through: shop / node-agent uses the node's network, and netatlas does not know which node it runs on"] },
      { mark: 'answered-denied', notes: [] },
      { mark: 'answered-denied', notes: [] },
    ]);
  });
});
