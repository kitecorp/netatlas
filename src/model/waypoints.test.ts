import { describe, expect, it } from 'vitest';
import { compareText, podClasses } from './classes';
import {
  AMBIENT_SHOP,
  deployment,
  endpointSlice,
  gateway,
  ISTIO_WAYPOINT_CLASS,
  LEGACY_VM_FRONTEND,
  legacyOf,
  legacyVm,
  legacyVmOnPaymentsWaypoint,
  recommenderAs,
  recommenderWithoutWaypoint,
  service,
  serviceEntry,
  SHOP,
  WAYPOINT_DENY_FRONTEND,
  WAYPOINT_FOR_ALL,
  WAYPOINT_SHOP,
  withEndpointSlices,
  withGateways,
  withMeshConfig,
  withPodIps,
  withPolicies,
  withServiceEntries,
  withServices,
  type GatewayOptions,
} from './fixtures/shop';
import type {
  AuthorizationPolicyObject,
  ClusterResources,
  EndpointSliceInfo,
  GatewayClassInfo,
  GatewayListener,
  Labels,
  MeshSettings,
  PodInfo,
  ServiceEntryObject,
  ServiceInfo,
} from './types';
import {
  ambientWaysIn,
  coveredWorkloads,
  podBinding,
  serviceBinding,
  serviceEntriesWithoutWaypoint,
  serviceEntryBinding,
  targetOutcomes,
  waypointDepends,
  waypointIdentities,
  workloadWays,
  type Binding,
  type WayThrough,
} from './waypoints';

// Which waypoint takes the calls to a Service or a pod follows Istio 1.32's documentation where it is clear
// (https://istio.io/latest/docs/ambient/usage/waypoint/ and the labels reference
// https://istio.io/latest/docs/reference/config/labels/, read on 2 December 2026) and its code where it is not
// (pilot/pkg/serviceregistry/ambient/waypoints.go at 1.32.0, the version waypoints.ts cites). A case on which the two
// disagree, or that netatlas cannot read, is not known, with the reason the panel gives.

const WAYPOINT: Binding = { kind: 'waypoint', waypoint: 'shop/waypoint' };
const NONE: Binding = { kind: 'none' };

/** WAYPOINT_SHOP with shop/recommender's Service carrying these labels. */
const recommenderLabelled = (labels: Record<string, string>): ClusterResources => withServices(WAYPOINT_SHOP, service('shop', 'recommender', { app: 'recommender' }, labels));

/** WAYPOINT_SHOP with its waypoint changed: its labels, address, listeners or annotation. */
const waypointWith = (options: GatewayOptions): ClusterResources => withGateways(WAYPOINT_SHOP, gateway('shop', 'waypoint', options));

/** The pod of a workload in these resources. */
const podOf = (r: ClusterResources, workload: string): PodInfo => {
  const pod = r.pods.find((p) => p.workload.name === workload);
  if (!pod) throw new Error(`no ${workload} pod`);
  return pod;
};
const recommenderPod = (r: ClusterResources): PodInfo => podOf(r, 'recommender');

/** `r` with the namespace `name` labelled istio.io/ingress-use-waypoint: "true". */
const ingressLabelled = (r: ClusterResources, name: string): ClusterResources => ({
  ...r,
  namespaces: r.namespaces.map((n) => (n.name === name ? { ...n, labels: { ...n.labels, 'istio.io/ingress-use-waypoint': 'true' } } : n)),
});

/** These resources with recommender's pod carrying these labels too. */
const recommenderPodLabelled = (r: ClusterResources, labels: Labels): ClusterResources => ({
  ...r,
  pods: r.pods.map((p) => (p.workload.name === 'recommender' ? { ...p, labels: { ...p.labels, ...labels } } : p)),
});

describe('the waypoint of a Service', () => {
  it.each<[string, ClusterResources, string, string, Binding]>([
    // The namespace's label names the waypoint, which has an address and handles service traffic.
    ['the namespace names its waypoint', WAYPOINT_SHOP, 'shop', 'recommender', WAYPOINT],
    // "none" on the Service opts it out of the namespace's waypoint.
    ['the Service opts out with none', recommenderLabelled({ 'istio.io/use-waypoint': 'none' }), 'shop', 'recommender', NONE],
    // ztunnel sends calls straight on when the named waypoint does not exist.
    ['the Service names a waypoint that does not exist', recommenderLabelled({ 'istio.io/use-waypoint': 'missing' }), 'shop', 'recommender', NONE],
    // Nor when the waypoint has no address.
    ['the waypoint has no address', waypointWith({ addresses: [] }), 'shop', 'recommender', NONE],
    // A waypoint for workloads only takes no calls to a Service.
    ['the waypoint handles workload traffic only', waypointWith({ labels: { 'istio.io/waypoint-for': 'workload' } }), 'shop', 'recommender', NONE],
    // The waypoint's own Service, which Istio labels as managed by the mesh controller, uses no waypoint.
    ["the waypoint's own Service", WAYPOINT_SHOP, 'shop', 'waypoint', NONE],
    // No Gateway API, so no Gateway and no waypoint.
    ['the cluster serves no Gateway API', { ...WAYPOINT_SHOP, gateways: 'not-installed', gatewayClasses: 'not-installed' }, 'shop', 'recommender', NONE],
  ])('%s', (_name, r, namespace, name, expected) => {
    expect(serviceBinding(r, namespace, name)).toStrictEqual(expected);
  });

  // The traffic type is the Gateway's istio.io/waypoint-for, else its class's, else service.
  it.each<[string, ClusterResources, Binding]>([
    ['the class handles all traffic', { ...waypointWith({ labels: {} }), gatewayClasses: [{ ...ISTIO_WAYPOINT_CLASS, labels: { 'istio.io/waypoint-for': 'all' } }] }, WAYPOINT],
    ['neither the Gateway nor its class says, so service', waypointWith({ labels: {} }), WAYPOINT],
  ])('a Gateway with no istio.io/waypoint-for label: %s', (_name, r, expected) => {
    expect(serviceBinding(r, 'shop', 'recommender')).toStrictEqual(expected);
  });
});

// payments/postgres names the waypoint of shop, which takes it only when its HBONE listener admits payments.
describe('a waypoint of another namespace', () => {
  const postgresUsing = (listener: GatewayListener): ClusterResources =>
    withServices(
      waypointWith({ listeners: [listener] }),
      service('payments', 'postgres', { app: 'postgres' }, { 'istio.io/use-waypoint': 'waypoint', 'istio.io/use-waypoint-namespace': 'shop' }),
    );
  const hbone = (from: GatewayListener['from'], namespace?: string): GatewayListener => ({
    name: 'mesh',
    port: 15008,
    protocol: 'HBONE',
    from,
    ...(namespace === undefined ? {} : { selector: { matchLabels: { 'kubernetes.io/metadata.name': namespace } } }),
  });

  it.each<[string, GatewayListener, Binding]>([
    ['a listener for its own namespace only', hbone('Same'), NONE],
    ['a listener for every namespace', hbone('All'), WAYPOINT],
    ['a listener whose selector matches payments', hbone('Selector', 'payments'), WAYPOINT],
    ['a listener whose selector matches another namespace', hbone('Selector', 'ingress'), NONE],
    // Istio reads a Selector listener with no selector as one that matches no namespace (the reader then gives the listener no selector).
    ['a Selector listener with no selector', hbone('Selector'), NONE],
  ])('%s', (_name, listener, expected) => {
    expect(serviceBinding(postgresUsing(listener), 'payments', 'postgres')).toStrictEqual(expected);
  });
});

describe('a Service whose waypoint netatlas cannot tell', () => {
  it.each<[string, ClusterResources, Binding]>([
    // The documentation says the namespace's waypoint then takes the calls; the code gives none (waypoints.go:152-177).
    [
      'its own label names a waypoint that does not handle service traffic',
      withGateways(recommenderLabelled({ 'istio.io/use-waypoint': 'pods-waypoint' }), gateway('shop', 'pods-waypoint', { labels: { 'istio.io/waypoint-for': 'workload' } })),
      {
        kind: 'not-known',
        reason: "its Service recommender names the waypoint shop / pods-waypoint, which does not handle service traffic, and Istio's documentation and code differ on whether the namespace's waypoint then takes the calls",
      },
    ],
    [
      'a canary waypoint takes a share of its calls',
      recommenderLabelled({ 'istio.io/use-waypoint-canary': 'waypoint-v2' }),
      { kind: 'not-known', reason: 'its Service recommender sends a share of its calls to a second waypoint, shop / waypoint-v2 (istio.io/use-waypoint-canary)' },
    ],
    [
      'the waypoint receives calls through an inbound binding',
      waypointWith({ inboundBinding: 'PROXY/15088' }),
      { kind: 'not-known', reason: 'its waypoint shop / waypoint receives calls through an inbound binding (ambient.istio.io/waypoint-inbound-binding), which netatlas does not read' },
    ],
    [
      'the Service has no cluster IP',
      withServices(WAYPOINT_SHOP, service('shop', 'recommender', { app: 'recommender' }, {}, true)),
      { kind: 'not-known', reason: "its Service recommender has no cluster IP, so calls to it go to pod addresses, and Istio's documentation does not say which waypoint they pass" },
    ],
    ['the role may not read Gateways', { ...WAYPOINT_SHOP, gateways: [], readErrors: [{ kind: 'gateways', reason: 'forbidden' }] }, { kind: 'not-known', reason: "netatlas's role may not read Gateways" }],
    // The cluster serves the group without v1, the one version netatlas reads: it may hold a waypoint, so it does not
    // count as a cluster that serves no Gateway API.
    [
      'the cluster serves the Gateway API without v1',
      { ...WAYPOINT_SHOP, gateways: 'no-v1', gatewayClasses: 'no-v1' },
      { kind: 'not-known', reason: 'the cluster serves the Gateway API without version v1, which netatlas reads' },
    ],
  ])('%s', (_name, r, expected) => {
    expect(serviceBinding(r, 'shop', 'recommender')).toStrictEqual(expected);
  });
});

// A pod takes a waypoint only for traffic addressed to the pod, so its waypoint must handle workload or all traffic.
describe('the waypoint of a pod', () => {
  it.each<[string, ClusterResources, Binding]>([
    ['the waypoint handles workload traffic', waypointWith({ labels: { 'istio.io/waypoint-for': 'workload' } }), WAYPOINT],
    ['the Gateway is unlabelled and its class handles all traffic', { ...waypointWith({ labels: {} }), gatewayClasses: [{ ...ISTIO_WAYPOINT_CLASS, labels: { 'istio.io/waypoint-for': 'all' } }] }, WAYPOINT],
    ['neither the Gateway nor its class says, so service traffic only', waypointWith({ labels: {} }), NONE],
  ])('%s', (_name, r, expected) => {
    expect(podBinding(r, recommenderPod(r))).toStrictEqual(expected);
  });
});

// A waypoint's identity is the service account of its pods, which carry its Gateway's name.
it("gives the waypoint's identities from the service accounts of its pods", () => {
  expect(waypointIdentities(WAYPOINT_SHOP, 'shop/waypoint')).toStrictEqual(['cluster.local/ns/shop/sa/waypoint']);
});

// A workload may name a Gateway of a class istiod's mesh controller does not run. Istio 1.32 sends the calls to any
// Gateway a workload names that has an address and takes that kind of traffic, whatever its class
// (gatewayToWaypointTransform), and netatlas does not read what such a Gateway enforces, so it cannot tell; with no
// address ztunnel sends the calls straight on, and the traffic type is read first, as for any waypoint.
describe('a workload that names a Gateway of another class', () => {
  /** A class run by a controller other than istiod's. */
  const EDGE_CLASS: GatewayClassInfo = { name: 'edge', controllerName: 'example.net/edge-controller', labels: {} };
  /** Istio's own class for ingress gateways: Istio runs it, but not its waypoint controller. */
  const ISTIO_INGRESS_CLASS: GatewayClassInfo = { name: 'istio', controllerName: 'istio.io/gateway-controller', labels: {} };
  /** shop/edge-gw, of that class, with a listener for HTTP and no waypoint label; changed by `options`. */
  const edgeGateway = (options: GatewayOptions = {}) => gateway('shop', 'edge-gw', { className: 'edge', labels: {}, listeners: [{ name: 'http', port: 80, protocol: 'HTTP', from: 'Same' }], ...options });
  /** `r` with shop/edge-gw and both classes. */
  const withEdge = (r: ClusterResources, options: GatewayOptions = {}): ClusterResources => ({ ...withGateways(r, edgeGateway(options)), gatewayClasses: [ISTIO_WAYPOINT_CLASS, EDGE_CLASS] });
  /** WAYPOINT_SHOP with shop's namespace naming edge-gw instead of its waypoint. */
  const shopNaming = (name: string): ClusterResources => ({
    ...WAYPOINT_SHOP,
    namespaces: WAYPOINT_SHOP.namespaces.map((n) => (n.name === 'shop' ? { ...n, labels: { ...n.labels, 'istio.io/use-waypoint': name } } : n)),
  });
  const notRun = (className: string): Binding => ({
    kind: 'not-known',
    reason: `its waypoint shop / edge-gw is a Gateway of class ${className}, which Istio's waypoint controller does not run, and netatlas does not read what it enforces`,
  });

  it.each<[string, ClusterResources, Binding]>([
    ['its Service names it', withEdge(recommenderLabelled({ 'istio.io/use-waypoint': 'edge-gw' })), notRun('edge')],
    ['its namespace names it', withEdge(shopNaming('edge-gw')), notRun('edge')],
    // The class is not among those netatlas read, so nothing says istiod runs it.
    ['its Service names it, and netatlas finds no such class', withGateways(recommenderLabelled({ 'istio.io/use-waypoint': 'edge-gw' }), edgeGateway({ className: 'gone' })), notRun('gone')],
    ['its Service names it, and the Gateway has no address', withEdge(recommenderLabelled({ 'istio.io/use-waypoint': 'edge-gw' }), { addresses: [] }), NONE],
    [
      "its Service names it, and it is of Istio's class for ingress gateways",
      { ...withGateways(recommenderLabelled({ 'istio.io/use-waypoint': 'edge-gw' }), edgeGateway({ className: 'istio' })), gatewayClasses: [ISTIO_WAYPOINT_CLASS, ISTIO_INGRESS_CLASS] },
      notRun('istio'),
    ],
  ])("the Service's binding: %s", (_name, r, expected) => {
    expect(serviceBinding(r, 'shop', 'recommender')).toStrictEqual(expected);
  });

  // The Gateway says it takes workload traffic, so the pod's binding turns on its class alone.
  it("the pod's binding: its pod names it", () => {
    const r = withEdge(recommenderPodLabelled(WAYPOINT_SHOP, { 'istio.io/use-waypoint': 'edge-gw' }), { labels: { 'istio.io/waypoint-for': 'workload' } });
    expect(podBinding(r, recommenderPod(r))).toStrictEqual(notRun('edge'));
  });

  // An unlabelled Gateway takes service traffic, as its class says nothing either, so a call to the pod passes no waypoint.
  it("the pod's binding: its pod names it, and the Gateway takes service traffic only", () => {
    const r = withEdge(recommenderPodLabelled(WAYPOINT_SHOP, { 'istio.io/use-waypoint': 'edge-gw' }));
    expect(podBinding(r, recommenderPod(r))).toStrictEqual(NONE);
  });

  // Without the Services netatlas cannot read the label that may name such a Gateway, so the one Gateway of another
  // class with an address is enough to leave the binding untold. With no address ztunnel sends the calls straight on,
  // so no label can name a Gateway that takes them. AMBIENT_SHOP holds no other Gateway.
  it.each<[string, GatewayOptions, Binding]>([
    ['the Gateway has an address', {}, { kind: 'not-known', reason: "netatlas's role may not read Services" }],
    ['the Gateway has no address', { addresses: [] }, NONE],
  ])("the Service's binding while the role may not read Services, and the cluster's one Gateway is of another class: %s", (_name, options, expected) => {
    const r: ClusterResources = { ...withEdge(AMBIENT_SHOP, options), services: [], readErrors: [{ kind: 'services', reason: 'forbidden' }] };
    expect(serviceBinding(r, 'shop', 'recommender')).toStrictEqual(expected);
  });
});

// Istio takes a pod whose gateway-name label names a Gateway of its namespace that has an address for that Gateway, and
// gives it no waypoint (computeWaypoint, workloads.go), so a waypoint for all traffic does not take calls to itself.
it("gives a Gateway's own pod no waypoint", () => {
  const r = waypointWith({ labels: { 'istio.io/waypoint-for': 'all' } });
  expect([podBinding(r, recommenderPod(r)), podBinding(r, podOf(r, 'waypoint'))]).toStrictEqual([WAYPOINT, NONE]);
});

// Istio reads istio.io/use-waypoint-canary on Services only, so a pod carrying it keeps its one waypoint.
it('reads no canary label on a pod', () => {
  const r = recommenderPodLabelled(waypointWith({ labels: { 'istio.io/waypoint-for': 'workload' } }), { 'istio.io/use-waypoint-canary': 'waypoint-v2' });
  expect(podBinding(r, recommenderPod(r))).toStrictEqual(WAYPOINT);
});

// ztunnel sends a call addressed to a Service through that Service's waypoint, and through the pod's waypoint only a
// call addressed to the pod itself (src/proxy/outbound.rs, ztunnel 1.32.0). So the ways in to a pod are worked out from
// the Services that reach it: those of its namespace whose selector matches its labels, and those, in any namespace,
// whose EndpointSlices name it (pilot/pkg/serviceregistry/ambient/workloads.go:694-702 at 1.32.0). One with a cluster
// IP and no waypoint is a way straight to it, whatever other pods it reaches or leaves out, and one with a waypoint is
// a way through that waypoint to the pods it reaches alone.
describe('the ways in to one pod of a workload, by the Services that reach it', () => {
  const RECOMMENDER = 'shop/Deployment/recommender';
  const SLOT_A = 'recommender-8f6b5d4c7-z5p9k';
  const SLOT_B = 'recommender-8f6b5d4c7-c4n7r';
  /** `r` with recommender's two pods, slot a and slot b, and these Services. */
  const twoSlots = (r: ClusterResources, ...services: readonly ServiceInfo[]): ClusterResources =>
    withServices(recommenderAs(r, [SLOT_A, { slot: 'a' }], [SLOT_B, { slot: 'b' }]), ...services);
  /** The pods of recommender in `r`, by name. */
  const recommenderPods = (r: ClusterResources): PodInfo[] => r.pods.filter((p) => p.workload.name === 'recommender');
  /** Each pod's ways in: each way through a waypoint as waypoint, Service (empty for a call to the pod) and its policies' names, and whether a way goes straight. */
  const waysInto = (r: ClusterResources) =>
    recommenderPods(r).map((pod) => {
      const ways = ambientWaysIn(r, RECOMMENDER, pod);
      return { pod: pod.name, through: ways.through.map((w) => [w.waypoint, w.service ?? '', w.policies.map((p) => p.metadata.name)]), straight: ways.straight };
    });
  /**
   * One pod's ways in through a waypoint, by waypoint: each as its Service (empty for a call to the pod) and its policies'
   * names, in their order. The order of two waypoints says nothing about the pod, so the cases with two do not pin it.
   */
  const throughByWaypoint = (r: ClusterResources, pod: PodInfo): Record<string, [string, string[]][]> => {
    const by: Record<string, [string, string[]][]> = {};
    for (const w of ambientWaysIn(r, RECOMMENDER, pod).through) (by[w.waypoint] ??= []).push([w.service ?? '', w.policies.map((p) => p.metadata.name)]);
    return by;
  };
  /** Each pod's ways in that netatlas cannot judge. */
  const untoldInto = (r: ClusterResources) => recommenderPods(r).map((pod) => [pod.name, ambientWaysIn(r, RECOMMENDER, pod).untold]);
  /** `r` with an EndpointSlice of the Service `service` of `namespace` that names slot a. */
  const namingSlotA = (r: ClusterResources, namespace: string, service = 'legacy'): ClusterResources =>
    withEndpointSlices(r, endpointSlice(namespace, `${service}-1`, service, [['shop', SLOT_A]]));
  const noWaypoint = { 'istio.io/use-waypoint': 'none' };

  // recommender's Service and its pods use the waypoint, so recommender-a is the only way straight, and only to slot a.
  it('a Service that selects one pod of two and uses no waypoint is a way straight to that pod alone', () => {
    const r = twoSlots(WAYPOINT_FOR_ALL, service('shop', 'recommender-a', { slot: 'a' }, noWaypoint));

    expect(waysInto(r).map((w) => [w.pod, w.straight])).toStrictEqual([
      ['recommender-8f6b5d4c7-z5p9k', true],
      ['recommender-8f6b5d4c7-c4n7r', false],
    ]);
  });

  // A waypoint for calls to pods alone: no Service of shop uses it, and recommender's pods do. No Service selects every
  // pod of recommender, and each pod is still reached straight through the Service of its ReplicaSet.
  it('a Service per ReplicaSet, and none that selects every pod: each pod is reached straight through its own', () => {
    const base = recommenderAs(
      withGateways(WAYPOINT_SHOP, gateway('shop', 'waypoint', { labels: { 'istio.io/waypoint-for': 'workload' } })),
      ['recommender-8f6b5d4c7-z5p9k', { 'pod-template-hash': '8f6b5d4c7' }],
      ['recommender-6d9c7b8f5-q8w3n', { 'pod-template-hash': '6d9c7b8f5' }],
    );
    const r = withServices(
      { ...base, services: base.services.filter((s) => s.name !== 'recommender') },
      service('shop', 'recommender-stable', { app: 'recommender', 'pod-template-hash': '8f6b5d4c7' }),
      service('shop', 'recommender-canary', { app: 'recommender', 'pod-template-hash': '6d9c7b8f5' }),
    );

    expect(waysInto(r)).toStrictEqual([
      { pod: 'recommender-8f6b5d4c7-z5p9k', through: [['shop/waypoint', '', []]], straight: true },
      { pod: 'recommender-6d9c7b8f5-q8w3n', through: [['shop/waypoint', '', []]], straight: true },
    ]);
  });

  // recommender-a uses a second waypoint, waypoint-b: a call to it passes waypoint-b, and reaches slot a alone.
  it('a Service that selects one pod of two and uses a second waypoint is a way through that waypoint to that pod alone', () => {
    const r = withGateways(twoSlots(WAYPOINT_FOR_ALL, service('shop', 'recommender-a', { slot: 'a' }, { 'istio.io/use-waypoint': 'waypoint-b' })), gateway('shop', 'waypoint-b'));

    expect(waysInto(r)).toStrictEqual([
      {
        pod: 'recommender-8f6b5d4c7-z5p9k',
        through: [
          ['shop/waypoint', 'recommender', []],
          ['shop/waypoint', '', []],
          ['shop/waypoint-b', 'recommender-a', []],
        ],
        straight: false,
      },
      {
        pod: 'recommender-8f6b5d4c7-c4n7r',
        through: [
          ['shop/waypoint', 'recommender', []],
          ['shop/waypoint', '', []],
        ],
        straight: false,
      },
    ]);
  });

  // legacy, of payments, has no selector, so the pods it sends calls to are those its EndpointSlice names: slot a
  // alone, in another namespace. payments names no waypoint, so a call to legacy passes none: nothing is left untold.
  it('a Service of another namespace with no selector and no waypoint, whose EndpointSlice names one pod, is a way straight to that pod alone', () => {
    const r = namingSlotA(twoSlots(WAYPOINT_FOR_ALL, legacyOf('payments', {})), 'payments');

    expect({ straight: waysInto(r).map((w) => [w.pod, w.straight]), notKnown: workloadWays(r, RECOMMENDER).notKnown }).toStrictEqual({
      straight: [
        ['recommender-8f6b5d4c7-z5p9k', true],
        ['recommender-8f6b5d4c7-c4n7r', false],
      ],
      notKnown: [],
    });
  });

  // legacy now uses waypoint-b, a waypoint for Services of payments: a call to it passes waypoint-b, which applies
  // nothing, and reaches slot a alone. The way names legacy with its namespace, as it is not recommender's.
  it('the same Service using a waypoint of its namespace is a way through that waypoint to that pod alone', () => {
    const r = withGateways(namingSlotA(twoSlots(WAYPOINT_FOR_ALL, legacyOf('payments', { 'istio.io/use-waypoint': 'waypoint-b' })), 'payments'), gateway('payments', 'waypoint-b'));

    expect(recommenderPods(r).map((pod) => ({ pod: pod.name, through: throughByWaypoint(r, pod), straight: ambientWaysIn(r, RECOMMENDER, pod).straight }))).toStrictEqual([
      {
        pod: 'recommender-8f6b5d4c7-z5p9k',
        through: {
          'payments/waypoint-b': [['payments / legacy', []]],
          'shop/waypoint': [
            ['recommender', []],
            ['', []],
          ],
        },
        straight: false,
      },
      {
        pod: 'recommender-8f6b5d4c7-c4n7r',
        through: {
          'shop/waypoint': [
            ['recommender', []],
            ['', []],
          ],
        },
        straight: false,
      },
    ]);
  });

  // With no selector and no EndpointSlice, legacy has no endpoint, so a call to it reaches no pod.
  it('a Service with no selector that no EndpointSlice names is no way in', () => {
    const r = twoSlots(WAYPOINT_FOR_ALL, legacyOf('shop', noWaypoint));

    expect({ straight: waysInto(r).map((w) => [w.pod, w.straight]), notKnown: workloadWays(r, RECOMMENDER).notKnown }).toStrictEqual({
      straight: [
        ['recommender-8f6b5d4c7-z5p9k', false],
        ['recommender-8f6b5d4c7-c4n7r', false],
      ],
      notKnown: [],
    });
  });

  // Istio looks up a slice's Service by name in the slice's namespace and does not check the Service's selector, so a
  // slice made by hand adds a pod its selector does not name (workloads.go:798-848 and 1460-1497 at 1.32.0).
  it('a Service with a selector of another workload and a hand-made EndpointSlice naming one pod of this one reaches that pod', () => {
    const r = namingSlotA(twoSlots(WAYPOINT_FOR_ALL, service('shop', 'cart-extra', { app: 'cart' }, noWaypoint)), 'shop', 'cart-extra');

    expect(waysInto(r).map((w) => [w.pod, w.straight])).toStrictEqual([
      ['recommender-8f6b5d4c7-z5p9k', true],
      ['recommender-8f6b5d4c7-c4n7r', false],
    ]);
  });

  /** The reason an EndpointSlice address that is a pod's address gives, as the panel gives it after its colon. */
  const ADDRESS_ONLY =
    'an EndpointSlice of it lists the address of a pod of this workload without naming the pod, so a call to it may reach that pod with no identity, which netatlas does not judge';
  /** twoSlots with slot a at 10.244.1.7, legacy of shop on no waypoint, and an EndpointSlice of legacy listing `address` and naming no pod. */
  const legacyAt = (address: string): ClusterResources =>
    withEndpointSlices(withPodIps(twoSlots(WAYPOINT_FOR_ALL, legacyOf('shop', noWaypoint)), SLOT_A, ['10.244.1.7']), endpointSlice('shop', 'legacy-1', 'legacy', [], [address]));

  // An endpoint that names no pod is one ztunnel reaches at its address in plain text (src/proxy/outbound.rs:915,
  // ztunnel 1.32.0), so a pod at that address judges the call with no identity (src/proxy/inbound_passthrough.rs:156),
  // which netatlas does not judge yet. Whether an ingress gateway may take that way is legacy's
  // istio.io/ingress-use-waypoint, else its namespace's, as for a way through.
  it("an EndpointSlice address that is one pod's address, with no pod named, leaves that pod's ways untold", () => {
    const r = legacyAt('10.244.1.7');
    const ingress = ingressLabelled(r, 'shop');

    expect({ untold: untoldInto(r), notKnown: workloadWays(r, RECOMMENDER).notKnown, untoldForIngress: untoldInto(ingress) }).toStrictEqual({
      untold: [
        ['recommender-8f6b5d4c7-z5p9k', [{ ingress: false }]],
        ['recommender-8f6b5d4c7-c4n7r', []],
      ],
      notKnown: [{ service: 'legacy', reason: ADDRESS_ONLY }],
      untoldForIngress: [
        ['recommender-8f6b5d4c7-z5p9k', [{ ingress: true }]],
        ['recommender-8f6b5d4c7-c4n7r', []],
      ],
    });
  });

  it("an address that is no pod's changes nothing", () => {
    const r = legacyAt('10.0.0.5');

    expect({ untold: untoldInto(r), notKnown: workloadWays(r, RECOMMENDER).notKnown }).toStrictEqual({
      untold: [
        ['recommender-8f6b5d4c7-z5p9k', []],
        ['recommender-8f6b5d4c7-c4n7r', []],
      ],
      notKnown: [],
    });
  });

  // Istio's waypoints and sidecars send a Service's calls to the slice's address, not to the address of the pod the
  // endpoint names (pilot/pkg/serviceregistry/kube/controller/endpointslice.go:317 and 349 at 1.32.0), so the pod that
  // has that address may get them, as from an endpoint that names no pod; the pod the endpoint names keeps its way.
  it("an endpoint that names a pod of cart at one pod's address leaves that pod's ways untold, with the reason of an address with no pod named", () => {
    const r = withEndpointSlices(withPodIps(twoSlots(WAYPOINT_FOR_ALL, legacyOf('shop', noWaypoint)), SLOT_A, ['10.244.1.7']), {
      ...endpointSlice('shop', 'legacy-1', 'legacy', [['shop', 'cart-6d5f7c9b8-4xkqz']]),
      pods: [{ namespace: 'shop', name: 'cart-6d5f7c9b8-4xkqz', addresses: ['10.244.1.7'], ready: true }],
    });

    expect({ untold: untoldInto(r), notKnown: workloadWays(r, RECOMMENDER).notKnown }).toStrictEqual({
      untold: [
        [SLOT_A, [{ ingress: false }]],
        [SLOT_B, []],
      ],
      notKnown: [{ service: 'legacy', reason: ADDRESS_ONLY }],
    });
  });

  // Each Service whose EndpointSlice lists slot a's address is a way of its own that netatlas cannot judge, and the
  // panel names each one, in the order of their slices, though their reasons read alike.
  it("two Services whose EndpointSlices each list one pod's address, with no pod named: the panel names both", () => {
    const r = withEndpointSlices(
      withServices(legacyAt('10.244.1.7'), legacyOf('payments', {})),
      endpointSlice('payments', 'legacy-1', 'legacy', [], ['10.244.1.7']),
    );

    expect(workloadWays(r, RECOMMENDER).notKnown).toStrictEqual([
      { service: 'legacy', reason: ADDRESS_ONLY },
      { service: 'payments / legacy', reason: ADDRESS_ONLY },
    ]);
  });

  /** The reason a ServiceEntry whose addresses cover a pod's address gives, as the panel gives it after its colon. */
  const ENTRY_COVERS =
    'its addresses or endpoints cover the address of a pod of this workload, so a call to it may reach that pod with no identity, which netatlas does not judge';

  // A call to an address that a ServiceEntry's addresses cover, as an address or a CIDR, finds that entry before the
  // workload at the address (src/state.rs:327-335 and src/state/service.rs:487-530 at ztunnel 1.32.0); with no
  // upstream for it, ztunnel sends the call on in plain text before it looks for the pod's waypoint
  // (src/proxy/outbound.rs:782-813). netatlas counts that way for every caller, an ingress gateway too, and the panel
  // names the entry as it names a Service. Of each untold way the rows keep just whether an ingress gateway may take
  // it: which callers take it is for the verdicts to show.
  it.each<[string, string, string]>([
    ['of its own namespace, by its name', 'shop', 'internal'],
    ['of another namespace, by its namespace and name', 'payments', 'payments / internal'],
  ])("a ServiceEntry with resolution NONE whose CIDR covers one pod's address leaves that pod's ways untold, and the panel names the entry %s", (_name, namespace, named) => {
    const r = withServiceEntries(
      withPodIps(withPodIps(twoSlots(WAYPOINT_FOR_ALL), SLOT_A, ['10.244.1.7']), SLOT_B, ['10.244.2.9']),
      serviceEntry(namespace, 'internal', { hosts: ['internal.example'], addresses: ['10.244.1.0/24'], ports: [{ number: 8080, name: 'http' }], resolution: 'NONE' }),
    );

    expect({
      untold: recommenderPods(r).map((pod) => [pod.name, ambientWaysIn(r, RECOMMENDER, pod).untold.map((w) => w.ingress)]),
      notKnown: workloadWays(r, RECOMMENDER).notKnown,
    }).toStrictEqual({
      untold: [
        [SLOT_A, [true]],
        [SLOT_B, []],
      ],
      notKnown: [{ serviceEntry: named, reason: ENTRY_COVERS }],
    });
  });

  // Istio skips a slice of FQDN addresses and one whose Service it does not find in the slice's namespace
  // (workloads.go:798-848 and 1460-1497 at 1.32.0).
  it.each<[string, EndpointSliceInfo]>([
    ['an FQDN slice names no pod for netatlas, as for Istio', endpointSlice('payments', 'legacy-1', 'legacy', [['shop', SLOT_A]], [], 'FQDN')],
    ['a slice for a Service that does not exist changes nothing', endpointSlice('payments', 'legacy-1', 'gone', [['shop', SLOT_A]])],
    ['a slice for no Service changes nothing', endpointSlice('payments', 'legacy-1', '', [['shop', SLOT_A]])],
  ])('%s', (_name, slice) => {
    const r = withEndpointSlices(twoSlots(WAYPOINT_FOR_ALL, legacyOf('payments', {})), slice);

    expect(waysInto(r).map((w) => [w.pod, w.straight])).toStrictEqual([
      ['recommender-8f6b5d4c7-z5p9k', false],
      ['recommender-8f6b5d4c7-c4n7r', false],
    ]);
  });

  // default/kubernetes sends calls to the API server. On kind the API server runs in a static pod on the node's
  // address, so its slice may list an address a pod of the host network shares; netatlas never counts that address.
  it("the API server's own Service never counts by an address that names no pod, even where that address is a pod's", () => {
    const r = withEndpointSlices(
      withPodIps(twoSlots(WAYPOINT_FOR_ALL, service('default', 'kubernetes', {}, { component: 'apiserver', provider: 'kubernetes' })), SLOT_A, ['10.244.1.7']),
      endpointSlice('default', 'kubernetes', 'kubernetes', [], ['10.244.1.7']),
    );

    expect({ untold: untoldInto(r), notKnown: workloadWays(r, RECOMMENDER).notKnown }).toStrictEqual({
      untold: [
        ['recommender-8f6b5d4c7-z5p9k', []],
        ['recommender-8f6b5d4c7-c4n7r', []],
      ],
      notKnown: [],
    });
  });

  // legacy sends a share of its calls to its canary waypoint, so netatlas cannot tell which waypoint decides them: the
  // way through legacy into slot a is one it cannot judge, and the reason is the one legacy's binding gives.
  it('a Service reached only through a slice, whose waypoint netatlas cannot tell, leaves the named pod untold', () => {
    const r = withGateways(
      namingSlotA(twoSlots(WAYPOINT_FOR_ALL, legacyOf('payments', { 'istio.io/use-waypoint': 'waypoint-b', 'istio.io/use-waypoint-canary': 'waypoint-c' })), 'payments'),
      gateway('payments', 'waypoint-b'),
      gateway('payments', 'waypoint-c'),
    );

    expect({ untold: untoldInto(r), notKnown: workloadWays(r, RECOMMENDER).notKnown }).toStrictEqual({
      untold: [
        ['recommender-8f6b5d4c7-z5p9k', [{ ingress: false }]],
        ['recommender-8f6b5d4c7-c4n7r', []],
      ],
      notKnown: [{ service: 'payments / legacy', reason: 'its Service legacy sends a share of its calls to a second waypoint, payments / waypoint-c (istio.io/use-waypoint-canary)' }],
    });
  });

  // Without the EndpointSlices any Service may reach recommender's pod, straight or through a waypoint netatlas does
  // not judge, so the pod has a way straight and a way untold that an ingress gateway may take too.
  it('EndpointSlices refused: every workload in the mesh is untold, with a way straight', () => {
    const r: ClusterResources = { ...WAYPOINT_FOR_ALL, readErrors: [{ kind: 'endpointslices', reason: 'forbidden' }] };
    const { straight, untold } = ambientWaysIn(r, RECOMMENDER, recommenderPod(r));

    expect({ straight, untold, notKnown: workloadWays(r, RECOMMENDER).notKnown }).toStrictEqual({
      straight: true,
      untold: [{ ingress: true }],
      notKnown: [{ reason: "netatlas's role may not read EndpointSlices" }],
    });
  });

  // SHOP runs its pods with sidecars and has no Gateway API, so no waypoint decides any call to recommender.
  it('EndpointSlices refused where no pod runs in ambient mode and no policy is attached by targetRef: nothing changes', () => {
    const r: ClusterResources = { ...SHOP, readErrors: [{ kind: 'endpointslices', reason: 'forbidden' }] };

    expect(workloadWays(r, RECOMMENDER)).toStrictEqual({ waypoints: [], notKnown: [] });
  });

  // The slice the Service's controller writes names the pods its selector already names, so it adds no way.
  it.each<[string, ClusterResources]>([
    ['without it', WAYPOINT_FOR_ALL],
    ['with it', withEndpointSlices(WAYPOINT_FOR_ALL, endpointSlice('shop', 'recommender-abc', 'recommender', [['shop', SLOT_A]]))],
  ])("a Service's own controller-made slice gives the ways its selector gives: %s", (_name, r) => {
    expect(ambientWaysIn(r, RECOMMENDER, recommenderPod(r))).toStrictEqual({
      through: [
        { waypoint: 'shop/waypoint', service: 'recommender', ingress: false, policies: [] },
        { waypoint: 'shop/waypoint', ingress: false, policies: [] },
      ],
      straight: false,
      untold: [],
    });
  });

  // A Service with a cluster IP and no selector reaches the pods its EndpointSlices name and no other; with no cluster
  // IP, a call to it is addressed to a pod and passes the pod's waypoint, which is how an ExternalName Service, which
  // has none either, is read too.
  it.each<[string, ClusterResources, { notKnown: { service?: string; reason: string }[]; straight: boolean }]>([
    [
      "a Service with a cluster IP and no selector, which uses no waypoint, with no EndpointSlice naming recommender's pod",
      withServices(WAYPOINT_FOR_ALL, legacyOf('shop', noWaypoint)),
      { notKnown: [], straight: false },
    ],
    [
      "a Service with a cluster IP and no selector, which uses no waypoint, whose EndpointSlice names recommender's pod",
      namingSlotA(withServices(WAYPOINT_FOR_ALL, legacyOf('shop', noWaypoint)), 'shop'),
      { notKnown: [], straight: true },
    ],
    ['a Service with no cluster IP and no selector, as an ExternalName Service is', withServices(WAYPOINT_FOR_ALL, service('shop', 'legacy', {}, noWaypoint, true)), { notKnown: [], straight: false }],
  ])('what netatlas cannot tell about the ways in to recommender, and whether one goes straight: %s', (_name, r, expected) => {
    expect({ notKnown: workloadWays(r, RECOMMENDER).notKnown, straight: ambientWaysIn(r, RECOMMENDER, recommenderPod(r)).straight }).toStrictEqual(expected);
  });

  // Every cluster has the Service default/kubernetes, with a cluster IP and no selector: it is the API server's own,
  // and sends calls to the API server's addresses, and to a pod only where a slice of it names one, which none here
  // does. web, in default, uses the waypoint of shop for calls to its pods and has no Service, so a Service of default
  // with no selector is the one way it may be reached straight, where an EndpointSlice of it names web's pod.
  it.each<[string, ServiceInfo[], EndpointSliceInfo[], { notKnown: { service?: string; reason: string }[]; straight: boolean }]>([
    ["the API server's own Service, kubernetes", [service('default', 'kubernetes', {}, { component: 'apiserver', provider: 'kubernetes' })], [], { notKnown: [], straight: false }],
    [
      "kubernetes, and another Service with no selector, with no EndpointSlice naming web's pod",
      [service('default', 'kubernetes', {}, { component: 'apiserver', provider: 'kubernetes' }), legacyOf('default', {})],
      [],
      { notKnown: [], straight: false },
    ],
    [
      "kubernetes, and another Service with no selector, whose EndpointSlice names web's pod",
      [service('default', 'kubernetes', {}, { component: 'apiserver', provider: 'kubernetes' }), legacyOf('default', {})],
      [endpointSlice('default', 'legacy-1', 'legacy', [['default', 'web-6f7c8d9b5-t4k2q']])],
      { notKnown: [], straight: true },
    ],
    [
      "the API server's own Service, kubernetes, labelled to use the waypoint of shop",
      [service('default', 'kubernetes', {}, { component: 'apiserver', provider: 'kubernetes', 'istio.io/use-waypoint': 'waypoint', 'istio.io/use-waypoint-namespace': 'shop' })],
      [],
      { notKnown: [], straight: false },
    ],
  ])('what netatlas cannot tell about the ways in to a workload of default, and whether one goes straight: %s', (_name, services, slices, expected) => {
    const web = deployment('default', 'web', ['web-6f7c8d9b5-t4k2q'], [], { 'istio.io/use-waypoint': 'waypoint', 'istio.io/use-waypoint-namespace': 'shop' }).map((p) => ({ ...p, mesh: 'ambient' as const }));
    const r: ClusterResources = withEndpointSlices(
      withServices(
        {
          ...withGateways(WAYPOINT_FOR_ALL, gateway('shop', 'waypoint', { labels: { 'istio.io/waypoint-for': 'all' }, listeners: [{ name: 'mesh', port: 15008, protocol: 'HBONE', from: 'All' }] })),
          namespaces: [...WAYPOINT_FOR_ALL.namespaces, { name: 'default', labels: { 'kubernetes.io/metadata.name': 'default', 'istio.io/dataplane-mode': 'ambient' } }],
          pods: [...WAYPOINT_FOR_ALL.pods, ...web],
        },
        ...services,
      ),
      ...slices,
    );

    expect({ notKnown: workloadWays(r, 'default/Deployment/web').notKnown, straight: ambientWaysIn(r, 'default/Deployment/web', podOf(r, 'web')).straight }).toStrictEqual(expected);
  });

  /** `r` with a second waypoint, shop/waypoint-b, for calls to Services, and these Services. */
  const withWaypointB = (r: ClusterResources, ...services: readonly ServiceInfo[]): ClusterResources => withGateways(withServices(r, ...services), gateway('shop', 'waypoint-b'));
  const useB = { 'istio.io/use-waypoint': 'waypoint-b' };

  // A call to legacy passes waypoint-b, whatever recommender's own Service and pods use, and then reaches the pods its
  // EndpointSlices name, in any namespace: where one names recommender's pod, that is a way in through waypoint-b,
  // which netatlas judges as any other. Without a cluster IP, a call to legacy is addressed to a pod, so legacy is no
  // way in.
  it.each<[string, ClusterResources, { notKnown: { service?: string; reason: string }[]; through: Record<string, [string, string[]][]> }]>([
    [
      "its pods use a waypoint, and a Service with a cluster IP and no selector uses a second one, with no EndpointSlice naming recommender's pod",
      withWaypointB(WAYPOINT_FOR_ALL, legacyOf('shop', useB)),
      { notKnown: [], through: { 'shop/waypoint': [['recommender', []], ['', []]] } },
    ],
    [
      "its pods use a waypoint, and a Service with a cluster IP and no selector, whose EndpointSlice names recommender's pod, uses a second one",
      namingSlotA(withWaypointB(WAYPOINT_FOR_ALL, legacyOf('shop', useB)), 'shop'),
      { notKnown: [], through: { 'shop/waypoint': [['recommender', []], ['', []]], 'shop/waypoint-b': [['legacy', []]] } },
    ],
    [
      "its pods and its Service use no waypoint, and a Service with a cluster IP and no selector uses one, with no EndpointSlice naming recommender's pod",
      withWaypointB(recommenderWithoutWaypoint(WAYPOINT_FOR_ALL), legacyOf('shop', useB)),
      { notKnown: [], through: {} },
    ],
    [
      "its pods and its Service use no waypoint, and a Service with a cluster IP and no selector, whose EndpointSlice names recommender's pod, uses one",
      namingSlotA(withWaypointB(recommenderWithoutWaypoint(WAYPOINT_FOR_ALL), legacyOf('shop', useB)), 'shop'),
      { notKnown: [], through: { 'shop/waypoint-b': [['legacy', []]] } },
    ],
    [
      'a Service with no cluster IP and no selector uses a second waypoint',
      withWaypointB(WAYPOINT_FOR_ALL, service('shop', 'legacy', {}, useB, true)),
      { notKnown: [], through: { 'shop/waypoint': [['recommender', []], ['', []]] } },
    ],
    [
      "a Service of another namespace, with a cluster IP and no selector, uses a waypoint there, with no EndpointSlice naming recommender's pod",
      withGateways(withServices(WAYPOINT_FOR_ALL, legacyOf('payments', useB)), gateway('payments', 'waypoint-b')),
      { notKnown: [], through: { 'shop/waypoint': [['recommender', []], ['', []]] } },
    ],
    [
      "a Service of another namespace, with a cluster IP and no selector, whose EndpointSlice names recommender's pod, uses a waypoint there",
      namingSlotA(withGateways(withServices(WAYPOINT_FOR_ALL, legacyOf('payments', useB)), gateway('payments', 'waypoint-b')), 'payments'),
      { notKnown: [], through: { 'payments/waypoint-b': [['payments / legacy', []]], 'shop/waypoint': [['recommender', []], ['', []]] } },
    ],
  ])('what netatlas cannot tell about the ways in to recommender, and its ways through, by a Service with no selector that uses a waypoint: %s', (_name, r, expected) => {
    expect({ notKnown: workloadWays(r, RECOMMENDER).notKnown, through: throughByWaypoint(r, recommenderPod(r)) }).toStrictEqual(expected);
  });

  /** The classes of recommender's pods, as istio.ts judges them: pods alike in labels, account, ports and mesh. */
  const classesInto = (r: ClusterResources) => podClasses(r.pods).filter((c) => c.workloadId === RECOMMENDER);
  /** `r` with recommender's two pods alike in their labels, so one class. */
  const twoAlike = (r: ClusterResources): ClusterResources => recommenderAs(r, [SLOT_A, { slot: 'a' }], [SLOT_B, { slot: 'a' }]);

  // A slice names pods one by one, so two pods of one class may differ in their ways. A way counted never adds a
  // refusal, so the ways of a class are those of any of its pods. The slice names the second pod, so reading only the
  // first pod of a class misses it.
  it('two pods of one class, an EndpointSlice of a Service of another namespace with no waypoint names the second: the class has a way straight, each pod as the slice says', () => {
    const r = withEndpointSlices(withServices(twoAlike(WAYPOINT_FOR_ALL), legacyOf('payments', {})), endpointSlice('payments', 'legacy-1', 'legacy', [['shop', SLOT_B]]));

    expect({ classes: classesInto(r).map((c) => [c.pods, ambientWaysIn(r, RECOMMENDER, c).straight]), pods: waysInto(r).map((w) => [w.pod, w.straight]) }).toStrictEqual({
      classes: [[[SLOT_A, SLOT_B], true]],
      pods: [
        [SLOT_A, false],
        [SLOT_B, true],
      ],
    });
  });

  it('two pods of one class, an EndpointSlice address that is the second pod\'s, with no pod named: the class has one way untold, each pod as its address says', () => {
    const r = withEndpointSlices(
      withPodIps(withServices(twoAlike(WAYPOINT_FOR_ALL), legacyOf('payments', {})), SLOT_B, ['10.244.1.7']),
      endpointSlice('payments', 'legacy-1', 'legacy', [], ['10.244.1.7']),
    );

    expect({
      classes: classesInto(r).map((c) => [c.pods, ambientWaysIn(r, RECOMMENDER, c).untold]),
      pods: untoldInto(r),
      notKnown: workloadWays(r, RECOMMENDER).notKnown,
    }).toStrictEqual({
      classes: [[[SLOT_A, SLOT_B], [{ ingress: false }]]],
      pods: [
        [SLOT_A, []],
        [SLOT_B, [{ ingress: false }]],
      ],
      notKnown: [{ service: 'payments / legacy', reason: ADDRESS_ONLY }],
    });
  });

  /** The pod of recommender named `name`. */
  const podNamed = (r: ClusterResources, name: string): PodInfo => {
    const pod = recommenderPods(r).find((p) => p.name === name);
    if (!pod) throw new Error(`no pod ${name}`);
    return pod;
  };
  /** legacy of payments on payments/waypoint-b, whose EndpointSlice names slot a. */
  const legacyOnB = withGateways(namingSlotA(twoSlots(WAYPOINT_FOR_ALL, legacyOf('payments', { 'istio.io/use-waypoint': 'waypoint-b' })), 'payments'), gateway('payments', 'waypoint-b'));

  // Istio reads istio.io/ingress-use-waypoint on the Service, else on the Service's own namespace, never on the pods'
  // (pilot/pkg/serviceregistry/ambient/services.go:268-277 at 1.32.0). Each way through is read as waypoint, Service
  // and whether an ingress gateway may take it, sorted, since the order of two waypoints is not what this is about.
  it.each<[string, ClusterResources, [string, string, boolean][]]>([
    [
      'on the Service\'s namespace: an ingress gateway may take the way through its waypoint',
      ingressLabelled(legacyOnB, 'payments'),
      [
        ['payments/waypoint-b', 'payments / legacy', true],
        ['shop/waypoint', '', false],
        ['shop/waypoint', 'recommender', false],
      ],
    ],
    [
      'on the pods\' namespace only: it may not, and it may take the way through recommender\'s own Service',
      ingressLabelled(legacyOnB, 'shop'),
      [
        ['payments/waypoint-b', 'payments / legacy', false],
        ['shop/waypoint', '', false],
        ['shop/waypoint', 'recommender', true],
      ],
    ],
  ])('istio.io/ingress-use-waypoint on a Service of another namespace whose EndpointSlice names a pod: %s', (_name, r, expected) => {
    const ways = ambientWaysIn(r, RECOMMENDER, podNamed(r, SLOT_A)).through.map((w): [string, string, boolean] => [w.waypoint, w.service ?? '', w.ingress]);

    expect(ways.toSorted(([a, s], [b, t]) => compareText(a, b) || compareText(s, t))).toStrictEqual(expected);
  });

  /** The ways in to recommender's two pods on WAYPOINT_FOR_ALL with no Service but its own: those of a call to its Service and of a call to a pod. */
  const NO_EXTRA_WAYS = [
    {
      pod: SLOT_A,
      through: [
        ['shop/waypoint', 'recommender', []],
        ['shop/waypoint', '', []],
      ],
      straight: false,
    },
    {
      pod: SLOT_B,
      through: [
        ['shop/waypoint', 'recommender', []],
        ['shop/waypoint', '', []],
      ],
      straight: false,
    },
  ];

  // A headless Service has no address in ambient (services.go:738-750 at 1.32.0), so a caller resolves it to the pods'
  // addresses, and a call to a pod's address takes that pod's own waypoint, else goes straight
  // (src/proxy/outbound.rs:859-889, ztunnel 1.32.0). Those ways are counted already, so a headless Service adds no way,
  // whatever namespace its EndpointSlice is in.
  it.each<[string, string]>([
    ["in the pod's namespace", 'shop'],
    ['in another namespace', 'payments'],
  ])('a headless Service with no waypoint whose EndpointSlice names one pod adds no way: %s', (_name, namespace) => {
    const r = namingSlotA(twoSlots(WAYPOINT_FOR_ALL, service(namespace, 'legacy', {}, noWaypoint, true)), namespace);

    expect({ ways: waysInto(r), untold: untoldInto(r), notKnown: workloadWays(r, RECOMMENDER).notKnown }).toStrictEqual({
      ways: NO_EXTRA_WAYS,
      untold: [
        [SLOT_A, []],
        [SLOT_B, []],
      ],
      notKnown: [],
    });
  });

  // Where a headless Service names a waypoint, Istio's documentation does not say which waypoint a call to a pod's
  // address passes, so the panel keeps that reason, naming the Service with its namespace; its calls are calls to the
  // pod, so it leaves no way untold.
  it('a headless Service of another namespace that names a waypoint, whose EndpointSlice names one pod, adds no way and keeps its reason', () => {
    const r = withGateways(
      namingSlotA(twoSlots(WAYPOINT_FOR_ALL, service('payments', 'legacy', {}, { 'istio.io/use-waypoint': 'waypoint-b' }, true)), 'payments'),
      gateway('payments', 'waypoint-b'),
    );

    expect({ ways: waysInto(r), untold: untoldInto(r), notKnown: workloadWays(r, RECOMMENDER).notKnown }).toStrictEqual({
      ways: NO_EXTRA_WAYS,
      untold: [
        [SLOT_A, []],
        [SLOT_B, []],
      ],
      notKnown: [
        {
          service: 'payments / legacy',
          reason: "its Service legacy has no cluster IP, so calls to it go to pod addresses, and Istio's documentation does not say which waypoint they pass",
        },
      ],
    });
  });

  // While Services are refused, netatlas cannot tell whether legacy exists or has a cluster IP, nor read its labels, so
  // an endpoint at slot a's address that names no pod may take a call there with no identity, by a way an ingress
  // gateway may take too. That holds with no Gateway API as well.
  it('Services refused: an EndpointSlice address that is one pod\'s address, with no pod named, still leaves that pod\'s ways untold', () => {
    const r: ClusterResources = {
      ...withEndpointSlices(
        withPodIps(recommenderAs(AMBIENT_SHOP, [SLOT_A, { slot: 'a' }], [SLOT_B, { slot: 'b' }]), SLOT_A, ['10.244.1.7']),
        endpointSlice('shop', 'legacy-1', 'legacy', [], ['10.244.1.7']),
      ),
      gateways: 'not-installed',
      gatewayClasses: 'not-installed',
      services: [],
      readErrors: [{ kind: 'services', reason: 'forbidden' }],
    };

    expect(untoldInto(r)).toStrictEqual([
      [SLOT_A, [{ ingress: true }]],
      [SLOT_B, []],
    ]);
  });
});

// A ServiceEntry whose workloadSelector selects pods of its own namespace sends the calls to its host to them, through
// the waypoint its labels or its namespace's name, as for a Service, or straight where it uses none
// (pilot/pkg/serviceregistry/ambient/workloads.go:694-702, services.go:459-528 and waypoints.go:152-177 at 1.32.0). It
// is no way in with resolution NONE, whose calls ztunnel sends on to the address called (services.go:568-570), with an
// empty workloadSelector, which the API admits with a warning (pkg/config/validation/validation.go:3024-3033) and which
// selects nothing (workloads.go:695, pkg/kube/krt/filter.go:145-153), or where the mesh config's
// serviceEntryVisibility is NONE with no policy, which drops it (services.go:497-503). Istio skips a waypoint of
// another namespace where that setting keeps the entry to its own namespace (waypoints.go:182-193), which a policy of
// it, or a mesh config netatlas cannot read, leaves untold (pilot/pkg/model/serviceentry_visibility.go:90-139).
describe('the ways in by a ServiceEntry that selects the pods', () => {
  const RECOMMENDER = 'shop/Deployment/recommender';
  const noWaypoint = { 'istio.io/use-waypoint': 'none' };
  const D = WAYPOINT_DENY_FRONTEND;
  /** WAYPOINT_FOR_ALL with the DENY of frontend at the Gateway shop/waypoint. */
  const SHARED = withPolicies(WAYPOINT_FOR_ALL, D);
  /** SHARED with these ServiceEntries. */
  const withEntries = (...entries: readonly ServiceEntryObject[]): ClusterResources => withServiceEntries(SHARED, ...entries);
  /** WAYPOINT_FOR_ALL as the reader gives it when the role may not list ServiceEntries. */
  const ENTRIES_REFUSED: ClusterResources = { ...WAYPOINT_FOR_ALL, readErrors: [{ kind: 'serviceentries', reason: 'forbidden' }] };
  /** The mesh config found, with no outbound mode and no serviceEntryVisibility. */
  const FOUND: MeshSettings = { state: 'found', outbound: 'unset' };
  /** The mesh config found, with serviceEntryVisibility keeping every entry to its own namespace. */
  const NAMESPACE_ONLY: MeshSettings = { ...FOUND, serviceEntryVisibility: { applyToSidecars: false, defaultVisibility: 'NAMESPACE', policies: 0 } };
  /** Why legacy-vm on payments/waypoint-b leaves its way untold, as the panel gives it after its colon. */
  const OTHER_NAMESPACE =
    "its ServiceEntry legacy-vm names the waypoint payments / waypoint-b of another namespace, which Istio skips where the mesh config's serviceEntryVisibility keeps the entry to its own namespace, and netatlas cannot tell what that setting does here";
  /** The mesh config found, with serviceEntryVisibility hiding every entry. */
  const HIDES_EVERY_ENTRY: MeshSettings = { ...FOUND, serviceEntryVisibility: { applyToSidecars: false, defaultVisibility: 'NONE', policies: 0 } };
  /** SHARED with legacy-vm on shop/waypoint-b, sending a share of its calls to its canary, shop/waypoint-c. */
  const CANARY: ClusterResources = withGateways(
    withEntries(legacyVm({}, { 'istio.io/use-waypoint': 'waypoint-b', 'istio.io/use-waypoint-canary': 'waypoint-c' })),
    gateway('shop', 'waypoint-b'),
    gateway('shop', 'waypoint-c'),
  );
  /** Why legacy-vm on its canary leaves its way untold, as the panel gives it after its colon. */
  const CANARY_REASON = 'its ServiceEntry legacy-vm sends a share of its calls to a second waypoint, shop / waypoint-c (istio.io/use-waypoint-canary)';

  /** A way through a waypoint, as ambientWaysIn gives it: addressed to a Service, to a ServiceEntry, or to the pod. */
  type Way = { readonly waypoint: string; readonly service?: string; readonly serviceEntry?: string; readonly ingress: boolean; readonly policies: readonly AuthorizationPolicyObject[] };
  type Ways = {
    readonly through: readonly Way[];
    readonly straight: boolean;
    readonly untold: readonly { readonly ingress: boolean }[];
    readonly notKnown: readonly { readonly service?: string; readonly serviceEntry?: string; readonly reason: string }[];
  };
  /** What a call through a waypoint is addressed to. */
  const addressed = (w: WayThrough): string => (w.service !== undefined ? `Service ${w.service}` : w.serviceEntry !== undefined ? `ServiceEntry ${w.serviceEntry}` : 'pod');
  /**
   * recommender's pod's ways in, the ways through sorted by waypoint and then by what a call is addressed to, since
   * their order says nothing about the pod; and what netatlas cannot tell about recommender.
   */
  const waysInto = (r: ClusterResources): Ways => {
    const { through, straight, untold } = ambientWaysIn(r, RECOMMENDER, recommenderPod(r));
    const sorted = through.toSorted((a, b) => compareText(a.waypoint, b.waypoint) || compareText(addressed(a), addressed(b)));
    return { through: sorted, straight, untold, notKnown: workloadWays(r, RECOMMENDER).notKnown };
  };
  /** The way through shop/waypoint to recommender's Service, where the waypoint applies these policies. */
  const toService = (...policies: AuthorizationPolicyObject[]): Way => ({ waypoint: 'shop/waypoint', service: 'recommender', ingress: false, policies });
  /** The way through shop/waypoint to recommender's pod. */
  const toPod = (...policies: AuthorizationPolicyObject[]): Way => ({ waypoint: 'shop/waypoint', ingress: false, policies });
  /** The way through `waypoint` to legacy-vm. */
  const toLegacyVm = (waypoint: string, policies: readonly AuthorizationPolicyObject[], ingress = false): Way => ({ waypoint, serviceEntry: 'legacy-vm', ingress, policies });
  /** recommender's own ways in on SHARED, which a ServiceEntry that adds no way leaves as they are. */
  const OWN: Way[] = [toService(D), toPod(D)];
  /** The ServiceEntry legacy-vm of `r`. */
  const legacyVmIn = (r: ClusterResources): ServiceEntryObject => {
    const se = r.serviceEntries === 'not-installed' ? undefined : r.serviceEntries.find((x) => x.metadata.namespace === 'shop' && x.metadata.name === 'legacy-vm');
    if (!se) throw new Error('no ServiceEntry shop/legacy-vm');
    return se;
  };

  it.each<[string, ClusterResources, Ways]>([
    // The pairing of every row below: recommender's own Service and pods use the waypoint, so every way in passes it.
    ['no ServiceEntry', SHARED, { through: OWN, straight: false, untold: [], notKnown: [] }],
    ['one that uses no waypoint is a way straight to the pods', withEntries(legacyVm({}, noWaypoint)), { through: OWN, straight: true, untold: [], notKnown: [] }],
    ['one with resolution NONE that uses no waypoint is no way in', withEntries(legacyVm({ resolution: 'NONE' }, noWaypoint)), { through: OWN, straight: false, untold: [], notKnown: [] }],
    ['one with no workloadSelector that uses no waypoint is no way in', withEntries(serviceEntry('shop', 'legacy-vm', {}, noWaypoint)), { through: OWN, straight: false, untold: [], notKnown: [] }],
    ['one with an empty workloadSelector that uses no waypoint is no way in', withEntries(legacyVm({ workloadSelector: {} }, noWaypoint)), { through: OWN, straight: false, untold: [], notKnown: [] }],
    [
      'one whose workloadSelector has no labels, that uses no waypoint, is no way in',
      withEntries(legacyVm({ workloadSelector: { labels: {} } }, noWaypoint)),
      { through: OWN, straight: false, untold: [], notKnown: [] },
    ],
    // A policy attached to the waypoint's Gateway applies to every call the waypoint takes, a call to legacy-vm too
    // (pilot/pkg/model/policyattachment.go:204-207 at 1.32.0).
    [
      "one on its namespace's waypoint is a way through it",
      withEntries(legacyVm()),
      { through: [toService(D), toLegacyVm('shop/waypoint', [D]), toPod(D)], straight: false, untold: [], notKnown: [] },
    ],
    [
      'one on a waypoint of another namespace that admits it, with no serviceEntryVisibility, is a way through that waypoint',
      legacyVmOnPaymentsWaypoint(SHARED, FOUND),
      { through: [toLegacyVm('payments/waypoint-b', []), toService(D), toPod(D)], straight: false, untold: [], notKnown: [] },
    ],
    [
      'the same, where serviceEntryVisibility keeps every entry to its own namespace, is a way straight to the pods',
      legacyVmOnPaymentsWaypoint(SHARED, NAMESPACE_ONLY),
      { through: OWN, straight: true, untold: [], notKnown: [] },
    ],
    [
      'the same, where serviceEntryVisibility has a policy, is a way netatlas cannot judge',
      legacyVmOnPaymentsWaypoint(SHARED, { ...FOUND, serviceEntryVisibility: { applyToSidecars: false, policies: 1 } }),
      { through: OWN, straight: false, untold: [{ ingress: false }], notKnown: [{ serviceEntry: 'legacy-vm', reason: OTHER_NAMESPACE }] },
    ],
    [
      'the same, where netatlas may not read the mesh config, is a way netatlas cannot judge',
      legacyVmOnPaymentsWaypoint(SHARED, { state: 'forbidden' }),
      { through: OWN, straight: false, untold: [{ ingress: false }], notKnown: [{ serviceEntry: 'legacy-vm', reason: OTHER_NAMESPACE }] },
    ],
    [
      'the same, where the mesh config is missing, is a way netatlas cannot judge',
      legacyVmOnPaymentsWaypoint(SHARED, { state: 'missing' }),
      { through: OWN, straight: false, untold: [{ ingress: false }], notKnown: [{ serviceEntry: 'legacy-vm', reason: OTHER_NAMESPACE }] },
    ],
    [
      'the same, where the mesh config is not valid YAML, is a way netatlas cannot judge',
      legacyVmOnPaymentsWaypoint(SHARED, { state: 'unparsable' }),
      { through: OWN, straight: false, untold: [{ ingress: false }], notKnown: [{ serviceEntry: 'legacy-vm', reason: OTHER_NAMESPACE }] },
    ],
    [
      "one on its namespace's waypoint, where serviceEntryVisibility hides every entry, is no way in",
      withMeshConfig(withEntries(legacyVm()), HIDES_EVERY_ENTRY),
      { through: OWN, straight: false, untold: [], notKnown: [] },
    ],
    // An entry selects pods of its own namespace only (workloads.go:695).
    [
      'one of another namespace whose workloadSelector matches its labels, that uses no waypoint, is no way in',
      withEntries(serviceEntry('payments', 'legacy-vm', { workloadSelector: { labels: { app: 'recommender' } } }, noWaypoint)),
      { through: OWN, straight: false, untold: [], notKnown: [] },
    ],
    [
      "one on its namespace's waypoint, with a policy attached to it, is a way netatlas cannot judge",
      withPolicies(withEntries(legacyVm()), LEGACY_VM_FRONTEND),
      {
        through: OWN,
        straight: false,
        untold: [{ ingress: false }],
        notKnown: [
          {
            serviceEntry: 'legacy-vm',
            reason: 'a policy attached to its ServiceEntry legacy-vm applies at its waypoint shop / waypoint, and netatlas does not evaluate policies attached to ServiceEntries yet',
          },
        ],
      },
    ],
    // Istio reads istio.io/ingress-use-waypoint on the entry, else on its own namespace (services.go:441, 479-481).
    [
      "one on its namespace's waypoint, labelled istio.io/ingress-use-waypoint, is a way through it an ingress gateway may take",
      withEntries(legacyVm({}, { 'istio.io/ingress-use-waypoint': 'true' })),
      { through: [toService(D), toLegacyVm('shop/waypoint', [D], true), toPod(D)], straight: false, untold: [], notKnown: [] },
    ],
    // The label on the entry's own namespace also reaches recommender's Service there, and never a call addressed to the pod.
    [
      "one on its namespace's waypoint, whose namespace is labelled istio.io/ingress-use-waypoint, is a way through it an ingress gateway may take",
      ingressLabelled(withEntries(legacyVm()), 'shop'),
      { through: [{ ...toService(D), ingress: true }, toLegacyVm('shop/waypoint', [D], true), toPod(D)], straight: false, untold: [], notKnown: [] },
    ],
    // Any entry netatlas cannot read may select the pods and use no waypoint, or one it cannot judge, which an ingress
    // gateway may take too.
    [
      'ServiceEntries refused: a way straight, and a way netatlas cannot judge',
      ENTRIES_REFUSED,
      { through: [toService(), toPod()], straight: true, untold: [{ ingress: true }], notKnown: [{ reason: "netatlas's role may not read ServiceEntries" }] },
    ],
    // With no Gateway API no waypoint exists, but an entry netatlas cannot read may still cover a pod's address, a way
    // it cannot judge. The panel, which speaks of waypoints, says nothing there, as where EndpointSlices are refused.
    [
      'ServiceEntries refused, where the cluster serves no Gateway API: a way straight, and a way netatlas cannot judge',
      { ...AMBIENT_SHOP, gateways: 'not-installed', gatewayClasses: 'not-installed', readErrors: [{ kind: 'serviceentries', reason: 'forbidden' }] },
      { through: [], straight: true, untold: [{ ingress: true }], notKnown: [] },
    ],
    ['ServiceEntries not installed: nothing changes', { ...WAYPOINT_FOR_ALL, serviceEntries: 'not-installed' }, { through: [toService(), toPod()], straight: false, untold: [], notKnown: [] }],
    [
      'one that sends a share of its calls to a canary waypoint is a way netatlas cannot judge',
      CANARY,
      { through: OWN, straight: false, untold: [{ ingress: false }], notKnown: [{ serviceEntry: 'legacy-vm', reason: CANARY_REASON }] },
    ],
  ])("recommender's ways in, and what netatlas cannot tell, with a ServiceEntry that selects its pods: %s", (_name, r, expected) => {
    expect(waysInto(r)).toStrictEqual(expected);
  });

  it.each<[string, ClusterResources, { waypoint: string; services: string[]; serviceEntries: string[]; pods: boolean; policies: AuthorizationPolicyObject[] }[]]>([
    ["one on its namespace's waypoint", withEntries(legacyVm()), [{ waypoint: 'shop/waypoint', services: ['recommender'], serviceEntries: ['legacy-vm'], pods: true, policies: [D] }]],
    [
      "one on its namespace's waypoint, where serviceEntryVisibility hides every entry",
      withMeshConfig(withEntries(legacyVm()), HIDES_EVERY_ENTRY),
      [{ waypoint: 'shop/waypoint', services: ['recommender'], serviceEntries: [], pods: true, policies: [D] }],
    ],
    ['ServiceEntries not installed', { ...WAYPOINT_FOR_ALL, serviceEntries: 'not-installed' }, [{ waypoint: 'shop/waypoint', services: ['recommender'], serviceEntries: [], pods: true, policies: [] }]],
  ])("recommender's waypoints, with the ServiceEntries that use each: %s", (_name, r, expected) => {
    expect(workloadWays(r, RECOMMENDER).waypoints).toStrictEqual(expected);
  });

  // The panel's sentence on the calls that skip the waypoint names these.
  it.each<[string, ClusterResources, string[]]>([
    ['one that uses no waypoint', withEntries(legacyVm({}, noWaypoint)), ['legacy-vm']],
    ['one with resolution NONE that uses no waypoint', withEntries(legacyVm({ resolution: 'NONE' }, noWaypoint)), []],
  ])('the ServiceEntries whose calls reach recommender with no waypoint between: %s', (_name, r, expected) => {
    expect(serviceEntriesWithoutWaypoint(r, RECOMMENDER)).toStrictEqual(expected);
  });

  // null: no way in; none: a way straight; not-known: a way netatlas cannot judge, with the reason the panel gives.
  it.each<[string, ClusterResources, Binding | null]>([
    ['with resolution NONE, no way in', withEntries(legacyVm({ resolution: 'NONE' }, noWaypoint)), null],
    // On the namespace's waypoint, so only the missing selector makes it no way in.
    ['with no workloadSelector, no way in', withEntries(serviceEntry('shop', 'legacy-vm', {})), null],
    ['using no waypoint, straight', withEntries(legacyVm({}, noWaypoint)), NONE],
    ["on its namespace's waypoint, through it", withEntries(legacyVm()), WAYPOINT],
    ["on its namespace's waypoint, where serviceEntryVisibility hides every entry, no way in", withMeshConfig(withEntries(legacyVm()), HIDES_EVERY_ENTRY), null],
    ['on a waypoint of another namespace that admits it, with no serviceEntryVisibility, through it', legacyVmOnPaymentsWaypoint(SHARED, FOUND), { kind: 'waypoint', waypoint: 'payments/waypoint-b' }],
    ['on a waypoint of another namespace, where serviceEntryVisibility keeps every entry to its own namespace, straight', legacyVmOnPaymentsWaypoint(SHARED, NAMESPACE_ONLY), NONE],
    [
      'on a waypoint of another namespace, where serviceEntryVisibility has a policy, one netatlas cannot judge',
      legacyVmOnPaymentsWaypoint(SHARED, { ...FOUND, serviceEntryVisibility: { applyToSidecars: false, policies: 1 } }),
      { kind: 'not-known', reason: OTHER_NAMESPACE },
    ],
    ['sending a share of its calls to a canary waypoint, one netatlas cannot judge', CANARY, { kind: 'not-known', reason: CANARY_REASON }],
  ])("legacy-vm's way: %s", (_name, r, expected) => {
    expect(serviceEntryBinding(r, legacyVmIn(r))).toStrictEqual(expected);
  });

  // The policy list keeps saying so, though the way it decides is now told on the panel.
  it('a policy attached to a ServiceEntry stays one netatlas does not evaluate', () => {
    const r = withPolicies(withEntries(legacyVm()), LEGACY_VM_FRONTEND);

    expect(targetOutcomes(r, LEGACY_VM_FRONTEND)).toStrictEqual([
      { kind: 'not-applied', note: 'Not evaluated: attached to ServiceEntry legacy-vm. netatlas does not evaluate policies for ServiceEntries yet.' },
    ]);
  });

  // recommender's own Service and pods use no waypoint, so only a ServiceEntry on the waypoint brings the DENY at its
  // Gateway to calls to recommender.
  it.each<[string, ClusterResources, string[]]>([
    [
      "recommender's Service and pods use no waypoint, and no ServiceEntry: recommender is not covered",
      withPolicies(recommenderWithoutWaypoint(WAYPOINT_FOR_ALL), D),
      ['shop/Deployment/cart', 'shop/Deployment/frontend'],
    ],
    [
      "recommender's Service and pods use no waypoint, and legacy-vm on the waypoint: recommender is covered",
      withServiceEntries(withPolicies(recommenderWithoutWaypoint(WAYPOINT_FOR_ALL), D), legacyVm()),
      ['shop/Deployment/cart', 'shop/Deployment/frontend', RECOMMENDER],
    ],
  ])('the workloads the DENY at the waypoint covers: %s', (_name, r, expected) => {
    expect(coveredWorkloads(r, D)).toStrictEqual(expected);
  });
});

// A kind netatlas may not read can change which way a call between two workloads in ambient mode takes, so their edge
// depends on it; of the kinds refused, the edge names the first of Gateways, GatewayClasses, Services, EndpointSlices
// and ServiceEntries. With no Gateway API no waypoint exists, so refused Services and ServiceEntries change nothing
// there, while an EndpointSlice netatlas cannot read may still list a pod's address and send a call there with no
// identity.
const noApi: ClusterResources = { ...AMBIENT_SHOP, gateways: 'not-installed', gatewayClasses: 'not-installed' };
it.each<[string, ClusterResources, string | undefined]>([
  ['EndpointSlices refused', { ...WAYPOINT_SHOP, readErrors: [{ kind: 'endpointslices', reason: 'forbidden' }] }, "depends: netatlas's role may not read EndpointSlices"],
  [
    'Services and EndpointSlices refused: Services comes first',
    {
      ...WAYPOINT_SHOP,
      services: [],
      readErrors: [
        { kind: 'endpointslices', reason: 'forbidden' },
        { kind: 'services', reason: 'forbidden' },
      ],
    },
    "depends: netatlas's role may not read Services",
  ],
  ['no Gateway API, EndpointSlices refused', { ...noApi, readErrors: [{ kind: 'endpointslices', reason: 'forbidden' }] }, "depends: netatlas's role may not read EndpointSlices"],
  [
    'no Gateway API, Services and EndpointSlices refused: EndpointSlices',
    {
      ...noApi,
      services: [],
      readErrors: [
        { kind: 'endpointslices', reason: 'forbidden' },
        { kind: 'services', reason: 'forbidden' },
      ],
    },
    "depends: netatlas's role may not read EndpointSlices",
  ],
  ['ServiceEntries refused', { ...WAYPOINT_SHOP, readErrors: [{ kind: 'serviceentries', reason: 'forbidden' }] }, "depends: netatlas's role may not read ServiceEntries"],
  [
    'EndpointSlices and ServiceEntries refused: EndpointSlices comes first',
    {
      ...WAYPOINT_SHOP,
      readErrors: [
        { kind: 'serviceentries', reason: 'forbidden' },
        { kind: 'endpointslices', reason: 'forbidden' },
      ],
    },
    "depends: netatlas's role may not read EndpointSlices",
  ],
  // An entry netatlas cannot read may cover the callee's address, whatever the Gateway API, as an EndpointSlice may.
  ['no Gateway API, ServiceEntries refused', { ...noApi, readErrors: [{ kind: 'serviceentries', reason: 'forbidden' }] }, "depends: netatlas's role may not read ServiceEntries"],
])('what an edge between workloads in ambient mode depends on: %s', (_name, r, expected) => {
  expect(waypointDepends(r)).toBe(expected);
});
