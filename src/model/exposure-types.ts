// The ways into a cluster from outside it, as the Exposure page, the Ways in column and the Ways in tab read them. The
// shapes live apart from the rules that build them, so the page models and the rules of each kind share one vocabulary.

/**
 * The most pairs of host and match one route object is followed through one by one. A route can combine its hosts and
 * its matches into more pairs than a page should work through on every read of the cluster, so a larger one is shown
 * whole, with what netatlas cannot tell about it, rather than pair by pair.
 */
export const MAX_ROUTE_USES = 1000;

/**
 * The most pairs of a match and a server a route object too large to follow one by one is followed through workload by
 * workload: each of its rules on each server of its kind, so a workload is given only the hosts and servers its own
 * rules are on. Past it the object is shown whole, every workload on every host, with a note that says so.
 */
export const MAX_WORKLOAD_USES = 1000;

export type WayInKind ='load-balancer' | 'node-port' | 'external-ip' | 'ingress' | 'gateway-route' | 'istio-route' | 'host-port' | 'host-network';

/** Every kind of way in with its label, in the order the filter and the page list them. */
export const WAY_IN_KINDS: readonly { readonly kind: WayInKind; readonly label: string }[] = [
  { kind: 'load-balancer', label: 'Load balancer' },
  { kind: 'node-port', label: 'Node port' },
  { kind: 'external-ip', label: 'External IP' },
  { kind: 'ingress', label: 'Ingress' },
  { kind: 'gateway-route', label: 'Gateway route' },
  { kind: 'istio-route', label: 'Istio route' },
  { kind: 'host-port', label: 'Host port' },
  { kind: 'host-network', label: 'Host network' },
];

/** A workload a way in leads to, by `workloadIdOf`; `sure` is false where netatlas cannot tell that requests reach it. */
export interface BehindWorkload {
  readonly id: string;
  readonly sure: boolean;
}

/** What a way in leads to: the workloads netatlas can name, notes on them, and whether it may lead to one it cannot name. */
export interface Behind {
  readonly workloads: readonly BehindWorkload[];
  readonly notes: readonly string[];
  readonly anyWorkload: boolean;
}

/** Where one line of a way in is reached: its address lines and its ports. */
export interface ReachedAt {
  readonly address: readonly string[];
  readonly ports: readonly string[];
}

/**
 * One line of a way's Hosts and paths cell and the workloads its requests reach, with the sureness of each, and the
 * address lines and ports of the servers, listeners or TLS hosts it is on: a way of several of them lists them all, and
 * one host is reached on its own.
 */
export interface HostBehind extends ReachedAt {
  readonly host: string;
  readonly behind: readonly BehindWorkload[];
}

/** One way in, one row of the Exposure page. */
export interface WayIn {
  readonly kind: WayInKind;
  /** Unique in the cluster: `<kind>/<namespace>/<name>`, then more parts where one object gives several ways in. */
  readonly id: string;
  readonly namespace: string;
  /** What the Way in cell names. */
  readonly object: string;
  readonly address: readonly string[];
  readonly ports: readonly string[];
  readonly hosts: readonly string[];
  /**
   * One entry per line of `hosts`, in the same order. `behind` alone cannot say which host and path leads to which
   * workload, and a workload's ways in are listed one per host and path.
   */
  readonly hostsBehind: readonly HostBehind[];
  readonly from: readonly string[];
  readonly behind: readonly BehindWorkload[];
  /**
   * The workloads its parts that write no host line reach (an Istio tcp route), with the sureness of each, given only
   * where the way also has parts that write one. A host line naming a workload says nothing of how sure such a part is
   * of it, so `behind` less the workloads the host lines name would lose a sure reach there. Where it is absent, every
   * workload of `behind` that no host line names is reached by the way's address alone.
   */
  readonly behindWithoutHost?: readonly BehindWorkload[];
  /**
   * Where the line with no host of each workload is reached, by the workload's id, where that is not the way's whole
   * address and ports: the parts that write no host line and lead to it (Istio tcp routes) are on servers of their own,
   * as with a tcp route beside http routes, or two tcp routes on two servers. A workload it does not name is reached at
   * the way's own address and ports.
   */
  readonly byAddressOf?: Readonly<Record<string, ReachedAt>>;
  readonly notes: readonly string[];
  /** Its requests may reach a workload netatlas cannot name. */
  readonly anyWorkload: boolean;
  /** False where it opens nothing (not accepted, not exported, no way to its gateway), so it is listed and not counted. */
  readonly opens: boolean;
}

/**
 * One line of a workload's ways in: a host and path of an opened way that leads to it, or `host: null` where the way
 * leads to it through no host and path of its own, by its address only.
 */
export interface WayInLine extends ReachedAt {
  readonly host: string | null;
  readonly way: WayIn;
  readonly sure: boolean;
}

/**
 * The ways into one cluster, and what netatlas could not read or tell about them: a kind it may not read is never shown
 * as none, so the page needs these beside the list.
 */
export interface WaysIn {
  readonly ways: readonly WayIn[];
  readonly unread: readonly string[];
  readonly grant: boolean;
  readonly unsure: boolean;
  readonly gatewayApiAbsent: boolean;
}
