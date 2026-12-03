import { describe, expect, it } from 'vitest';
import { compareText } from './classes';
import { CLIENT_TO_SERVER_ON_8078, dataOf, RECORDS, SERVER_CANARY, TRAFFIC_RECORDS, trafficResources } from './fixtures/observed';
import {
  authorizationPolicy,
  deployment,
  RECOMMENDER_ANY_CALLER,
  RECOMMENDER_AT_SERVICE,
  RECOMMENDER_DENY,
  RECOMMENDER_DENY_ALL,
  RECOMMENDER_FRONTEND,
  REQUIRE_WAYPOINT,
  SHOP,
  WAYPOINT_FOR_ALL,
  WAYPOINT_FRONTEND,
  WAYPOINT_SHOP,
  withPolicies,
} from './fixtures/shop';
import { boxLines, boxText, EXCEPT_WAYPOINT_LEGEND, mapState, toFlow, VULNERABLE_MARK, type Flow, type FlowNode } from './flow';
import { clusterGraph, defaultHidden } from './graph';
import { observedModel } from './observed';
import type { ClusterResources } from './types';

const BOTH = { networkpolicy: true, istio: true, observed: false };
const shop = (show = BOTH, hidden = defaultHidden(SHOP)) => toFlow(clusterGraph(SHOP), { hidden, show });

describe('toFlow', () => {
  it.each<[string, ClusterResources, Flow['counts']]>([
    ['the shop', SHOP, { workloads: 6, policies: 7, open: 1 }],
    // The DENY policy selects recommender, which stays open: no ALLOW policy selects it.
    ['a DENY policy on recommender', withPolicies(SHOP, RECOMMENDER_DENY), { workloads: 6, policies: 8, open: 1 }],
    // Its empty rule refuses every request, so recommender is not open.
    ['an empty DENY rule on recommender', withPolicies(SHOP, RECOMMENDER_DENY_ALL), { workloads: 6, policies: 8, open: 0 }],
  ])('counts the workloads, the policies and the open workloads it shows %#: %s', (_name, r, expected) => {
    expect(toFlow(clusterGraph(r), { hidden: defaultHidden(SHOP), show: BOTH }).counts).toStrictEqual(expected);
  });

  it('puts each shown namespace before its workloads, and the Internet as one node', () => {
    expect(shop().nodes).toStrictEqual([
      { id: 'namespace:ingress', type: 'namespace', label: 'namespace ingress', sub: '', tone: 'normal' },
      // gateway is not in the mesh: the traffic view's `2 pods · not in the mesh` takes two lines, so its box holds three.
      { id: 'ingress/Deployment/gateway', type: 'workload', parent: 'namespace:ingress', label: 'gateway', sub: '2 pods · 1 policy', tone: 'normal', lines: 3 },
      { id: 'namespace:payments', type: 'namespace', label: 'namespace payments', sub: '', tone: 'normal' },
      { id: 'payments/Deployment/api', type: 'workload', parent: 'namespace:payments', label: 'api', sub: '2 pods · 2 policies', tone: 'normal', lines: 2 },
      { id: 'payments/Deployment/postgres', type: 'workload', parent: 'namespace:payments', label: 'postgres', sub: '1 pod · 1 policy', tone: 'normal', marks: ['may call anything'], lines: 3 },
      { id: 'namespace:shop', type: 'namespace', label: 'namespace shop', sub: '', tone: 'normal' },
      { id: 'shop/Deployment/cart', type: 'workload', parent: 'namespace:shop', label: 'cart', sub: '3 pods · 2 policies', tone: 'normal', lines: 2 },
      { id: 'shop/Deployment/frontend', type: 'workload', parent: 'namespace:shop', label: 'frontend', sub: '2 pods · 1 policy', tone: 'normal', lines: 2 },
      { id: 'shop/Deployment/recommender', type: 'workload', parent: 'namespace:shop', label: 'recommender', sub: '1 pod · no policy', tone: 'open', lines: 2 },
      { id: 'outside', type: 'outside', label: 'Internet', sub: 'outside the cluster', tone: 'normal' },
    ]);
  });

  it('labels each edge with who calls whom, on what, and which kind of policy allows it', () => {
    expect(shop().edges.map((e) => e.ariaLabel)).toStrictEqual([
      'From gateway to frontend, TCP 8080, allowed by a NetworkPolicy',
      'From Internet to gateway, TCP 443, allowed by a NetworkPolicy',
      'From api to postgres, TCP 5432, allowed by a NetworkPolicy',
      'From cart to api, POST /pay, allowed by an Istio AuthorizationPolicy',
      'From cart to api, TCP 8443, allowed by a NetworkPolicy',
      'From frontend to cart, GET /cart, allowed by an Istio AuthorizationPolicy',
      'From frontend to cart, TCP 8080, allowed by a NetworkPolicy',
      'From recommender to postgres, TCP 5432, allowed by a NetworkPolicy',
    ]);
  });

  // As What stands out names them: a name another workload of the cluster also has is read with its namespace.
  it('names a workload in its edges by namespace when another workload has its name', () => {
    const twoFrontends: ClusterResources = {
      ...SHOP,
      namespaces: [...SHOP.namespaces, { name: 'web', labels: { 'kubernetes.io/metadata.name': 'web' } }],
      pods: [...SHOP.pods, ...deployment('web', 'frontend', ['frontend-6f7d8c9b5-k2m4p'], [{ name: 'http', port: 8080, protocol: 'TCP' }])],
    };
    expect(toFlow(clusterGraph(twoFrontends), { hidden: defaultHidden(twoFrontends), show: BOTH }).edges.map((e) => e.ariaLabel)).toStrictEqual([
      'From gateway to shop / frontend, TCP 8080, allowed by a NetworkPolicy',
      'From Internet to gateway, TCP 443, allowed by a NetworkPolicy',
      'From api to postgres, TCP 5432, allowed by a NetworkPolicy',
      'From cart to api, POST /pay, allowed by an Istio AuthorizationPolicy',
      'From cart to api, TCP 8443, allowed by a NetworkPolicy',
      'From shop / frontend to cart, GET /cart, allowed by an Istio AuthorizationPolicy',
      'From shop / frontend to cart, TCP 8080, allowed by a NetworkPolicy',
      'From recommender to postgres, TCP 5432, allowed by a NetworkPolicy',
    ]);
  });

  it('draws edges between node ids, with the label shown on the line', () => {
    expect(shop().edges.slice(0, 2).map(({ source, target, kind, label }) => ({ source, target, kind, label }))).toStrictEqual([
      { source: 'ingress/Deployment/gateway', target: 'shop/Deployment/frontend', kind: 'networkpolicy', label: 'TCP 8080' },
      { source: 'outside', target: 'ingress/Deployment/gateway', kind: 'networkpolicy', label: 'TCP 443' },
    ]);
  });

  it('with Istio off, keeps only the NetworkPolicy edges', () => {
    expect(shop({ networkpolicy: true, istio: false, observed: false }).edges.map((e) => e.kind)).toStrictEqual(Array(6).fill('networkpolicy'));
  });

  it('leaves out a hidden namespace, its workloads and their edges, and the Internet when no edge reaches it', () => {
    const f = shop(BOTH, new Set(['kube-system', 'ingress']));
    expect([f.nodes.map((n) => n.id).filter((id) => !id.startsWith('shop/') && !id.startsWith('payments/')), f.edges.length, f.counts]).toStrictEqual([
      ['namespace:payments', 'namespace:shop'],
      6,
      { workloads: 5, policies: 6, open: 1 },
    ]);
  });

  it('adds what an edge depends on to its label, and marks a rule with no peers on its workload', () => {
    const anyGet = authorizationPolicy('shop', 'cart-get', { selector: { matchLabels: { app: 'cart' } }, action: 'ALLOW', rules: [{ to: [{ operation: { methods: ['GET'] } }], when: [{ key: 'request.headers[x-team]', values: ['shop'] }] }] });
    const open = { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'frontend-any', namespace: 'shop' }, spec: { podSelector: { matchLabels: { app: 'frontend' } }, policyTypes: ['Ingress' as const], ingress: [{ ports: [{ protocol: 'TCP' as const, port: 8080 }] }] } };
    const f = toFlow(clusterGraph(withPolicies(SHOP, anyGet, open)), { hidden: defaultHidden(SHOP), show: BOTH });
    const toCart = (from: string) => f.edges.filter((e) => e.source === from && e.target === 'shop/Deployment/cart' && e.label === 'GET').map((e) => e.ariaLabel);
    expect([toCart('shop/Deployment/frontend'), toCart('ingress/Deployment/gateway'), f.nodes.find((n) => n.label === 'frontend')?.marks]).toStrictEqual([
      ['From frontend to cart, GET, allowed by an Istio AuthorizationPolicy, depends on the request'],
      ['From gateway to cart, GET, allowed by an Istio AuthorizationPolicy, depends on the request, accepted unless mutual TLS is STRICT'],
      ['any caller on TCP 8080'],
    ]);
  });

  // recommender's only Istio policy is a DENY. Istio lets these callers in because no ALLOW policy selects recommender
  // (istio/api security/v1beta1/authorization_policy.proto:31 at 97748e4), so no edge says an AuthorizationPolicy
  // allows it, and the DENY policy is named only as not refusing the call. coredns is hidden, so its edge is not drawn.
  it('says why Istio lets a call in when no ALLOW policy selects the callee, never that a DENY policy allows it', () => {
    const f = toFlow(clusterGraph(withPolicies(SHOP, RECOMMENDER_DENY)), { hidden: defaultHidden(SHOP), show: BOTH });
    expect(f.edges.filter((e) => e.target === 'shop/Deployment/recommender').map((e) => e.ariaLabel)).toStrictEqual([
      'From gateway to recommender, any request, no ALLOW policy selects recommender, so Istio lets in every request that recommender-deny does not refuse, depends on the request, accepted unless mutual TLS is STRICT',
      'From api to recommender, any request, no ALLOW policy selects recommender, so Istio lets in every request that recommender-deny does not refuse, depends on the request',
      'From postgres to recommender, any request, no ALLOW policy selects recommender, so Istio lets in every request that recommender-deny does not refuse, depends on the request',
      'From cart to recommender, any request, no ALLOW policy selects recommender, so Istio lets in every request that recommender-deny does not refuse, depends on the request',
      'From frontend to recommender, any request, no ALLOW policy selects recommender, so Istio lets in every request that recommender-deny does not refuse, depends on the request',
    ]);
  });

  // Where the callee has a waypoint, the label says which way in the call takes, as the panel's line does: through the
  // waypoint, whose policy at recommender's Service admits frontend, or straight to the pods, where recommender-frontend
  // admits frontend and refuses the waypoint's identity, which every call through the waypoint carries.
  it.each<[string, ClusterResources, string[]]>([
    ['through its waypoint', withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE), ['From frontend to recommender, any request, allowed by an Istio AuthorizationPolicy, through waypoint shop / waypoint, to Service recommender']],
    ['straight to its pods', withPolicies(WAYPOINT_SHOP, RECOMMENDER_FRONTEND), ['From frontend to recommender, any request, allowed by an Istio AuthorizationPolicy, straight to its pods']],
    // The waypoint takes all traffic, and every way through it lets frontend in for any request: one edge, one label.
    [
      'through its waypoint whichever address it calls, by the policy at the waypoint and the policy at its Service',
      withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_FRONTEND, RECOMMENDER_AT_SERVICE),
      ['From frontend to recommender, any request, allowed by an Istio AuthorizationPolicy, through waypoint shop / waypoint'],
    ],
  ])("labels the edges into recommender with the way in, when frontend's calls get in %s", (_name, r, expected) => {
    const f = toFlow(clusterGraph(r), { hidden: defaultHidden(r), show: BOTH });
    expect(f.edges.filter((e) => e.target === 'shop/Deployment/recommender').map((e) => e.ariaLabel)).toStrictEqual(expected);
  });
});

/** SHOP without gateway-allow's ingress rule from 0.0.0.0/0, the one edge that reaches the Internet. */
const SHOP_WITHOUT_IPBLOCK: ClusterResources = {
  ...SHOP,
  networkPolicies: SHOP.networkPolicies.map((p) => (p.metadata.name === 'gateway-allow' ? { ...p, spec: { ...p.spec, ingress: [] } } : p)),
};

const INTERNET: FlowNode = { id: 'outside', type: 'outside', label: 'Internet', sub: 'outside the cluster', tone: 'normal' };

// A cluster with a traffic source always draws the Internet node, so the map and the traffic view share one layout.
it.each<[boolean, FlowNode[]]>([
  [true, [INTERNET]],
  [false, []],
])('draws the Internet node no edge reaches only when asked: outside %s', (outside, expected) => {
  expect(toFlow(clusterGraph(SHOP_WITHOUT_IPBLOCK), { hidden: new Set(), show: BOTH, outside }).nodes.filter((n) => n.type === 'outside')).toStrictEqual(expected);
});

describe('toFlow open marks', () => {
  const marksAfter = (...policies: Parameters<typeof withPolicies>[1][]) => {
    const f = toFlow(clusterGraph(withPolicies(SHOP, ...policies)), { hidden: defaultHidden(SHOP), show: BOTH });
    const node = f.nodes.find((n) => n.label === 'recommender');
    return { tone: node?.tone, marks: node?.marks };
  };

  it('marks both sides open on a workload only an Istio policy selects', () => {
    const recommenderCallers = authorizationPolicy('shop', 'recommender-callers', { selector: { matchLabels: { app: 'recommender' } }, action: 'ALLOW', rules: [{ to: [{ operation: { methods: ['GET'] } }] }] });
    // The network lets any caller through, but the enforced Istio policy decides which requests reach it.
    expect(marksAfter(recommenderCallers)).toStrictEqual({ tone: 'normal', marks: ['any caller on the network', 'may call anything'] });
  });

  it('marks the open egress side after the peerless ingress rule of a policy that restricts only ingress', () => {
    const anyIn = { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'recommender-any', namespace: 'shop' }, spec: { podSelector: { matchLabels: { app: 'recommender' } }, policyTypes: ['Ingress' as const], ingress: [{ ports: [{ protocol: 'TCP' as const, port: 8080 }] }] } };
    expect(marksAfter(anyIn)).toStrictEqual({ tone: 'normal', marks: ['any caller on TCP 8080', 'may call anything'] });
  });

  // Open is about who may call it: a policy that restricts only egress leaves the workload open.
  it('marks the open ingress side of a workload whose policy restricts only egress, and gives it the open tone', () => {
    const outOnly = { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'recommender-out', namespace: 'shop' }, spec: { podSelector: { matchLabels: { app: 'recommender' } }, policyTypes: ['Egress' as const], egress: [{ to: [{ podSelector: { matchLabels: { app: 'cart' } } }], ports: [{ protocol: 'TCP' as const, port: 8080 }] }] } };
    expect(marksAfter(outOnly)).toStrictEqual({ tone: 'open', marks: ['any caller'] });
  });

  it('gives a workload no policy selects its open tone and no marks', () => {
    expect(marksAfter()).toStrictEqual({ tone: 'open', marks: undefined });
  });

  // No ALLOW policy selects recommender, so every caller the DENY policy does not refuse gets in: the mark names that policy.
  it('marks an open workload only a DENY policy selects with the policy that still refuses some callers', () => {
    expect(marksAfter(RECOMMENDER_DENY)).toStrictEqual({ tone: 'open', marks: ['any caller recommender-deny does not refuse', 'may call anything'] });
  });

  // The rule with no peer and no port lets every caller in, so the workload is open and keeps the mark of that rule.
  it('marks a workload a NetworkPolicy lets any caller into on every port as open', () => {
    expect(marksAfter(RECOMMENDER_ANY_CALLER)).toStrictEqual({ tone: 'open', marks: ['any caller on every port', 'may call anything'] });
  });

  // The ports come before the DENY policy, so the mark does not read as if that policy refused on some ports only.
  it('marks a workload a NetworkPolicy lets any caller into on every port, and a DENY policy selects, with the ports first', () => {
    expect(marksAfter(RECOMMENDER_ANY_CALLER, RECOMMENDER_DENY)).toStrictEqual({ tone: 'open', marks: ['any caller on every port that recommender-deny does not refuse', 'may call anything'] });
  });

  // An empty ALLOW rule lets every request in, so the mark no longer says the network alone lets callers through.
  it('marks a workload an ALLOW policy with a rule that matches every request selects as open', () => {
    const recommenderCallers = authorizationPolicy('shop', 'recommender-callers', { selector: { matchLabels: { app: 'recommender' } }, rules: [{}] });
    expect(marksAfter(recommenderCallers)).toStrictEqual({ tone: 'open', marks: ['any caller', 'may call anything'] });
  });

  // The open and vulnerable mark comes last, after the marks of what the policies leave open.
  it.each<[string, ClusterResources, { tone: FlowNode['tone']; marks: readonly string[] }]>([
    // No policy selects recommender, so it has no other mark.
    ['a workload no policy selects', SHOP, { tone: 'open', marks: ['open and vulnerable'] }],
    [
      'after the marks of what its policies leave open',
      withPolicies(SHOP, RECOMMENDER_DENY),
      { tone: 'open', marks: ['any caller recommender-deny does not refuse', 'may call anything', 'open and vulnerable'] },
    ],
  ])('marks a workload of the open and vulnerable %#: %s', (_n, r, expected) => {
    const f = toFlow(clusterGraph(r), { hidden: new Set(), show: BOTH, vulnerable: new Set(['shop/Deployment/recommender']) });
    const node = f.nodes.find((n) => n.id === 'shop/Deployment/recommender');
    expect({ tone: node?.tone, marks: node?.marks }).toStrictEqual(expected);
  });
});

// A policy at recommender's waypoint decides the calls to its Service, and nothing restricts the calls that skip the
// waypoint, so recommender stays open, with its own mark; the waypoint's policy counts among its policies.
describe('a workload behind a waypoint', () => {
  const AT_SERVICE = withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE);
  const flowOf = (r: ClusterResources) => toFlow(clusterGraph(r), { hidden: defaultHidden(r), show: BOTH });
  const recommenderBox = (r: ClusterResources) => {
    const node = flowOf(r).nodes.find((n) => n.id === 'shop/Deployment/recommender');
    return { sub: node?.sub, marks: node?.marks, tone: node?.tone };
  };

  it.each<[string, ClusterResources, ReturnType<typeof recommenderBox>]>([
    ['open except through its waypoint', AT_SERVICE, { sub: '1 pod · 1 policy', marks: ['any caller not through its waypoint', 'may call anything'], tone: 'open' }],
    // require-waypoint admits the waypoint alone, so recommender is not open, and the network mark says only the network lets callers through.
    ['not open: a selector policy admits the waypoint alone', withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE, REQUIRE_WAYPOINT), { sub: '1 pod · 2 policies', marks: ['any caller on the network', 'may call anything'], tone: 'normal' }],
  ])("recommender's box %#: %s", (_name, r, expected) => {
    expect(recommenderBox(r)).toStrictEqual(expected);
  });

  // recommender and the waypoint are open; coredns too, in a namespace the map hides.
  it('counts the workloads, the policies and the open workloads it shows', () => {
    expect(flowOf(AT_SERVICE).counts).toStrictEqual({ workloads: 7, policies: 8, open: 2 });
  });

  it("gives the legend's line for the new state", () => {
    expect(EXCEPT_WAYPOINT_LEGEND).toBe('open except through its waypoint: a policy at its waypoint decides calls to its Service, and nothing restricts calls that skip the waypoint');
  });
});

describe('observed lines', () => {
  const client = 'traffic/Deployment/client';
  const server = 'traffic/Deployment/server';
  const canary = 'traffic/Deployment/server-canary';
  const recommender = 'shop/Deployment/recommender';

  /** The map of the observed fixture with the model of these records, its policy edges drawn and its observed lines as `observed` says. */
  const observedFlow = (records: readonly unknown[], observed = true, r: ClusterResources = trafficResources()) => {
    const g = clusterGraph(r), hidden = defaultHidden(r);
    return toFlow(g, { hidden, show: { networkpolicy: true, istio: true, observed } }, observedModel(r, g, dataOf(records), hidden));
  };
  /** The observed edges by the fields the map reads off them; the id is the edge's place in the list. */
  const observedEdges = (f: Flow) => f.edges.filter((e) => e.kind === 'observed').map(({ kind, source, target, label, mark, ariaLabel }) => ({ kind, source, target, label, mark, ariaLabel }));
  /** The callee and label of the observed edges to these workloads, in text order: no row here is about their order. */
  const labelsTo = (f: Flow, ...to: readonly string[]) =>
    observedEdges(f)
      .filter((e) => to.includes(e.target))
      .map((e) => [e.target, e.label])
      .toSorted((a, b) => compareText(a.join(' '), b.join(' ')));
  /** The spoken labels of the observed edges to these ends, in text order. */
  const spokenTo = (f: Flow, ...to: readonly string[]) =>
    observedEdges(f)
      .filter((e) => to.includes(e.target))
      .map((e) => e.ariaLabel)
      .toSorted(compareText);

  it.each<[string, () => unknown, unknown]>([
    [
      "client's call to recommender, which no policy covers, with the mark's words in its spoken label",
      () => observedEdges(observedFlow(TRAFFIC_RECORDS)).filter((e) => e.target === recommender),
      [
        {
          kind: 'observed',
          source: client,
          target: recommender,
          label: 'TCP 8080',
          mark: 'uncovered',
          ariaLabel: 'From traffic / client to shop / recommender, Kubescape saw it, TCP 8080, covered by no policy',
        },
      ],
    ],
    // server-allow lets client in on TCP 8080: an allowed call adds no mark's words.
    [
      "client's call to server, which a policy allows, with no mark's words",
      () => observedEdges(observedFlow(TRAFFIC_RECORDS)).filter((e) => e.target === server),
      [{ kind: 'observed', source: client, target: server, label: 'TCP 8080', mark: 'allowed', ariaLabel: 'From traffic / client to traffic / server, Kubescape saw it, TCP 8080' }],
    ],
    // server's own record still holds client's call on TCP 8080.
    [
      'a call on a port server-allow does not open says now refused on its line',
      () => labelsTo(observedFlow(TRAFFIC_RECORDS.map((x) => (x === RECORDS.clientToServer ? CLIENT_TO_SERVER_ON_8078 : x))), server),
      [
        [server, 'TCP 8078, now refused'],
        [server, 'TCP 8080'],
      ],
    ],
    [
      'a selector two running workloads match says one of 2 on each line',
      () => {
        const r = trafficResources();
        return labelsTo(observedFlow(TRAFFIC_RECORDS, true, { ...r, pods: [...r.pods, SERVER_CANARY] }), server, canary);
      },
      [
        [server, 'TCP 8080, one of 2'],
        [canary, 'TCP 8080, one of 2'],
      ],
    ],
    // The line shows `one of 2`; its spoken label says what that counts.
    [
      'a selector two running workloads match says one of 2 workloads with these labels in the spoken label of each line',
      () => {
        const r = trafficResources();
        return spokenTo(observedFlow(TRAFFIC_RECORDS, true, { ...r, pods: [...r.pods, SERVER_CANARY] }), server, canary);
      },
      [
        'From traffic / client to traffic / server, Kubescape saw it, TCP 8080, one of 2 workloads with these labels',
        'From traffic / client to traffic / server-canary, Kubescape saw it, TCP 8080, one of 2 workloads with these labels',
      ],
    ],
    // Each line to the Internet stands for the addresses client called on its port, so its spoken label names them.
    [
      'a line to the Internet names in its spoken label the addresses it stands for',
      () => spokenTo(observedFlow(TRAFFIC_RECORDS), 'outside'),
      [
        'From traffic / client to 172.18.0.3, Kubescape saw it, TCP 8078, covered by no policy',
        'From traffic / client to outside-http.example (172.18.0.3), Kubescape saw it, TCP 8080, covered by no policy',
      ],
    ],
    // No policy edge of the fixture reaches the Internet and the map is not asked for the node (`outside`), so only
    // client's lines to the outside address can draw it.
    [
      'the Internet node is drawn for a line Kubescape saw when no policy edge reaches it',
      () => ({ on: observedFlow(TRAFFIC_RECORDS, true).nodes.filter((n) => n.type === 'outside'), off: observedFlow(TRAFFIC_RECORDS, false).nodes.filter((n) => n.type === 'outside') }),
      { on: [INTERNET], off: [] },
    ],
    // Kubescape saw client call the outside address on two ports, recommender and server; the call to kube-dns is in a hidden namespace.
    [
      'what Kubescape saw is drawn only while show turns it on',
      () => ({
        on: observedEdges(observedFlow(TRAFFIC_RECORDS, true))
          .map((e) => [e.source, e.target, e.label])
          .toSorted((a, b) => compareText(a.join(' '), b.join(' '))),
        off: observedEdges(observedFlow(TRAFFIC_RECORDS, false)),
      }),
      {
        on: [
          [client, 'outside', 'TCP 8078'],
          [client, 'outside', 'TCP 8080'],
          [client, recommender, 'TCP 8080'],
          [client, server, 'TCP 8080'],
        ],
        off: [],
      },
    ],
  ])('%s', (_name, actual, expected) => {
    expect(actual()).toStrictEqual(expected);
  });
});

describe('mapState', () => {
  const all = ['ingress', 'kube-system', 'payments', 'shop'];
  const state = (params: Record<string, string | string[] | undefined>) => {
    const s = mapState(params, all, new Set(['kube-system', 'istio-system']));
    return { hidden: [...s.hidden], show: s.show, selected: s.selected, query: s.query };
  };

  it.each<[string, Record<string, string | string[] | undefined>, ReturnType<typeof state>]>([
    // What Kubescape saw is drawn only when show names it; the two kinds of policy are drawn by default.
    [
      'no parameters: every namespace but the default hidden ones, both kinds, no observed lines',
      {},
      { hidden: ['kube-system'], show: { networkpolicy: true, istio: true, observed: false }, selected: undefined, query: '' },
    ],
    ['the namespaces named in ns', { ns: 'shop,kube-system' }, { hidden: ['ingress', 'payments'], show: { networkpolicy: true, istio: true, observed: false }, selected: undefined, query: '' }],
    ['an empty ns, which hides every namespace', { ns: '' }, { hidden: all, show: { networkpolicy: true, istio: true, observed: false }, selected: undefined, query: '' }],
    ['show with one kind', { show: 'networkpolicy' }, { hidden: ['kube-system'], show: { networkpolicy: true, istio: false, observed: false }, selected: undefined, query: '' }],
    ['show with both kinds and what Kubescape saw', { show: 'networkpolicy,istio,observed' }, { hidden: ['kube-system'], show: { networkpolicy: true, istio: true, observed: true }, selected: undefined, query: '' }],
    [
      'the chosen workload and the search',
      { w: 'shop/Deployment/cart', q: ' cart ' },
      { hidden: ['kube-system'], show: { networkpolicy: true, istio: true, observed: false }, selected: 'shop/Deployment/cart', query: 'cart' },
    ],
    [
      'a parameter given twice, of which the first counts',
      { w: ['shop/Deployment/cart', 'x'] },
      { hidden: ['kube-system'], show: { networkpolicy: true, istio: true, observed: false }, selected: 'shop/Deployment/cart', query: '' },
    ],
  ])('reads %s', (_name, params, expected) => {
    expect(state(params)).toStrictEqual(expected);
  });
});

// A box's name, the line under it and each mark take the lines they are drawn on at the box's inner width, 21
// characters of 12 px JetBrains Mono (wrappedLines); the layout makes the box as tall as they need.
it.each<[string, FlowNode, number]>([
  ['a workload with its name and the line under it only', { id: 'shop/Deployment/cart', type: 'workload', label: 'cart', sub: '3 pods · 2 policies', tone: 'normal' }, 2],
  ['a workload with one mark', { id: 'payments/Deployment/postgres', type: 'workload', label: 'postgres', sub: '1 pod · 1 policy', tone: 'normal', marks: ['may call anything'] }, 3],
  [
    'a workload with a mark that wraps onto two lines',
    { id: 'shop/Deployment/recommender', type: 'workload', label: 'recommender', sub: '1 pod · 1 policy', tone: 'normal', marks: ['any caller on TCP 8443, TCP 8080'] },
    4,
  ],
  // The open and vulnerable mark's dot takes 12 px of its first line, and its 19 characters still fit.
  [
    'a workload with three marks that each fit',
    { id: 'shop/Deployment/recommender', type: 'workload', label: 'recommender', sub: '1 pod · 1 policy', tone: 'open', marks: ['any caller', 'may call anything', 'open and vulnerable'] },
    5,
  ],
  ['a namespace box, with its name only', { id: 'namespace:shop', type: 'namespace', label: 'namespace shop', sub: '', tone: 'normal' }, 1],
  // 32 characters: the name takes three lines, one after each hyphen.
  [
    'a workload whose name breaks after each hyphen',
    { id: 'argocd/Deployment/argocd-applicationset-controller', type: 'workload', label: 'argocd-applicationset-controller', sub: '1 pod · 1 policy', tone: 'normal', marks: ['may call anything'] },
    5,
  ],
])('counts the lines a box shows %#: %s', (_n, node, expected) => expect(boxLines(node)).toBe(expected));

// The box draws the lines the server counts: recommender with recommender-deny, open and vulnerable.
it('gives the lines of a box: its name, the line under it and each mark', () =>
  expect(
    boxText({ label: 'recommender', sub: '1 pod · 1 policy', marks: ['any caller recommender-deny does not refuse', 'may call anything', VULNERABLE_MARK] }),
  ).toStrictEqual({ name: ['recommender'], sub: ['1 pod · 1 policy'], marks: [['any caller ', 'recommender-deny does ', 'not refuse'], ['may call anything'], ['open and vulnerable']] }));

// The Traffic page lays out the same boxes with its own lines in them, so a workload's box holds the lines of whichever view shows more.
it.each<[string, ClusterResources, string, number]>([
  // The map: the name, `1 pod · 1 policy`, the DENY mark on three lines, `may call anything` and the open and vulnerable mark.
  ['the map shows more: recommender with recommender-deny', withPolicies(SHOP, RECOMMENDER_DENY), 'shop/Deployment/recommender', 7],
  // The traffic view: the name, `2 pods · not in the mesh` on two lines and the open and vulnerable mark.
  ['the traffic view shows more: gateway, outside the mesh', SHOP, 'ingress/Deployment/gateway', 4],
])("a workload box's lines on both views %#: %s", (_n, r, id, expected) => {
  const f = toFlow(clusterGraph(r), { hidden: new Set(), show: BOTH, vulnerable: new Set([id]) });
  expect(f.nodes.find((n) => n.id === id)?.lines).toBe(expected);
});
