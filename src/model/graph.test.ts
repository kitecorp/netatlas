import { describe, expect, it } from 'vitest';
import { NO_AGENT_REASON, REASON, SETTINGS_REASON } from './cilium';
import { OUTSIDE } from './classes';
import { ccnp, CILIUM, cnp, validated, withCilium, withNodeAgent, withoutCiliumKinds, withoutNetworkPolicies, withSettings } from './fixtures/cilium';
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
import {
  ciliumRefusedEditNote,
  ciliumRefusedNote,
  clusterGraph,
  defaultHidden,
  mapPolicyLines,
  mapWarningLine,
  openText,
  protocolNote,
  workloadDetail,
  type DetailLine,
} from './graph';
import { mayNotReadText } from './format';
import { observedModel } from './observed';
import type { CiliumPolicyObject, CiliumPortRule, CiliumRule, ClusterResources, Mesh, PolicyRef } from './types';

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
    gateways: [gatewayObject('ingress', 'shop-ingress', { className: 'istio', labels: {}, listeners: [{ name: 'http', port: 80, protocol: 'HTTP', from: 'Same' }] })],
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
    withGateways(WAYPOINT_SHOP, gatewayObject('shop', 'edge-gw', { className: 'edge', labels: {}, listeners: [{ name: 'http', port: 80, protocol: 'HTTP', from: 'Same' }] })),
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
      cannotTell: [],
      refusedBy: [],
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
      cannotTell: [],
      refusedBy: [],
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
      cannotTell: [],
      refusedBy: [],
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
    // No rule lets cart take or make a call that has no port, such as ICMP, so there is nothing of that kind to list.
    protocols: [],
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
        withGateways(withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_FRONTEND), gatewayObject('shop', 'edge-gw', { className: 'edge', labels: {}, listeners: [{ name: 'http', port: 80, protocol: 'HTTP', from: 'Same' }] })),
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

// Cilium's policies on the map of a cluster that runs Cilium: shop's workloads and NetworkPolicies, with shop/client and
// the namespace legacy, which no policy selects.
describe('Cilium policies on the graph', () => {
  const client = 'shop/Deployment/client';
  const legacyClient = 'legacy/Deployment/client';
  const tcpPort = (port: number) => ({ ports: [{ port: String(port), protocol: 'TCP' }] });
  const names = (refs: readonly PolicyRef[]) => refs.map((r) => r.name);
  const nodeOf = (r: ClusterResources, id: string) => {
    const w = clusterGraph(r).namespaces.flatMap((n) => n.workloads).find((x) => x.id === id);
    if (!w) throw new Error(`no workload ${id}`);
    return w;
  };
  /**
   * The network's edges between two workloads as `[from, to, kind, label]`, with why netatlas cannot tell last on an edge
   * that carries it. Istio's lines are a layer of their own, so they are left out.
   */
  const networkEdges = (r: ClusterResources, from: string, to: string) =>
    clusterGraph(r)
      .edges.filter((e) => e.from === from && e.to === to && e.kind !== 'istio')
      .map((e) => [e.from, e.to, e.kind, e.label, ...(e.cannotTell === undefined ? [] : [e.cannotTell])]);

  const recommenderIn = cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ fromEndpoints: [app('client')], toPorts: [tcpPort(8080)] }] } });
  const cartIn = cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('frontend')], toPorts: [tcpPort(8080)] }] } });
  /** A NetworkPolicy that lets every pod of legacy into cart on TCP 8080. */
  const cartFromLegacy = networkPolicy('shop', 'cart-from-legacy', {
    podSelector: app('cart'),
    policyTypes: ['Ingress'],
    ingress: [{ from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'legacy' } } }], ports: [{ protocol: 'TCP', port: 8080 }] }],
  });
  /** A cluster-wide Cilium deny that refuses every pod of legacy on cart's TCP 8080. */
  const refuseLegacy = ccnp('refuse-legacy-to-cart', {
    spec: { endpointSelector: app('cart'), ingressDeny: [{ fromEndpoints: [{ matchLabels: { 'k8s:io.kubernetes.pod.namespace': 'legacy' } }], toPorts: [tcpPort(8080)] }] },
  });
  const legacyAllowed = withPolicies(CILIUM, cartFromLegacy);
  /** client's calls out decided by a rule with a field netatlas does not know. */
  const clientOutUnknown = withCilium(CILIUM, cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toFoo: [] }] } }));
  const HTTP_ON_8080: CiliumPortRule = { ports: [{ port: '8080', protocol: 'TCP' }], rules: { http: [{ method: 'GET', path: '/' }] } };
  /**
   * frontend letting client in through one rule per port entry given. Cilium marked it valid: netatlas does not repeat
   * Cilium's checks of rules on requests, so without that mark it could not tell whether Cilium takes it.
   */
  const frontendIn = (...toPorts: readonly CiliumPortRule[]) =>
    withCilium(CILIUM, validated(cnp('shop', 'frontend-in', { specs: toPorts.map((p) => ({ endpointSelector: app('frontend'), ingress: [{ fromEndpoints: [app('client')], toPorts: [p] }] })) })));
  /** A deny of cart's calls in, alone on recommender's calls in, with default deny turned off for them. */
  const recommenderRefuse = cnp('shop', 'recommender-refuse', { spec: { endpointSelector: app('recommender'), enableDefaultDeny: { ingress: false }, ingressDeny: [{ fromEndpoints: [app('cart')] }] } });
  /**
   * The sentence after the calls-in sentence of a workload a policy restricts for certain, where Cilium's allow-localhost
   * is at its default: Cilium lets each node into the pods on it ("Kubernetes will automatically allow all communication
   * from the local host of all local endpoints", Cilium's layer 3 page), so everything else is blocked but the node.
   */
  const NODE_CALLS = 'Cilium still lets its own node call it, unless a policy denies the node.';
  /** The Cilium cluster with no AuthorizationPolicy, so that Istio decides nothing about who may call cart. */
  const withoutIstioPolicies = (r: ClusterResources): ClusterResources => ({ ...r, authorizationPolicies: [] });
  /**
   * An object Cilium refuses whole: its second rule names both endpoints and addresses, so its first rule, which would
   * let client into cart, does nothing either.
   */
  const refusedBad = cnp('shop', 'bad', {
    specs: [
      { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('client')], toPorts: [tcpPort(8080)] }] },
      { endpointSelector: app('cart'), egress: [{ toEndpoints: [app('api')], toCIDR: ['203.0.113.0/24'] }] },
    ],
  });

  it('draws a call a Cilium policy lets in as a Cilium line', () => {
    expect(clusterGraph(withCilium(CILIUM, recommenderIn)).edges.filter((e) => e.to === recommender).map((e) => [e.from, e.to, e.kind, e.label])).toStrictEqual([
      [client, recommender, 'cilium', 'TCP 8080'],
    ]);
  });

  // Cilium enforces both kinds in one datapath: a call both kinds let in has a line of each, with the same label.
  it('draws one line for each kind of policy that lets a call in, and only the NetworkPolicy line when no Cilium policy does', () => {
    expect([networkEdges(withCilium(CILIUM, cartIn), frontend, cart), networkEdges(CILIUM, frontend, cart)]).toStrictEqual([
      [
        [frontend, cart, 'cilium', 'TCP 8080'],
        [frontend, cart, 'networkpolicy', 'TCP 8080'],
      ],
      [[frontend, cart, 'networkpolicy', 'TCP 8080']],
    ]);
  });

  // A Cilium deny wins over every allow, so the call a NetworkPolicy lets in is not drawn as allowed either.
  it("draws no line of either kind for a call a Cilium deny refuses, and names the deny among cart's refusers", () => {
    const refused = withCilium(legacyAllowed, refuseLegacy);
    expect([
      { lines: networkEdges(refused, legacyClient, cart), refusedBy: names(nodeOf(refused, cart).refusedBy) },
      { lines: networkEdges(legacyAllowed, legacyClient, cart), refusedBy: names(nodeOf(legacyAllowed, cart).refusedBy) },
    ]).toStrictEqual([
      { lines: [], refusedBy: ['refuse-legacy-to-cart'] },
      { lines: [[legacyClient, cart, 'networkpolicy', 'TCP 8080']], refusedBy: [] },
    ]);
  });

  it('draws a call netatlas cannot tell as a line that says why, and lists it on the side of the workload it is about', () => {
    expect({ lines: networkEdges(clientOutUnknown, client, recommender), cannotTell: nodeOf(clientOutUnknown, client).cannotTell }).toStrictEqual({
      lines: [[client, recommender, 'cilium', 'every port', 'it uses toFoo, which netatlas does not know']],
      cannotTell: [{ policy: { kind: 'CiliumNetworkPolicy', namespace: 'shop', name: 'client-out' }, reason: 'it uses toFoo, which netatlas does not know', side: 'egress' }],
    });
  });

  // Rules on requests let only the requests they match through, unless another rule opens the same port to every request.
  it('marks a Cilium line with HTTP rules as depending on the request, and not once another rule opens the port to every request', () => {
    const lines = (r: ClusterResources) =>
      clusterGraph(r)
        .edges.filter((e) => e.from === client && e.to === frontend && e.kind !== 'istio')
        .map((e) => [e.kind, e.label, e.depends ?? null]);
    expect([lines(frontendIn(HTTP_ON_8080)), lines(frontendIn(HTTP_ON_8080, tcpPort(8080)))]).toStrictEqual([
      [['cilium', 'TCP 8080', 'depends on the request']],
      [['cilium', 'TCP 8080', null]],
    ]);
  });

  // The rule turns default deny off, so it restricts nobody's calls in: recommender stays open, and the deny still refuses cart.
  it('keeps a workload open whose only Cilium rule denies some callers with default deny off, and names that policy as still refusing', () => {
    const w = nodeOf(withCilium(CILIUM, recommenderRefuse), recommender);
    expect({ open: w.open, openRefusers: names(w.openRefusers) }).toStrictEqual({ open: true, openRefusers: ['recommender-refuse'] });
  });

  it('closes a workload no policy selects when Cilium enforces always, and says the mode restricts it', () => {
    const marks = (r: ClusterResources) => {
      const w = nodeOf(r, recommender);
      return { open: w.open, ingressOpen: w.ingressOpen, allRestrictedByMode: w.allRestrictedByMode };
    };
    expect([marks(withSettings(CILIUM, { mode: 'always' })), marks(CILIUM)]).toStrictEqual([
      { open: false, ingressOpen: false, allRestrictedByMode: true },
      { open: true, ingressOpen: true, allRestrictedByMode: undefined },
    ]);
  });

  // In mode never Cilium lets every call through, yet a person must still find the policies that select a workload.
  // Istio's ALLOW policy on cart would still decide who gets in whatever Cilium's mode, so cart is taken without it.
  it('opens a workload when Cilium enforces nothing, and still names the NetworkPolicies that select it', () => {
    const cartOf = (r: ClusterResources) => {
      const w = nodeOf(r, cart);
      return { open: w.open, networkPolicies: names(w.policies.filter((p) => p.kind === 'NetworkPolicy')) };
    };
    const noIstio = withoutIstioPolicies(CILIUM);
    expect([cartOf(withSettings(noIstio, { mode: 'never' })), cartOf(noIstio)]).toStrictEqual([
      { open: true, networkPolicies: ['cart-allow'] },
      { open: false, networkPolicies: ['cart-allow'] },
    ]);
  });

  // Cilium's mode decides the network only: the sidecar still enforces cart-callers, which names cart's callers.
  it("keeps a workload closed when Cilium enforces nothing while an Istio ALLOW policy that names its callers selects it", () => {
    const w = nodeOf(withSettings(CILIUM, { mode: 'never' }), cart);
    expect({ open: w.open, networkPolicies: names(w.policies.filter((p) => p.kind === 'NetworkPolicy')) }).toStrictEqual({ open: false, networkPolicies: ['cart-allow'] });
  });

  // A kind netatlas may not read could hold what restricts any workload, so none is open.
  it('lists CiliumNetworkPolicies among what it may not read when the role refuses them, and opens no workload', () => {
    const refused: ClusterResources = { ...CILIUM, ciliumPolicies: [], readErrors: [...CILIUM.readErrors, { kind: 'ciliumnetworkpolicies', reason: 'forbidden' }] };
    const g = clusterGraph(refused);
    expect({ unreadable: g.unreadable, open: g.namespaces.flatMap((n) => n.workloads).filter((w) => w.open).map((w) => w.id) }).toStrictEqual({
      unreadable: ['ciliumnetworkpolicies'],
      open: [],
    });
  });

  // The kinds come in the order a person sees them everywhere: NetworkPolicies, then Cilium's two, then AuthorizationPolicies.
  it('lists the policy kinds it may not read in the order of the kinds of line, whatever order the reader gave them in', () => {
    const refused: ClusterResources = {
      ...CILIUM,
      networkPolicies: [],
      authorizationPolicies: [],
      ciliumPolicies: [],
      readErrors: (['authorizationpolicies', 'ciliumclusterwidenetworkpolicies', 'ciliumnetworkpolicies', 'networkpolicies'] as const).map((kind) => ({ kind, reason: 'forbidden' as const })),
    };
    expect(clusterGraph(refused).unreadable).toStrictEqual(['networkpolicies', 'ciliumnetworkpolicies', 'ciliumclusterwidenetworkpolicies', 'authorizationpolicies']);
  });

  // Cilium takes an object whole or not at all, and the NetworkPolicy beside it still decides.
  it("leaves cart's lines and what restricts it as its NetworkPolicy has them when Cilium refuses a policy one of whose rules is faulty", () => {
    const r = withCilium(CILIUM, refusedBad);
    const cartLines = clusterGraph(r)
      .edges.filter((e) => (e.from === cart || e.to === cart) && !e.from.startsWith('kube-system/') && !e.to.startsWith('kube-system/'))
      .map((e) => [e.from, e.to, e.kind, e.label]);
    expect({ lines: cartLines, restrictedBy: nodeOf(r, cart).restrictedBy }).toStrictEqual({
      lines: [
        [cart, api, 'istio', 'POST /pay'],
        [cart, api, 'networkpolicy', 'TCP 8443'],
        [frontend, cart, 'istio', 'GET /cart'],
        [frontend, cart, 'networkpolicy', 'TCP 8080'],
      ],
      restrictedBy: { ingress: [np('shop', 'cart-allow')], egress: [np('shop', 'cart-allow')] },
    });
  });

  // The mark lets the panel draw the unsure line apart without reading its note's words.
  it("lists a Cilium line in the panel with its kind, and a line netatlas cannot tell with why in its note and a mark of its own", () => {
    const recommenderCallers = workloadDetail(clusterGraph(withCilium(CILIUM, recommenderIn)), recommender, new Set())?.mayCallIt;
    const clientCalls = workloadDetail(clusterGraph(clientOutUnknown), client, new Set())?.itMayCall.filter((l) => l.peer === 'shop / recommender');
    expect({ recommenderCallers, clientCalls }).toStrictEqual({
      recommenderCallers: [{ peer: 'shop / client', label: 'TCP 8080', kind: 'cilium' }],
      clientCalls: [{ peer: 'shop / recommender', label: 'every port', kind: 'cilium', note: 'netatlas cannot tell: it uses toFoo, which netatlas does not know', cannotTell: true }],
    });
  });

  // A rule with ports and no peer lets anything in, or out, on its ports: the panel lists it as one line of the kind that
  // wrote the rule, as it draws the kind's other lines.
  // ICMP and other protocols without ports count for default deny and are listed in the panel, never drawn on the map.
  describe('calls with no port that a Cilium policy allows', () => {
    const protocolsOf = (r: ClusterResources, id: string) => workloadDetail(clusterGraph(r), id, new Set())?.protocols;
    /**
     * Cart and frontend with no NetworkPolicy, so that a Cilium policy alone decides cart's calls in and nothing restricts
     * frontend's calls out: once a rule restricts a side, Cilium refuses on it every ICMP type no rule allows.
     */
    const cartOpen = () => withoutNetworkPolicies(CILIUM, 'cart-allow', 'frontend-allow');
    /** Cart's calls in from these rules, which Cilium marked valid: netatlas does not repeat its checks of ICMP rules. */
    const pingRules = (...ingress: NonNullable<CiliumRule['ingress']>) => validated(cnp('shop', 'cart-in', { spec: { endpointSelector: app('cart'), ingress } }));
    const cartIn = (...ingress: NonNullable<CiliumRule['ingress']>) => withCilium(cartOpen(), pingRules(...ingress));
    const ICMP_8 = { fields: [{ type: 8 }] };
    const ICMPV6_128 = { fields: [{ type: 128, family: 'IPv6' }] };
    const FRONTEND_PING = { fromEndpoints: [app('frontend')], icmps: [ICMP_8] };
    const PING_ROW = { side: 'ingress', peer: 'shop / frontend', text: 'ICMP type 8' } as const;
    /** A cluster-wide deny of cart's calls in, with this one rule. */
    const cartDeny = (name: string, rule: NonNullable<CiliumRule['ingressDeny']>[number]) => validated(ccnp(name, { spec: { endpointSelector: app('cart'), ingressDeny: [rule] } }));

    it("lists the ICMP type a Cilium rule lets a caller in on, naming the caller as the panel's lines do, and nothing where no such rule is", () => {
      expect([protocolsOf(cartIn(FRONTEND_PING), cart), protocolsOf(cartOpen(), cart)]).toStrictEqual([[PING_ROW], []]);
    });

    it('lists the ICMP type a Cilium rule lets the workload call out on, toward the workload it calls', () => {
      const clientOut = withCilium(cartOpen(), validated(cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toEndpoints: [app('cart')], icmps: [ICMP_8] }] } })));
      expect([protocolsOf(clientOut, client), protocolsOf(CILIUM, client)]).toStrictEqual([[{ side: 'egress', peer: 'shop / cart', text: 'ICMP type 8' }], []]);
    });

    // "If any layer 4 policy is specified, then ICMP will be blocked unless it's related to a connection that is
    // otherwise allowed by the policy" (Cilium's layer 4 page), and a deny wins over every allow: frontend-allow restricts
    // frontend's calls out to TCP 8080 and DNS, so its echo request never leaves unless a rule of its own allows it.
    it("leaves out the ICMP type the caller's own calls out do not allow or a deny refuses, and lists it where both workloads' rules allow it", () => {
      const frontendRestricted = withoutNetworkPolicies(CILIUM, 'cart-allow');
      const frontendPings = validated(cnp('shop', 'frontend-ping', { spec: { endpointSelector: app('frontend'), egress: [{ toEndpoints: [app('cart')], icmps: [ICMP_8] }] } }));
      expect([
        protocolsOf(withCilium(frontendRestricted, pingRules(FRONTEND_PING)), cart),
        protocolsOf(withCilium(frontendRestricted, pingRules(FRONTEND_PING), frontendPings), cart),
        protocolsOf(withCilium(cartIn(FRONTEND_PING), cartDeny('no-frontend', { fromEndpoints: [app('frontend')] })), cart),
        protocolsOf(withCilium(cartIn(FRONTEND_PING), cartDeny('no-ping', FRONTEND_PING)), cart),
      ]).toStrictEqual([[], [PING_ROW], [], []]);
    });

    // The deny's own rule uses fromRequires, so netatlas cannot tell whether it selects cart: the row is listed as the
    // panel's other rows netatlas cannot tell are, with why.
    it('lists with why the ICMP type a deny may refuse', () => {
      const mayDeny = cartDeny('maybe-no-frontend', { fromEndpoints: [app('frontend')], fromRequires: [{ matchLabels: { team: 'a' } }] });
      expect(protocolsOf(withCilium(cartIn(FRONTEND_PING), mayDeny), cart)).toStrictEqual([{ ...PING_ROW, cannotTell: REASON.requires('fromRequires') }]);
    });

    // The rows come from the model, so the note proves the reason it carries is not empty.
    it("gives the note under a row netatlas cannot tell, with why, and none under a row it is sure of", () => {
      const mayDeny = cartDeny('maybe-no-frontend', { fromEndpoints: [app('frontend')], fromRequires: [{ matchLabels: { team: 'a' } }] });
      const notes = (r: ClusterResources) => (protocolsOf(r, cart) ?? []).map(protocolNote);
      expect([notes(withCilium(cartIn(FRONTEND_PING), mayDeny)), notes(cartIn(FRONTEND_PING))]).toStrictEqual([
        [`netatlas cannot tell: ${REASON.requires('fromRequires')}`],
        [undefined],
      ]);
    });

    // frontend-allow restricts frontend's calls out, and frontend's own rule that allows the echo uses toRequires, so
    // netatlas cannot tell whether it selects frontend: whether the echo leaves frontend rests on that rule alone.
    it("lists with the reason of the caller's own rule the ICMP type that rule only may let out", () => {
      const frontendMayPing = validated(
        cnp('shop', 'frontend-ping', { spec: { endpointSelector: app('frontend'), egress: [{ toEndpoints: [app('cart')], toRequires: [{ matchLabels: { team: 'a' } }], icmps: [ICMP_8] }] } }),
      );
      expect(protocolsOf(withCilium(withoutNetworkPolicies(CILIUM, 'cart-allow'), pingRules(FRONTEND_PING), frontendMayPing), cart)).toStrictEqual([
        { ...PING_ROW, cannotTell: REASON.requires('toRequires') },
      ]);
    });

    // An entry with ICMP types and no peer field holds for every peer (Cilium joins icmps into the ports, pkg/policy/l4.go),
    // so the row names every peer as the panel's line to or from anything does.
    it('lists the ICMP type a rule with no peer lets in as allowed from anything', () => {
      expect(protocolsOf(cartIn({ icmps: [ICMP_8] }), cart)).toStrictEqual([{ side: 'ingress', peer: 'Anything, in this cluster or outside it', text: 'ICMP type 8' }]);
    });

    // Both ends of the echo are in legacy, where no NetworkPolicy selects either: legacy's client sends it by its own
    // rule, and legacy's cart lets it in by its own. "Deny policies take precedence over allow policies" (Cilium's deny
    // page), on whichever side of the call the deny is.
    describe("a deny on the other workload's side of the call", () => {
      const legacyClient = 'legacy/Deployment/client', legacyCart = 'legacy/Deployment/cart';
      const legacyPolicy = (name: string, spec: CiliumRule) => validated(cnp('legacy', name, { spec }));
      const clientPings = legacyPolicy('client-ping', { endpointSelector: app('client'), egress: [{ toEndpoints: [app('cart')], icmps: [ICMP_8] }] });
      const cartPinged = legacyPolicy('cart-ping', { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('client')], icmps: [ICMP_8] }] });
      const TO_CART = { side: 'egress', peer: 'legacy / cart', text: 'ICMP type 8' } as const;

      it("leaves the row out of the caller's panel where a deny on the callee refuses it, with default deny on or off, and of the callee's panel where a deny on the caller does", () => {
        const cartRefuses = (rule: NonNullable<CiliumRule['ingressDeny']>[number], enableDefaultDeny?: CiliumRule['enableDefaultDeny']) =>
          legacyPolicy('cart-no-client', { endpointSelector: app('cart'), ...(enableDefaultDeny && { enableDefaultDeny }), ingressDeny: [rule] });
        const clientRefuses = legacyPolicy('client-no-cart', { endpointSelector: app('client'), enableDefaultDeny: { egress: false }, egressDeny: [{ toEndpoints: [app('cart')] }] });
        expect([
          protocolsOf(withCilium(CILIUM, clientPings, cartPinged, cartRefuses({ fromEndpoints: [app('client')] })), legacyClient),
          protocolsOf(withCilium(CILIUM, clientPings, cartPinged, cartRefuses({ fromEndpoints: [app('client')], icmps: [ICMP_8] })), legacyClient),
          protocolsOf(withCilium(CILIUM, clientPings, cartRefuses({ fromEndpoints: [app('client')] }, { ingress: false })), legacyClient),
          protocolsOf(withCilium(CILIUM, clientPings, cartPinged, clientRefuses), legacyCart),
        ]).toStrictEqual([[], [], [], []]);
      });

      // The callee's deny uses fromRequires, so netatlas cannot tell whether it selects cart.
      it("lists with why the row a deny on the callee may refuse, on the caller's panel", () => {
        const cartMayRefuse = legacyPolicy('cart-no-client', { endpointSelector: app('cart'), ingressDeny: [{ fromEndpoints: [app('client')], fromRequires: [{ matchLabels: { team: 'a' } }] }] });
        expect(protocolsOf(withCilium(CILIUM, clientPings, cartPinged, cartMayRefuse), legacyClient)).toStrictEqual([{ ...TO_CART, cannotTell: REASON.requires('fromRequires') }]);
      });

      // "If no layer 4 policy is specified for an endpoint, the endpoint is allowed to send and receive on all layer 4
      // ports and protocols including ICMP" (Cilium's layer 4 page): a rule that names client and no port lets the echo in.
      it("lists the row on the caller's panel where the callee's rule names the caller and no port, as a NetworkPolicy or a Cilium policy", () => {
        const byNetworkPolicy = withPolicies(
          withCilium(CILIUM, clientPings),
          networkPolicy('legacy', 'cart-from-client', { podSelector: app('cart'), policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: app('client') }] }] }),
        );
        const byCiliumPolicy = withCilium(CILIUM, clientPings, legacyPolicy('cart-from-client', { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('client')] }] }));
        expect([protocolsOf(byNetworkPolicy, legacyClient), protocolsOf(byCiliumPolicy, legacyClient)]).toStrictEqual([[TO_CART], [TO_CART]]);
      });
    });

    it('lists both of two rules for the same caller in the order of the rules', () => {
      expect(protocolsOf(cartIn(FRONTEND_PING, { fromEndpoints: [app('frontend')], icmps: [ICMPV6_128] }), cart)).toStrictEqual([
        PING_ROW,
        { side: 'ingress', peer: 'shop / frontend', text: 'ICMPv6 type 128' },
      ]);
    });

    // A rule that allows only ICMP still puts cart's calls in under default deny, and lets no port through.
    it('lists no port line from the caller an ICMP-only rule names', () => {
      const lines = workloadDetail(clusterGraph(cartIn(FRONTEND_PING)), cart, new Set())?.mayCallIt;
      expect(lines?.filter((l) => l.peer === 'shop / frontend' && l.kind !== 'istio')).toStrictEqual([]);
    });
  });

  it("lists the panel's line to or from anything with the kind of the policy whose rule has no peer: Cilium's, or a NetworkPolicy's", () => {
    const anythingLines = (r: ClusterResources, id: string, side: 'in' | 'out') => {
      const d = workloadDetail(clusterGraph(r), id, new Set());
      return (side === 'in' ? d?.mayCallIt : d?.itMayCall)?.filter((l) => l.peer === 'Anything, in this cluster or outside it');
    };
    const ciliumIn = withCilium(CILIUM, cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ toPorts: [tcpPort(8080)] }] } }));
    const ciliumOut = withCilium(CILIUM, cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toPorts: [tcpPort(443)] }] } }));
    const networkPolicyOut = withPolicies(CILIUM, networkPolicy('shop', 'client-out', { podSelector: app('client'), policyTypes: ['Egress'], egress: [{ ports: [{ protocol: 'TCP', port: 443 }] }] }));
    expect([
      anythingLines(ciliumIn, recommender, 'in'),
      anythingLines(withPolicies(CILIUM, peerless), recommender, 'in'),
      anythingLines(ciliumOut, client, 'out'),
      anythingLines(networkPolicyOut, client, 'out'),
    ]).toStrictEqual([
      [{ peer: 'Anything, in this cluster or outside it', label: 'TCP 8080', kind: 'cilium' }],
      [{ peer: 'Anything, in this cluster or outside it', label: 'TCP 8080', kind: 'networkpolicy' }],
      [{ peer: 'Anything, in this cluster or outside it', label: 'TCP 443', kind: 'cilium' }],
      [{ peer: 'Anything, in this cluster or outside it', label: 'TCP 443', kind: 'networkpolicy' }],
    ]);
  });

  // The panel's sentences and the lines above the map, in the words of a cluster that runs Cilium.
  describe("Cilium's words on the panel and above the map", () => {
    const summaryOf = (r: ClusterResources, id: string) => workloadDetail(clusterGraph(r), id, new Set())?.summary;
    const openTextOf = (r: ClusterResources, id: string) => workloadDetail(clusterGraph(r), id, new Set())?.open;
    /** The last characters of a text, as many as `end` has: the rows below pin how a sentence ends, which the plan gives. */
    const ending = (text: string | undefined, end: string) => text?.slice(-end.length);
    /** `r` as the reader gives it when netatlas's role may not list CiliumNetworkPolicies: none of that kind. */
    const ciliumNetworkPoliciesForbidden = (r: ClusterResources): ClusterResources => ({
      ...r,
      ciliumPolicies: [],
      readErrors: [...r.readErrors, { kind: 'ciliumnetworkpolicies', reason: 'forbidden' }],
    });
    /** A second deny on cart, of frontend's calls on TCP 8080, which cart-allow lets in. */
    const refuseShopFrontend = cnp('shop', 'refuse-shop-frontend-to-cart', { spec: { endpointSelector: app('cart'), ingressDeny: [{ fromEndpoints: [app('frontend')], toPorts: [tcpPort(8080)] }] } });
    /** A node label every control-plane node of a kubeadm or kind cluster carries. */
    const CONTROL_PLANE = { matchLabels: { 'node-role.kubernetes.io/control-plane': '' } };
    const nodesIn = ccnp('nodes-in', { spec: { nodeSelector: CONTROL_PLANE, ingress: [{ fromEntities: ['cluster'] }] } });
    /**
     * Cilium's words for the fault of refusedBad's second rule (pkg/policy/api/rule_validation.go:411-417 at v1.20.5). Cilium
     * walks a Go map of the rule's peer fields to find the two it names, so either may come first.
     */
    const refusedWords = (named: string) => [
      `${named}: Cilium refused this policy, so it does nothing: combining ToEndpoints and ToCIDR is not supported yet`,
      `${named}: Cilium refused this policy, so it does nothing: combining ToCIDR and ToEndpoints is not supported yet`,
    ];
    const ALWAYS = 'Cilium refuses every call that no policy allows, also for workloads no policy selects (policy enforcement mode always).';
    const UNREAD = "netatlas cannot read Cilium's settings (ConfigMap cilium-config), so it cannot tell what Cilium lets through.";
    const HOST = 'nodes-in: Host policy: netatlas does not evaluate policies for nodes yet.';

    // Cilium words appear only where the cluster serves Cilium's kinds.
    it("says that no NetworkPolicy or Cilium policy selects a workload where the cluster serves Cilium's kinds, and names NetworkPolicies alone elsewhere", () => {
      expect([summaryOf(CILIUM, recommender), summaryOf(withoutCiliumKinds(CILIUM), recommender), summaryOf(SHOP, recommender)]).toStrictEqual([
        'No NetworkPolicy or Cilium policy selects it, so the network lets everything reach it and it may call anything.',
        'No NetworkPolicy selects it, so the network lets everything reach it and it may call anything.',
        'No NetworkPolicy selects it, so the network lets everything reach it and it may call anything.',
      ]);
    });

    // Without the CiliumNetworkPolicies nothing can be said about either side, least of all that none selects it.
    it('names a Cilium policy that covers ingress as a NetworkPolicy is named, and says it cannot read CiliumNetworkPolicies when the role refuses them', () => {
      const r = withCilium(CILIUM, recommenderIn);
      expect([summaryOf(r, recommender), summaryOf(ciliumNetworkPoliciesForbidden(r), recommender)]).toStrictEqual([
        `Everything else is blocked from calling it, because recommender-in covers ingress. ${NODE_CALLS} It may call anything.`,
        "Cannot read CiliumNetworkPolicies: netatlas's role does not allow it.",
      ]);
    });

    // No Istio policy decides who may call cart here, so the summary is the network's sentences alone.
    it('ends the summary with the Cilium denies that refuse some of its calls, in the singular and the plural', () => {
      const oneDeny = withoutIstioPolicies(withCilium(legacyAllowed, refuseLegacy));
      const twoDenies = withoutIstioPolicies(withCilium(legacyAllowed, refuseLegacy, refuseShopFrontend));
      const ONE = ' refuse-legacy-to-cart also refuses some calls, whatever the other policies allow.';
      const TWO = ' refuse-legacy-to-cart and refuse-shop-frontend-to-cart also refuse some calls, whatever the other policies allow.';
      expect([ending(summaryOf(oneDeny, cart), ONE), ending(summaryOf(twoDenies, cart), TWO)]).toStrictEqual([ONE, TWO]);
    });

    it('ends the summary with what netatlas cannot tell a policy allows, out or in, and why', () => {
      const authenticated = withCilium(
        CILIUM,
        cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ fromEndpoints: [app('client')], toPorts: [tcpPort(8080)], authentication: { mode: 'required' } }] } }),
      );
      const OUT = ' netatlas cannot tell what client-out allows out: it uses toFoo, which netatlas does not know.';
      const IN = ' netatlas cannot tell what recommender-in allows in: it requires mutual authentication, which netatlas does not evaluate.';
      expect([ending(summaryOf(clientOutUnknown, client), OUT), ending(summaryOf(authenticated, recommender), IN)]).toStrictEqual([OUT, IN]);
    });

    it("says why a workload is open in a cluster that runs Cilium, naming the Cilium deny that still refuses some callers, or the Cilium policy that lets any caller in", () => {
      // A rule with ports and no peer lets any caller in on its ports; port 0 of any protocol is every port.
      const anyCaller = withCilium(CILIUM, cnp('shop', 'recommender-any', { spec: { endpointSelector: app('recommender'), ingress: [{ toPorts: [{ ports: [{ port: '0', protocol: 'ANY' }] }] }] } }));
      expect([openTextOf(CILIUM, recommender), openTextOf(withCilium(CILIUM, recommenderRefuse), recommender), openTextOf(anyCaller, recommender)]).toStrictEqual([
        'Open: no NetworkPolicy or Cilium policy restricts who may call it, and no ALLOW AuthorizationPolicy selects it.',
        'Open: no NetworkPolicy or Cilium policy restricts who may call it, and no ALLOW AuthorizationPolicy selects it, so Cilium lets in every call that recommender-refuse does not refuse.',
        'Open: its CiliumNetworkPolicy recommender-any lets any caller in on every port, and no ALLOW AuthorizationPolicy selects it.',
      ]);
    });

    // Mode always refuses every call no policy allows, so the side no policy selects lets nothing through. Whether the
    // panel also repeats the line above the map after its sentence is not settled, so either is taken.
    it('says a side no policy selects lets nothing through when Cilium always enforces, and anything in its default mode', () => {
      const recommenderOut = withPolicies(CILIUM, networkPolicy('shop', 'recommender-out', { podSelector: app('recommender'), policyTypes: ['Egress'] }));
      const IN_ONLY = `Everything else is blocked from calling it, because postgres-allow covers ingress. ${NODE_CALLS} It may call nothing.`;
      const OUT_ONLY = 'It may call nothing else, because recommender-out covers egress. Nothing may call it.';
      expect([
        summaryOf(withSettings(CILIUM, { mode: 'always' }), postgres),
        summaryOf(withSettings(recommenderOut, { mode: 'always' }), recommender),
        summaryOf(CILIUM, postgres),
        summaryOf(recommenderOut, recommender),
      ]).toStrictEqual([
        expect.toBeOneOf([IN_ONLY, `${IN_ONLY} ${ALWAYS}`]),
        expect.toBeOneOf([OUT_ONLY, `${OUT_ONLY} ${ALWAYS}`]),
        `Everything else is blocked from calling it, because postgres-allow covers ingress. ${NODE_CALLS} It may call anything.`,
        'It may call nothing else, because recommender-out covers egress. Anything may call it.',
      ]);
    });

    // Every page that shows why a workload is open passes the graph's own answer, so the words name Cilium where it runs.
    it("names Cilium in why a workload is open when given the graph's own word on whether the cluster serves Cilium's kinds", () => {
      const openOf = (r: ClusterResources) => {
        const g = clusterGraph(r);
        return { ciliumServed: g.ciliumServed, open: openText(nodeOf(r, recommender), g.ciliumServed) };
      };
      expect([openOf(CILIUM), openOf(SHOP)]).toStrictEqual([
        { ciliumServed: true, open: 'Open: no NetworkPolicy or Cilium policy restricts who may call it, and no ALLOW AuthorizationPolicy selects it.' },
        { ciliumServed: false, open: 'Open: no NetworkPolicy restricts who may call it, and no ALLOW AuthorizationPolicy selects it.' },
      ]);
    });

    // The line above the map says what Cilium's settings make of every line under it.
    it.each<[string, ClusterResources, readonly string[]]>([
      ['Cilium enforces in its default mode', CILIUM, []],
      ['Cilium always enforces', withSettings(CILIUM, { mode: 'always' }), [ALWAYS]],
      // A pod on the node's network has its node's identity, on which Cilium enforces nothing while the host firewall is off.
      [
        "Cilium always enforces and a workload runs on its node's network with the host firewall off",
        withSettings(withNodeAgent(CILIUM), { mode: 'always' }),
        ["Cilium refuses every call that no policy allows, also for workloads no policy selects but those on the node's network (policy enforcement mode always)."],
      ],
      ['Cilium never enforces', withSettings(CILIUM, { mode: 'never' }), ['Cilium enforces no policy in this cluster (policy enforcement mode never), so every call gets through, whatever the lines say.']],
      ["Cilium's audit mode is on", withSettings(CILIUM, { audit: true }), ['Cilium is in audit mode: it logs the calls the policies would refuse and lets them through.']],
      ["netatlas's role may not read Cilium's settings", withSettings(CILIUM, { state: 'forbidden' }), [UNREAD]],
      ["Cilium's settings ConfigMap is missing", withSettings(CILIUM, { state: 'missing' }), [UNREAD]],
      ["Cilium's settings hold a value Cilium would not take", withSettings(CILIUM, { state: 'unparsable' }), [UNREAD]],
      ["the Cilium agent's own flags set what the ConfigMap says", withSettings(CILIUM, { state: 'overridden' }), [UNREAD]],
      ["the cluster does not serve Cilium's kinds", SHOP, []],
    ])("gives the map's line on Cilium's settings when %s", (_case, r, expected) => {
      expect(mapPolicyLines(r, new Set())).toStrictEqual(expected);
    });

    // ccnp names a cluster-wide policy, which belongs to no namespace.
    it.each<[string, ClusterResources, readonly unknown[]]>([
      ['a policy Cilium refused', withCilium(CILIUM, refusedBad), [expect.toBeOneOf(refusedWords('shop / bad'))]],
      ['a cluster-wide policy Cilium refused', withCilium(CILIUM, ccnp('bad', { specs: refusedBad.specs })), [expect.toBeOneOf(refusedWords('bad'))]],
      // Where Cilium wrote why in the object's Valid condition, those are the words (operator/pkg/networkpolicy/validator.go:195 and :222).
      [
        'a policy whose Valid condition says why Cilium refused it',
        withCilium(
          CILIUM,
          cnp('shop', 'cart-auth', {
            spec: { endpointSelector: app('cart'), ingress: [{ fromEndpoints: [app('frontend')], authentication: { mode: 'required' } }] },
            status: { conditions: [{ type: 'Valid', status: 'False', message: 'mutual auth feature is disabled but an ingress auth rule is defined in policy' }] },
          }),
        ),
        ['shop / cart-auth: Cilium refused this policy, so it does nothing: mutual auth feature is disabled but an ingress auth rule is defined in policy'],
      ],
      ['a host policy', withCilium(CILIUM, nodesIn), [HOST]],
      // Several of each are named by the policy's name, whatever their namespace or the order they came in: by the line's
      // text, beta-bad would come before shop / alpha-bad.
      [
        'two refused policies and two host policies',
        withCilium(
          CILIUM,
          ccnp('nodes-out', { spec: { nodeSelector: CONTROL_PLANE, egress: [{ toEntities: ['cluster'] }] } }),
          ccnp('beta-bad', { specs: refusedBad.specs }),
          nodesIn,
          cnp('shop', 'alpha-bad', { specs: refusedBad.specs }),
        ),
        [
          expect.toBeOneOf(refusedWords('shop / alpha-bad')),
          expect.toBeOneOf(refusedWords('beta-bad')),
          HOST,
          'nodes-out: Host policy: netatlas does not evaluate policies for nodes yet.',
        ],
      ],
      // The line on the settings comes first, then each refused policy, then each host policy.
      ['the three together', withSettings(withCilium(CILIUM, nodesIn, refusedBad), { mode: 'always' }), [ALWAYS, expect.toBeOneOf(refusedWords('shop / bad')), HOST]],
    ])("gives the map's lines for %s", (_case, r, expected) => {
      expect(mapPolicyLines(r, new Set())).toStrictEqual(expected);
    });

    // The page draws the line above the map that warns from this value, not from the words of the lines: only Cilium's
    // modes that enforce nothing make every line on the map overstate what is refused.
    const NEVER = 'Cilium enforces no policy in this cluster (policy enforcement mode never), so every call gets through, whatever the lines say.';
    const AUDIT = 'Cilium is in audit mode: it logs the calls the policies would refuse and lets them through.';
    it.each<[string, ClusterResources, string | null]>([
      ['Cilium never enforces', withSettings(CILIUM, { mode: 'never' }), NEVER],
      ["Cilium's audit mode is on", withSettings(CILIUM, { audit: true }), AUDIT],
      ['Cilium enforces in its default mode', CILIUM, null],
      ['Cilium always enforces', withSettings(CILIUM, { mode: 'always' }), null],
      ["netatlas's role may not read Cilium's settings", withSettings(CILIUM, { state: 'forbidden' }), null],
      ['a refused policy and a host policy in the default mode', withCilium(CILIUM, refusedBad, nodesIn), null],
      ["the cluster does not serve Cilium's kinds", SHOP, null],
    ])("names the map's line that warns when %s", (_case, r, expected) => {
      expect(mapWarningLine(r)).toBe(expected);
    });

    it("names as the warning only the mode's line among the map's lines, not the refused and host policies' lines beside it", () => {
      const r = withSettings(withCilium(CILIUM, refusedBad, nodesIn), { mode: 'never' });
      expect({ warning: mapWarningLine(r), lines: mapPolicyLines(r, new Set()) }).toStrictEqual({ warning: NEVER, lines: [NEVER, expect.toBeOneOf(refusedWords('shop / bad')), HOST] });
    });
  });

  // netatlas never states as certain what it does not know: where a rule may or may not select a workload, a deny may
  // or may not refuse a call, or Cilium may enforce a policy netatlas cannot see, the box is neither open nor selected by
  // nothing, the panel says what netatlas cannot tell and why, and the call is a line with the cannot-tell mark.
  describe('what netatlas cannot tell, on the box, the panel and the lines', () => {
    const nodeAgent = 'shop/Deployment/node-agent';
    const cnpRef = (name: string): PolicyRef => ({ kind: 'CiliumNetworkPolicy', namespace: 'shop', name });
    const ccnpRef = (name: string): PolicyRef => ({ kind: 'CiliumClusterwideNetworkPolicy', namespace: '', name });
    const TEAM_A = { matchLabels: { team: 'a' } };
    const SIDE_ORDER = { ingress: 0, egress: 1 } as const;
    /** What netatlas cannot tell of a workload, calls in first, then by policy name; a setting names no policy and comes first. */
    const cannotTellOf = (r: ClusterResources, id: string) =>
      nodeOf(r, id).cannotTell.toSorted((a, b) => SIDE_ORDER[a.side] - SIDE_ORDER[b.side] || (a.policy?.name ?? '').localeCompare(b.policy?.name ?? ''));
    /** What the box says of a workload: open or not, each side, whether it reads as selected by nothing, what restricts it for certain, and what netatlas cannot tell. */
    const marksOf = (r: ClusterResources, id: string) => {
      const w = nodeOf(r, id);
      return {
        open: w.open,
        ingressOpen: w.ingressOpen,
        egressOpen: w.egressOpen,
        noPolicy: w.noPolicy,
        restrictedBy: { ingress: names(w.restrictedBy.ingress), egress: names(w.restrictedBy.egress) },
        cannotTell: cannotTellOf(r, id),
      };
    };
    const NOTHING_SURE = { ingress: [], egress: [] };
    /** client's lines to the Internet: kind, label, address and why netatlas cannot tell it, if it cannot. */
    const internetOf = (r: ClusterResources) =>
      clusterGraph(r)
        .edges.filter((e) => e.from === client && e.to === OUTSIDE)
        .map((e) => [e.kind, e.label, e.peer ?? null, e.cannotTell ?? null]);
    const summaryOf = (r: ClusterResources, id: string) => workloadDetail(clusterGraph(r), id, new Set())?.summary;
    /** The panel's sentence for a policy netatlas cannot tell on one side, as it ends every summary that has one. */
    const unsureNote = (policy: string, side: 'in' | 'out', reason: string) => `netatlas cannot tell what ${policy} allows ${side}: ${reason}.`;
    const UNSURE_BOTH = 'netatlas cannot tell what may call it or what it may call.';
    const UNSURE_IN = 'netatlas cannot tell what may call it. It may call anything.';
    const NO_POLICY = 'No NetworkPolicy or Cilium policy selects it, so the network lets everything reach it and it may call anything.';
    /** The panel's sentence for a workload on its node's network where Cilium's allow-localhost is at its default. */
    const REACHES_ITS_NODE = 'Cilium lets it reach the pods that run on its own node, unless a policy denies the node.';

    /** Under a custom label filter netatlas does not know whether `app` is among the labels Cilium's selectors see. */
    const filtered = withoutIstioPolicies(withSettings(CILIUM, { customLabels: true }));
    /** client's calls in decided by a rule that uses fromRequires, which Cilium 1.19 and later no longer read. */
    const clientRequires = withCilium(CILIUM, cnp('shop', 'client-in', { spec: { endpointSelector: app('client'), ingress: [{ fromRequires: [TEAM_A], fromEndpoints: [app('recommender')] }] } }));
    const unreadSettings = withSettings(CILIUM, { state: 'forbidden' });
    const RANGE = '203.0.113.0/24';
    /** A NetworkPolicy that lets every pod of shop out to RANGE on TCP 443. */
    const shopOut = networkPolicy('shop', 'shop-out', { podSelector: {}, policyTypes: ['Egress'], egress: [{ to: [{ ipBlock: { cidr: RANGE } }], ports: [{ protocol: 'TCP', port: 443 }] }] });
    /**
     * A host policy on both sides of every node, which the host firewall enforces on node-agent, on its node's network.
     * allow-localhost is policy, so that what node-agent may reach rests on the host policy alone.
     */
    const hostFirewallOn = withCilium(
      withSettings(withNodeAgent(CILIUM), { hostFirewall: true, allowLocalhost: 'policy' }),
      ccnp('nodes', { spec: { nodeSelector: {}, ingress: [{ fromEntities: ['cluster'] }], egress: [{ toEntities: ['cluster'] }] } }),
    );

    it("reads a workload a NetworkPolicy may select under Cilium's custom label filter as neither open nor selected by nothing, and says why on each side", () => {
      expect({ marks: marksOf(filtered, cart), summary: summaryOf(filtered, cart) }).toStrictEqual({
        marks: {
          open: false,
          ingressOpen: false,
          egressOpen: false,
          noPolicy: false,
          restrictedBy: NOTHING_SURE,
          cannotTell: [
            { policy: np('shop', 'cart-allow'), reason: REASON.filter, side: 'ingress' },
            { policy: np('shop', 'cart-allow'), reason: REASON.filter, side: 'egress' },
          ],
        },
        summary: `${UNSURE_BOTH} ${unsureNote('cart-allow', 'in', REASON.filter)} ${unsureNote('cart-allow', 'out', REASON.filter)}`,
      });
    });

    it('reads a workload a rule with fromRequires selects as neither open nor selected by nothing, and says it cannot tell its calls in', () => {
      expect({ marks: marksOf(clientRequires, client), summary: summaryOf(clientRequires, client) }).toStrictEqual({
        marks: {
          open: false,
          ingressOpen: false,
          egressOpen: true,
          noPolicy: false,
          restrictedBy: NOTHING_SURE,
          cannotTell: [{ policy: cnpRef('client-in'), reason: REASON.requires('fromRequires'), side: 'ingress' }],
        },
        summary: `${UNSURE_IN} ${unsureNote('client-in', 'in', REASON.requires('fromRequires'))}`,
      });
    });

    it("reads a workload on its node's network as neither open nor selected by nothing where the host firewall enforces a host policy, and says why on each side", () => {
      expect({ marks: marksOf(hostFirewallOn, nodeAgent), summary: summaryOf(hostFirewallOn, nodeAgent) }).toStrictEqual({
        marks: {
          open: false,
          ingressOpen: false,
          egressOpen: false,
          noPolicy: false,
          restrictedBy: NOTHING_SURE,
          cannotTell: [
            { policy: ccnpRef('nodes'), reason: REASON.hostPolicy, side: 'ingress' },
            { policy: ccnpRef('nodes'), reason: REASON.hostPolicy, side: 'egress' },
          ],
        },
        summary: `${UNSURE_BOTH} ${unsureNote('nodes', 'in', REASON.hostPolicy)} ${unsureNote('nodes', 'out', REASON.hostPolicy)}`,
      });
    });

    // allow-localhost only keeps the pods' policies from shutting the node out; the host policy may still restrict
    // node-agent's own calls out, so with allow-localhost at its default the panel still says only what it cannot tell.
    it("says it cannot tell what a workload on its node's network may call where a host policy may restrict it, and not that it reaches the pods on its node, with allow-localhost at its default", () => {
      expect(summaryOf(withSettings(hostFirewallOn, { allowLocalhost: 'always' }), nodeAgent)).toBe(
        `${UNSURE_BOTH} ${unsureNote('nodes', 'in', REASON.hostPolicy)} ${unsureNote('nodes', 'out', REASON.hostPolicy)}`,
      );
    });

    // Each pair a rule names gets a line, never none: a missing line is the map's sign for a refused call. The rule may
    // not select the workload, so every port may pass.
    it('draws a cannot-tell line for each pair a rule names where netatlas cannot tell whether the rule selects the workload, with why', () => {
      expect([
        networkEdges(filtered, frontend, cart),
        networkEdges(clientRequires, recommender, client),
        networkEdges(unreadSettings, frontend, cart),
        networkEdges(unreadSettings, cart, api),
      ]).toStrictEqual([
        [[frontend, cart, 'networkpolicy', 'every port', REASON.filter]],
        [[recommender, client, 'cilium', 'every port', REASON.requires('fromRequires')]],
        [[frontend, cart, 'networkpolicy', 'every port', SETTINGS_REASON]],
        [[cart, api, 'networkpolicy', 'every port', SETTINGS_REASON]],
      ]);
    });

    // Cilium lets the node into each pod on it whatever its rules say (allow-localhost, always by default), and a pod on
    // the node's network calls as its node, so its call into cart passes on cart's node and nowhere else. Every Cilium
    // cluster runs several workloads on the node's network (the agent, the proxy, exporters): a line from each into every
    // restricted workload would bury the map and take every green box, so the map draws none that no rule names, cart's
    // box stays as it is, and node-agent's own panel says what it may reach.
    describe("a workload on its node's network", () => {
      const onNode = withNodeAgent(CILIUM);
      const byPolicy = withSettings(onNode, { allowLocalhost: 'policy' });
      const asPod: ClusterResources = { ...onNode, pods: onNode.pods.map((p) => (p.workload.name === 'node-agent' ? { ...p, hostNetwork: false } : p)) };

      it('draws no line from it into a pod a policy restricts that no rule names it for, and leaves that pod as it is without it', () => {
        expect({ lines: networkEdges(onNode, nodeAgent, cart), cart: marksOf(onNode, cart) }).toStrictEqual({
          lines: [],
          cart: { open: false, ingressOpen: false, egressOpen: false, noPolicy: false, restrictedBy: { ingress: ['cart-allow'], egress: ['cart-allow'] }, cannotTell: [] },
        });
      });

      it("says on its panel that Cilium lets it reach the pods on its own node, and not where allow-localhost is policy or where it is an ordinary pod", () => {
        expect([summaryOf(onNode, nodeAgent), summaryOf(byPolicy, nodeAgent), summaryOf(asPod, nodeAgent)]).toStrictEqual([`${NO_POLICY} ${REACHES_ITS_NODE}`, NO_POLICY, NO_POLICY]);
      });
    });

    /** A deny of every caller of client, in a policy that turns default deny off for calls in. */
    const clientClosed = withCilium(CILIUM, cnp('shop', 'client-closed', { spec: { endpointSelector: app('client'), enableDefaultDeny: { ingress: false }, ingressDeny: [{ fromEntities: ['all'] }] } }));
    /** The usual base policy: refuse TCP 22 from everyone, on every pod, default deny off. */
    const noSsh = withCilium(CILIUM, ccnp('no-ssh', { spec: { endpointSelector: {}, enableDefaultDeny: { ingress: false }, ingressDeny: [{ toPorts: [tcpPort(22)] }] } }));

    // Deny policies take precedence over allow policies (Cilium's deny page), whether or not they name a peer.
    it('closes a workload a deny refuses every caller of on every port, and names a deny of some ports among an open workload\'s refusers', () => {
      const refusals = (r: ClusterResources, id: string) => {
        const w = nodeOf(r, id);
        return { open: w.open, ingressOpen: w.ingressOpen, egressOpen: w.egressOpen, refusedBy: names(w.refusedBy), openRefusers: names(w.openRefusers) };
      };
      expect([refusals(clientClosed, client), refusals(noSsh, recommender)]).toStrictEqual([
        { open: false, ingressOpen: false, egressOpen: true, refusedBy: ['client-closed'], openRefusers: [] },
        { open: true, ingressOpen: true, egressOpen: true, refusedBy: ['no-ssh'], openRefusers: ['no-ssh'] },
      ]);
    });

    it('says nothing may call a workload a deny refuses every caller of, naming the deny', () => {
      expect(summaryOf(clientClosed, client)).toBe('Nothing may call it, because client-closed refuses every call in. It may call anything.');
    });

    // "Anything may call it" beside "also refuses some calls" contradicts itself; what is left after the deny is what anything may do.
    it('says anything else may call an open workload a deny refuses some calls to, and that it may call anything else where a deny refuses some of its calls out', () => {
      const deny = (name: string) => `${name} also refuses some calls, whatever the other policies allow.`;
      const clientAny = networkPolicy('shop', 'client-any', { podSelector: app('client'), policyTypes: ['Ingress'], ingress: [{}] });
      const noLegacy = ccnp('no-legacy', {
        spec: { endpointSelector: app('client'), enableDefaultDeny: { ingress: false }, ingressDeny: [{ fromEndpoints: [{ matchLabels: { 'k8s:io.kubernetes.pod.namespace': 'legacy' } }] }] },
      });
      const clientRefuseOut = cnp('shop', 'client-refuse-out', { spec: { endpointSelector: app('client'), enableDefaultDeny: { egress: false }, egressDeny: [{ toEndpoints: [app('recommender')] }] } });
      expect([
        summaryOf(noSsh, recommender),
        summaryOf(withCilium(CILIUM, recommenderRefuse), recommender),
        summaryOf(withCilium(withPolicies(CILIUM, clientAny), noLegacy), client),
        summaryOf(withCilium(CILIUM, clientRefuseOut), client),
      ]).toStrictEqual([
        `Anything else may call it. It may call anything. ${deny('no-ssh')}`,
        `Anything else may call it. It may call anything. ${deny('recommender-refuse')}`,
        `Anything else may call it, because client-any covers ingress and lets any caller in on every port. It may call anything. ${deny('no-legacy')}`,
        `Anything may call it. It may call anything else. ${deny('client-refuse-out')}`,
      ]);
    });

    // "world ... Allowing to world is identical to allowing to CIDR 0.0.0.0/0" (Cilium's layer 3 page), and a deny wins.
    // netatlas does not repeat Cilium's checks of address ranges, so each policy here is one Cilium marked valid.
    it('draws no line to the Internet that a deny of world or of the same range refuses, and marks one a deny may refuse as one netatlas cannot tell', () => {
      const toRange = validated(cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toCIDR: [RANGE], toPorts: [tcpPort(443)] }] } }));
      const denyOf = (name: string, rule: NonNullable<CiliumRule['egressDeny']>[number]) =>
        validated(ccnp(name, { spec: { endpointSelector: {}, enableDefaultDeny: { ingress: false, egress: false }, egressDeny: [rule] } }));
      const internet = (...policies: readonly CiliumPolicyObject[]) => internetOf(withCilium(CILIUM, toRange, ...policies));
      expect([
        internet(),
        internet(denyOf('no-world', { toEntities: ['world'] })),
        internet(denyOf('no-range', { toCIDR: [RANGE] })),
        internet(denyOf('maybe-no-range', { toCIDR: [RANGE], toRequires: [TEAM_A] })),
      ]).toStrictEqual([[['cilium', 'TCP 443', RANGE, null]], [], [], [['cilium', 'TCP 443', RANGE, REASON.requires('toRequires')]]]);
    });

    // The entity cluster holds the API server, whose address may be outside the cluster ("cluster ... as well as the
    // host, remote-node, init, ingress, health, and kube-apiserver entities", Cilium's layer 3 page): a call to the
    // Internet may pass, so it is a line netatlas cannot tell, named by the entity as a line to world is.
    it('draws a cannot-tell line to the Internet for a rule that allows the entity cluster or kube-apiserver, with why', () => {
      const internet = (entity: string) => internetOf(withCilium(CILIUM, cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toEntities: [entity] }] } })));
      expect([internet('cluster'), internet('kube-apiserver')]).toStrictEqual([
        [['cilium', 'every port', 'cluster', REASON.holdsApiServer('cluster')]],
        [['cilium', 'every port', 'kube-apiserver', REASON.apiServer]],
      ]);
    });

    // A pod on the node's network has the node's identity, on which Cilium enforces nothing while the host firewall is
    // off, whatever the mode (pkg/policy/repository.go:398-400 at v1.20.5); with the firewall on netatlas cannot tell.
    it("leaves a workload on its node's network open in Cilium's mode always while the host firewall is off, cannot tell while it is on, and restricts an ordinary pod", () => {
      const always = withSettings(withNodeAgent(CILIUM), { mode: 'always' });
      const firewallOn = withSettings(always, { hostFirewall: true });
      const modeMarks = (r: ClusterResources, id: string) => {
        const w = nodeOf(r, id);
        return { open: w.open, ingressOpen: w.ingressOpen, egressOpen: w.egressOpen, allRestrictedByMode: w.allRestrictedByMode };
      };
      const HOST_ALWAYS = REASON.hostAlways('shop / node-agent');
      expect({
        marks: [modeMarks(always, nodeAgent), modeMarks(firewallOn, nodeAgent), modeMarks(always, recommender)],
        cannotTell: [cannotTellOf(always, nodeAgent), cannotTellOf(firewallOn, nodeAgent)],
        summary: [summaryOf(always, nodeAgent), summaryOf(firewallOn, nodeAgent)],
      }).toStrictEqual({
        marks: [
          { open: true, ingressOpen: true, egressOpen: true, allRestrictedByMode: undefined },
          { open: false, ingressOpen: false, egressOpen: false, allRestrictedByMode: undefined },
          { open: false, ingressOpen: false, egressOpen: false, allRestrictedByMode: true },
        ],
        cannotTell: [
          [],
          [
            { reason: HOST_ALWAYS, side: 'ingress' },
            { reason: HOST_ALWAYS, side: 'egress' },
          ],
        ],
        // With the firewall on, mode always restricts the node's own calls out to what its host policies allow, so
        // reaching the pods of its node is no longer sure; the reason names the workload as it is written.
        summary: [`${NO_POLICY} ${REACHES_ITS_NODE}`, `${UNSURE_BOTH} ${HOST_ALWAYS}.`],
      });
    });

    // Cilium's agent may run under another name, as in a managed dataplane, so
    // where a Cilium kind holds a policy and no agent is found, every side may be as the policies say or not at all.
    it('reads a workload a Cilium policy selects as neither open nor selected by nothing where netatlas finds no Cilium agent it knows, and says so above the map', () => {
      const r = withCilium({ ...CILIUM, enforcer: 'Calico' }, cnp('shop', 'client-in', { spec: { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('recommender')] }] } }));
      const w = nodeOf(r, client);
      expect({
        marks: { open: w.open, ingressOpen: w.ingressOpen, egressOpen: w.egressOpen, noPolicy: w.noPolicy, cannotTell: cannotTellOf(r, client) },
        lines: mapPolicyLines(r, new Set()),
      }).toStrictEqual({
        marks: {
          open: false,
          ingressOpen: false,
          egressOpen: false,
          noPolicy: false,
          cannotTell: [
            { reason: NO_AGENT_REASON, side: 'ingress' },
            { reason: NO_AGENT_REASON, side: 'egress' },
          ],
        },
        lines: ['netatlas found no Cilium agent it knows in this cluster, so it cannot tell what Cilium lets through.'],
      });
    });

    // Right after an upgrade, until the role is updated, a cluster-wide deny netatlas cannot read may refuse any line.
    it('keeps every network line where the role may not list a Cilium kind, each marked as one netatlas cannot tell, naming the kinds it may not read', () => {
      const refusing = (...kinds: readonly ('ciliumnetworkpolicies' | 'ciliumclusterwidenetworkpolicies')[]): ClusterResources => ({
        ...CILIUM,
        readErrors: [...CILIUM.readErrors, ...kinds.map((kind) => ({ kind, reason: 'forbidden' as const }))],
      });
      const oneKind = refusing('ciliumclusterwidenetworkpolicies'), bothKinds = refusing('ciliumnetworkpolicies', 'ciliumclusterwidenetworkpolicies');
      const reasons = (r: ClusterResources) => [...new Set(clusterGraph(r).edges.filter((e) => e.kind !== 'istio').map((e) => e.cannotTell ?? null))];
      expect({
        lines: [networkEdges(oneKind, frontend, cart), networkEdges(bothKinds, frontend, cart)],
        reasons: [reasons(oneKind), reasons(CILIUM)],
      }).toStrictEqual({
        lines: [
          [[frontend, cart, 'networkpolicy', 'TCP 8080', mayNotReadText(['ciliumclusterwidenetworkpolicies'])]],
          [[frontend, cart, 'networkpolicy', 'TCP 8080', mayNotReadText(['ciliumnetworkpolicies', 'ciliumclusterwidenetworkpolicies'])]],
        ],
        reasons: [[mayNotReadText(['ciliumclusterwidenetworkpolicies'])], [null]],
      });
    });

    // Cilium's agent keeps the rules it took before and only drops them on a restart (pkg/policy/k8s/cilium_network_policy.go:140-146
    // at v1.20.5), so a policy refused after an edit may still restrict client; one refused in its first version never did.
    /** The Cilium cluster with client-in, which Cilium refused at this generation of the object. */
    const refusedAt = (generation: number) => {
      const p = cnp('shop', 'client-in', {
        spec: { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('recommender')] }] },
        status: { conditions: [{ type: 'Valid', status: 'False', message: 'port must be specified' }] },
      });
      return withCilium(CILIUM, { ...p, metadata: { ...p.metadata, generation } });
    };

    it('cannot tell what a policy Cilium refused after an edit does to the workload it selects, and reads one refused from its first version as doing nothing', () => {
      expect({ marks: [marksOf(refusedAt(2), client), marksOf(refusedAt(1), client)], summary: summaryOf(refusedAt(2), client) }).toStrictEqual({
        marks: [
          { open: false, ingressOpen: false, egressOpen: true, noPolicy: false, restrictedBy: NOTHING_SURE, cannotTell: [{ policy: cnpRef('client-in'), reason: REASON.earlierVersion, side: 'ingress' }] },
          { open: true, ingressOpen: true, egressOpen: true, noPolicy: true, restrictedBy: NOTHING_SURE, cannotTell: [] },
        ],
        summary: `${UNSURE_IN} ${unsureNote('client-in', 'in', REASON.earlierVersion)}`,
      });
    });

    // The line above the map for a policy refused after an edit says Cilium may still enforce the version before; only
    // one refused in its first version does nothing.
    it('names above the map a policy Cilium refused after an edit as one it may still enforce the version before of, and one refused in its first version as doing nothing', () => {
      expect([mapPolicyLines(refusedAt(2), new Set()), mapPolicyLines(refusedAt(1), new Set())]).toStrictEqual([
        [`shop / client-in: ${ciliumRefusedEditNote('port must be specified')}`],
        [`shop / client-in: ${ciliumRefusedNote('port must be specified')}`],
      ]);
    });

    // Cilium's operator writes the Valid condition and can be set not to, and netatlas does not repeat the agent's checks
    // of ICMP rules, so until Cilium says it takes the policy netatlas cannot tell that it does anything.
    it('cannot tell what a policy with ICMP rules and no Valid condition does to the workload it selects, and is sure of it once Cilium marks it valid', () => {
      const ping = cnp('shop', 'client-in', { spec: { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('recommender')], icmps: [{ fields: [{ type: 8 }] }] }] } });
      const notJudged: CiliumPolicyObject = Object.fromEntries(Object.entries(ping).filter(([k]) => k !== 'status')) as CiliumPolicyObject;
      expect([marksOf(withCilium(CILIUM, notJudged), client), marksOf(withCilium(CILIUM, validated(ping)), client)]).toStrictEqual([
        {
          open: false,
          ingressOpen: false,
          egressOpen: true,
          noPolicy: false,
          restrictedBy: NOTHING_SURE,
          cannotTell: [{ policy: cnpRef('client-in'), reason: REASON.notJudged('ICMP rules'), side: 'ingress' }],
        },
        { open: false, ingressOpen: false, egressOpen: true, noPolicy: false, restrictedBy: { ingress: ['client-in'], egress: [] }, cannotTell: [] },
      ]);
    });

    // Cilium can be set to ignore NetworkPolicies: they still select workloads, and a person needs to see why they do nothing.
    it('says the NetworkPolicies that select a workload do nothing where Cilium does not enforce NetworkPolicies, on the panel and above the map, and gives no such line by default', () => {
      const off = withoutIstioPolicies(withSettings(CILIUM, { k8sNetworkPolicy: false }));
      expect({ summary: summaryOf(off, cart), lines: [mapPolicyLines(off, new Set()), mapPolicyLines(withoutIstioPolicies(CILIUM), new Set())] }).toStrictEqual({
        summary: 'Anything may call it. It may call anything. Cilium does not enforce NetworkPolicies in this cluster (enable-k8s-networkpolicy is false), so cart-allow does nothing.',
        lines: [['Cilium does not enforce NetworkPolicies in this cluster (enable-k8s-networkpolicy is false), so they do nothing.'], []],
      });
    });

    // With allow-localhost policy the node gets in only where a rule lets it, so everything else is blocked indeed.
    it('says nothing of its own node calling a workload a policy restricts where allow-localhost is policy', () => {
      expect(summaryOf(withSettings(withCilium(CILIUM, recommenderIn), { allowLocalhost: 'policy' }), recommender)).toBe(
        'Everything else is blocked from calling it, because recommender-in covers ingress. It may call anything.',
      );
    });

    // Where a side may be restricted by settings netatlas cannot read, or by an agent it does not know, the side is
    // neither open nor closed: the summary says it cannot tell, and the line above the map says why.
    it("says it cannot tell either side, and nothing that lets everything through, with Cilium's settings unread or no Cilium agent known", () => {
      const noAgent = withCilium({ ...CILIUM, enforcer: 'Calico' }, cnp('shop', 'client-in', { spec: { endpointSelector: app('client'), ingress: [{ fromEndpoints: [app('recommender')] }] } }));
      expect([summaryOf(unreadSettings, recommender), summaryOf(noAgent, client)]).toStrictEqual([UNSURE_BOTH, UNSURE_BOTH]);
    });

    // The entity host lets node-agent in only from client's own node, and netatlas does not know which node either runs
    // on: the panel says so once, naming the policy.
    it('says once why it cannot tell what a rule that allows the entity host lets in from a workload on its node\'s network', () => {
      const r = withCilium(withNodeAgent(CILIUM), cnp('shop', 'client-in', { spec: { endpointSelector: app('client'), ingress: [{ fromEntities: ['host'] }] } }));
      expect(summaryOf(r, client)).toBe(
        `Everything else is blocked from calling it, because client-in covers ingress. ${NODE_CALLS} It may call anything. ${unsureNote('client-in', 'in', REASON.hostNetwork('shop / node-agent'))}`,
      );
    });

    // A cluster-wide deny of the private range beside an allow of every address on TCP 443, the usual guard of the cloud
    // metadata address: the deny takes part of what the line allows, so the panel names it, and the line keeps the allow.
    it('names a deny of part of the range a line to the Internet allows among the refusers, and keeps the line', () => {
      const r = withCilium(
        CILIUM,
        validated(cnp('shop', 'client-out', { spec: { endpointSelector: app('client'), egress: [{ toCIDR: ['0.0.0.0/0'], toPorts: [tcpPort(443)] }] } })),
        validated(ccnp('no-private', { spec: { endpointSelector: {}, enableDefaultDeny: { ingress: false, egress: false }, egressDeny: [{ toCIDR: ['10.0.0.0/8'] }] } })),
      );
      expect({
        refusedBy: names(nodeOf(r, client).refusedBy),
        summary: summaryOf(r, client),
        internet: internetOf(r),
      }).toStrictEqual({
        refusedBy: ['no-private'],
        summary: 'It may call nothing else, because client-out covers egress. Anything may call it. no-private also refuses some calls, whatever the other policies allow.',
        internet: [['cilium', 'TCP 443', '0.0.0.0/0', null]],
      });
    });

    // Unread settings may hold enable-k8s-networkpolicy false and mode always, which refuse the NetworkPolicy's address;
    // a Cilium policy's own allow holds in every setting. Both select every pod of shop, which no label filter changes.
    it("marks a NetworkPolicy's line to the Internet as one netatlas cannot tell while Cilium's settings are unread, and keeps a Cilium policy's own line certain", () => {
      const byNetworkPolicy = withPolicies(unreadSettings, shopOut);
      const byCiliumPolicy = withCilium(unreadSettings, validated(cnp('shop', 'shop-out', { spec: { endpointSelector: {}, egress: [{ toCIDR: [RANGE], toPorts: [tcpPort(443)] }] } })));
      expect([internetOf(byNetworkPolicy), internetOf(byCiliumPolicy)]).toStrictEqual([
        [['networkpolicy', 'TCP 443', RANGE, SETTINGS_REASON]],
        [['cilium', 'TCP 443', RANGE, null]],
      ]);
    });

    // Calico enforces the NetworkPolicy, but Cilium's agent may run under another name, as in a managed dataplane, with
    // settings that refuse the address; with the agent found and its settings read, the line is certain.
    it("marks a NetworkPolicy's line to the Internet with the missing agent's reason where no Cilium agent is known, and keeps it certain with the agent found", () => {
      const withShopOut = (r: ClusterResources) => withPolicies(withCilium(r, recommenderIn), shopOut);
      expect([internetOf(withShopOut({ ...CILIUM, enforcer: 'Calico' })), internetOf(withShopOut(CILIUM))]).toStrictEqual([
        [['networkpolicy', 'TCP 443', RANGE, NO_AGENT_REASON]],
        [['networkpolicy', 'TCP 443', RANGE, null]],
      ]);
    });

    // The sentence about the node is about calls in: it follows what the summary says of calls in and comes before what
    // it says of calls out, and where one sentence says both directions it follows that sentence.
    describe('the sentence that its own node may still call it', () => {
      const both = cnp('shop', 'recommender-both', {
        spec: { endpointSelector: app('recommender'), ingress: [{ fromEndpoints: [app('client')], toPorts: [tcpPort(8080)] }], egress: [{ toEndpoints: [app('cart')] }] },
      });
      const recommenderOut = cnp('shop', 'recommender-out', { spec: { endpointSelector: app('recommender'), egress: [{ toEndpoints: [app('cart')] }] } });
      /** An egress rule with toRequires, which Cilium 1.19 and later no longer read, so netatlas cannot tell what it allows. */
      const recommenderOutRequires = cnp('shop', 'recommender-out', { spec: { endpointSelector: app('recommender'), egress: [{ toRequires: [TEAM_A], toEndpoints: [app('cart')] }] } });
      const recommenderInRequires = cnp('shop', 'recommender-in', { spec: { endpointSelector: app('recommender'), ingress: [{ fromRequires: [TEAM_A], fromEndpoints: [app('client')] }] } });
      const closedOut = cnp('shop', 'recommender-closed-out', { spec: { endpointSelector: app('recommender'), enableDefaultDeny: { egress: false }, egressDeny: [{ toEntities: ['all'] }] } });
      /** The entity all holds the node too, so this deny refuses the node's calls with every other caller's. */
      const closedIn = cnp('shop', 'recommender-closed-in', { spec: { endpointSelector: app('recommender'), enableDefaultDeny: { ingress: false }, ingressDeny: [{ fromEntities: ['all'] }] } });
      const OUT_UNSURE = unsureNote('recommender-out', 'out', REASON.requires('toRequires'));

      it.each<[string, readonly CiliumPolicyObject[], string]>([
        ['one policy covers both directions', [both], `Everything else is blocked in both directions, because recommender-both covers ingress and egress. ${NODE_CALLS}`],
        [
          'two policies cover a direction each',
          [recommenderIn, recommenderOut],
          `Everything else is blocked in both directions: recommender-in covers ingress and recommender-out covers egress. ${NODE_CALLS}`,
        ],
        [
          'a deny refuses every call out',
          [recommenderIn, closedOut],
          `Everything else is blocked from calling it, because recommender-in covers ingress. ${NODE_CALLS} It may call nothing, because recommender-closed-out refuses every call out.`,
        ],
        [
          'netatlas cannot tell its calls out',
          [recommenderIn, recommenderOutRequires],
          `Everything else is blocked from calling it, because recommender-in covers ingress. ${NODE_CALLS} netatlas cannot tell what it may call. ${OUT_UNSURE}`,
        ],
      ])('says it after what it says of calls in where %s', (_case, policies, expected) => {
        expect(summaryOf(withCilium(CILIUM, ...policies), recommender)).toBe(expected);
      });

      // What may call it is unknown, so nothing is said of the node either.
      it('says it cannot tell what may call a workload and that it may call nothing where a deny refuses every call out', () => {
        expect(summaryOf(withCilium(CILIUM, recommenderInRequires, closedOut), recommender)).toBe(
          `netatlas cannot tell what may call it. It may call nothing, because recommender-closed-out refuses every call out. ${unsureNote('recommender-in', 'in', REASON.requires('fromRequires'))}`,
        );
      });

      // recommender-in restricts calls in for certain, which alone brings the sentence (the row above where netatlas
      // cannot tell its calls out); a deny of the entity all refuses the node with everything else, so the sentence would be false.
      it('says nothing may call a workload a deny of every caller refuses, says nothing of its node, and that it cannot tell what it may call', () => {
        expect(summaryOf(withCilium(CILIUM, recommenderIn, closedIn, recommenderOutRequires), recommender)).toBe(
          `Nothing may call it, because recommender-closed-in refuses every call in. netatlas cannot tell what it may call. ${OUT_UNSURE}`,
        );
      });
    });
  });
});
