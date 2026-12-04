import type { PodClass } from './classes';
import type { EACH_DESTINATION, PortSet } from './ports';
import type { IPBlock, PolicyRef } from './types';

// What the translations of every network policy kind (netpol.ts, cilium.ts) and the network layer that judges their
// entries (network.ts) share. This module imports none of them, so whichever of them a bundler loads first finds these
// values already set: a value read across an import cycle while a module loads is undefined.

/** Whether a rule's selector holds for a pod or a peer. `cannot-tell`: it rests on something netatlas did not evaluate. */
export type Holds = 'yes' | 'no' | 'cannot-tell';
export type Side = 'ingress' | 'egress';

/** Whether every part holds: `no` as soon as one part does not, `yes` only when each does. */
export const allHold = (parts: readonly Holds[]): Holds => (parts.includes('no') ? 'no' : parts.every((p) => p === 'yes') ? 'yes' : 'cannot-tell');

/** Whether some part holds: `yes` as soon as one does, `no` only when none can. */
export const anyHolds = (parts: readonly Holds[]): Holds => (parts.includes('yes') ? 'yes' : parts.every((p) => p === 'no') ? 'no' : 'cannot-tell');

/** The other end of a call: a class of pods, one address, or the node that stands for every address outside the cluster. */
export type Peer = { readonly class: PodClass } | { readonly address: string } | { readonly outside: true };

/** What the Internet line and the address rules show of an entry's peers outside the cluster; block null is every peer, in or outside the cluster. */
export interface OutsidePeer {
  readonly block: IPBlock | null;
  readonly text: string;
  readonly names?: readonly string[];
  readonly cannotTell?: string;
}

/** What a rule with no peers shows of the peers outside the cluster: it admits every one of them. */
export const ANY_ADDRESS: OutsidePeer = { block: null, text: 'any address' };

/** Whether an outside peer is every peer, in the cluster or outside it: a mark on the workload, not a line. */
export const isEveryPeer = (o: OutsidePeer): boolean => o.block === null && !o.names?.length && o.cannotTell === undefined;

/** One rule of one policy on one side, as every network kind is translated before a side is decided. */
export interface Entry {
  readonly policy: PolicyRef;
  readonly side: Side;
  readonly action: 'allow' | 'deny' | 'pass';
  /** Whether the rule restricts the side of the pods it selects to what the allows on that side let through. */
  readonly defaultDeny: boolean;
  /** The place of the entry in a tier that is walked in order. */
  readonly order: number;
  readonly subject: (c: PodClass) => Holds;
  readonly peer: (p: Peer) => Holds;
  /** The ports of the rule, with named ports resolved on the destination pod's class where there is one. */
  readonly ports: (dst: PodClass | 'address' | typeof EACH_DESTINATION) => PortSet;
  /** Whether only some requests on the rule's ports pass, because rules on each request decide the rest. */
  readonly someRequests: boolean;
  /** Why the subject or the peer cannot tell, set whenever either can. */
  readonly why?: string;
  /** Why the peer cannot tell where the reason names the peer; `why` where it gives none. */
  readonly whyOf?: (p: Peer) => string | undefined;
  readonly outside: readonly OutsidePeer[];
  /** The rule's peers hold every pod of every namespace, so among the cluster's pods it restricts nothing, though it names peers. */
  readonly everyPod?: true;
  /** What the rule lets through that has no port to draw, such as ICMP types, as the panel lists it. */
  readonly protocols?: readonly string[];
}

/**
 * What the network's settings make of every side. `default`: the side is as its policies say. `always`: every side is
 * restricted, with or without a policy. `off`: no policy is enforced. `unknown`: netatlas could not read the settings.
 * `nodeReachesItsPods`: each node gets into the pods on it whatever policy says, so a caller on a node's network may get
 * into a pod whose ingress is restricted. `hostFirewall`: the host firewall may be on, so that mode always may restrict
 * a pod on a node's network.
 */
export interface Enforcement {
  readonly mode: 'default' | 'always' | 'off' | 'unknown';
  readonly reason?: string;
  readonly nodeReachesItsPods?: true;
  readonly hostFirewall?: true;
}

/** The cluster as its policies say, which a cluster with no settings to read always is. */
export const AS_WRITTEN: Enforcement = { mode: 'default' };

/** The label Kubernetes gives every namespace, its name. */
export const NAMESPACE_NAME = 'kubernetes.io/metadata.name';

/** `203.0.113.0/24 except 203.0.113.128/25`: an address block as the map and Outbound name it. */
export const cidrText = (b: IPBlock): string => (b.except?.length ? `${b.cidr} except ${b.except.join(', ')}` : b.cidr);
