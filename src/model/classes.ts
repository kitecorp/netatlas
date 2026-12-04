import { workloadText } from './format';
import type { AuthorizationPolicyObject, CiliumPolicyObject, ContainerPort, Labels, Mesh, NetworkPolicyObject, PodInfo, PolicyRef, ProxyRole } from './types';

/**
 * The pods of one workload that every policy treats alike: the same labels, service account,
 * container ports, mesh, Istio revision, proxy role and host network. A workload has more than one while a rollout
 * changes any of them.
 */
export interface PodClass {
  readonly id: string;
  readonly workloadId: string;
  readonly namespace: string;
  readonly labels: Labels;
  readonly serviceAccount: string;
  readonly ports: readonly ContainerPort[];
  readonly mesh: Mesh;
  /** Cilium sees a pod on the host network as its node, so such pods are never alike to the others. */
  readonly hostNetwork: boolean;
  readonly istioRevision?: string;
  readonly proxyRole?: ProxyRole;
  /**
   * The names of its pods, in the order the cluster lists them. An EndpointSlice names pods one by one, so pods alike in
   * everything above may still be reached by different Services.
   */
  readonly pods: readonly string[];
}

/** The node that stands for every address outside the cluster. */
export const OUTSIDE = 'outside';

/** `<namespace>/<kind>/<name>`, the id of the workload a pod belongs to. */
export const workloadIdOf = (p: PodInfo): string => `${p.namespace}/${p.workload.kind}/${p.workload.name}`;

/** `shop / cart`: the workload of a class as a person reads it. A workload's name holds no `/`, so it is the id's last part. */
export const classText = (c: PodClass): string => workloadText(c.namespace, c.workloadId.slice(c.workloadId.lastIndexOf('/') + 1));

export function podClasses(pods: readonly PodInfo[]): PodClass[] {
  const byKey = new Map<string, PodClass & { readonly pods: string[] }>();
  const perWorkload = new Map<string, number>();
  for (const p of pods) {
    const workloadId = workloadIdOf(p);
    const labels = Object.entries(p.labels).sort(([a], [b]) => compareText(a, b));
    const ports = p.ports.map((c) => [c.name ?? '', c.port, c.protocol]).sort();
    const key = JSON.stringify([workloadId, labels, p.serviceAccount, ports, p.mesh, p.hostNetwork, p.istioRevision ?? '', p.proxyRole ?? '']);
    const seen = byKey.get(key);
    if (seen) {
      seen.pods.push(p.name);
      continue;
    }
    const n = perWorkload.get(workloadId) ?? 0;
    perWorkload.set(workloadId, n + 1);
    byKey.set(key, {
      id: `${workloadId}#${n}`,
      workloadId,
      namespace: p.namespace,
      labels: p.labels,
      serviceAccount: p.serviceAccount,
      ports: p.ports,
      mesh: p.mesh,
      hostNetwork: p.hostNetwork,
      ...(p.istioRevision && { istioRevision: p.istioRevision }),
      ...(p.proxyRole && { proxyRole: p.proxyRole }),
      pods: [p.name],
    });
  }
  return [...byKey.values()];
}

/** Compares by code unit, not locale, so that the order is the same on every machine. */
export const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Each policy once, sorted by name, then namespace and kind. */
export function uniqueRefs(refs: Iterable<PolicyRef>): PolicyRef[] {
  const byKey = new Map<string, PolicyRef>();
  for (const r of refs) byKey.set(`${r.kind}/${r.namespace}/${r.name}`, r);
  return [...byKey.values()].sort(
    (a, b) => compareText(a.name, b.name) || compareText(a.namespace, b.namespace) || compareText(a.kind, b.kind),
  );
}

const CILIUM_KINDS: ReadonlySet<unknown> = new Set<CiliumPolicyObject['kind']>(['CiliumNetworkPolicy', 'CiliumClusterwideNetworkPolicy']);

/** Whether the object is one of Cilium's kinds, which carry `kind` always, as the reader keeps them. */
const isCiliumPolicy = (p: NetworkPolicyObject | AuthorizationPolicyObject | CiliumPolicyObject): p is CiliumPolicyObject => CILIUM_KINDS.has(p.kind);

export function refOf(p: NetworkPolicyObject | AuthorizationPolicyObject | CiliumPolicyObject): PolicyRef {
  // A Cilium object may hold only `specs`, with no `spec` to look into, so its kind is read first.
  if (isCiliumPolicy(p)) return { kind: p.kind, namespace: p.metadata.namespace, name: p.metadata.name };
  // Only a NetworkPolicy has a podSelector, so the spec tells the two apart whether or not the object carries `kind`.
  const kind = 'podSelector' in p.spec ? 'NetworkPolicy' : 'AuthorizationPolicy';
  return { kind, namespace: p.metadata.namespace, name: p.metadata.name };
}
