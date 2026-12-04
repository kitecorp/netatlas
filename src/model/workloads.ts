// What the cluster's controllers say about its pods: which workload owns each pod, which
// NetworkPolicy enforcer runs, and how Istio is installed. The direct source trims the objects it
// watches to these shapes, so the rules below read nothing but what the cache keeps.
import { isIstiod } from './istio-proxies';
import type { Enforcer, IstioMode, Labels, PodInfo, WorkloadRef } from './types';

/** A pod as the source keeps it: everything the model reads except its workload, plus its owner. */
export type RawPod = Omit<PodInfo, 'workload'> & { readonly owner?: WorkloadRef };

/** A ReplicaSet or a Job, kept only to find the workload above a pod. */
export interface OwnedObject {
  readonly namespace: string;
  readonly name: string;
  readonly owner?: WorkloadRef;
}

export interface DaemonSetInfo {
  readonly namespace: string;
  readonly name: string;
  readonly labels: Labels;
  readonly containers: readonly {
    readonly name: string;
    readonly args: readonly string[];
    /** The names of its environment's variables that Cilium's agent reads as settings (prefix `CILIUM_`), never their values; absent when there is none. */
    readonly envNames?: readonly string[];
  }[];
  /** Its pods: the nodes it should run on (`status.desiredNumberScheduled`) and those where it is ready (`status.numberReady`). */
  readonly desired: number;
  readonly ready: number;
}

/** Kubescape's node agent: the nodes it should run on, and those where it is ready and so records connections. */
export interface NodeAgent {
  readonly desired: number;
  readonly ready: number;
}

/**
 * Each list is indexed once by namespace and name. buildResources passes the same two lists for
 * every pod, so a cluster with many pods does not scan the ReplicaSets once per pod.
 */
const indexes = new WeakMap<readonly OwnedObject[], ReadonlyMap<string, OwnedObject>>();
function find(list: readonly OwnedObject[], namespace: string, name: string): OwnedObject | undefined {
  let index = indexes.get(list);
  if (!index) {
    index = new Map(list.map((o) => [`${o.namespace}/${o.name}`, o]));
    indexes.set(list, index);
  }
  return index.get(`${namespace}/${name}`);
}

/** The name the pod's metrics and policies are grouped under: the controller a person created, not the one it made. */
export function nameWorkload(pod: RawPod, replicaSets: readonly OwnedObject[], jobs: readonly OwnedObject[]): WorkloadRef {
  const owner = pod.owner;
  if (!owner || owner.kind === 'Node') return { kind: 'Pod', name: pod.name };
  const above = (list: readonly OwnedObject[], kind: string) => {
    const parent = find(list, pod.namespace, owner.name)?.owner;
    return parent?.kind === kind ? parent : owner;
  };
  if (owner.kind === 'ReplicaSet') return above(replicaSets, 'Deployment');
  if (owner.kind === 'Job') return above(jobs, 'CronJob');
  return owner;
}

const hasDaemonSet = (ds: readonly DaemonSetInfo[], name: string) => ds.some((d) => d.name === name);

/** The AWS VPC CNI enforces policies only when its node agent runs with this flag. */
const awsEnforces = (ds: readonly DaemonSetInfo[]) =>
  ds.some(
    (d) =>
      d.name === 'aws-node' &&
      d.containers.some((c) => c.name === 'aws-eks-nodeagent' && c.args.includes('--enable-network-policy=true')),
  );

/**
 * Cilium is looked for first: a cluster that runs both agents, as during a move from Calico or with Cilium chained
 * behind it, still has Cilium's agent enforcing the policies of Cilium's kinds.
 */
export function detectEnforcer(ds: readonly DaemonSetInfo[]): Enforcer | null {
  if (hasDaemonSet(ds, 'cilium')) return 'Cilium';
  if (hasDaemonSet(ds, 'calico-node')) return 'Calico';
  if (awsEnforces(ds)) return 'AWS VPC CNI';
  return null;
}

// Every part of Kubescape's chart carries part-of; only the component label says which part it is (kubescape-operator
// 1.42.0, templates/_helpers.tpl), and the chart's release name and namespace are the installer's choice.
const NODE_AGENT_LABELS: Labels = { 'app.kubernetes.io/part-of': 'kubescape', 'app.kubernetes.io/component': 'node-agent' };

/**
 * Kubescape's node agent, summed over every DaemonSet that carries both of its chart's labels, since an installer
 * may run one per node group; null when none runs.
 */
export function detectNodeAgent(ds: readonly DaemonSetInfo[]): NodeAgent | null {
  const agents = ds.filter((d) => Object.entries(NODE_AGENT_LABELS).every(([key, value]) => d.labels[key] === value));
  if (agents.length === 0) return null;
  return agents.reduce((sum, d) => ({ desired: sum.desired + d.desired, ready: sum.ready + d.ready }), { desired: 0, ready: 0 });
}

export function detectIstio(ds: readonly DaemonSetInfo[], pods: readonly RawPod[]): IstioMode {
  if (hasDaemonSet(ds, 'ztunnel')) return 'ambient';
  // Every istiod pod carries app=istiod, revisioned installs included, while its name has a revision and a hash.
  if (pods.some(isIstiod)) return 'sidecars';
  return 'none';
}
