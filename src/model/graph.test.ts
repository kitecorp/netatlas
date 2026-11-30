import { describe, expect, it } from 'vitest';
import { withStatus } from './fixtures/findings';
import { dataOf, RECORDS, TRAFFIC_RECORDS, trafficResources } from './fixtures/observed';
import { authorizationPolicy, MESH_DENY_ADMIN, networkPolicy, RECOMMENDER_ANY_CALLER, RECOMMENDER_DENY, RECOMMENDER_DENY_ALL, SHOP, WITH_ISTIOD, withPolicies } from './fixtures/shop';
import { clusterGraph, defaultHidden, workloadDetail } from './graph';
import { observedModel } from './observed';
import type { ClusterResources, Mesh, PolicyRef } from './types';

const gateway = 'ingress/Deployment/gateway';
const frontend = 'shop/Deployment/frontend';
const cart = 'shop/Deployment/cart';
const recommender = 'shop/Deployment/recommender';
const api = 'payments/Deployment/api';
const postgres = 'payments/Deployment/postgres';

const np = (namespace: string, name: string): PolicyRef => ({ kind: 'NetworkPolicy', namespace, name });
const ap = (namespace: string, name: string): PolicyRef => ({ kind: 'AuthorizationPolicy', namespace, name });

const app = (name: string) => ({ matchLabels: { app: name } });

const peerless = networkPolicy('shop', 'recommender-in', { podSelector: app('recommender'), policyTypes: ['Ingress'], ingress: [{ ports: [{ protocol: 'TCP', port: 8080 }] }] });
const outsideMesh: ClusterResources = { ...SHOP, pods: SHOP.pods.map((p) => (p.workload.name === 'recommender' ? { ...p, mesh: 'none' } : p)) };
const recommenderCallers = authorizationPolicy('shop', 'recommender-callers', { selector: app('recommender'), rules: [{}] });
const recommenderFrontend = authorizationPolicy('shop', 'recommender-frontend', { selector: app('recommender'), rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'] } }] }] });
const recommenderEvery = authorizationPolicy('shop', 'recommender-every', { selector: app('recommender'), rules: [{}] });
const recommenderSecondRule = authorizationPolicy('shop', 'recommender-second-rule', { selector: app('recommender'), rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'] } }] }, {}] });
const anyTcp = networkPolicy('shop', 'recommender-tcp', { podSelector: app('recommender'), policyTypes: ['Ingress'], ingress: [{ ports: [{ protocol: 'TCP' }] }] });
const anyUdpSctp = networkPolicy('shop', 'recommender-udp-sctp', { podSelector: app('recommender'), policyTypes: ['Ingress'], ingress: [{ ports: [{ protocol: 'UDP' }, { protocol: 'SCTP' }] }] });
const cartWaypoint = authorizationPolicy('shop', 'cart-waypoint', { targetRefs: [{ kind: 'Gateway', group: 'gateway.networking.k8s.io', name: 'waypoint' }], rules: [{}] });
const shopGateway = authorizationPolicy('shop', 'shop-gateway', { targetRef: { kind: 'Gateway', group: 'gateway.networking.k8s.io', name: 'shop-ingress' }, rules: [{ from: [{ source: { namespaces: ['ingress'] } }] }] });
/** In SHOP's root namespace, aimed at every waypoint of the class `istio-waypoint`, whichever namespace it serves. */
const meshWaypoints = authorizationPolicy('istio-system', 'mesh-waypoints', { targetRefs: [{ kind: 'GatewayClass', group: 'gateway.networking.k8s.io', name: 'istio-waypoint' }], rules: [{}] });

it('gives the allowed edges of the shop cluster, sorted by from, to, kind and label', () => {
  const edges = clusterGraph(SHOP).edges.filter((e) => !e.from.startsWith('kube-system/') && !e.to.startsWith('kube-system/'));
  expect(edges.map((e) => [e.from, e.to, e.kind, e.label])).toStrictEqual([
    [gateway, frontend, 'networkpolicy', 'TCP 8080'],
    ['outside', gateway, 'networkpolicy', 'TCP 443'],
    [api, postgres, 'networkpolicy', 'TCP 5432'],
    [cart, api, 'istio', 'POST /pay'],
    [cart, api, 'networkpolicy', 'TCP 8443'],
    [frontend, cart, 'istio', 'GET /cart'],
    [frontend, cart, 'networkpolicy', 'TCP 8080'],
    [recommender, postgres, 'networkpolicy', 'TCP 5432'],
  ]);
});

it('keeps the address block, the policies and the plain-text mark an edge carries', () => {
  const anyGet = authorizationPolicy('shop', 'cart-get', { selector: app('cart'), action: 'ALLOW', rules: [{ to: [{ operation: { methods: ['GET'] } }] }] });
  const edges = clusterGraph(withPolicies(SHOP, anyGet)).edges;
  expect([edges.find((e) => e.from === 'outside'), edges.find((e) => e.from === gateway && e.to === cart)]).toStrictEqual([
    { from: 'outside', to: gateway, kind: 'networkpolicy', label: 'TCP 443', peer: '0.0.0.0/0', via: [np('ingress', 'gateway-allow')] },
    { from: gateway, to: cart, kind: 'istio', label: 'GET', via: [ap('shop', 'cart-get')], plainText: 'accepted unless mutual TLS is STRICT' },
  ]);
});

it('groups the workloads by namespace, and marks what no policy restricts', () => {
  const g = clusterGraph(SHOP);
  expect(g.namespaces.map((n) => [n.name, n.workloads.map((w) => w.name)])).toStrictEqual([
    ['ingress', ['gateway']],
    ['kube-system', ['coredns']],
    ['payments', ['api', 'postgres']],
    ['shop', ['cart', 'frontend', 'recommender']],
  ]);
  const node = (id: string) => g.namespaces.flatMap((n) => n.workloads).find((w) => w.id === id);
  expect([node(cart), node(recommender), node(postgres)]).toStrictEqual([
    {
      id: cart,
      namespace: 'shop',
      kind: 'Deployment',
      name: 'cart',
      pods: 3,
      policies: [np('shop', 'cart-allow'), ap('shop', 'cart-callers')],
      restrictedBy: { ingress: [np('shop', 'cart-allow')], egress: [np('shop', 'cart-allow')] },
      ingressOpen: false,
      egressOpen: false,
      noPolicy: false,
      open: false,
      openRefusers: [],
      openedBy: { networkPolicies: [], allow: [] },
      anyCaller: [],
      istioNotEnforced: false,
      istioEnforced: [ap('shop', 'cart-callers')],
      anyPeer: [],
      meshEgress: [],
      mesh: 'sidecar',
    },
    {
      id: recommender,
      namespace: 'shop',
      kind: 'Deployment',
      name: 'recommender',
      pods: 1,
      policies: [],
      restrictedBy: { ingress: [], egress: [] },
      ingressOpen: true,
      egressOpen: true,
      noPolicy: true,
      open: true,
      openRefusers: [],
      openedBy: { networkPolicies: [], allow: [] },
      anyCaller: [],
      istioNotEnforced: false,
      istioEnforced: [],
      anyPeer: [],
      meshEgress: [],
      mesh: 'sidecar',
    },
    {
      id: postgres,
      namespace: 'payments',
      kind: 'Deployment',
      name: 'postgres',
      pods: 1,
      policies: [np('payments', 'postgres-allow')],
      restrictedBy: { ingress: [np('payments', 'postgres-allow')], egress: [] },
      ingressOpen: false,
      egressOpen: true,
      noPolicy: false,
      open: false,
      openRefusers: [],
      openedBy: { networkPolicies: [], allow: [] },
      anyCaller: [],
      istioNotEnforced: false,
      istioEnforced: [],
      anyPeer: [],
      meshEgress: [],
      mesh: 'sidecar',
    },
  ]);
});

// The gateway and coredns run no proxy in SHOP: only the shop's and the payments' pods are injected.
it.each<[string, Mesh]>([
  [frontend, 'sidecar'],
  [gateway, 'none'],
  ['kube-system/Deployment/coredns', 'none'],
])('gives %s the mesh %s', (id, expected) => {
  expect(clusterGraph(SHOP).namespaces.flatMap((n) => n.workloads).find((w) => w.id === id)?.mesh).toBe(expected);
});

describe('marks on a workload', () => {
  const recommenderNode = (r: ClusterResources) => {
    const w = clusterGraph(r).namespaces.flatMap((n) => n.workloads).find((x) => x.id === recommender);
    return w && { ingressOpen: w.ingressOpen, egressOpen: w.egressOpen, noPolicy: w.noPolicy, istioNotEnforced: w.istioNotEnforced, anyPeer: w.anyPeer };
  };
  it.each<[string, ClusterResources, ReturnType<typeof recommenderNode>]>([
    ['a rule with no peers is a mark, not an edge', withPolicies(SHOP, peerless), { ingressOpen: false, egressOpen: true, noPolicy: false, istioNotEnforced: false, anyPeer: [{ side: 'ingress', ports: 'TCP 8080' }] }],
    ['an Istio policy on a workload outside the mesh is not enforced, so it still has no policy', withPolicies(outsideMesh, recommenderCallers), { ingressOpen: true, egressOpen: true, noPolicy: true, istioNotEnforced: true, anyPeer: [] }],
    [
      'NetworkPolicies netatlas may not read leave no side open and no workload without a policy',
      { ...SHOP, networkPolicies: [], readErrors: [{ kind: 'networkpolicies', reason: 'forbidden' }] },
      { ingressOpen: false, egressOpen: false, noPolicy: false, istioNotEnforced: false, anyPeer: [] },
    ],
    [
      'AuthorizationPolicies netatlas may not read leave no workload without a policy',
      { ...SHOP, authorizationPolicies: [], readErrors: [{ kind: 'authorizationpolicies', reason: 'forbidden' }] },
      { ingressOpen: true, egressOpen: true, noPolicy: false, istioNotEnforced: false, anyPeer: [] },
    ],
    // A DENY policy allows nothing, yet it selects the workload, so the workload is not one no policy selects.
    ['a DENY policy alone still selects it, so it has a policy', withPolicies(SHOP, RECOMMENDER_DENY), { ingressOpen: true, egressOpen: true, noPolicy: false, istioNotEnforced: false, anyPeer: [] }],
  ])('mark %#: %s', (_name, r, expected) => {
    expect(recommenderNode(r)).toStrictEqual(expected);
  });
});

// Open means nothing restricts who may call the workload: no NetworkPolicy selects it for ingress or the ones that do let any caller in on every port, and no ALLOW AuthorizationPolicy selects it or one that does has a rule that matches every request. Istio then lets in every request that no CUSTOM or DENY policy refuses (istio/api security/v1beta1/authorization_policy.proto:31 at 97748e4), and those policies are named as the ones that still refuse.
describe('open', () => {
  const openOf = (r: ClusterResources, id: string) => {
    const w = clusterGraph(r).namespaces.flatMap((n) => n.workloads).find((x) => x.id === id);
    return w && { open: w.open, refusers: w.openRefusers.map((p) => p.name) };
  };
  const recommenderCustom = authorizationPolicy('shop', 'recommender-ext', { selector: app('recommender'), action: 'CUSTOM', provider: { name: 'ext' }, rules: [{}] });
  const ambient: ClusterResources = { ...SHOP, pods: SHOP.pods.map((p) => (p.workload.name === 'recommender' ? { ...p, mesh: 'ambient' } : p)) };
  // Mid-rollout to a pod template with injection off: a second recommender pod runs with no proxy, so recommender has two pod classes.
  const partlyInMesh: ClusterResources = {
    ...SHOP,
    pods: SHOP.pods.flatMap((p) => (p.workload.name === 'recommender' ? [p, { ...p, name: 'recommender-6c9d8b7f5-w3x8n', mesh: 'none' as const, containers: ['app'] }] : [p])),
  };
  it.each<[string, ClusterResources, string, ReturnType<typeof openOf>]>([
    ['no policy selects it', SHOP, recommender, { open: true, refusers: [] }],
    ['only a DENY policy selects it', withPolicies(SHOP, RECOMMENDER_DENY), recommender, { open: true, refusers: ['recommender-deny'] }],
    // A DENY rule that names nothing refuses every request, and Istio checks DENY before ALLOW, so no ALLOW rule reopens it.
    ['an empty DENY rule alone', withPolicies(SHOP, RECOMMENDER_DENY_ALL), recommender, { open: false, refusers: [] }],
    ['an empty DENY rule beside an ALLOW policy with an empty rule', withPolicies(SHOP, RECOMMENDER_DENY_ALL, recommenderCallers), recommender, { open: false, refusers: [] }],
    // No proxy enforces a policy on a workload outside the mesh, so the DENY policy closes nothing.
    ['an empty DENY rule outside the mesh is not enforced', withPolicies(outsideMesh, RECOMMENDER_DENY_ALL), recommender, { open: true, refusers: [] }],
    // The pod with no proxy lets every caller in, while the one in the mesh still refuses every request, so the policy is named.
    ['an empty DENY rule enforced on only some of its pods leaves it open', withPolicies(partlyInMesh, RECOMMENDER_DENY_ALL), recommender, { open: true, refusers: ['recommender-deny-all'] }],
    // ztunnel keeps a DENY rule's L4 attributes and drops its L7 ones; an empty rule has neither, so it still matches every request.
    ['ambient: an empty DENY rule closes it', withPolicies(ambient, RECOMMENDER_DENY_ALL), recommender, { open: false, refusers: [] }],
    // recommenderCallers' empty rule opens the Istio layer, so the closed row needs a policy that names its callers.
    ['an ALLOW policy that names its callers selects it', withPolicies(SHOP, recommenderFrontend), recommender, { open: false, refusers: [] }],
    // Its NetworkPolicy lets callers in on TCP 8080 alone.
    ['a NetworkPolicy lets any caller in on TCP 8080 only', withPolicies(SHOP, peerless), recommender, { open: false, refusers: [] }],
    // The DENY policy still selects it, but a workload that is not open names no policy as the one that still refuses.
    ['a NetworkPolicy lets any caller in on TCP 8080 only, and a DENY policy selects it', withPolicies(SHOP, RECOMMENDER_DENY, peerless), recommender, { open: false, refusers: [] }],
    ['an ALLOW policy outside the mesh is not enforced', withPolicies(outsideMesh, recommenderCallers), recommender, { open: true, refusers: [] }],
    ['a DENY policy for the whole mesh: recommender is open', withPolicies(SHOP, MESH_DENY_ADMIN), recommender, { open: true, refusers: ['mesh-deny-admin'] }],
    ['a DENY policy for the whole mesh: cart keeps its ALLOW policy', withPolicies(SHOP, MESH_DENY_ADMIN), cart, { open: false, refusers: [] }],
    // ztunnel does not apply CUSTOM ("ztunnel does not support the CUSTOM action", convertAuthorizationPolicy), so the policy refuses nothing.
    ['ambient: ztunnel applies no CUSTOM policy', withPolicies(ambient, recommenderCustom), recommender, { open: true, refusers: [] }],
    ['ambient: an ALLOW policy that names its callers selects it', withPolicies(ambient, recommenderFrontend), recommender, { open: false, refusers: [] }],
    ['a NetworkPolicy lets any caller in on every port', withPolicies(SHOP, RECOMMENDER_ANY_CALLER), recommender, { open: true, refusers: [] }],
    ['two NetworkPolicies together let any caller in on every port', withPolicies(SHOP, anyTcp, anyUdpSctp), recommender, { open: true, refusers: [] }],
    ['a NetworkPolicy lets any caller in on every TCP port only', withPolicies(SHOP, anyTcp), recommender, { open: false, refusers: [] }],
    ['an ALLOW policy with a rule that matches every request', withPolicies(SHOP, recommenderCallers), recommender, { open: true, refusers: [] }],
    // One empty rule among the policy's rules is enough: the rules of one policy add up as the policies do.
    ['an ALLOW policy whose second rule matches every request', withPolicies(SHOP, recommenderSecondRule), recommender, { open: true, refusers: [] }],
    ['ALLOW policies add up: one matches every request, one names its callers', withPolicies(SHOP, recommenderCallers, recommenderFrontend), recommender, { open: true, refusers: [] }],
    ['a DENY policy on a workload an ALLOW policy opens is named', withPolicies(SHOP, recommenderCallers, RECOMMENDER_DENY), recommender, { open: true, refusers: ['recommender-deny'] }],
    ['every caller on the network, but an ALLOW policy names its callers', withPolicies(SHOP, RECOMMENDER_ANY_CALLER, recommenderFrontend), recommender, { open: false, refusers: [] }],
    ['ambient: an ALLOW policy with a rule that matches every request', withPolicies(ambient, recommenderCallers), recommender, { open: true, refusers: [] }],
    // netatlas does not evaluate a policy attached by targetRef, so one that names its callers closes nothing.
    ['a policy attached by targetRef that names its callers', withPolicies(SHOP, shopGateway), recommender, { open: true, refusers: [] }],
    // A kind netatlas may not read could hold what restricts the workload, so it is never open.
    ['NetworkPolicies may not be read', { ...SHOP, networkPolicies: [], readErrors: [{ kind: 'networkpolicies', reason: 'forbidden' }] }, recommender, { open: false, refusers: [] }],
    ['AuthorizationPolicies may not be read', { ...SHOP, authorizationPolicies: [], readErrors: [{ kind: 'authorizationpolicies', reason: 'forbidden' }] }, recommender, { open: false, refusers: [] }],
  ])('open %#: %s', (_name, r, id, expected) => expect(openOf(r, id)).toStrictEqual(expected));

  it.each<[string, ClusterResources, string | null]>([
    ['no policy', SHOP, 'Open: no NetworkPolicy restricts who may call it, and no ALLOW AuthorizationPolicy selects it.'],
    [
      'a DENY policy',
      withPolicies(SHOP, RECOMMENDER_DENY),
      'Open: no NetworkPolicy restricts who may call it, and no ALLOW AuthorizationPolicy selects it, so Istio lets in every request that recommender-deny does not refuse.',
    ],
    ['an ALLOW policy that names its callers', withPolicies(SHOP, recommenderFrontend), null],
    ['an empty DENY rule closes it', withPolicies(SHOP, RECOMMENDER_DENY_ALL), null],
    ['a NetworkPolicy that lets any caller in', withPolicies(SHOP, RECOMMENDER_ANY_CALLER), 'Open: its NetworkPolicy recommender-any lets any caller in on every port, and no ALLOW AuthorizationPolicy selects it.'],
    ['two NetworkPolicies that together let any caller in', withPolicies(SHOP, anyTcp, anyUdpSctp), 'Open: its NetworkPolicies recommender-tcp and recommender-udp-sctp let any caller in on every port, and no ALLOW AuthorizationPolicy selects it.'],
    // recommender-in lets any caller in on TCP 8080 only, so changing it would close nothing: it is not named.
    [
      'one NetworkPolicy lets any caller in on every port alone, another on one port',
      withPolicies(SHOP, RECOMMENDER_ANY_CALLER, peerless),
      'Open: its NetworkPolicy recommender-any lets any caller in on every port, and no ALLOW AuthorizationPolicy selects it.',
    ],
    // Each one alone lets any caller in, so both are named: closing the workload means changing both.
    [
      'two NetworkPolicies that each let any caller in on every port',
      withPolicies(SHOP, RECOMMENDER_ANY_CALLER, networkPolicy('shop', 'recommender-any-2', { podSelector: app('recommender'), policyTypes: ['Ingress'], ingress: [{}] })),
      'Open: its NetworkPolicies recommender-any and recommender-any-2 let any caller in on every port, and no ALLOW AuthorizationPolicy selects it.',
    ],
    [
      'two NetworkPolicies together let any caller in on every port, a third on one port they already cover',
      withPolicies(SHOP, anyTcp, anyUdpSctp, peerless),
      'Open: its NetworkPolicies recommender-tcp and recommender-udp-sctp let any caller in on every port, and no ALLOW AuthorizationPolicy selects it.',
    ],
    [
      'two ALLOW policies that each match every request',
      withPolicies(SHOP, recommenderCallers, recommenderEvery),
      'Open: no NetworkPolicy restricts who may call it, and its ALLOW AuthorizationPolicies recommender-callers and recommender-every have rules that match every request.',
    ],
    [
      'an ALLOW policy that matches every request beside one that names its callers, and a DENY policy',
      withPolicies(SHOP, recommenderCallers, recommenderFrontend, RECOMMENDER_DENY),
      'Open: no NetworkPolicy restricts who may call it, and its ALLOW AuthorizationPolicy recommender-callers has a rule that matches every request, so Istio lets in every request that recommender-deny does not refuse.',
    ],
  ])("the panel's open line %#: %s", (_name, r, expected) => expect(workloadDetail(clusterGraph(r), recommender, new Set())?.open).toBe(expected));
});

// Without the namespaces' labels a namespaceSelector selects nothing, so edges would vanish with no word.
it.each<[string, ClusterResources, string[]]>([
  ['every kind read', SHOP, []],
  ['namespaces refused', { ...SHOP, namespaces: [], readErrors: [{ kind: 'namespaces', reason: 'forbidden' }] }, ['namespaces']],
  [
    'pods and AuthorizationPolicies refused',
    { ...SHOP, pods: [], authorizationPolicies: [], readErrors: [{ kind: 'pods', reason: 'forbidden' }, { kind: 'authorizationpolicies', reason: 'forbidden' }] },
    ['pods', 'authorizationpolicies'],
  ],
  ['DaemonSets refused, which the map does not need', { ...SHOP, readErrors: [{ kind: 'daemonsets', reason: 'forbidden' }] }, []],
])('unreadable %#: %s', (_name, r, expected) => {
  expect(clusterGraph(r).unreadable).toStrictEqual(expected);
});

it('lists the policies attached by targetRef or targetRefs, which it does not evaluate', () => {
  expect(clusterGraph(withPolicies(SHOP, cartWaypoint)).notEvaluated).toStrictEqual([ap('shop', 'cart-waypoint')]);
});

it('hides the kube-* namespaces and the Istio root namespace by default', () => {
  const r: ClusterResources = { ...SHOP, namespaces: [...SHOP.namespaces, { name: 'kube-public', labels: {} }, { name: 'mesh-root', labels: {} }], istioSettings: { rootNamespace: 'mesh-root', trustDomain: 'cluster.local' } };
  expect([...defaultHidden(r)].sort()).toStrictEqual(['kube-public', 'kube-system', 'mesh-root']);
});

it('details cart: what selects it, what may call it and what it may call', () => {
  expect(workloadDetail(clusterGraph(SHOP), cart, defaultHidden(SHOP))).toStrictEqual({
    selectedBy: [np('shop', 'cart-allow'), ap('shop', 'cart-callers')],
    mayCallIt: [
      { peer: 'shop / frontend', label: 'TCP 8080', kind: 'networkpolicy' },
      { peer: 'shop / frontend', label: 'GET /cart', kind: 'istio' },
    ],
    itMayCall: [
      { peer: 'payments / api', label: 'TCP 8443', kind: 'networkpolicy' },
      { peer: 'payments / api', label: 'POST /pay', kind: 'istio', note: 'its policy api-callers' },
      { peer: 'kube-system / coredns', label: 'UDP 53, TCP 53', kind: 'networkpolicy', note: 'hidden on the map' },
    ],
    summary: 'Everything else is blocked in both directions, because cart-allow covers ingress and egress. Istio also decides which requests reach it: cart-callers.',
    needs: [],
    open: null,
    notEvaluated: null,
    // Without what Kubescape saw, the panel has no record to show and no suggestion to offer.
    suggestion: null,
    observed: null,
  });
});

// netatlas does not evaluate a policy attached by targetRef or targetRefs, so the panel of each workload in its namespace
// names it: it may restrict who may call the workload, which can then read as open while it is not.
it.each<[string, ClusterResources, string, string | null]>([
  [
    'one such policy in its namespace, on a workload that reads as open',
    withPolicies(SHOP, cartWaypoint),
    recommender,
    'cart-waypoint in this namespace is attached by targetRef or targetRefs, not by a selector, so netatlas does not evaluate it: it may restrict who may call this workload.',
  ],
  [
    'two, one by targetRefs to a waypoint and one by targetRef to a Gateway that is no waypoint',
    withPolicies(SHOP, cartWaypoint, shopGateway),
    recommender,
    'cart-waypoint and shop-gateway in this namespace are attached by targetRef or targetRefs, not by a selector, so netatlas does not evaluate them: they may restrict who may call this workload.',
  ],
  ['a workload of another namespace', withPolicies(SHOP, cartWaypoint), postgres, null],
  // Istio applies a root-namespace policy aimed at a GatewayClass to every Gateway of that class, so every panel names it.
  [
    'a policy of the root namespace aimed at a GatewayClass, on a workload of another namespace',
    withPolicies(SHOP, meshWaypoints),
    postgres,
    "mesh-waypoints in the mesh's root namespace istio-system is attached by targetRef or targetRefs, not by a selector, so netatlas does not evaluate it: it may restrict who may call this workload.",
  ],
  [
    'one in its namespace and one of the root namespace aimed at a GatewayClass',
    withPolicies(SHOP, cartWaypoint, meshWaypoints),
    recommender,
    "cart-waypoint in this namespace and mesh-waypoints in the mesh's root namespace istio-system are attached by targetRef or targetRefs, not by a selector, so netatlas does not evaluate them: they may restrict who may call this workload.",
  ],
  // A workload of the root namespace names it once, as a policy of its own namespace.
  ['a policy of the root namespace aimed at a GatewayClass, on a workload of that namespace', withPolicies(WITH_ISTIOD, meshWaypoints), 'istio-system/Deployment/istiod', 'mesh-waypoints in this namespace is attached by targetRef or targetRefs, not by a selector, so netatlas does not evaluate it: it may restrict who may call this workload.'],
  [
    'a policy of the root namespace aimed at a Gateway',
    withPolicies(SHOP, authorizationPolicy('istio-system', 'root-gateway', { targetRef: { kind: 'Gateway', group: 'gateway.networking.k8s.io', name: 'ingress' }, rules: [{}] })),
    recommender,
    null,
  ],
  // Istio reads a GatewayClass only from the root namespace.
  [
    'a policy of another namespace aimed at a GatewayClass',
    withPolicies(SHOP, authorizationPolicy('payments', 'payments-waypoints', { targetRefs: [{ kind: 'GatewayClass', group: 'gateway.networking.k8s.io', name: 'istio-waypoint' }], rules: [{}] })),
    recommender,
    null,
  ],
  ['no such policy', SHOP, recommender, null],
])("the panel's line on the policies it does not evaluate %#: %s", (_n, r, id, expected) => expect(workloadDetail(clusterGraph(r), id, new Set())?.notEvaluated).toBe(expected));

// recommender's only Istio policy is a DENY, and the mesh-wide DENY keeps frontend from the admin paths. No ALLOW
// policy selects recommender or postgres, so Istio lets in every request no DENY policy refuses (istio/api
// security/v1beta1/authorization_policy.proto:31 at 97748e4): the callers stay, and a DENY policy is named only as
// not refusing the call, never as the policy that lets it in. cart's ALLOW policy is the one named for cart.
it('details calls no ALLOW policy decides: the callers stay, and a DENY policy is never named as what lets them in', () => {
  const g = clusterGraph(withPolicies(SHOP, RECOMMENDER_DENY, MESH_DENY_ADMIN));
  expect({ callersOfRecommender: workloadDetail(g, recommender, new Set())?.mayCallIt.map((l) => l.peer), frontendMayCall: workloadDetail(g, frontend, new Set())?.itMayCall }).toStrictEqual({
    callersOfRecommender: ['ingress / gateway', 'kube-system / coredns', 'payments / api', 'payments / postgres', 'shop / cart', 'shop / frontend'],
    frontendMayCall: [
      { peer: 'kube-system / coredns', label: 'UDP 53, TCP 53', kind: 'networkpolicy' },
      { peer: 'payments / postgres', label: 'any request', kind: 'istio', note: 'no ALLOW policy selects it, so Istio lets in every request that mesh-deny-admin does not refuse; depends on the request' },
      { peer: 'shop / cart', label: 'TCP 8080', kind: 'networkpolicy' },
      { peer: 'shop / cart', label: 'GET /cart', kind: 'istio', note: 'its policy cart-callers; depends on the request' },
      {
        peer: 'shop / recommender',
        label: 'any request',
        kind: 'istio',
        note: 'no ALLOW policy selects it, so Istio lets in every request that mesh-deny-admin and recommender-deny do not refuse; depends on the request',
      },
    ],
  });
});

it('details the gateway: the Internet as its caller, with the address block', () => {
  expect(workloadDetail(clusterGraph(SHOP), gateway, new Set())?.mayCallIt).toStrictEqual([{ peer: 'Internet', label: 'TCP 443', kind: 'networkpolicy', note: '0.0.0.0/0' }]);
});

it('marks a plain-text caller and a rule with no peers in the detail', () => {
  const anyGet = authorizationPolicy('shop', 'recommender-get', { selector: app('recommender'), rules: [{ to: [{ operation: { methods: ['GET'] } }] }] });
  const lines = workloadDetail(clusterGraph(withPolicies(SHOP, anyGet, peerless)), recommender, new Set())?.mayCallIt;
  expect(lines?.filter((l) => l.note !== undefined)).toStrictEqual([
    { peer: 'ingress / gateway', label: 'GET', kind: 'istio', note: 'accepted unless mutual TLS is STRICT' },
    { peer: 'kube-system / coredns', label: 'GET', kind: 'istio', note: 'accepted unless mutual TLS is STRICT' },
  ]);
  expect(lines?.at(-1)).toStrictEqual({ peer: 'Anything, in this cluster or outside it', label: 'TCP 8080', kind: 'networkpolicy' });
});

it('details what keeps frontend from istiod, as a sentence', () => {
  expect(workloadDetail(clusterGraph(WITH_ISTIOD), frontend, new Set())?.needs).toStrictEqual([
    'Cannot reach istiod on TCP 15012 (frontend-allow). New pods do not become ready while these policies apply: their sidecar waits for configuration from istiod.',
  ]);
});

// The panel offers Kubescape's suggested NetworkPolicy for a record that ended, and says when it will for one still learning.
describe('the suggested NetworkPolicy', () => {
  const client = 'traffic/Deployment/client';
  const suggestionOf = (records: readonly unknown[]) => {
    const r = trafficResources(), g = clusterGraph(r), hidden = defaultHidden(r);
    return workloadDetail(g, client, hidden, { cluster: 'atlas-b', model: observedModel(r, g, dataOf(records), hidden) })?.suggestion;
  };
  it.each<[string, readonly unknown[], unknown]>([
    // Run 3's client started before Kubescape, and its records ended.
    ["run 3's client, which started late, is ready to review", TRAFFIC_RECORDS, { href: '/policies/atlas-b/traffic/suggested/deployment/client', state: 'ready to review' }],
    [
      'client while Kubescape still learns its to-server container is offered after Kubescape stops learning',
      TRAFFIC_RECORDS.map((x) => (x === RECORDS.clientToServer ? withStatus(x, 'ready') : x)),
      { href: '/policies/atlas-b/traffic/suggested/deployment/client', state: expect.stringMatching(/^after Kubescape stops learning, about /) },
    ],
  ])('%s', (_name, records, expected) => {
    expect(suggestionOf(records)).toStrictEqual(expected);
  });
});

it('answers undefined for a workload the graph does not have', () => {
  expect(workloadDetail(clusterGraph(SHOP), 'shop/Deployment/nothing', new Set())).toBe(undefined);
});

describe('the detail summary', () => {
  const extraCart = networkPolicy('shop', 'cart-extra', { podSelector: app('cart'), policyTypes: ['Ingress', 'Egress'] });
  const postgresOut = networkPolicy('payments', 'postgres-out', { podSelector: app('postgres'), policyTypes: ['Egress'] });
  const recommenderOut = networkPolicy('shop', 'recommender-out', { podSelector: app('recommender'), policyTypes: ['Egress'] });
  const recommenderZeta = authorizationPolicy('shop', 'recommender-zeta', { selector: app('recommender'), rules: [{}] });
  it.each<[string, ClusterResources, string, string]>([
    [
      'the same policy covers both directions, and an Istio policy decides the requests',
      SHOP,
      cart,
      'Everything else is blocked in both directions, because cart-allow covers ingress and egress. Istio also decides which requests reach it: cart-callers.',
    ],
    [
      'the same policies cover both directions',
      withPolicies(SHOP, extraCart),
      cart,
      'Everything else is blocked in both directions, because cart-allow and cart-extra cover ingress and egress. Istio also decides which requests reach it: cart-callers.',
    ],
    [
      'only Istio policies select it, named in sorted order',
      withPolicies(SHOP, recommenderZeta, recommenderCallers),
      recommender,
      'No NetworkPolicy selects it, so the network lets everything reach it and it may call anything. Istio also decides which requests reach it: recommender-callers, recommender-zeta.',
    ],
    [
      'an Istio policy on a workload outside the mesh is not enforced, so it is not named',
      withPolicies(outsideMesh, recommenderCallers),
      recommender,
      'No NetworkPolicy selects it, so the network lets everything reach it and it may call anything.',
    ],
    ['a different policy for each direction', withPolicies(SHOP, postgresOut), postgres, 'Everything else is blocked in both directions: postgres-allow covers ingress and postgres-out covers egress.'],
    ['ingress only', SHOP, postgres, 'Everything else is blocked from calling it, because postgres-allow covers ingress. It may call anything.'],
    ['egress only', withPolicies(SHOP, recommenderOut), recommender, 'It may call nothing else, because recommender-out covers egress. Anything may call it.'],
    // The policy selects recommender for ingress, yet its rule with no peers lets any caller in: nothing is blocked.
    [
      'ingress, by a policy that lets any caller in on every port',
      withPolicies(SHOP, RECOMMENDER_ANY_CALLER),
      recommender,
      'Anything may call it, because recommender-any covers ingress and lets any caller in on every port. It may call anything.',
    ],
    [
      'ingress, by a policy that lets any caller in on every port, and egress',
      withPolicies(SHOP, RECOMMENDER_ANY_CALLER, recommenderOut),
      recommender,
      'Anything may call it, because recommender-any covers ingress and lets any caller in on every port. It may call nothing else, because recommender-out covers egress.',
    ],
    ['neither', SHOP, recommender, 'No NetworkPolicy selects it, so the network lets everything reach it and it may call anything.'],
    [
      'NetworkPolicies netatlas may not read, which never reads as no policy',
      { ...SHOP, networkPolicies: [], readErrors: [{ kind: 'networkpolicies', reason: 'forbidden' }] },
      recommender,
      "Cannot read NetworkPolicies: netatlas's role does not allow it.",
    ],
  ])('summary %#: %s', (_name, r, id, expected) => {
    expect(workloadDetail(clusterGraph(r), id, new Set())?.summary).toBe(expected);
  });
});
