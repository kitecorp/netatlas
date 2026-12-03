import { describe, expect, it } from 'vitest';
import {
  AMBIENT_SHOP,
  deployment,
  gateway,
  ISTIO_WAYPOINT_CLASS,
  recommenderAs,
  recommenderWithoutWaypoint,
  service,
  WAYPOINT_FOR_ALL,
  WAYPOINT_SHOP,
  withGateways,
  withServices,
  type GatewayOptions,
} from './fixtures/shop';
import type { ClusterResources, GatewayClassInfo, GatewayListener, Labels, PodInfo, ServiceInfo } from './types';
import { ambientWaysIn, podBinding, serviceBinding, waypointIdentities, workloadWays, type Binding } from './waypoints';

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
    ['the waypoint has no address', waypointWith({ addressed: false }), 'shop', 'recommender', NONE],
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
  const edgeGateway = (options: GatewayOptions = {}) => gateway('shop', 'edge-gw', { className: 'edge', labels: {}, listeners: [{ port: 80, protocol: 'HTTP', from: 'Same' }], ...options });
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
    ['its Service names it, and the Gateway has no address', withEdge(recommenderLabelled({ 'istio.io/use-waypoint': 'edge-gw' }), { addressed: false }), NONE],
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
    ['the Gateway has no address', { addressed: false }, NONE],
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
// the Services that select that pod: one with a cluster IP and no waypoint is a way straight to it, whatever other pods
// it selects or leaves out, and one with a waypoint is a way through that waypoint to the pods it selects alone.
describe('the ways in to one pod of a workload, by the Services that select it', () => {
  const RECOMMENDER = 'shop/Deployment/recommender';
  /** `r` with recommender's two pods, slot a and slot b, and these Services. */
  const twoSlots = (r: ClusterResources, ...services: readonly ServiceInfo[]): ClusterResources =>
    withServices(recommenderAs(r, ['recommender-8f6b5d4c7-z5p9k', { slot: 'a' }], ['recommender-8f6b5d4c7-c4n7r', { slot: 'b' }]), ...services);
  /** The pods of recommender in `r`, by name. */
  const recommenderPods = (r: ClusterResources): PodInfo[] => r.pods.filter((p) => p.workload.name === 'recommender');
  /** Each pod's ways in: each way through a waypoint as waypoint, Service (empty for a call to the pod) and its policies' names, and whether a way goes straight. */
  const waysInto = (r: ClusterResources) =>
    recommenderPods(r).map((pod) => {
      const ways = ambientWaysIn(r, RECOMMENDER, pod);
      return { pod: pod.name, through: ways.through.map((w) => [w.waypoint, w.service ?? '', w.policies.map((p) => p.metadata.name)]), straight: ways.straight };
    });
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

  /** The reason a Service of the namespace with a cluster IP, no selector and no waypoint leaves untold, as the panel gives it after its colon. */
  const NO_SELECTOR = (name: string) => `the Service ${name} of its namespace has no selector, so netatlas does not read which pods it sends calls to, and calls to it pass no waypoint`;

  // A call to legacy passes no waypoint, and may reach any pod of shop: whether it reaches recommender's netatlas does not
  // read, so it cannot tell whether every call to recommender passes the waypoint. Without a cluster IP, a call to legacy
  // is addressed to a pod and passes the pod's waypoint, which is how an ExternalName Service, which has none either, is
  // read too.
  it.each<[string, ServiceInfo, { reason: string }[]]>([
    ['a Service with a cluster IP and no selector, which uses no waypoint', service('shop', 'legacy', {}, noWaypoint), [{ reason: NO_SELECTOR('legacy') }]],
    ['a Service with no cluster IP and no selector, as an ExternalName Service is', service('shop', 'legacy', {}, noWaypoint, true), []],
  ])('what netatlas cannot tell about the ways in to recommender: %s', (_name, s, expected) => {
    expect(workloadWays(withServices(WAYPOINT_FOR_ALL, s), RECOMMENDER).notKnown).toStrictEqual(expected);
  });

  // Every cluster has the Service default/kubernetes, with a cluster IP and no selector: it is the API server's own, and
  // sends calls to the API server's addresses, never to a pod. web, in default, uses the waypoint of shop for calls to
  // its pods and has no Service, so a Service of default with no selector is the one way it may be reached straight.
  it.each<[string, ServiceInfo[], { reason: string }[]]>([
    ['the API server\'s own Service, kubernetes', [service('default', 'kubernetes', {}, { component: 'apiserver', provider: 'kubernetes' })], []],
    ['kubernetes, and another Service with no selector', [service('default', 'kubernetes', {}, { component: 'apiserver', provider: 'kubernetes' }), service('default', 'legacy', {})], [{ reason: NO_SELECTOR('legacy') }]],
    [
      "the API server's own Service, kubernetes, labelled to use the waypoint of shop",
      [service('default', 'kubernetes', {}, { component: 'apiserver', provider: 'kubernetes', 'istio.io/use-waypoint': 'waypoint', 'istio.io/use-waypoint-namespace': 'shop' })],
      [],
    ],
  ])('what netatlas cannot tell about the ways in to a workload of default: %s', (_name, services, expected) => {
    const web = deployment('default', 'web', ['web-6f7c8d9b5-t4k2q'], [], { 'istio.io/use-waypoint': 'waypoint', 'istio.io/use-waypoint-namespace': 'shop' }).map((p) => ({ ...p, mesh: 'ambient' as const }));
    const r: ClusterResources = withServices(
      {
        ...withGateways(WAYPOINT_FOR_ALL, gateway('shop', 'waypoint', { labels: { 'istio.io/waypoint-for': 'all' }, listeners: [{ port: 15008, protocol: 'HBONE', from: 'All' }] })),
        namespaces: [...WAYPOINT_FOR_ALL.namespaces, { name: 'default', labels: { 'kubernetes.io/metadata.name': 'default', 'istio.io/dataplane-mode': 'ambient' } }],
        pods: [...WAYPOINT_FOR_ALL.pods, ...web],
      },
      ...services,
    );

    expect(workloadWays(r, 'default/Deployment/web').notKnown).toStrictEqual(expected);
  });

  /** The reason a Service of the namespace with a cluster IP and no selector gives where it uses a waypoint, as the panel gives it after its colon. */
  const NO_SELECTOR_THROUGH = (name: string, waypoint: string) =>
    `the Service ${name} of its namespace has no selector, so netatlas does not read which pods it sends calls to, and calls to it pass its waypoint ${waypoint}`;
  /** `r` with a second waypoint, shop/waypoint-b, for calls to Services, and these Services. */
  const withWaypointB = (r: ClusterResources, ...services: readonly ServiceInfo[]): ClusterResources => withGateways(withServices(r, ...services), gateway('shop', 'waypoint-b'));
  const useB = { 'istio.io/use-waypoint': 'waypoint-b' };

  // A call to legacy passes waypoint-b, whatever recommender's own Service and pods use, and then reaches pods netatlas
  // does not read. netatlas counts such a Service for the pods of its own namespace only, though Istio sends its calls
  // to whichever pods its EndpointSlices name, in any namespace. So what waypoint-b lets in may reach recommender, and
  // netatlas cannot tell what decides the calls to it, whether its pods use a waypoint or not. Without a cluster IP, a
  // call to legacy is addressed to a pod, so legacy is no way in; netatlas does not count a Service of payments for shop.
  it.each<[string, ClusterResources, { reason: string }[]]>([
    [
      'its pods use a waypoint, and a Service with a cluster IP and no selector uses a second one',
      withWaypointB(WAYPOINT_FOR_ALL, service('shop', 'legacy', {}, useB)),
      [{ reason: NO_SELECTOR_THROUGH('legacy', 'shop / waypoint-b') }],
    ],
    [
      'its pods and its Service use no waypoint, and a Service with a cluster IP and no selector uses one',
      withWaypointB(recommenderWithoutWaypoint(WAYPOINT_FOR_ALL), service('shop', 'legacy', {}, useB)),
      [{ reason: NO_SELECTOR_THROUGH('legacy', 'shop / waypoint-b') }],
    ],
    ['a Service with no cluster IP and no selector uses a second waypoint', withWaypointB(WAYPOINT_FOR_ALL, service('shop', 'legacy', {}, useB, true)), []],
    [
      'a Service of another namespace, with a cluster IP and no selector, uses a waypoint there',
      withGateways(withServices(WAYPOINT_FOR_ALL, service('payments', 'legacy', {}, useB)), gateway('payments', 'waypoint-b')),
      [],
    ],
  ])('what netatlas cannot tell about the ways in to recommender, by a Service with no selector that uses a waypoint: %s', (_name, r, expected) => {
    expect(workloadWays(r, RECOMMENDER).notKnown).toStrictEqual(expected);
  });
});
