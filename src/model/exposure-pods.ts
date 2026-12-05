// The ways in a pod opens on its node: a host port, or the node's own network. netatlas reads no Node, so the address
// is described by the node it runs on, never listed.
import { addressWords } from './address-words';
import { workloadIdOf } from './classes';
import { podsBehind } from './exposure-behind';
import type { WayIn, WayInKind } from './exposure-types';
import { workloadText } from './format';
import type { ClusterResources, PodInfo } from './types';

// A host port bound to one of these takes every address of its node.
const EVERY_HOST_ADDRESS = new Set(['0.0.0.0', '::']);

const unique = (lines: readonly string[]): string[] => [...new Set(lines)];

/** `Pod <ns> / <pod>` for one pod; for more, the count and the workload they belong to. */
function objectOf(pods: readonly PodInfo[]): string {
  const [first] = pods as [PodInfo, ...PodInfo[]];
  return pods.length === 1 ? `Pod ${workloadText(first.namespace, first.name)}` : `${pods.length} pods of ${first.workload.kind} ${workloadText(first.namespace, first.workload.name)}`;
}

/** The node's address as a sentence: one pod runs on one node, more may run on several. */
const nodeOf = (pods: readonly PodInfo[]): string => (pods.length === 1 ? "its node's address" : 'the address of each node that runs one of its pods');

function wayOf(kind: WayInKind, pods: readonly PodInfo[], address: readonly string[], ports: readonly string[]): WayIn {
  const [first] = pods as [PodInfo, ...PodInfo[]];
  return {
    kind,
    id: `${kind}/${workloadIdOf(first)}`,
    namespace: first.namespace,
    object: objectOf(pods),
    address,
    ports,
    hosts: [],
    hostsBehind: [],
    // Nothing netatlas reads limits who reaches a node's address, so it says any address, as for a node port.
    from: ['any address'],
    behind: podsBehind(pods),
    notes: [],
    anyWorkload: false,
    opens: true,
  };
}

function hostPortWay(pods: readonly PodInfo[]): WayIn {
  const declared = pods.flatMap((p) => p.ports.flatMap((port) => (port.hostPort === undefined ? [] : [{ ...port, hostPort: port.hostPort }])));
  const address = declared.map((p) =>
    p.hostIP !== undefined && !EVERY_HOST_ADDRESS.has(p.hostIP) ? `${addressWords(p.hostIP)}, port ${p.hostPort}` : `${nodeOf(pods)}, port ${p.hostPort}`,
  );
  return wayOf('host-port', pods, unique(address), unique(declared.map((p) => `${p.protocol} ${p.hostPort}`)));
}

function hostNetworkWay(pods: readonly PodInfo[]): WayIn {
  const declared = unique(pods.flatMap((p) => p.ports.map((port) => `${port.protocol} ${port.port}`)));
  // A pod on its node's network listens on its node's addresses on any port it opens, declared or not.
  const ports = declared.length ? [...declared, 'and any other port it listens on'] : ['any port it listens on'];
  return wayOf('host-network', pods, [nodeOf(pods)], ports);
}

/**
 * One host port way per workload whose pods declare a host port, and one host network way per workload whose pods run
 * on their node's network, in the order the cluster lists the pods. The declared ports of a pod on its node's network
 * are host ports by Kubernetes' defaulting, so they are that way's ports and never a host port way of their own.
 */
export function podWaysIn(r: ClusterResources): readonly WayIn[] {
  const ways: WayIn[] = [];
  for (const pods of Map.groupBy(r.pods, workloadIdOf).values()) {
    const withHostPort = pods.filter((p) => !p.hostNetwork && p.ports.some((port) => port.hostPort !== undefined));
    if (withHostPort.length) ways.push(hostPortWay(withHostPort));
    const onHostNetwork = pods.filter((p) => p.hostNetwork);
    if (onHostNetwork.length) ways.push(hostNetworkWay(onHostNetwork));
  }
  return ways;
}
