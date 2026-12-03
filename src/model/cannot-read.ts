import { cannotReadLine, forbidden } from './format';
import { attachedByTarget } from './istio';
import type { ClusterResources, WatchedKind } from './types';

/**
 * The kinds the Policy map, the Traffic map and Outbound read, in the order their lines are shown.
 * ReplicaSets and Jobs name the workload a pod belongs to: without the ReplicaSets a Deployment's pod is named
 * by its ReplicaSet, while Istio names it by the Deployment, so its measured calls read `not running now`.
 * DaemonSets are left to the overview, which names them.
 */
const VIEW_KINDS: readonly WatchedKind[] = ['namespaces', 'pods', 'replicasets', 'jobs', 'networkpolicies', 'authorizationpolicies', 'serviceentries', 'sidecars'];

/** The kinds that say which waypoint takes a call, which only the Policy map and the Traffic map rest on, after the others. */
const WAYPOINT_KINDS: readonly WatchedKind[] = ['services', 'gateways', 'gatewayclasses'];

/** The kinds those three rest on that netatlas may not read, in the order their lines are shown. */
export const unreadViewKinds = (r: ClusterResources): WatchedKind[] => VIEW_KINDS.filter((k) => forbidden(r, k));

/**
 * Whether a waypoint may decide calls in the cluster: one takes calls only from pods in ambient mode, and applies only
 * policies attached by targetRef or targetRefs. Elsewhere the kinds that place a waypoint change nothing the maps say.
 */
const waypointsMatter = (r: ClusterResources): boolean =>
  r.pods.some((p) => p.mesh === 'ambient') || (r.authorizationPolicies !== 'not-installed' && r.authorizationPolicies.some(attachedByTarget));

/**
 * The lines the Policy map and the Traffic page, once for both its parts, show for the kinds netatlas may not read
 * that their verdicts depend on, one `cannotReadLine` per kind, so that none of them reads a refused kind as none.
 */
export function cannotReadLines(r: ClusterResources): string[] {
  return [...unreadViewKinds(r), ...(waypointsMatter(r) ? WAYPOINT_KINDS.filter((k) => forbidden(r, k)) : [])].map(cannotReadLine);
}

/** The lines the Outbound part shows: only for the kinds it rests on, which place no waypoint. */
export function outboundCannotReadLines(r: ClusterResources): string[] {
  return unreadViewKinds(r).map(cannotReadLine);
}
