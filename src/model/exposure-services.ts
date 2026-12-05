// The ways in a Service opens by itself: its load balancer, its node ports and its external IPs. netatlas reads no Node,
// so a node port's address is described, never listed.
import { addressWords, NO_ADDRESS_YET } from './address-words';
import { serviceBehind } from './exposure-behind';
import type { WayIn, WayInKind } from './exposure-types';
import { forbidden, workloadText } from './format';
import type { ClusterResources, ServiceInfo } from './types';

type Place = Pick<WayIn, 'address' | 'ports' | 'from'>;

const ANY_ADDRESS = ['any address'];

function loadBalancer(s: ServiceInfo): Place {
  const ranges = s.loadBalancerSourceRanges;
  return {
    address: s.loadBalancerIngress.length ? s.loadBalancerIngress.map(addressWords) : [NO_ADDRESS_YET],
    ports: s.ports.map((p) => `${p.protocol} ${p.port}`),
    // Kubernetes leaves source ranges to the cloud provider's load balancer, and not every one applies them.
    from: ranges.length ? [`${ranges.join(', ')}, if the load balancer supports source ranges`] : ANY_ADDRESS,
  };
}

function nodePort(s: ServiceInfo): Place | null {
  const allocated = s.ports.flatMap((p) => (p.nodePort === undefined ? [] : [{ protocol: p.protocol, nodePort: p.nodePort }]));
  if (!allocated.length) return null;
  // With the traffic policy Local a node answers on the node port only where one of the Service's pods runs on it.
  const where = s.externalTrafficPolicy === 'Local' ? 'the address of each node that runs one of its pods' : "every node's address";
  return {
    // A TCP and a UDP port of one Service may share a node port, which is one address to reach.
    address: [...new Set(allocated.map((p) => `${where}, port ${p.nodePort}`))],
    ports: allocated.map((p) => `${p.protocol} ${p.nodePort}`),
    // Source ranges speak only of the load balancer, so the node ports of the same Service take any address.
    from: ANY_ADDRESS,
  };
}

function externalIp(s: ServiceInfo): Place | null {
  if (!s.externalIPs.length) return null;
  return { address: s.externalIPs.map(addressWords), ports: s.ports.map((p) => `${p.protocol} ${p.port}`), from: ANY_ADDRESS };
}

/**
 * The load balancer, node port and external IP ways of each Service, in that order for one Service and in the order the
 * cluster lists the Services. A Service is never a way in for being ClusterIP. Where Services cannot be read there is no
 * way to list; the line saying so belongs to the cluster's whole list.
 */
export function serviceWaysIn(r: ClusterResources, clusterDomain: string): readonly WayIn[] {
  if (forbidden(r, 'services')) return [];
  return r.services.flatMap((s) => {
    const places: [WayInKind, Place | null][] = [
      ['load-balancer', s.type === 'LoadBalancer' ? loadBalancer(s) : null],
      ['node-port', nodePort(s)],
      ['external-ip', externalIp(s)],
    ];
    const opened = places.filter((p): p is [WayInKind, Place] => p[1] !== null);
    if (!opened.length) return [];
    const behind = serviceBehind(r, s.namespace, s.name, clusterDomain);
    return opened.map(([kind, place]) => ({
      kind,
      id: `${kind}/${s.namespace}/${s.name}`,
      namespace: s.namespace,
      object: `Service ${workloadText(s.namespace, s.name)}`,
      ...place,
      hosts: [],
      hostsBehind: [],
      behind: behind.workloads,
      notes: behind.notes,
      anyWorkload: behind.anyWorkload,
      opens: true,
    }));
  });
}
