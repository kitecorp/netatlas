import { describe, expect, it } from 'vitest';
import { withStatus } from './fixtures/findings';
import { dataOf, RECORDS, TRAFFIC_RECORDS, trafficResources } from './fixtures/observed';
import {
  AMBIENT_SHOP,
  authorizationPolicy,
  endpointSlice,
  FRONTEND_ONLY,
  gateway as gatewayObject,
  legacyOf,
  legacyVm,
  legacyVmOnPaymentsWaypoint,
  MESH_DENY_ADMIN,
  networkPolicy,
  POSTGRES_THROUGH_SHOP,
  RECOMMENDER_ANY_CALLER,
  RECOMMENDER_AT_SERVICE,
  RECOMMENDER_DENY,
  RECOMMENDER_DENY_ALL,
  RECOMMENDER_FRONTEND,
  recommenderAs,
  recommenderWithoutWaypoint,
  REQUIRE_WAYPOINT,
  service,
  serviceEntry,
  SHOP,
  WAYPOINT_API,
  WAYPOINT_DENY_FRONTEND,
  WAYPOINT_FOR_ALL,
  WAYPOINT_FRONTEND,
  WAYPOINT_SHOP,
  WAYPOINT_UNSEEN,
  WITH_ISTIOD,
  withEndpointSlices,
  withGateways,
  withPolicies,
  withServiceEntries,
  withServices,
} from './fixtures/shop';
import { clusterGraph, defaultHidden, mapPolicyLines, workloadDetail, type DetailLine } from './graph';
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
const recommenderEvery = authorizationPolicy('shop', 'recommender-every', { selector: app('recommender'), rules: [{}] });
const recommenderSecondRule = authorizationPolicy('shop', 'recommender-second-rule', { selector: app('recommender'), rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'] } }] }, {}] });
const anyTcp = networkPolicy('shop', 'recommender-tcp', { podSelector: app('recommender'), policyTypes: ['Ingress'], ingress: [{ ports: [{ protocol: 'TCP' }] }] });
const anyUdpSctp = networkPolicy('shop', 'recommender-udp-sctp', { podSelector: app('recommender'), policyTypes: ['Ingress'], ingress: [{ ports: [{ protocol: 'UDP' }, { protocol: 'SCTP' }] }] });
const cartWaypoint = authorizationPolicy('shop', 'cart-waypoint', { targetRefs: [{ kind: 'Gateway', group: 'gateway.networking.k8s.io', name: 'waypoint' }], rules: [{}] });
const shopGateway = authorizationPolicy('shop', 'shop-gateway', { targetRef: { kind: 'Gateway', group: 'gateway.networking.k8s.io', name: 'shop-ingress' }, rules: [{ from: [{ source: { namespaces: ['ingress'] } }] }] });
/** recommender's Service is aimed at by these policies, which only its waypoint applies. */
const recommenderService = [{ group: '', kind: 'Service', name: 'recommender' }];
/** WAYPOINT_SHOP with a policy at recommender's Service that admits frontend alone. */
const AT_SERVICE = withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE);
/** The same, with the selector policy Istio advises, which admits the waypoint alone. */
const AT_SERVICE_AND_REQUIRED = withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE, REQUIRE_WAYPOINT);
/** WAYPOINT_SHOP as the reader gives it when netatlas's role may not list Gateways. */
const GATEWAYS_REFUSED: ClusterResources = { ...WAYPOINT_SHOP, gateways: [], readErrors: [{ kind: 'gateways', reason: 'forbidden' }] };
/**
 * SHOP with an ingress Gateway, ingress/shop-ingress, of Istio's class for gateways, which is no waypoint class; the
 * gateway's pods carry its name, as Istio labels the pods it deploys for a Gateway. A Gateway target attaches in the
 * policy's own namespace, so the policy aimed at it is in ingress.
 */
const INGRESS_GATEWAY: ClusterResources = withPolicies(
  {
    ...SHOP,
    pods: SHOP.pods.map((p) => (p.workload.name === 'gateway' ? { ...p, labels: { ...p.labels, 'gateway.networking.k8s.io/gateway-name': 'shop-ingress' } } : p)),
    gateways: [gatewayObject('ingress', 'shop-ingress', { className: 'istio', labels: {}, listeners: [{ port: 80, protocol: 'HTTP', from: 'Same' }] })],
    gatewayClasses: [{ name: 'istio', controllerName: 'istio.io/gateway-controller', labels: {} }],
  },
  authorizationPolicy('ingress', 'shop-gateway', { targetRef: { kind: 'Gateway', group: 'gateway.networking.k8s.io', name: 'shop-ingress' }, rules: [{ from: [{ source: { namespaces: ['ingress'] } }] }] }),
);
/**
 * WAYPOINT_SHOP with recommender's Service naming shop/edge-gw, a Gateway with an address of a class run by a
 * controller other than istiod's mesh controller.
 */
const NAMES_EDGE_GATEWAY: ClusterResources = {
  ...withServices(
    withGateways(WAYPOINT_SHOP, gatewayObject('shop', 'edge-gw', { className: 'edge', labels: {}, listeners: [{ port: 80, protocol: 'HTTP', from: 'Same' }] })),
    service('shop', 'recommender', { app: 'recommender' }, { 'istio.io/use-waypoint': 'edge-gw' }),
  ),
  gatewayClasses: [{ name: 'istio-waypoint', controllerName: 'istio.io/mesh-controller', labels: {} }, { name: 'edge', controllerName: 'example.net/edge-controller', labels: {} }],
};
/** WAYPOINT_SHOP with a second Service of recommender, recommender-admin, that names a second waypoint, shop/waypoint-two. */
const TWO_WAYPOINTS: ClusterResources = withServices(
  withGateways(WAYPOINT_SHOP, gatewayObject('shop', 'waypoint-two')),
  service('shop', 'recommender-admin', { app: 'recommender' }, { 'istio.io/use-waypoint': 'waypoint-two' }),
);
/** The label that opts a Service or a pod out of the waypoint its namespace names. */
const NO_WAYPOINT = { 'istio.io/use-waypoint': 'none' };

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
      exceptWaypoint: false,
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
      exceptWaypoint: false,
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
      exceptWaypoint: false,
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
    return w && { open: w.open, refusers: w.openRefusers.map((p) => p.name), exceptWaypoint: w.exceptWaypoint };
  };
  const recommenderCustom = authorizationPolicy('shop', 'recommender-ext', { selector: app('recommender'), action: 'CUSTOM', provider: { name: 'ext' }, rules: [{}] });
  const ambient: ClusterResources = { ...SHOP, pods: SHOP.pods.map((p) => (p.workload.name === 'recommender' ? { ...p, mesh: 'ambient' } : p)) };
  // Mid-rollout to a pod template with injection off: a second recommender pod runs with no proxy, so recommender has two pod classes.
  const partlyInMesh: ClusterResources = {
    ...SHOP,
    pods: SHOP.pods.flatMap((p) => (p.workload.name === 'recommender' ? [p, { ...p, name: 'recommender-6c9d8b7f5-w3x8n', mesh: 'none' as const, containers: ['app'] }] : [p])),
  };
  it.each<[string, ClusterResources, string, ReturnType<typeof openOf>]>([
    ['no policy selects it', SHOP, recommender, { open: true, refusers: [], exceptWaypoint: false }],
    ['only a DENY policy selects it', withPolicies(SHOP, RECOMMENDER_DENY), recommender, { open: true, refusers: ['recommender-deny'], exceptWaypoint: false }],
    // A DENY rule that names nothing refuses every request, and Istio checks DENY before ALLOW, so no ALLOW rule reopens it.
    ['an empty DENY rule alone', withPolicies(SHOP, RECOMMENDER_DENY_ALL), recommender, { open: false, refusers: [], exceptWaypoint: false }],
    ['an empty DENY rule beside an ALLOW policy with an empty rule', withPolicies(SHOP, RECOMMENDER_DENY_ALL, recommenderCallers), recommender, { open: false, refusers: [], exceptWaypoint: false }],
    // No proxy enforces a policy on a workload outside the mesh, so the DENY policy closes nothing.
    ['an empty DENY rule outside the mesh is not enforced', withPolicies(outsideMesh, RECOMMENDER_DENY_ALL), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    // The pod with no proxy lets every caller in, while the one in the mesh still refuses every request, so the policy is named.
    ['an empty DENY rule enforced on only some of its pods leaves it open', withPolicies(partlyInMesh, RECOMMENDER_DENY_ALL), recommender, { open: true, refusers: ['recommender-deny-all'], exceptWaypoint: false }],
    // ztunnel keeps a DENY rule's L4 attributes and drops its L7 ones; an empty rule has neither, so it still matches every request.
    ['ambient: an empty DENY rule closes it', withPolicies(ambient, RECOMMENDER_DENY_ALL), recommender, { open: false, refusers: [], exceptWaypoint: false }],
    // recommenderCallers' empty rule opens the Istio layer, so the closed row needs a policy that names its callers.
    ['an ALLOW policy that names its callers selects it', withPolicies(SHOP, RECOMMENDER_FRONTEND), recommender, { open: false, refusers: [], exceptWaypoint: false }],
    // Its NetworkPolicy lets callers in on TCP 8080 alone.
    ['a NetworkPolicy lets any caller in on TCP 8080 only', withPolicies(SHOP, peerless), recommender, { open: false, refusers: [], exceptWaypoint: false }],
    // The DENY policy still selects it, but a workload that is not open names no policy as the one that still refuses.
    ['a NetworkPolicy lets any caller in on TCP 8080 only, and a DENY policy selects it', withPolicies(SHOP, RECOMMENDER_DENY, peerless), recommender, { open: false, refusers: [], exceptWaypoint: false }],
    ['an ALLOW policy outside the mesh is not enforced', withPolicies(outsideMesh, recommenderCallers), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    ['a DENY policy for the whole mesh: recommender is open', withPolicies(SHOP, MESH_DENY_ADMIN), recommender, { open: true, refusers: ['mesh-deny-admin'], exceptWaypoint: false }],
    ['a DENY policy for the whole mesh: cart keeps its ALLOW policy', withPolicies(SHOP, MESH_DENY_ADMIN), cart, { open: false, refusers: [], exceptWaypoint: false }],
    // ztunnel does not apply CUSTOM ("ztunnel does not support the CUSTOM action", convertAuthorizationPolicy), so the policy refuses nothing.
    ['ambient: ztunnel applies no CUSTOM policy', withPolicies(ambient, recommenderCustom), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    ['ambient: an ALLOW policy that names its callers selects it', withPolicies(ambient, RECOMMENDER_FRONTEND), recommender, { open: false, refusers: [], exceptWaypoint: false }],
    ['a NetworkPolicy lets any caller in on every port', withPolicies(SHOP, RECOMMENDER_ANY_CALLER), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    ['two NetworkPolicies together let any caller in on every port', withPolicies(SHOP, anyTcp, anyUdpSctp), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    ['a NetworkPolicy lets any caller in on every TCP port only', withPolicies(SHOP, anyTcp), recommender, { open: false, refusers: [], exceptWaypoint: false }],
    ['an ALLOW policy with a rule that matches every request', withPolicies(SHOP, recommenderCallers), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    // One empty rule among the policy's rules is enough: the rules of one policy add up as the policies do.
    ['an ALLOW policy whose second rule matches every request', withPolicies(SHOP, recommenderSecondRule), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    ['ALLOW policies add up: one matches every request, one names its callers', withPolicies(SHOP, recommenderCallers, RECOMMENDER_FRONTEND), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    ['a DENY policy on a workload an ALLOW policy opens is named', withPolicies(SHOP, recommenderCallers, RECOMMENDER_DENY), recommender, { open: true, refusers: ['recommender-deny'], exceptWaypoint: false }],
    ['every caller on the network, but an ALLOW policy names its callers', withPolicies(SHOP, RECOMMENDER_ANY_CALLER, RECOMMENDER_FRONTEND), recommender, { open: false, refusers: [], exceptWaypoint: false }],
    ['ambient: an ALLOW policy with a rule that matches every request', withPolicies(ambient, recommenderCallers), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    // netatlas does not evaluate a policy attached by targetRef, so one that names its callers closes nothing.
    ['a policy attached by targetRef that names its callers', withPolicies(SHOP, shopGateway), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    // A kind netatlas may not read could hold what restricts the workload, so it is never open.
    ['NetworkPolicies may not be read', { ...SHOP, networkPolicies: [], readErrors: [{ kind: 'networkpolicies', reason: 'forbidden' }] }, recommender, { open: false, refusers: [], exceptWaypoint: false }],
    ['AuthorizationPolicies may not be read', { ...SHOP, authorizationPolicies: [], readErrors: [{ kind: 'authorizationpolicies', reason: 'forbidden' }] }, recommender, { open: false, refusers: [], exceptWaypoint: false }],
    // A waypoint never stops a call straight to the pods, so open reads only what does; a workload open that way while a
    // policy at its waypoint decides calls to its Service is open except through its waypoint.
    ['ambient, with no waypoint: an ALLOW policy that names its callers selects it', withPolicies(AMBIENT_SHOP, RECOMMENDER_FRONTEND), recommender, { open: false, refusers: [], exceptWaypoint: false }],
    ['a policy at its waypoint that names its callers', AT_SERVICE, recommender, { open: true, refusers: [], exceptWaypoint: true }],
    ['a policy at its waypoint, and a selector policy that admits the waypoint alone', AT_SERVICE_AND_REQUIRED, recommender, { open: false, refusers: [], exceptWaypoint: false }],
    [
      'a policy at its waypoint that lets every request in',
      withPolicies(WAYPOINT_SHOP, authorizationPolicy('shop', 'recommender-every-at-service', { targetRefs: recommenderService, rules: [{}] })),
      recommender,
      { open: true, refusers: [], exceptWaypoint: false },
    ],
    [
      'a DENY policy at its waypoint',
      withPolicies(WAYPOINT_SHOP, authorizationPolicy('shop', 'recommender-deny-at-service', { targetRefs: recommenderService, action: 'DENY', rules: [FRONTEND_ONLY] })),
      recommender,
      { open: true, refusers: [], exceptWaypoint: true },
    ],
    // No Gateway API, so no waypoint applies the policy.
    ['a policy at its Service in a cluster with no Gateway API', withPolicies(SHOP, RECOMMENDER_AT_SERVICE), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    // netatlas cannot tell whether a waypoint decides calls to it, and says so on the panel instead.
    ['a policy at its Service, and Gateways may not be read', withPolicies(GATEWAYS_REFUSED, RECOMMENDER_AT_SERVICE), recommender, { open: true, refusers: [], exceptWaypoint: false }],
    // The policies at one waypoint are read together: ALLOW policies add up, so one that lets every request in leaves
    // nothing for the other to restrict, and recommender is plain open.
    [
      'ALLOW policies at its waypoint add up: one lets every request in, one names its callers',
      withPolicies(WAYPOINT_SHOP, RECOMMENDER_AT_SERVICE, authorizationPolicy('shop', 'recommender-every-at-service', { targetRefs: recommenderService, rules: [{}] })),
      recommender,
      { open: true, refusers: [], exceptWaypoint: false },
    ],
    // A DENY or CUSTOM policy with no rule matches no request, so it restricts no caller at the waypoint.
    [
      'a DENY policy at its waypoint with no rule',
      withPolicies(WAYPOINT_SHOP, authorizationPolicy('shop', 'recommender-deny-none-at-service', { targetRefs: recommenderService, action: 'DENY' })),
      recommender,
      { open: true, refusers: [], exceptWaypoint: false },
    ],
    [
      'a CUSTOM policy at its waypoint with no rule',
      withPolicies(WAYPOINT_SHOP, authorizationPolicy('shop', 'recommender-ext-at-service', { targetRefs: recommenderService, action: 'CUSTOM', provider: { name: 'ext' } })),
      recommender,
      { open: true, refusers: [], exceptWaypoint: false },
    ],
  ])('open %#: %s', (_name, r, id, expected) => expect(openOf(r, id)).toStrictEqual(expected));

  it.each<[string, ClusterResources, string | null]>([
    ['no policy', SHOP, 'Open: no NetworkPolicy restricts who may call it, and no ALLOW AuthorizationPolicy selects it.'],
    [
      'a DENY policy',
      withPolicies(SHOP, RECOMMENDER_DENY),
      'Open: no NetworkPolicy restricts who may call it, and no ALLOW AuthorizationPolicy selects it, so Istio lets in every request that recommender-deny does not refuse.',
    ],
    ['an ALLOW policy that names its callers', withPolicies(SHOP, RECOMMENDER_FRONTEND), null],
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
      withPolicies(SHOP, recommenderCallers, RECOMMENDER_FRONTEND, RECOMMENDER_DENY),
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

// The map names apart each policy it cannot place on a workload, with why: here a Gateway target in a cluster that
// serves no Gateway API, so no waypoint or Gateway exists to apply it.
it("gives the map's line for a policy enforced nowhere", () => {
  expect(mapPolicyLines(withPolicies(SHOP, cartWaypoint), new Set())).toStrictEqual([
    'shop / cart-waypoint: Enforced nowhere: this cluster has no Gateway API, so it has no waypoint or Gateway to apply it.',
  ]);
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
    waypoint: null,
    // Without what Kubescape saw, the panel has no record to show and no suggestion to offer.
    suggestion: null,
    observed: null,
  });
});

// The panel's waypoint line: which waypoint takes calls to the workload's Services or pods from pods in ambient mode, and
// which policies it applies; that its own policies, which then see the waypoint's identity, refuse every one of those
// calls, where they do; which calls skip it while the workload is open; and Istio's remedy where only the waypoint
// restricts it (https://istio.io/latest/docs/ambient/usage/waypoint/, "Require traffic to traverse the waypoint"). Where
// netatlas cannot tell, it says why; with no waypoint, there is no line.
it.each<[string, ClusterResources, string, string | null]>([
  [
    'open except through its waypoint',
    AT_SERVICE,
    recommender,
    "Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies recommender-at-service. Calls straight to its pods, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint.",
  ],
  // require-waypoint admits the waypoint's identity, so its own policies let the calls through the waypoint in.
  [
    'not open: a selector policy admits the waypoint alone',
    AT_SERVICE_AND_REQUIRED,
    recommender,
    'Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies recommender-at-service.',
  ],
  // recommender-frontend admits frontend alone, so it refuses the waypoint's identity, which every call through the waypoint carries.
  [
    'no policy at its waypoint, and a selector policy that names its callers',
    withPolicies(WAYPOINT_SHOP, RECOMMENDER_FRONTEND),
    recommender,
    "Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies no AuthorizationPolicy. Its own policies then see the waypoint's identity, cluster.local/ns/shop/sa/waypoint, not the caller's, and refuse every one of those calls.",
  ],
  [
    'a waypoint for all traffic, which also takes the calls straight to its pods',
    withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_FRONTEND),
    recommender,
    "Calls to its Service recommender, and calls straight to its pods, from pods in ambient mode pass its waypoint shop / waypoint, which applies waypoint-frontend. Calls from sidecars, gateways and pods outside the mesh skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint.",
  ],
  // A Service with a cluster IP that selects the pods and uses no waypoint reaches them straight, whatever waypoint the
  // pods use (src/proxy/outbound.rs, ztunnel 1.32.0), so the sentence on the calls that skip the waypoint names it.
  [
    'a waypoint for all traffic, and a second Service that uses no waypoint',
    withPolicies(withServices(WAYPOINT_FOR_ALL, service('shop', 'recommender-a', { app: 'recommender' }, NO_WAYPOINT)), WAYPOINT_FRONTEND),
    recommender,
    "Calls to its Service recommender, and calls straight to its pods, from pods in ambient mode pass its waypoint shop / waypoint, which applies waypoint-frontend. Calls to its Service recommender-a, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint.",
  ],
  [
    'a waypoint for all traffic, and two more Services that use no waypoint',
    withPolicies(
      withServices(WAYPOINT_FOR_ALL, service('shop', 'recommender-a', { app: 'recommender' }, NO_WAYPOINT), service('shop', 'recommender-b', { app: 'recommender' }, NO_WAYPOINT)),
      WAYPOINT_FRONTEND,
    ),
    recommender,
    "Calls to its Service recommender, and calls straight to its pods, from pods in ambient mode pass its waypoint shop / waypoint, which applies waypoint-frontend. Calls to its Services recommender-a and recommender-b, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint.",
  ],
  [
    'a waypoint for calls to Services, and a second Service that uses no waypoint',
    withPolicies(withServices(WAYPOINT_SHOP, service('shop', 'recommender-a', { app: 'recommender' }, NO_WAYPOINT)), RECOMMENDER_AT_SERVICE),
    recommender,
    "Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies recommender-at-service. Calls to its Service recommender-a, calls straight to its pods, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint.",
  ],
  // legacy, of payments, has no selector and no waypoint, and its EndpointSlice names recommender's pod: a call to it
  // reaches the pod with no waypoint between, so the sentence on the calls that skip the waypoint names it with its
  // namespace.
  [
    'the skip sentence names a Service of another namespace with its namespace',
    withEndpointSlices(withPolicies(withServices(WAYPOINT_SHOP, legacyOf('payments', {})), RECOMMENDER_AT_SERVICE), endpointSlice('payments', 'legacy-1', 'legacy', [['shop', 'recommender-8f6b5d4c7-z5p9k']])),
    recommender,
    "Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies recommender-at-service. Calls to its Service payments / legacy, calls straight to its pods, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint.",
  ],
  // The panel speaks of the workload, so a Service that reaches any of its pods is named, here the second of two pods
  // alike in their labels.
  [
    'the skip sentence names a Service of another namespace whose EndpointSlice names one of two pods alike',
    withEndpointSlices(
      withPolicies(
        withServices(recommenderAs(WAYPOINT_SHOP, ['recommender-8f6b5d4c7-z5p9k', { slot: 'a' }], ['recommender-8f6b5d4c7-c4n7r', { slot: 'a' }]), legacyOf('payments', {})),
        RECOMMENDER_AT_SERVICE,
      ),
      endpointSlice('payments', 'legacy-1', 'legacy', [['shop', 'recommender-8f6b5d4c7-c4n7r']]),
    ),
    recommender,
    "Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies recommender-at-service. Calls to its Service payments / legacy, calls straight to its pods, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint.",
  ],
  // recommender-a selects one pod of two: a call to it still reaches that pod with no waypoint between.
  [
    'a waypoint for all traffic, and a second Service that selects one of its pods and uses no waypoint',
    withPolicies(
      withServices(
        recommenderAs(WAYPOINT_FOR_ALL, ['recommender-8f6b5d4c7-z5p9k', { slot: 'a' }], ['recommender-8f6b5d4c7-c4n7r', { slot: 'b' }]),
        service('shop', 'recommender-a', { slot: 'a' }, NO_WAYPOINT),
      ),
      WAYPOINT_FRONTEND,
    ),
    recommender,
    "Calls to its Service recommender, and calls straight to its pods, from pods in ambient mode pass its waypoint shop / waypoint, which applies waypoint-frontend. Calls to its Service recommender-a, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint.",
  ],
  // recommender-edge names edge-gw, a Gateway of a class whose enforcement netatlas does not read: whether its calls skip
  // a waypoint netatlas cannot tell, so the skip sentence leaves it out and the last sentence names it.
  [
    'a waypoint for all traffic, and a second Service whose waypoint netatlas cannot tell',
    {
      ...withServices(
        withGateways(withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_FRONTEND), gatewayObject('shop', 'edge-gw', { className: 'edge', labels: {}, listeners: [{ port: 80, protocol: 'HTTP', from: 'Same' }] })),
        service('shop', 'recommender-edge', { app: 'recommender' }, { 'istio.io/use-waypoint': 'edge-gw' }),
      ),
      gatewayClasses: NAMES_EDGE_GATEWAY.gatewayClasses,
    },
    recommender,
    "Calls to its Service recommender, and calls straight to its pods, from pods in ambient mode pass its waypoint shop / waypoint, which applies waypoint-frontend. Calls from sidecars, gateways and pods outside the mesh skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint. netatlas cannot tell whether a waypoint decides calls to its Service recommender-edge: its waypoint shop / edge-gw is a Gateway of class edge, which Istio's waypoint controller does not run, and netatlas does not read what it enforces.",
  ],
  // A call to a Service with no cluster IP is addressed to a pod, and passes the pods' waypoint: the sentence names no Service.
  [
    'a waypoint for all traffic, and a second Service with no cluster IP that uses no waypoint',
    withPolicies(withServices(WAYPOINT_FOR_ALL, service('shop', 'recommender-a', { app: 'recommender' }, NO_WAYPOINT, true)), WAYPOINT_FRONTEND),
    recommender,
    "Calls to its Service recommender, and calls straight to its pods, from pods in ambient mode pass its waypoint shop / waypoint, which applies waypoint-frontend. Calls from sidecars, gateways and pods outside the mesh skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint.",
  ],
  [
    'a waypoint of another namespace',
    withPolicies(POSTGRES_THROUGH_SHOP, WAYPOINT_API),
    postgres,
    'Calls to its Service postgres from pods in ambient mode pass its waypoint shop / waypoint, which applies waypoint-api.',
  ],
  [
    'Gateways may not be read',
    withPolicies(GATEWAYS_REFUSED, RECOMMENDER_AT_SERVICE),
    recommender,
    "netatlas cannot tell whether a waypoint decides calls to its Service recommender: netatlas's role may not read Gateways.",
  ],
  // A cluster that serves the Gateway API without v1 may hold a waypoint, so it is no cluster without a Gateway API.
  [
    'the cluster serves the Gateway API without v1',
    withPolicies({ ...WAYPOINT_SHOP, gateways: 'no-v1', gatewayClasses: 'no-v1' }, RECOMMENDER_AT_SERVICE),
    recommender,
    'netatlas cannot tell whether a waypoint decides calls to its Service recommender: the cluster serves the Gateway API without version v1, which netatlas reads.',
  ],
  [
    'Services may not be read',
    { ...WAYPOINT_SHOP, services: [], readErrors: [{ kind: 'services', reason: 'forbidden' }] },
    recommender,
    "netatlas cannot tell whether a waypoint decides calls to it: netatlas's role may not read Services.",
  ],
  ['a cluster with no Gateway API', withPolicies(SHOP, RECOMMENDER_AT_SERVICE), recommender, null],
  [
    'the gateway a policy aimed at its Gateway names, which is no waypoint',
    INGRESS_GATEWAY,
    gateway,
    'shop-gateway is attached to its Gateway shop-ingress, which is no waypoint. netatlas does not evaluate policies attached to ingress gateways yet, and this one may restrict who may call it.',
  ],
  // payments names no waypoint, and neither do its Services or pods.
  ['a workload no label binds to a waypoint', WAYPOINT_SHOP, postgres, null],
  [
    'its Service names a Gateway of another class',
    NAMES_EDGE_GATEWAY,
    recommender,
    "netatlas cannot tell whether a waypoint decides calls to its Service recommender: its waypoint shop / edge-gw is a Gateway of class edge, which Istio's waypoint controller does not run, and netatlas does not read what it enforces.",
  ],
  [
    'two policies aimed at the Gateway of the gateway, which is no waypoint',
    withPolicies(
      INGRESS_GATEWAY,
      authorizationPolicy('ingress', 'shop-gateway-health', { targetRef: { kind: 'Gateway', group: 'gateway.networking.k8s.io', name: 'shop-ingress' }, rules: [{ to: [{ operation: { paths: ['/healthz'] } }] }] }),
    ),
    gateway,
    'shop-gateway and shop-gateway-health are attached to its Gateway shop-ingress, which is no waypoint. netatlas does not evaluate policies attached to ingress gateways yet, and these may restrict who may call it.',
  ],
  // Each waypoint has its own sentences; recommender-frontend restricts the calls straight to the pods, so no skip
  // sentence. It refuses shop/waypoint's identity. shop/waypoint-two runs no pod netatlas sees, so its identity is not
  // known, and a selector policy that names identities may or may not let its calls in: no refusal is said for it.
  [
    'two Services, each with its own waypoint',
    withPolicies(TWO_WAYPOINTS, RECOMMENDER_FRONTEND),
    recommender,
    "Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies no AuthorizationPolicy. Its own policies then see the waypoint's identity, cluster.local/ns/shop/sa/waypoint, not the caller's, and refuse every one of those calls. Calls to its Service recommender-admin from pods in ambient mode pass its waypoint shop / waypoint-two, which applies no AuthorizationPolicy.",
  ],
  // netatlas sees no pod of the waypoint, so it does not know the waypoint's identity; recommender-deny-all refuses every
  // call whoever makes it, so the sentence says so and names no identity.
  [
    'a waypoint with no pod netatlas sees, and a DENY policy that refuses every call',
    withPolicies(WAYPOINT_UNSEEN, RECOMMENDER_DENY_ALL),
    recommender,
    "Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies no AuthorizationPolicy. Its own policies then see the waypoint's identity, not the caller's, and refuse every one of those calls.",
  ],
  // legacy-vm, a ServiceEntry whose workloadSelector selects recommender's pods, sends its calls to them through the
  // waypoint its namespace names, beside recommender's own Service, or straight where it uses none
  // (pilot/pkg/serviceregistry/ambient/workloads.go:694-702 and waypoints.go:152-177 at 1.32.0).
  [
    'a ServiceEntry on the waypoint beside its Service',
    withServiceEntries(AT_SERVICE, legacyVm()),
    recommender,
    "Calls to its Service recommender and its ServiceEntry legacy-vm from pods in ambient mode pass its waypoint shop / waypoint, which applies recommender-at-service. Calls straight to its pods, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint.",
  ],
  [
    'a ServiceEntry that uses no waypoint',
    withServiceEntries(AT_SERVICE, legacyVm({}, NO_WAYPOINT)),
    recommender,
    "Calls to its Service recommender from pods in ambient mode pass its waypoint shop / waypoint, which applies recommender-at-service. Calls to its ServiceEntry legacy-vm, calls straight to its pods, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint.",
  ],
  // Any entry netatlas cannot read may select recommender's pods and send calls to them past the waypoint.
  [
    'ServiceEntries may not be read',
    { ...WAYPOINT_FOR_ALL, readErrors: [{ kind: 'serviceentries', reason: 'forbidden' }] },
    recommender,
    "Calls to its Service recommender, and calls straight to its pods, from pods in ambient mode pass its waypoint shop / waypoint, which applies no AuthorizationPolicy. Calls from sidecars, gateways and pods outside the mesh skip the waypoint. netatlas cannot tell whether a waypoint decides calls to it: netatlas's role may not read ServiceEntries.",
  ],
  // legacy-vm names payments/waypoint-b, which Istio skips where serviceEntryVisibility keeps the entry to its own
  // namespace (pilot/pkg/serviceregistry/ambient/waypoints.go:182-193 at 1.32.0); a policy of that setting may do so,
  // and netatlas does not evaluate it.
  [
    'a ServiceEntry on a waypoint of another namespace, where serviceEntryVisibility has a policy',
    legacyVmOnPaymentsWaypoint(withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_DENY_FRONTEND), { state: 'found', outbound: 'unset', serviceEntryVisibility: { applyToSidecars: false, policies: 1 } }),
    recommender,
    "Calls to its Service recommender, and calls straight to its pods, from pods in ambient mode pass its waypoint shop / waypoint, which applies waypoint-deny-frontend. Calls from sidecars, gateways and pods outside the mesh skip the waypoint. To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity, cluster.local/ns/shop/sa/waypoint. netatlas cannot tell whether a waypoint decides calls to its ServiceEntry legacy-vm: its ServiceEntry legacy-vm names the waypoint payments / waypoint-b of another namespace, which Istio skips where the mesh config's serviceEntryVisibility keeps the entry to its own namespace, and netatlas cannot tell what that setting does here.",
  ],
  // recommender's own Service and pods use no waypoint, so the waypoint takes only the calls to the ServiceEntries on
  // it, which the subject names alone, in the singular or the plural.
  [
    'a ServiceEntry alone on the waypoint',
    withServiceEntries(recommenderWithoutWaypoint(WAYPOINT_FOR_ALL), legacyVm()),
    recommender,
    'Calls to its ServiceEntry legacy-vm from pods in ambient mode pass its waypoint shop / waypoint, which applies no AuthorizationPolicy. Calls to its Service recommender, calls straight to its pods, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint.',
  ],
  [
    'two ServiceEntries alone on the waypoint',
    withServiceEntries(recommenderWithoutWaypoint(WAYPOINT_FOR_ALL), legacyVm(), serviceEntry('shop', 'legacy-db', { workloadSelector: { labels: { app: 'recommender' } } })),
    recommender,
    'Calls to its ServiceEntries legacy-db and legacy-vm from pods in ambient mode pass its waypoint shop / waypoint, which applies no AuthorizationPolicy. Calls to its Service recommender, calls straight to its pods, and calls from sidecars, gateways and pods outside the mesh, skip the waypoint.',
  ],
])("the panel's waypoint line %#: %s", (_n, r, id, expected) => expect(workloadDetail(clusterGraph(r), id, new Set())?.waypoint).toBe(expected));

// A line of the panel says which way in its call takes, where the callee has a waypoint: through the waypoint, whose
// policy at recommender's Service admits frontend, or straight to the pods, where recommender-frontend admits frontend
// and refuses the waypoint's identity, which every call through the waypoint carries.
it.each<[string, ClusterResources, DetailLine[]]>([
  ['through its waypoint', AT_SERVICE, [{ peer: 'shop / frontend', label: 'any request', kind: 'istio', note: 'through waypoint shop / waypoint, to Service recommender' }]],
  ['straight to its pods', withPolicies(WAYPOINT_SHOP, RECOMMENDER_FRONTEND), [{ peer: 'shop / frontend', label: 'any request', kind: 'istio', note: 'straight to its pods' }]],
  // The example of docs/istio-authorization-policies.md with Istio's remedy in place: frontend's line through the
  // waypoint, which both policies let in, and the waypoint's own line, with no note, since the waypoint calls the pods straight.
  [
    'through its waypoint, with the selector policy Istio advises, which lets the waypoint in too',
    AT_SERVICE_AND_REQUIRED,
    [
      { peer: 'shop / frontend', label: 'any request', kind: 'istio', note: 'through waypoint shop / waypoint, to Service recommender' },
      { peer: 'shop / waypoint', label: 'any request', kind: 'istio' },
    ],
  ],
  // The waypoint takes all traffic. waypoint-frontend lets frontend in whichever address it calls, and
  // recommender-at-service lets it in where it applies, so every way through the waypoint lets frontend in for any request.
  [
    'through its waypoint whichever address it calls, by the policy at the waypoint and the policy at its Service',
    withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_FRONTEND, RECOMMENDER_AT_SERVICE),
    [{ peer: 'shop / frontend', label: 'any request', kind: 'istio', note: 'through waypoint shop / waypoint' }],
  ],
])("recommender's callers in the panel, when frontend's calls get in %s", (_name, r, expected) => {
  expect(workloadDetail(clusterGraph(r), recommender, new Set())?.mayCallIt).toStrictEqual(expected);
});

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
