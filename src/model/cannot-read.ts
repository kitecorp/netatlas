import { cannotReadLine, forbidden } from './format';
import type { ClusterResources, WatchedKind } from './types';
import { waypointsMatter } from './waypoints';

/**
 * The kinds the Policy map, the Traffic map and Outbound read, in the order their lines are shown.
 * ReplicaSets and Jobs name the workload a pod belongs to: without the ReplicaSets a Deployment's pod is named
 * by its ReplicaSet, while Istio names it by the Deployment, so its measured calls read `not running now`.
 * DaemonSets are left to the overview, which names them. Cilium's two kinds come last: only a cluster that serves them
 * can refuse them, so the lines of every other cluster keep their order.
 */
const VIEW_KINDS: readonly WatchedKind[] = [
  'namespaces',
  'pods',
  'replicasets',
  'jobs',
  'networkpolicies',
  'authorizationpolicies',
  'serviceentries',
  'sidecars',
  'ciliumnetworkpolicies',
  'ciliumclusterwidenetworkpolicies',
];

/**
 * The kinds that decide the ways in to a pod: the Services that send calls to it, found by their selector or by an
 * EndpointSlice of theirs in any namespace, and the waypoint that takes those calls. Only the Policy map and the Traffic
 * map rest on them, after the others.
 */
const WAYPOINT_KINDS: readonly WatchedKind[] = ['services', 'gateways', 'gatewayclasses', 'endpointslices'];

/** The kinds those three rest on that netatlas may not read, in the order their lines are shown. */
export const unreadViewKinds = (r: ClusterResources): WatchedKind[] => VIEW_KINDS.filter((k) => forbidden(r, k));

/**
 * The lines the Policy map and the Traffic page, once for both its parts, show for the kinds netatlas may not read
 * that their verdicts depend on, one `cannotReadLine` per kind, so that none of them reads a refused kind as none.
 */
export function cannotReadLines(r: ClusterResources): string[] {
  return [...unreadViewKinds(r), ...(waypointsMatter(r) ? WAYPOINT_KINDS.filter((k) => forbidden(r, k)) : [])].map(cannotReadLine);
}

/** The lines the Outbound page shows: only for the kinds it rests on, which place no waypoint. */
export function outboundCannotReadLines(r: ClusterResources): string[] {
  return unreadViewKinds(r).map(cannotReadLine);
}
