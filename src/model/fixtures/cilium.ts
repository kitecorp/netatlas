// The shop cluster as Cilium enforces it: the same workloads and NetworkPolicies, Cilium as the network plugin with its
// settings at Cilium's own defaults, and a few workloads no policy selects yet, for Cilium's policies to select.
import { podClasses, refOf, type PodClass } from '../classes';
import type { CiliumPolicyObject, CiliumSettings, ClusterResources, ContainerPort, Labels } from '../types';
import { deployment, SHOP, upsert } from './shop';

type FoundSettings = Extract<CiliumSettings, { state: 'found' }>;

/** Cilium 1.20's value of every setting netatlas reads, as its Helm chart and agent default them. */
const DEFAULT_SETTINGS: FoundSettings = {
  state: 'found',
  mode: 'default',
  audit: false,
  k8sNetworkPolicy: true,
  nonDefaultDeny: true,
  l7Proxy: true,
  nodeSelectorLabels: false,
  hostFirewall: false,
  cidrMatchNodes: false,
  customLabels: false,
  clusterName: 'default',
  // `allow-localhost` defaults to auto, which the agent turns into always in Kubernetes (daemon/cmd/daemon.go:93-94).
  allowLocalhost: 'always',
};

/**
 * SHOP under Cilium, with its NetworkPolicies as they are, so frontend's egress and both sides of cart are restricted
 * and recommender is open both ways. It adds shop/client and the namespace legacy with a client and a cart of its own,
 * which no policy selects. Every pod carries `app: <name>`, so shop's cart and legacy's cart differ only by namespace.
 * The cluster serves Cilium's kinds and holds none of them.
 */
export const CILIUM: ClusterResources = {
  ...SHOP,
  namespaces: [...SHOP.namespaces, { name: 'legacy', labels: { 'kubernetes.io/metadata.name': 'legacy' } }],
  pods: [
    ...SHOP.pods,
    ...deployment('shop', 'client', ['client-7d4b8c6f5-k2m9p'], []),
    ...deployment('legacy', 'client', ['client-5f6c7d8b9-w4x7n'], []),
    ...deployment('legacy', 'cart', ['cart-8b7c6d5f4-r2t6v'], [{ name: 'http', port: 8080, protocol: 'TCP' }]),
  ],
  enforcer: 'Cilium',
  ciliumPolicies: [],
  ciliumSettings: DEFAULT_SETTINGS,
};

/** What a Cilium object holds besides its name: its rule, its rules, or both, and the status Cilium wrote. */
type Body = Pick<CiliumPolicyObject, 'spec' | 'specs' | 'status'>;

/** A CiliumNetworkPolicy as the reader keeps it. */
export const cnp = (namespace: string, name: string, body: Body): CiliumPolicyObject => ({
  apiVersion: 'cilium.io/v2',
  kind: 'CiliumNetworkPolicy',
  metadata: { name, namespace },
  ...body,
});

/** A CiliumClusterwideNetworkPolicy as the reader keeps it: it belongs to no namespace. */
export const ccnp = (name: string, body: Body): CiliumPolicyObject => ({
  apiVersion: 'cilium.io/v2',
  kind: 'CiliumClusterwideNetworkPolicy',
  metadata: { name, namespace: '' },
  ...body,
});

/**
 * `p` as Cilium's operator marks a policy it took: its Valid condition True. A policy with no Valid condition that uses
 * a field whose checks netatlas does not repeat is one netatlas cannot tell Cilium takes, so a row that evaluates such a
 * field gives its policy this condition.
 */
export const validated = (p: CiliumPolicyObject): CiliumPolicyObject => ({ ...p, status: { conditions: [{ type: 'Valid', status: 'True' }] } });

const sameRef = (a: CiliumPolicyObject, b: CiliumPolicyObject) => {
  const x = refOf(a), y = refOf(b);
  return x.kind === y.kind && x.namespace === y.namespace && x.name === y.name;
};

/** `r` with each Cilium object given replacing the one of the same kind, namespace and name, or added; a cluster that did not serve Cilium's kinds gains them. */
export const withCilium = (r: ClusterResources, ...policies: readonly CiliumPolicyObject[]): ClusterResources => ({
  ...r,
  ciliumPolicies: policies.reduce<readonly CiliumPolicyObject[]>((list, p) => upsert(list, p, sameRef), r.ciliumPolicies === 'not-installed' ? [] : r.ciliumPolicies),
});

/**
 * `r` with Cilium's settings changed: the found settings with these values over them, or a state in which no setting is
 * known. A cluster whose settings are not found has nothing to change one value of, so that throws.
 */
export function withSettings(r: ClusterResources, change: Partial<Omit<FoundSettings, 'state'>> | Exclude<CiliumSettings, FoundSettings>): ClusterResources {
  if ('state' in change) return { ...r, ciliumSettings: change };
  if (r.ciliumSettings.state !== 'found') throw new Error(`no settings to change: they are ${r.ciliumSettings.state}`);
  return { ...r, ciliumSettings: { ...r.ciliumSettings, ...change } };
}

/** `r` without the NetworkPolicies of these names. A name no policy has throws, so a row cannot pass on a policy it never removed. */
export function withoutNetworkPolicies(r: ClusterResources, ...names: readonly string[]): ClusterResources {
  for (const name of names) if (!r.networkPolicies.some((p) => p.metadata.name === name)) throw new Error(`no NetworkPolicy ${name}`);
  return { ...r, networkPolicies: r.networkPolicies.filter((p) => !names.includes(p.metadata.name)) };
}

/** The one class of a Deployment of `r`, named `<namespace>/<name>`, as every workload of these clusters has one. */
export function classIn(r: ClusterResources, workload: string): PodClass {
  const [namespace, name] = workload.split('/');
  const c = podClasses(r.pods).find((x) => x.workloadId === `${namespace}/Deployment/${name}`);
  if (!c) throw new Error(`no class of ${workload}`);
  return c;
}

/**
 * `r` serving Cilium's kinds where netatlas finds no Cilium agent it knows: another plugin is found as the enforcer, and
 * there is no settings ConfigMap of Cilium's to read. Cilium's agent may still run under a name netatlas does not know,
 * so where a Cilium kind holds a policy, netatlas cannot tell whether Cilium enforces it.
 */
export const withoutCiliumAgent = (r: ClusterResources): ClusterResources => ({ ...r, enforcer: 'Calico', ciliumSettings: { state: 'missing' } });

/**
 * `r` read by a role that may not list DaemonSets: netatlas then knows no network plugin, and the reader gives Cilium's
 * settings as forbidden, since without the agent's DaemonSet it cannot tell whether a flag overrides the ConfigMap.
 */
export const withDaemonSetsForbidden = (r: ClusterResources): ClusterResources => ({
  ...r,
  enforcer: null,
  readErrors: [...r.readErrors, { kind: 'daemonsets', reason: 'forbidden' }],
  ciliumSettings: { state: 'forbidden' },
});

/** `r` read by a role that may not list Services, or EndpointSlices: the reader then holds none of them and says so. */
export const withForbidden = (r: ClusterResources, kind: 'services' | 'endpointslices'): ClusterResources => ({
  ...r,
  ...(kind === 'services' ? { services: [] } : { endpointSlices: [] }),
  readErrors: [...r.readErrors, { kind, reason: 'forbidden' }],
});

/** `r` as a cluster that does not serve cilium.io, though Cilium's agent runs there. */
export const withoutCiliumKinds = (r: ClusterResources): ClusterResources => ({ ...r, ciliumPolicies: 'not-installed', ciliumSettings: { state: 'not-installed' } });

/** `r` with these labels added to the namespace `namespace`. A namespace `r` does not hold throws. */
export function withNamespaceLabels(r: ClusterResources, namespace: string, labels: Labels): ClusterResources {
  if (!r.namespaces.some((n) => n.name === namespace)) throw new Error(`no namespace ${namespace}`);
  return { ...r, namespaces: r.namespaces.map((n) => (n.name === namespace ? { ...n, labels: { ...n.labels, ...labels } } : n)) };
}

/**
 * `r` with shop/db, a StatefulSet of one pod, db-0. Kubernetes labels each pod of a StatefulSet with its own name under
 * statefulset.kubernetes.io/pod-name, a label Cilium's default filter leaves out of what its selectors see.
 */
export const withDb = (r: ClusterResources): ClusterResources => ({
  ...r,
  pods: [
    ...r.pods,
    ...deployment('shop', 'db', ['db-0'], [{ name: 'postgres', port: 5432, protocol: 'TCP' }], { 'statefulset.kubernetes.io/pod-name': 'db-0' }).map((p) => ({
      ...p,
      workload: { kind: 'StatefulSet', name: 'db' },
    })),
  ],
});

/** `r` with the pod `pod` on its node's network. A name no pod has throws, so a row cannot pass on a pod it never changed. */
export function withHostNetwork(r: ClusterResources, pod: string): ClusterResources {
  if (!r.pods.some((p) => p.name === pod)) throw new Error(`no pod ${pod}`);
  return { ...r, pods: r.pods.map((p) => (p.name === pod ? { ...p, hostNetwork: true } : p)) };
}

/** The class of a Deployment's pods on the host network, or off it, named `<namespace>/<name>`. */
export function hostNetworkClassIn(r: ClusterResources, workload: string, hostNetwork: boolean): PodClass {
  const [namespace, name] = workload.split('/');
  const c = podClasses(r.pods).find((x) => x.workloadId === `${namespace}/Deployment/${name}` && x.hostNetwork === hostNetwork);
  if (!c) throw new Error(`no class of ${workload} with hostNetwork ${hostNetwork}`);
  return c;
}

/**
 * `r` with shop/node-agent, a Deployment whose one pod runs on its node's network, as node agents and CNI helpers do:
 * Cilium gives such a pod its node's identity, not a pod's.
 */
export const withNodeAgent = (r: ClusterResources): ClusterResources => ({
  ...r,
  pods: [...r.pods, ...deployment('shop', 'node-agent', ['node-agent-6f7b8c9d4-x5q2w'], []).map((p) => ({ ...p, hostNetwork: true }))],
});

/** `r` with the pod `pod` declaring these container ports. A name no pod has throws, so a row cannot pass on a pod it never changed. */
export function withPodPorts(r: ClusterResources, pod: string, ports: readonly ContainerPort[]): ClusterResources {
  if (!r.pods.some((p) => p.name === pod)) throw new Error(`no pod ${pod}`);
  return { ...r, pods: r.pods.map((p) => (p.name === pod ? { ...p, ports } : p)) };
}
