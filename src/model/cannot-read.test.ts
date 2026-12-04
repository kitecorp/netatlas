import { expect, it } from 'vitest';
import { cannotReadLines, outboundCannotReadLines } from './cannot-read';
import { CILIUM, withoutCiliumKinds } from './fixtures/cilium';
import { AMBIENT_SHOP, RECOMMENDER_AT_SERVICE, SHOP, WAYPOINT_SHOP, withPolicies } from './fixtures/shop';
import type { ClusterResources, WatchedKind } from './types';

/** `r` as a reader delivers it when the API server refuses these kinds: each named in readErrors. */
const refusingIn = (r: ClusterResources, ...kinds: WatchedKind[]): ClusterResources => ({ ...r, readErrors: kinds.map((kind) => ({ kind, reason: 'forbidden' as const })) });
/** SHOP, whose pods run sidecars and whose policies all have selectors, refusing these kinds. */
const refusing = (...kinds: WatchedKind[]): ClusterResources => refusingIn(SHOP, ...kinds);

// The views read the namespaces, the pods, the ReplicaSets and Jobs that own pods, both kinds of policy, the
// ServiceEntries and the Sidecars, and name each of them netatlas may not read, always in that order. Without the
// ReplicaSets a Deployment's pod is named by its ReplicaSet, so its measured calls would read `not running now`
// with no line saying why. DaemonSets give no line here; the overview names them.
it.each<[string, ClusterResources, string[]]>([
  ['nothing refused', refusing(), []],
  [
    // The two kinds the map and the Traffic view did not name.
    'ServiceEntries and Sidecars refused',
    refusing('serviceentries', 'sidecars'),
    ["Cannot read ServiceEntries: netatlas's role does not allow it.", "Cannot read Sidecars: netatlas's role does not allow it."],
  ],
  [
    'every kind but Services, Gateways, GatewayClasses and EndpointSlices refused, in another order',
    refusing('sidecars', 'serviceentries', 'daemonsets', 'jobs', 'replicasets', 'authorizationpolicies', 'networkpolicies', 'pods', 'namespaces'),
    [
      "Cannot read Namespaces: netatlas's role does not allow it.",
      "Cannot read Pods: netatlas's role does not allow it.",
      "Cannot read ReplicaSets: netatlas's role does not allow it.",
      "Cannot read Jobs: netatlas's role does not allow it.",
      "Cannot read NetworkPolicies: netatlas's role does not allow it.",
      "Cannot read AuthorizationPolicies: netatlas's role does not allow it.",
      "Cannot read ServiceEntries: netatlas's role does not allow it.",
      "Cannot read Sidecars: netatlas's role does not allow it.",
    ],
  ],
])('cannotReadLines: %s', (_name, r, expected) => {
  expect(cannotReadLines(r)).toStrictEqual(expected);
});

// Services, Gateways and GatewayClasses matter only where a waypoint may decide calls: to a pod in ambient mode, or
// through a policy attached by targetRefs. So the Policy map and the Traffic page name them only in such a cluster, after
// the kinds above and in this order, while the Overview names every kind netatlas may not read.
it.each<[string, ClusterResources, string[]]>([
  ['Services refused, with pods in ambient mode', refusingIn(AMBIENT_SHOP, 'services'), ["Cannot read Services: netatlas's role does not allow it."]],
  ['GatewayClasses refused, with pods in ambient mode', refusingIn(AMBIENT_SHOP, 'gatewayclasses'), ["Cannot read GatewayClasses: netatlas's role does not allow it."]],
  ['Gateways refused, with a policy attached by targetRefs and no pod in ambient mode', refusingIn(withPolicies(SHOP, RECOMMENDER_AT_SERVICE), 'gateways'), ["Cannot read Gateways: netatlas's role does not allow it."]],
  ['all three refused, with neither a pod in ambient mode nor a policy attached by targetRefs', refusing('services', 'gateways', 'gatewayclasses'), []],
  [
    'every kind but EndpointSlices refused, with pods in ambient mode, in another order',
    refusingIn(AMBIENT_SHOP, 'gatewayclasses', 'sidecars', 'services', 'serviceentries', 'daemonsets', 'gateways', 'jobs', 'replicasets', 'authorizationpolicies', 'networkpolicies', 'pods', 'namespaces'),
    [
      "Cannot read Namespaces: netatlas's role does not allow it.",
      "Cannot read Pods: netatlas's role does not allow it.",
      "Cannot read ReplicaSets: netatlas's role does not allow it.",
      "Cannot read Jobs: netatlas's role does not allow it.",
      "Cannot read NetworkPolicies: netatlas's role does not allow it.",
      "Cannot read AuthorizationPolicies: netatlas's role does not allow it.",
      "Cannot read ServiceEntries: netatlas's role does not allow it.",
      "Cannot read Sidecars: netatlas's role does not allow it.",
      "Cannot read Services: netatlas's role does not allow it.",
      "Cannot read Gateways: netatlas's role does not allow it.",
      "Cannot read GatewayClasses: netatlas's role does not allow it.",
    ],
  ],
])('cannotReadLines, where a waypoint may decide calls: %s', (_name, r, expected) => {
  expect(cannotReadLines(r)).toStrictEqual(expected);
});

/** WAYPOINT_SHOP, whose pods in shop and payments run in ambient mode, refusing Services and EndpointSlices. */
const REFUSING_SLICES_IN_AMBIENT = refusingIn(WAYPOINT_SHOP, 'services', 'endpointslices');

// A Service's EndpointSlice may name a pod of any namespace, so where a waypoint may decide calls it is one more kind the
// maps rest on, named after the three that place a waypoint. Where none may, it changes nothing they say.
it.each<[string, ClusterResources, string[]]>([
  [
    'EndpointSlices refused, with a pod in ambient mode: the line follows the three waypoint kinds',
    REFUSING_SLICES_IN_AMBIENT,
    ["Cannot read Services: netatlas's role does not allow it.", "Cannot read EndpointSlices: netatlas's role does not allow it."],
  ],
  ['EndpointSlices refused, with no pod in ambient mode and no policy attached by targetRef: no line', refusing('endpointslices'), []],
])('cannotReadLines: %s', (_name, r, expected) => {
  expect(cannotReadLines(r)).toStrictEqual(expected);
});

// Outbound reads where a pod's calls go, never which Service sends calls into it.
it('the Outbound page never lists EndpointSlices', () => {
  expect(outboundCannotReadLines(REFUSING_SLICES_IN_AMBIENT)).toStrictEqual([]);
});

// Outbound rests on none of the kinds that place a waypoint, so its page names none of their lines, even with pods in
// ambient mode; it still names a kind it rests on (here ServiceEntries).
it('outboundCannotReadLines: the waypoint kinds and ServiceEntries refused, with pods in ambient mode', () => {
  expect(outboundCannotReadLines(refusingIn(AMBIENT_SHOP, 'gatewayclasses', 'services', 'serviceentries', 'gateways'))).toStrictEqual([
    "Cannot read ServiceEntries: netatlas's role does not allow it.",
  ]);
});

// A role kept from an earlier release lists neither Cilium kind where the cluster serves cilium.io. Each refused Cilium
// kind is one more line on every view, after the kinds above, CiliumNetworkPolicies before CiliumClusterwideNetworkPolicies
// whatever order the reader gave them in. A cluster that does not serve cilium.io has no Cilium kind to refuse.
it.each<[string, ClusterResources, string[]]>([
  ['CiliumNetworkPolicies refused', refusingIn(CILIUM, 'ciliumnetworkpolicies'), ["Cannot read CiliumNetworkPolicies: netatlas's role does not allow it."]],
  [
    'both Cilium kinds refused, given cluster-wide first',
    refusingIn(CILIUM, 'ciliumclusterwidenetworkpolicies', 'ciliumnetworkpolicies'),
    ["Cannot read CiliumNetworkPolicies: netatlas's role does not allow it.", "Cannot read CiliumClusterwideNetworkPolicies: netatlas's role does not allow it."],
  ],
  [
    'both Cilium kinds, Sidecars and NetworkPolicies refused, in another order',
    refusingIn(CILIUM, 'ciliumclusterwidenetworkpolicies', 'ciliumnetworkpolicies', 'sidecars', 'networkpolicies'),
    [
      "Cannot read NetworkPolicies: netatlas's role does not allow it.",
      "Cannot read Sidecars: netatlas's role does not allow it.",
      "Cannot read CiliumNetworkPolicies: netatlas's role does not allow it.",
      "Cannot read CiliumClusterwideNetworkPolicies: netatlas's role does not allow it.",
    ],
  ],
  ['both Cilium kinds readable', refusingIn(CILIUM), []],
  ['a cluster that does not serve cilium.io, NetworkPolicies refused', refusingIn(withoutCiliumKinds(CILIUM), 'networkpolicies'), ["Cannot read NetworkPolicies: netatlas's role does not allow it."]],
])('cannotReadLines in a cluster that runs Cilium: %s', (_name, r, expected) => {
  expect(cannotReadLines(r)).toStrictEqual(expected);
});

// Cilium's policies restrict where a pod's calls go, so Outbound names a refused Cilium kind as well.
it.each<[string, ClusterResources, string[]]>([
  ['CiliumClusterwideNetworkPolicies refused', refusingIn(CILIUM, 'ciliumclusterwidenetworkpolicies'), ["Cannot read CiliumClusterwideNetworkPolicies: netatlas's role does not allow it."]],
  [
    'both Cilium kinds refused, given cluster-wide first',
    refusingIn(CILIUM, 'ciliumclusterwidenetworkpolicies', 'ciliumnetworkpolicies'),
    ["Cannot read CiliumNetworkPolicies: netatlas's role does not allow it.", "Cannot read CiliumClusterwideNetworkPolicies: netatlas's role does not allow it."],
  ],
  ['both Cilium kinds readable', refusingIn(CILIUM), []],
])('outboundCannotReadLines in a cluster that runs Cilium: %s', (_name, r, expected) => {
  expect(outboundCannotReadLines(r)).toStrictEqual(expected);
});
