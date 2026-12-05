import { describe, expect, it } from 'vitest';
import { compareText } from './classes';
import { CILIUM, cnp, validated, withCilium, withSettings } from './fixtures/cilium';
import { behindOf, exposureResources, namespaceOf, wayIn, waysIn, workloadPod } from './fixtures/exposure';
import { CLIENT_TO_SERVER_ON_8078, dataOf, RECORDS, SERVER_CANARY, TRAFFIC_RECORDS, trafficResources } from './fixtures/observed';
import {
  app,
  authorizationPolicy,
  deployment,
  networkPolicy,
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
import { STOREFRONT_ROUTE, STOREFRONT_WAITING, WEB, WEB_EXTERNAL } from './fixtures/way-in-lines';
import {
  addressWith,
  boxLines,
  boxText,
  CANNOT_TELL_LEGEND,
  chooseHref,
  CILIUM_LEGEND,
  EXCEPT_WAYPOINT_LEGEND,
  mapState,
  NOT_ALL_EVALUATED_LEGEND,
  NOT_ALL_EVALUATED_MARK,
  openLegendText,
  spokenMark,
  toFlow,
  VULNERABLE_MARK,
  WAY_IN_CANNOT_TELL_LEGEND,
  WAY_IN_LEGEND,
  WAY_IN_NO_ADDRESS_LEGEND,
  type Flow,
  type FlowNode,
  type FlowOptions,
} from './flow';
import { clusterGraph, defaultHidden } from './graph';
import { observedModel } from './observed';
import type { CiliumPortRule, ClusterResources, NetworkPolicySpec } from './types';

const BOTH = { networkpolicy: true, cilium: true, istio: true, observed: false, 'ways-in': false };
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
      // A workload policies restrict both ways, with nothing loose, says so on its box: its name, the line under it and
      // that mark take three lines. gateway's traffic view takes three too: `2 pods · not in the mesh` wraps onto two.
      { id: 'ingress/Deployment/gateway', type: 'workload', parent: 'namespace:ingress', label: 'gateway', sub: '2 pods · 1 policy', tone: 'restricted', marks: ['restricted both ways'], lines: 3 },
      { id: 'namespace:payments', type: 'namespace', label: 'namespace payments', sub: '', tone: 'normal' },
      { id: 'payments/Deployment/api', type: 'workload', parent: 'namespace:payments', label: 'api', sub: '2 pods · 2 policies', tone: 'restricted', marks: ['restricted both ways'], lines: 3 },
      { id: 'payments/Deployment/postgres', type: 'workload', parent: 'namespace:payments', label: 'postgres', sub: '1 pod · 1 policy', tone: 'normal', marks: ['may call anything'], lines: 3 },
      { id: 'namespace:shop', type: 'namespace', label: 'namespace shop', sub: '', tone: 'normal' },
      { id: 'shop/Deployment/cart', type: 'workload', parent: 'namespace:shop', label: 'cart', sub: '3 pods · 2 policies', tone: 'restricted', marks: ['restricted both ways'], lines: 3 },
      { id: 'shop/Deployment/frontend', type: 'workload', parent: 'namespace:shop', label: 'frontend', sub: '2 pods · 1 policy', tone: 'restricted', marks: ['restricted both ways'], lines: 3 },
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
    expect(shop({ networkpolicy: true, cilium: true, istio: false, observed: false, 'ways-in': false }).edges.map((e) => e.kind)).toStrictEqual(Array(6).fill('networkpolicy'));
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

describe('the restricted state on the map', () => {
  const ORDER = ['gateway', 'frontend', 'cart', 'api', 'postgres', 'recommender'];
  const boxOf = (f: Flow, label: string) => f.nodes.find((n) => n.label === label);

  // gateway, frontend, cart and api: policies restrict calls in and out and leave nothing loose. postgres may call
  // anything, so it keeps its amber words, and recommender is open. gateway lets in every address, but on TCP 443
  // only: the map draws that as the Internet's line, so a port limit keeps it restricted.
  it('draws a workload restricted both ways in its own tone, with the words that say so', () => {
    const f = shop();
    expect([ORDER.map((label) => boxOf(f, label)?.tone), boxOf(f, 'cart')?.marks]).toStrictEqual([['restricted', 'restricted', 'restricted', 'restricted', 'normal', 'open'], ['restricted both ways']]);
  });

  // A known critical or high vulnerability takes the green away; the box keeps the red dot and its name says both.
  it('draws a vulnerable workload restricted both ways with the red dot and the word vulnerable, spoken in full', () => {
    const f = toFlow(clusterGraph(SHOP), { hidden: defaultHidden(SHOP), show: BOTH, vulnerable: new Set(['shop/Deployment/cart']) });
    expect([boxOf(f, 'cart')?.tone, boxOf(f, 'cart')?.marks, spokenMark('vulnerable')]).toStrictEqual(['normal', ['vulnerable'], 'restricted both ways, vulnerable']);
  });

  const CART = 'shop/Deployment/cart';
  const cartBoxOf = (r: ClusterResources, o: Pick<FlowOptions, 'hidden' | 'show'> = { hidden: defaultHidden(r), show: BOTH }) => {
    const node = toFlow(clusterGraph(r), o).nodes.find((n) => n.id === CART);
    return { tone: node?.tone, marks: node?.marks };
  };
  /** The box of a workload restricted both ways. */
  const RESTRICTED = { tone: 'restricted', marks: ['restricted both ways'] } as const;
  /** The plain box: no green and no words, as a workload whose policies leave nothing named loose shows. */
  const PLAIN = { tone: 'normal', marks: undefined } as const;

  const cartAllowSpec = (): NetworkPolicySpec => {
    const p = SHOP.networkPolicies.find((x) => x.metadata.name === 'cart-allow');
    if (!p) throw new Error('SHOP has no NetworkPolicy cart-allow');
    return p.spec;
  };
  /** The shop with cart-allow's rules of one side, or both, replaced; a side not given keeps the shop's rules. */
  const cartAllowWith = (rules: Pick<NetworkPolicySpec, 'ingress' | 'egress'>): ClusterResources =>
    withPolicies(SHOP, networkPolicy('shop', 'cart-allow', { ...cartAllowSpec(), ...rules }));
  const TCP_8080 = [{ protocol: 'TCP' as const, port: 8080 }];
  const EVERY_IPV4 = { ipBlock: { cidr: '0.0.0.0/0' } };
  const EVERY_IPV6 = { ipBlock: { cidr: '::/0' } };
  const EVERY_ADDRESS = [EVERY_IPV4, EVERY_IPV6];
  /** Every pod of every namespace: an empty namespaceSelector selects every namespace, and no podSelector every pod in it. */
  const EVERY_POD = { namespaceSelector: {} };

  // A rule that lets in, or out to, every address on every port, or every pod of every namespace, restricts nothing,
  // whatever else the policies say: the workload is not restricted both ways, and its box is the plain one.
  it.each<[string, ClusterResources, ReturnType<typeof cartBoxOf>]>([
    ['calls in from and out to every address of both families, on every port', cartAllowWith({ ingress: [{ from: EVERY_ADDRESS }], egress: [{ to: EVERY_ADDRESS }] }), PLAIN],
    ['calls out to every IPv4 address on every port, calls in as the shop has them', cartAllowWith({ egress: [{ to: [EVERY_IPV4] }] }), PLAIN],
    ['calls in from every IPv6 address on every port, calls out as the shop has them', cartAllowWith({ ingress: [{ from: [EVERY_IPV6] }] }), PLAIN],
    // An empty list of ports is no port limit, as no list is.
    ['calls out to every IPv4 address with an empty list of ports', cartAllowWith({ egress: [{ to: [EVERY_IPV4], ports: [] }] }), PLAIN],
    [
      'calls in from and out to every IPv4 address but one block, on every port',
      cartAllowWith({ ingress: [{ from: [{ ipBlock: { cidr: '0.0.0.0/0', except: ['10.0.0.0/8'] } }] }], egress: [{ to: [{ ipBlock: { cidr: '0.0.0.0/0', except: ['10.0.0.0/8'] } }] }] }),
      PLAIN,
    ],
    // Every pod is allow-all on whatever ports the rule names.
    ['calls in from every pod of every namespace on TCP 8080', cartAllowWith({ ingress: [{ from: [EVERY_POD], ports: TCP_8080 }] }), PLAIN],
    ['calls out to every pod of every namespace', cartAllowWith({ egress: [{ to: [EVERY_POD] }] }), PLAIN],
    ['calls in from every pod of every namespace on TCP 8080, written with an empty podSelector too', cartAllowWith({ ingress: [{ from: [{ namespaceSelector: {}, podSelector: {} }], ports: TCP_8080 }] }), PLAIN],
    ['calls out to every pod of every namespace, written with an empty podSelector too', cartAllowWith({ egress: [{ to: [{ namespaceSelector: {}, podSelector: {} }] }] }), PLAIN],
    // These still restrict: every pod of the policy's own namespace only, and an address block narrower than every address.
    ['calls in from every pod of its own namespace, on every port', cartAllowWith({ ingress: [{ from: [{ podSelector: {} }] }] }), RESTRICTED],
    ['calls in from and out to address blocks of half the addresses, on every port', cartAllowWith({ ingress: [{ from: [{ ipBlock: { cidr: '0.0.0.0/1' } }] }], egress: [{ to: [{ ipBlock: { cidr: '::/1' } }] }] }), RESTRICTED],
  ])("cart's box when cart-allow allows %s", (_name, r, expected) => {
    expect(cartBoxOf(r)).toStrictEqual(expected);
  });

  // One policy that allows everything, written with peers that name every pod and every address, or with no peers: the
  // map gives both spellings the same tone.
  it('gives a policy that allows everything the same tone whether its rules name every peer or name none', () => {
    const everyPeer = [EVERY_POD, ...EVERY_ADDRESS];
    const spelled = cartAllowWith({ ingress: [{ from: everyPeer }], egress: [{ to: everyPeer }] });
    const peerless = cartAllowWith({ ingress: [{}], egress: [{}] });
    expect([cartBoxOf(spelled).tone, cartBoxOf(peerless).tone]).toStrictEqual(['normal', 'normal']);
  });

  const HTTP = [{ name: 'http', port: 8080, protocol: 'TCP' as const }];
  const withoutCartPods = SHOP.pods.filter((p) => p.workload.name !== 'cart');

  // A side is restricted for the workload only when it is restricted for every one of its pods.
  it.each<[string, ClusterResources]>([
    // A pod of a later rollout whose template changed the label cart-allow selects.
    ['one more pod of cart that no policy selects', { ...SHOP, pods: [...SHOP.pods, ...deployment('shop', 'cart', ['cart-7c9d8b6f5-q2w8e'], HTTP, { app: 'cart-next' })] }],
    [
      "cart's pods in two groups, one restricted only on calls in and the other only on calls out",
      withPolicies(
        { ...SHOP, pods: [...withoutCartPods, ...deployment('shop', 'cart', ['cart-6d5f7c9b8-4xkqz', 'cart-6d5f7c9b8-9wjm2'], HTTP, { half: 'a' }), ...deployment('shop', 'cart', ['cart-6d5f7c9b8-tn7hc'], HTTP, { half: 'b' })] },
        networkPolicy('shop', 'cart-allow', { podSelector: { matchLabels: { app: 'cart', half: 'a' } }, policyTypes: ['Ingress'], ingress: cartAllowSpec().ingress }),
        networkPolicy('shop', 'cart-out', { podSelector: { matchLabels: { app: 'cart', half: 'b' } }, policyTypes: ['Egress'], egress: cartAllowSpec().egress }),
      ),
    ],
  ])("draws cart's plain box with %s", (_name, r) => {
    expect(cartBoxOf(r)).toStrictEqual(PLAIN);
  });

  /** The shop as netatlas sees it when its role may not read one kind: the reader gives none of that kind. */
  const forbiddenIn = (r: ClusterResources, kind: 'namespaces' | 'networkpolicies'): ClusterResources => ({
    ...r,
    ...(kind === 'namespaces' ? { namespaces: [] } : { networkPolicies: [] }),
    readErrors: [...r.readErrors, { kind, reason: 'forbidden' }],
  });

  // What the green rests on must be read: the NetworkPolicies, and the Namespaces their namespaceSelectors match by label.
  it.each<[string, ClusterResources, readonly string[]]>([
    ['Namespaces', forbiddenIn(SHOP, 'namespaces'), ['normal', 'normal', 'normal', 'normal', 'normal', 'open']],
    // Unread NetworkPolicies restrict nothing netatlas knows of, and nothing is open while they may restrict it.
    ['NetworkPolicies', forbiddenIn(SHOP, 'networkpolicies'), ['normal', 'normal', 'normal', 'normal', 'normal', 'normal']],
  ])('draws no workload restricted both ways while netatlas may not read %s', (_kind, r, tones) => {
    const f = toFlow(clusterGraph(r), { hidden: defaultHidden(r), show: BOTH });
    expect([ORDER.map((label) => boxOf(f, label)?.tone), boxOf(f, 'cart')?.marks]).toStrictEqual([tones, undefined]);
  });

  // Unread, a namespaceSelector on any label but the name selects no namespace, so the panel would list fewer callers
  // than the policy lets in: payments carries the label, and its postgres may call out to anything.
  it('draws the plain box for cart, let in from the namespaces labelled team web, while netatlas may not read Namespaces', () => {
    const labelled = { ...SHOP, namespaces: SHOP.namespaces.map((n) => (n.name === 'payments' ? { ...n, labels: { ...n.labels, team: 'web' } } : n)) };
    const r = withPolicies(labelled, networkPolicy('shop', 'cart-allow', { ...cartAllowSpec(), ingress: [{ from: [{ namespaceSelector: { matchLabels: { team: 'web' } } }] }] }));
    expect(cartBoxOf(forbiddenIn(r, 'namespaces'))).toStrictEqual(PLAIN);
  });

  // The verdict is about the cluster, not about what the map shows of it.
  it.each<[string, Pick<FlowOptions, 'hidden' | 'show'>]>([
    ['payments, where cart calls api, hidden', { hidden: new Set([...defaultHidden(SHOP), 'payments']), show: BOTH }],
    ["the NetworkPolicies' lines switched off", { hidden: defaultHidden(SHOP), show: { ...BOTH, networkpolicy: false } }],
    ['every namespace but shop hidden and every kind of line switched off', { hidden: new Set(['ingress', 'payments', 'kube-system']), show: { networkpolicy: false, cilium: false, istio: false, observed: false, 'ways-in': false } }],
  ])('keeps cart restricted both ways with %s', (_name, o) => {
    expect(cartBoxOf(SHOP, o)).toStrictEqual(RESTRICTED);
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
    return toFlow(g, { hidden, show: { networkpolicy: true, cilium: true, istio: true, observed, 'ways-in': false } }, observedModel(r, g, dataOf(records), hidden));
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

// The Internet's box draws one line to each workload a way in from outside reaches, labelled with its first host and
// path or its first address. The ways are those the exposure journey's example objects give web.
describe("the Internet's lines to what a way in reaches", () => {
  /** What the map shows when the address names no kind: the ways in among them. */
  const AT_START = { networkpolicy: true, cilium: true, istio: true, observed: false, 'ways-in': true };
  /** A cluster whose only workload is web, in the namespace exposure, which no policy selects: the map draws no policy line. */
  const WEB_ONLY = exposureResources({ namespaces: [namespaceOf('exposure')], pods: [workloadPod('exposure', 'web')] });
  const WEB_WAYS = waysIn([STOREFRONT_ROUTE, STOREFRONT_WAITING, WEB_EXTERNAL]);
  const flowOf = (o: Partial<FlowOptions> = {}, r: ClusterResources = WEB_ONLY) => toFlow(clusterGraph(r), { hidden: new Set(), show: AT_START, waysIn: WEB_WAYS, ...o });

  // No policy line reaches the Internet and the map is not asked for its box (`outside`), so the way-in line alone
  // draws it. The Ingress has no address yet, so its line is not on the label or in the list.
  it('draws a line from the Internet to web, with its first sure address, the sure lines and those it cannot tell', () => {
    const f = flowOf();
    expect([f.nodes.slice(-1), f.edges]).toStrictEqual([
      [INTERNET],
      [
        {
          id: 'edge-0',
          source: 'outside',
          target: WEB,
          kind: 'ways-in',
          label: '203.0.113.10, public address',
          ariaLabel: 'From Internet to web, ways in from outside: 203.0.113.10, public address; cannot tell: shop.example.com, paths matching a regular expression',
          title: 'exposure / web from outside: 203.0.113.10, public address; cannot tell: shop.example.com, paths matching a regular expression',
        },
      ],
    ]);
  });

  it.each<[string, Partial<FlowOptions>]>([
    ['the ways in switched off in Lines', { show: { ...AT_START, 'ways-in': false } }],
    ["web's namespace hidden", { hidden: new Set(['exposure']) }],
  ])('draws no way-in line, and no Internet box for it, with %s', (_case, o) => {
    const f = flowOf(o);
    expect([f.edges, f.nodes.filter((n) => n.type === 'outside')]).toStrictEqual([[], []]);
  });

  // With nothing sure to label it by, the label names the first line netatlas cannot tell, and the map draws the line
  // thin and grey as it draws a policy's line it cannot tell.
  it('draws the line apart, as one netatlas cannot tell, where no line to the workload is sure', () => {
    expect(flowOf({ waysIn: waysIn([STOREFRONT_ROUTE]) }).edges).toStrictEqual([
      {
        id: 'edge-0',
        source: 'outside',
        target: WEB,
        kind: 'ways-in',
        label: 'shop.example.com, paths matching a regular expression: cannot tell',
        ariaLabel: 'From Internet to web, ways in from outside: cannot tell: shop.example.com, paths matching a regular expression',
        title: 'exposure / web from outside: cannot tell: shop.example.com, paths matching a regular expression',
        cannotTell: true,
      },
    ]);
  });

  /** web and client in exposure, where client may call web on TCP 8080 by web-allow: the map's one policy line. */
  const WITH_CLIENT = withPolicies(
    { ...WEB_ONLY, pods: [...WEB_ONLY.pods, workloadPod('exposure', 'client')] },
    networkPolicy('exposure', 'web-allow', { podSelector: app('web'), policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: app('client') }], ports: [{ protocol: 'TCP', port: 8080 }] }] }),
  );

  it('puts the way-in lines after the policy lines, so no policy line changes its id', () => {
    expect(flowOf({ waysIn: waysIn([WEB_EXTERNAL]) }, WITH_CLIENT).edges.map((e) => [e.id, e.kind])).toStrictEqual([
      ['edge-0', 'networkpolicy'],
      ['edge-1', 'ways-in'],
    ]);
  });

  // web's way is given before client's on purpose: the way-in lines follow the workloads' ids, not the ways' order.
  it("draws the way-in lines of several workloads in the order of the workloads' ids, after the policy lines", () => {
    const clientBalancer = wayIn(
      { kind: 'load-balancer', id: 'load-balancer/exposure/client', namespace: 'exposure', object: 'Service exposure / client' },
      { address: ['10.0.0.8, private address'], ports: ['TCP 8080'], from: ['any address'], behind: [behindOf('exposure/Deployment/client')] },
    );
    expect(flowOf({ waysIn: waysIn([WEB_EXTERNAL, clientBalancer]) }, WITH_CLIENT).edges.map((e) => [e.id, e.kind, e.source, e.target])).toStrictEqual([
      ['edge-0', 'networkpolicy', 'exposure/Deployment/client', WEB],
      ['edge-1', 'ways-in', 'outside', 'exposure/Deployment/client'],
      ['edge-2', 'ways-in', 'outside', WEB],
    ]);
  });

  // The boxes go by namespace, shop before shop-api, while the ids compare `-` before `/`, so shop-api's id comes
  // first: the two orders differ, and the lines follow the ids.
  it("draws the way-in lines in the order of the workloads' ids where that differs from the order of the boxes", () => {
    const r = exposureResources({ namespaces: [namespaceOf('shop'), namespaceOf('shop-api')], pods: [workloadPod('shop', 'web'), workloadPod('shop-api', 'api')] });
    const balancer = (namespace: string, name: string) =>
      wayIn(
        { kind: 'load-balancer', id: `load-balancer/${namespace}/${name}`, namespace, object: `Service ${namespace} / ${name}` },
        { address: ['10.0.0.8, private address'], ports: ['TCP 8080'], from: ['any address'], behind: [behindOf(`${namespace}/Deployment/${name}`)] },
      );
    const f = flowOf({ waysIn: waysIn([balancer('shop', 'web'), balancer('shop-api', 'api')]) }, r);
    expect([f.nodes.filter((n) => n.type === 'workload').map((n) => n.id), f.edges.map((e) => [e.id, e.target])]).toStrictEqual([
      ['shop/Deployment/web', 'shop-api/Deployment/api'],
      [
        ['edge-0', 'shop-api/Deployment/api'],
        ['edge-1', 'shop/Deployment/web'],
      ],
    ]);
  });

  // server is reached from outside by a load balancer. The map has five lines without it, the last ones those Kubescape
  // saw, and they keep the ids they have without it.
  it('puts the way-in lines after the lines Kubescape saw, so none of those changes its id', () => {
    const r = trafficResources(), g = clusterGraph(r), hidden = defaultHidden(r);
    const model = observedModel(r, g, dataOf(TRAFFIC_RECORDS), hidden);
    const server = wayIn(
      { kind: 'load-balancer', id: 'load-balancer/traffic/server', namespace: 'traffic', object: 'Service traffic / server' },
      { address: ['10.0.0.7, private address'], behind: [behindOf('traffic/Deployment/server')] },
    );
    const flow = (ways?: ReturnType<typeof waysIn>) => toFlow(g, { hidden, show: { ...AT_START, observed: true }, ...(ways ? { waysIn: ways } : {}) }, model).edges;
    const without = flow(), withWay = flow(waysIn([server]));
    expect([withWay.slice(0, -1), withWay.slice(-1).map((e) => [e.id, e.kind, e.target])]).toStrictEqual([without, [['edge-5', 'ways-in', 'traffic/Deployment/server']]]);
  });

  it("gives the legend's words for the solid line, the grey line and a way whose address is not there yet", () => {
    expect([WAY_IN_LEGEND, WAY_IN_CANNOT_TELL_LEGEND, WAY_IN_NO_ADDRESS_LEGEND]).toStrictEqual([
      'a way in from outside the cluster leads to it, labelled with where it is first reached (its host and path, or its address) and how many more. Whether the Internet reaches that address depends on the network around the cluster, which netatlas does not see',
      'a way in from outside may lead to it, and netatlas cannot tell; its Ways in tab says why. The line is thin and grey',
      'A way in whose address is not there yet draws no line; the panel of the workload behind it lists it.',
    ]);
  });
});

describe('mapState', () => {
  const all = ['ingress', 'kube-system', 'payments', 'shop'];
  /**
   * The lines drawn when the address names none: every kind of policy, Cilium's included, and the ways in from outside,
   * and not what Kubescape saw.
   */
  const AT_START = { networkpolicy: true, cilium: true, istio: true, observed: false, 'ways-in': true };
  const state = (params: Record<string, string | string[] | undefined>) => {
    const s = mapState(params, all, new Set(['kube-system', 'istio-system']));
    return { hidden: [...s.hidden], show: s.show, selected: s.selected, query: s.query };
  };

  it.each<[string, Record<string, string | string[] | undefined>, ReturnType<typeof state>]>([
    // What Kubescape saw is drawn only when show names it; every kind of policy, Cilium's too, and the ways in are drawn by default.
    [
      'no parameters: every namespace but the default hidden ones, every kind of policy, the ways in, no observed lines',
      {},
      { hidden: ['kube-system'], show: AT_START, selected: undefined, query: '' },
    ],
    ['the namespaces named in ns', { ns: 'shop,kube-system' }, { hidden: ['ingress', 'payments'], show: AT_START, selected: undefined, query: '' }],
    ['an empty ns, which hides every namespace', { ns: '' }, { hidden: all, show: AT_START, selected: undefined, query: '' }],
    ['show with one kind', { show: 'networkpolicy' }, { hidden: ['kube-system'], show: { networkpolicy: true, cilium: false, istio: false, observed: false, 'ways-in': false }, selected: undefined, query: '' }],
    [
      'show with the ways in alone',
      { show: 'ways-in' },
      { hidden: ['kube-system'], show: { networkpolicy: false, cilium: false, istio: false, observed: false, 'ways-in': true }, selected: undefined, query: '' },
    ],
    // An address saved before Cilium's lines existed names no cilium, so on a cluster that runs Cilium its lines stay off;
    // one saved before the ways in were drawn names no ways-in, so those stay off too.
    [
      'show with both kinds and what Kubescape saw',
      { show: 'networkpolicy,istio,observed' },
      { hidden: ['kube-system'], show: { networkpolicy: true, cilium: false, istio: true, observed: true, 'ways-in': false }, selected: undefined, query: '' },
    ],
    [
      'the chosen workload and the search',
      { w: 'shop/Deployment/cart', q: ' cart ' },
      { hidden: ['kube-system'], show: AT_START, selected: 'shop/Deployment/cart', query: 'cart' },
    ],
    [
      'a parameter given twice, of which the first counts',
      { w: ['shop/Deployment/cart', 'x'] },
      { hidden: ['kube-system'], show: AT_START, selected: 'shop/Deployment/cart', query: '' },
    ],
  ])('reads %s', (_name, params, expected) => {
    expect(state(params)).toStrictEqual(expected);
  });
});

// A box on either map chooses its workload through the address: every other parameter is kept in its order, so the
// namespaces shown and the time stay, and `w` comes last, or goes when the choice is cleared.
it.each<[string, string, Record<string, string | string[] | undefined>, string | undefined, string]>([
  ['chooses a workload on the Traffic map, keeping the namespaces and the time', '/traffic/atlas-b', { ns: 'shop', time: '1h', w: 'x' }, 'traffic/Deployment/client', '/traffic/atlas-b?ns=shop&time=1h&w=traffic%2FDeployment%2Fclient'],
  ['clears the choice and keeps the rest', '/traffic/atlas-b', { ns: 'shop', time: '1h', w: 'x' }, undefined, '/traffic/atlas-b?ns=shop&time=1h'],
  ['clears the only parameter, leaving the bare page', '/traffic/atlas-b', { w: 'x' }, undefined, '/traffic/atlas-b'],
  ['chooses a workload on the Policy map', '/map/atlas-b', { ns: 'shop', w: 'a' }, 'b', '/map/atlas-b?ns=shop&w=b'],
  ['puts the choice last when the address named one first', '/map/atlas-b', { w: 'a', ns: 'shop' }, 'b', '/map/atlas-b?ns=shop&w=b'],
  ['keeps the first of a parameter given twice, and drops one with no value', '/traffic/atlas-b', { ns: ['shop', 'payments'], q: undefined }, 'b', '/traffic/atlas-b?ns=shop&w=b'],
])('chooseHref %#: %s', (_name, path, query, id, expected) => {
  expect(chooseHref(path, query, id)).toBe(expected);
});

// A page reads any time but the six, and `5m`, as the last 5 minutes, which an address shows with no time; so every
// link the page writes drops such a time, as the Time dropdown does, and keeps one of the other five.
it.each<[string, Record<string, string | string[] | undefined>, string, string | undefined, string]>([
  ['a box that chooses, from an address with a time netatlas does not offer', { ns: 'shop', time: '2h' }, 'w', 'b', '/traffic/atlas-b?ns=shop&w=b'],
  ['a box that chooses, from an address that names the last 5 minutes', { time: '5m', ns: 'shop' }, 'w', 'b', '/traffic/atlas-b?ns=shop&w=b'],
  ['a box that chooses, from an address whose first time is not offered', { time: ['2h', '1h'] }, 'w', 'b', '/traffic/atlas-b?w=b'],
  ['a box that clears the choice, leaving only the last 5 minutes', { time: '5m', w: 'b' }, 'w', undefined, '/traffic/atlas-b'],
  ['a box that chooses, from an address with the last 6 hours', { time: '6h' }, 'w', 'b', '/traffic/atlas-b?time=6h&w=b'],
  ['Compare off, from an address with a time netatlas does not offer', { time: '2h', ns: 'shop' }, 'compare', '0', '/traffic/atlas-b?ns=shop&compare=0'],
  ['Compare off, from an address with the last 7 days', { time: '7d', ns: 'shop' }, 'compare', '0', '/traffic/atlas-b?time=7d&ns=shop&compare=0'],
])('addressWith %#: %s', (_name, query, key, value, expected) => {
  expect(addressWith('/traffic/atlas-b', query, key, value)).toBe(expected);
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
  // The traffic view: the name, `2 pods · not in the mesh` on two lines and the `vulnerable` mark, which a workload the
  // policies restrict both ways gets for a critical or high vulnerability.
  ['the traffic view shows more: gateway, outside the mesh', SHOP, 'ingress/Deployment/gateway', 4],
])("a workload box's lines on both views %#: %s", (_n, r, id, expected) => {
  const f = toFlow(clusterGraph(r), { hidden: new Set(), show: BOTH, vulnerable: new Set([id]) });
  expect(f.nodes.find((n) => n.id === id)?.lines).toBe(expected);
});

// Cilium's policies on the map of a cluster that runs Cilium: shop's workloads and NetworkPolicies, with shop/client and
// the namespace legacy, which no policy selects. client shares its name with legacy's client, so the spoken labels read it
// with its namespace; recommender and frontend have names of their own.
describe("Cilium's lines and marks on the map", () => {
  const client = 'shop/Deployment/client';
  const recommender = 'shop/Deployment/recommender';
  const frontend = 'shop/Deployment/frontend';
  const cart = 'shop/Deployment/cart';
  const tcpPort = (port: number) => ({ ports: [{ port: String(port), protocol: 'TCP' }] });
  const flowOf = (r: ClusterResources, show: FlowOptions['show'] = BOTH, vulnerable?: ReadonlySet<string>) =>
    toFlow(clusterGraph(r), { hidden: defaultHidden(r), show, ...(vulnerable ? { vulnerable } : {}) });
  /** The policy edges between two workloads as the map draws them: kind, label and spoken label. */
  const edgesOf = (f: Flow, source: string, target: string) => f.edges.filter((e) => e.source === source && e.target === target).map(({ kind, label, ariaLabel }) => ({ kind, label, ariaLabel }));
  const boxOf = (f: Flow, id: string) => f.nodes.find((n) => n.id === id);

  const recommenderIn = withCilium(CILIUM, cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ fromEndpoints: [app('client')], toPorts: [tcpPort(8080)] }] } }));
  const cartIn = withCilium(CILIUM, cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('frontend')], toPorts: [tcpPort(8080)] }] } }));
  /** client's calls out decided by a rule with a field netatlas does not know. */
  const clientOutUnknown = withCilium(CILIUM, cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toFoo: [] }] } }));
  const HTTP_ON_8080: CiliumPortRule = { ports: [{ port: '8080', protocol: 'TCP' }], rules: { http: [{ method: 'GET', path: '/' }] } };
  const frontendInByHttp = withCilium(CILIUM, validated(cnp('shop', 'frontend-in', { spec: { endpointSelector: app('frontend'), ingress: [{ fromEndpoints: [app('client')], toPorts: [HTTP_ON_8080] }] } })));
  /** A deny of cart's calls in, alone on recommender's calls in, with default deny turned off for them. */
  const recommenderRefuse = withCilium(
    CILIUM,
    cnp('shop', 'recommender-refuse', { spec: { endpointSelector: app('recommender'), enableDefaultDeny: { ingress: false }, ingressDeny: [{ fromEndpoints: [app('cart')] }] } }),
  );

  it('draws a call a Cilium policy lets in as a Cilium line, and says so in its spoken label', () => {
    expect(edgesOf(flowOf(recommenderIn), client, recommender)).toStrictEqual([
      { kind: 'cilium', label: 'TCP 8080', ariaLabel: 'From shop / client to recommender, TCP 8080, allowed by a Cilium policy' },
    ]);
  });

  it('says a Cilium line with HTTP rules depends on the request, and a line netatlas cannot tell says so on the line and why in its spoken label', () => {
    expect([edgesOf(flowOf(frontendInByHttp), client, frontend), edgesOf(flowOf(clientOutUnknown), client, recommender)]).toStrictEqual([
      [{ kind: 'cilium', label: 'TCP 8080', ariaLabel: 'From shop / client to frontend, TCP 8080, allowed by a Cilium policy, depends on the request' }],
      [
        {
          kind: 'cilium',
          label: 'every port · cannot tell',
          ariaLabel: 'From shop / client to recommender, every port, netatlas cannot tell whether a Cilium policy allows it: it uses toFoo, which netatlas does not know',
        },
      ],
    ]);
  });

  // Two lines netatlas cannot tell between one pair on the same ports differ only by kind, so the spoken label names it.
  // With Cilium's settings unread, the cluster may run a mode that enforces nothing, so no port of the NetworkPolicy line
  // from frontend to cart is certain and every port may pass.
  it("names the kind in the spoken label of a NetworkPolicy line netatlas cannot tell because it cannot read Cilium's settings", () => {
    expect(edgesOf(flowOf(withSettings(CILIUM, { state: 'forbidden' })), frontend, cart).filter((e) => e.kind === 'networkpolicy')).toStrictEqual([
      { kind: 'networkpolicy', label: 'every port · cannot tell', ariaLabel: "From frontend to shop / cart, every port, netatlas cannot tell whether a NetworkPolicy allows it: netatlas cannot read Cilium's settings" },
    ]);
  });

  // The mark lets the map draw the unsure line apart without reading its label's words.
  it('marks a line netatlas cannot tell as such, and gives a sure line no such mark', () => {
    const marked = (f: Flow, source: string, target: string) =>
      f.edges
        .filter((e) => e.source === source && e.target === target)
        .map((e) => ({ kind: e.kind, label: e.label, ...(Object.hasOwn(e, 'cannotTell') ? { cannotTell: e.cannotTell } : {}) }));
    expect([marked(flowOf(clientOutUnknown), client, recommender), marked(flowOf(recommenderIn), client, recommender)]).toStrictEqual([
      [{ kind: 'cilium', label: 'every port · cannot tell', cannotTell: true }],
      [{ kind: 'cilium', label: 'TCP 8080' }],
    ]);
  });

  it("draws no Cilium line while Cilium's lines are off, and keeps the NetworkPolicy line of the same call", () => {
    const kinds = (show: FlowOptions['show']) => edgesOf(flowOf(cartIn, show), frontend, cart).map((e) => [e.kind, e.label]);
    expect([kinds({ networkpolicy: true, cilium: false, istio: false, observed: false, 'ways-in': false }), kinds({ networkpolicy: true, cilium: true, istio: false, observed: false, 'ways-in': false })]).toStrictEqual([
      [['networkpolicy', 'TCP 8080']],
      [
        ['cilium', 'TCP 8080'],
        ['networkpolicy', 'TCP 8080'],
      ],
    ]);
  });

  // The mark of what netatlas cannot tell comes before the mark of a known vulnerability, which is always last.
  it('marks a workload with a call netatlas cannot tell as not all evaluated, before the open and vulnerable mark', () => {
    const marksEnd = (vulnerable?: ReadonlySet<string>) => {
      const marks = boxOf(flowOf(clientOutUnknown, BOTH, vulnerable), client)?.marks ?? [];
      return marks.slice(vulnerable ? -2 : -1);
    };
    expect([marksEnd(), marksEnd(new Set([client]))]).toStrictEqual([['not all evaluated'], ['not all evaluated', 'open and vulnerable']]);
  });

  it("counts a Cilium policy among a workload's policies on its box", () => {
    expect([boxOf(flowOf(cartIn), cart)?.sub, boxOf(flowOf(SHOP), cart)?.sub]).toStrictEqual(['3 pods · 3 policies', '3 pods · 2 policies']);
  });

  // No rule restricts its calls in, so it is open, and the deny still refuses cart: the mark names it, as a DENY policy's.
  it('marks an open workload with the Cilium deny that still refuses some of its callers', () => {
    expect(boxOf(flowOf(recommenderRefuse), recommender)?.marks).toStrictEqual(['any caller recommender-refuse does not refuse', 'may call anything']);
  });

  it("gives the legend's open line its Cilium words only where the cluster serves Cilium's kinds", () => {
    expect([openLegendText(false), openLegendText(true)]).toStrictEqual([
      'open: no NetworkPolicy or ALLOW AuthorizationPolicy restricts who may call it',
      'open: no NetworkPolicy, Cilium policy or ALLOW AuthorizationPolicy restricts who may call it',
    ]);
  });

  it("gives the legend's words for Cilium's line, the line netatlas cannot tell and the not all evaluated mark", () => {
    expect([CILIUM_LEGEND, CANNOT_TELL_LEGEND, NOT_ALL_EVALUATED_MARK, NOT_ALL_EVALUATED_LEGEND]).toStrictEqual([
      'a Cilium policy allows it',
      "netatlas cannot tell whether it is allowed: a rule it does not evaluate decides it. The line keeps its kind's pattern, thin and grey",
      'not all evaluated',
      'not all evaluated: a rule netatlas does not evaluate decides some of its calls, and its panel says which',
    ]);
  });
});
