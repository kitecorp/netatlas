import { expect, it } from 'vitest';
import type { WorkloadRef } from './types';
import { detectEnforcer, detectIstio, detectNodeAgent, nameWorkload, type DaemonSetInfo, type NodeAgent, type OwnedObject, type RawPod } from './workloads';

const pod = (name: string, owner?: WorkloadRef, labels: RawPod['labels'] = {}): RawPod => ({
  name,
  namespace: 'shop',
  labels,
  serviceAccount: 'default',
  phase: 'Running',
  ports: [],
  mesh: 'none',
  containers: ['app'],
  initContainers: [],
  ips: [],
  hostNetwork: false,
  ...(owner && { owner }),
});

const replicaSets: OwnedObject[] = [
  { namespace: 'shop', name: 'cart-6d5f7c9b8', owner: { kind: 'Deployment', name: 'cart' } },
  { namespace: 'shop', name: 'legacy-5f4d', },
];
const jobs: OwnedObject[] = [
  { namespace: 'shop', name: 'report-29100', owner: { kind: 'CronJob', name: 'report' } },
  { namespace: 'shop', name: 'migrate' },
];

it.each([
  [pod('cart-6d5f7c9b8-4xkqz', { kind: 'ReplicaSet', name: 'cart-6d5f7c9b8' }), { kind: 'Deployment', name: 'cart' }],
  [pod('report-29100-q8z2m', { kind: 'Job', name: 'report-29100' }), { kind: 'CronJob', name: 'report' }],
  [pod('pod-x', { kind: 'Node', name: 'worker-1' }), { kind: 'Pod', name: 'pod-x' }],
  [pod('pod-y'), { kind: 'Pod', name: 'pod-y' }],
  [pod('postgres-0', { kind: 'StatefulSet', name: 'postgres' }), { kind: 'StatefulSet', name: 'postgres' }],
  [pod('legacy-5f4d-k2m9p', { kind: 'ReplicaSet', name: 'legacy-5f4d' }), { kind: 'ReplicaSet', name: 'legacy-5f4d' }],
  [pod('migrate-h7k3n', { kind: 'Job', name: 'migrate' }), { kind: 'Job', name: 'migrate' }],
])('nameWorkload %#', (p, expected) => expect(nameWorkload(p, replicaSets, jobs)).toEqual(expected));

/** A DaemonSet in kube-system, scheduled and ready on its one node, unless `more` says otherwise. */
const ds = (name: string, containers: DaemonSetInfo['containers'] = [{ name, args: [] }], more: Partial<DaemonSetInfo> = {}): DaemonSetInfo => ({
  namespace: 'kube-system',
  name,
  labels: {},
  containers,
  desired: 1,
  ready: 1,
  ...more,
});
const awsNode = (flag: string) =>
  ds('aws-node', [
    { name: 'aws-node', args: [] },
    { name: 'aws-eks-nodeagent', args: ['--enable-ipv6=false', flag, '--metrics-bind-addr=:8162'] },
  ]);

it.each([
  [[ds('kube-proxy'), ds('calico-node')], 'Calico'],
  [[ds('cilium')], 'Cilium'],
  // Both run while a cluster moves from Calico to Cilium, or chains them, and Cilium then enforces its own policies.
  [[ds('calico-node'), ds('cilium')], 'Cilium'],
  [[ds('cilium'), ds('calico-node')], 'Cilium'],
  [[awsNode('--enable-network-policy=true')], 'AWS VPC CNI'],
  [[awsNode('--enable-network-policy=false')], null],
  [[ds('kindnet')], null],
])('detectEnforcer %#', (sets, expected) => expect(detectEnforcer(sets)).toBe(expected));

it.each([
  [[ds('ztunnel'), ds('istio-cni-node')], [pod('istiod-7d4b9c6f5-x2k9m', undefined, { app: 'istiod' })], 'ambient'],
  [[ds('istio-cni-node')], [pod('istiod-7d4b9c6f5-x2k9m', undefined, { app: 'istiod' })], 'sidecars'],
  [[ds('calico-node')], [pod('cart-6d5f7c9b8-4xkqz', undefined, { app: 'cart' })], 'none'],
])('detectIstio %#', (sets, pods, expected) => expect(detectIstio(sets, pods)).toBe(expected));

/** Kubescape's node agent as its chart labels the DaemonSet, with `labels` replacing the two netatlas reads it by. */
const nodeAgent = (labels: DaemonSetInfo['labels']) => ds('node-agent', [{ name: 'node-agent', args: [] }], { namespace: 'kubescape', labels, desired: 3, ready: 2 });
const BOTH_LABELS = { 'app.kubernetes.io/part-of': 'kubescape', 'app.kubernetes.io/component': 'node-agent' };

it.each<[string, DaemonSetInfo[], NodeAgent | null]>([
  ['the DaemonSet with both labels', [ds('kube-proxy'), nodeAgent(BOTH_LABELS)], { desired: 3, ready: 2 }],
  // Every part of Kubescape's chart carries part-of; only the component label says which part it is
  // (kubescape-operator 1.42.0, templates/_helpers.tpl:52 and 67).
  ['part of Kubescape, without the node agent component', [ds('kube-proxy'), nodeAgent({ 'app.kubernetes.io/part-of': 'kubescape' })], null],
  // Kubescape's chart writes one DaemonSet a node group with nodeAgent.multipleDaemonSets or nodeAgent.autoscaler
  // (kubescape-operator 1.42.0, templates/node-agent/daemonsets.yaml), each with both labels: the agent is all of them.
  [
    'two DaemonSets with both labels, one a node group fully ready and one partly',
    [
      ds('node-agent-1', [{ name: 'node-agent', args: [] }], { namespace: 'kubescape', labels: BOTH_LABELS, desired: 2, ready: 2 }),
      ds('node-agent-2', [{ name: 'node-agent', args: [] }], { namespace: 'kubescape', labels: BOTH_LABELS, desired: 3, ready: 1 }),
    ],
    { desired: 5, ready: 3 },
  ],
])('detectNodeAgent %#: %s', (_name, sets, expected) => expect(detectNodeAgent(sets)).toStrictEqual(expected));
