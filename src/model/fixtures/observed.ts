// The observed fixture: the cluster whose containers Kubescape's node agent recorded, as ClusterResources, and the
// records themselves. The node agent's cluster (scripts/e2e/node-agent.sh, e2e/node-agent/workloads.yaml) runs the
// trial's traffic and shop/recommender with no sidecar, mesh with Istio's sidecar, and init/starter. Each workload
// runs one pod, and the template hash of each pod is the fixture's input, so a test picks which version of a workload
// is running and which records are of an earlier one. The record files stay as Kubescape wrote them; a variant is a
// copy with one field changed (fixtures/findings.ts).
import { clusterGraph, defaultHidden } from '../graph';
import { observedModel, type ObservedWorkload } from '../observed';
import { connectionsData, readProfile, type ConnectionsData } from '../profiles';
import type { ClusterResources, ContainerPort, Labels, PodInfo } from '../types';
import { NO_RBAC } from '../types';
import starterFirst from './kubescape/containerprofiles.init.replicaset-starter-57578c9c4d-app-84c5-fa35.json';
import starterRestarted from './kubescape/containerprofiles.init.replicaset-starter-9c6c4c578-app-7c78-79a0.json';
import meshClientProxy from './kubescape/containerprofiles.mesh.replicaset-client-76b88bfdfd-istio-proxy-7b58-0e7d.json';
import meshClientOutsideHttp from './kubescape/containerprofiles.mesh.replicaset-client-76b88bfdfd-outside-http-cc3e-3c57.json';
import meshClientOutsideTcp from './kubescape/containerprofiles.mesh.replicaset-client-76b88bfdfd-outside-tcp-fe89-bed2.json';
import meshClientRecommender from './kubescape/containerprofiles.mesh.replicaset-client-76b88bfdfd-recommender-08b9-657e.json';
import meshClientToServer from './kubescape/containerprofiles.mesh.replicaset-client-76b88bfdfd-to-server-4f43-7af5.json';
import meshServerProxy from './kubescape/containerprofiles.mesh.replicaset-server-bd67554f-istio-proxy-e13d-195b.json';
import meshServer from './kubescape/containerprofiles.mesh.replicaset-server-bd67554f-server-4a16-ddf8.json';
import recommender from './kubescape/containerprofiles.shop.replicaset-recommender-587c8cb65-app-c9f7-1aac.json';
import clientOutsideHttp from './kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-http-52f3-d429.json';
import clientOutsideHttpListed from './kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-http-52f3-d429.list-item.json';
import clientOutsideTcp from './kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-tcp-5b4e-9282.json';
import clientRecommender from './kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-recommender-847f-8aa0.json';
import clientToServer from './kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-to-server-9ac2-7728.json';
import clientRun1 from './kubescape/containerprofiles.traffic.replicaset-client-c674bbff4-outside-http-a1bb-e4dd.json';
import late from './kubescape/containerprofiles.traffic.replicaset-late-66dbd65747-app-2a31-0f7a.json';
import lateOther from './kubescape/containerprofiles.traffic.replicaset-late-775968b9b5-app-c8dc-e0bf.json';
import server from './kubescape/containerprofiles.traffic.replicaset-server-bd67554f-server-47ee-0c74.json';
import { ROUTES_NOT_INSTALLED } from './exposure';
import { withAnnotation, withStatus } from './findings';
import { app, networkPolicy } from './shop';

/** Each record, a GET of one container profile; `clientOutsideHttpListed` is the plain list's item, its spec emptied. */
export const RECORDS = {
  clientToServer,
  clientRecommender,
  clientOutsideHttp,
  clientOutsideHttpListed,
  clientOutsideTcp,
  /** client's outside-http of the trial's run 1, ReplicaSet c674bbff4, which Kubescape watched from its start. */
  clientRun1,
  server,
  recommender,
  late,
  lateOther,
  meshClientToServer,
  meshClientRecommender,
  meshClientOutsideHttp,
  meshClientOutsideTcp,
  /** mesh/client's sidecar, which holds the calls its app containers make. */
  meshClientProxy,
  meshServer,
  meshServerProxy,
  /** starter's app before the restart, ReplicaSet 57578c9c4d. */
  starterFirst,
  /** starter's app after the restart, ReplicaSet 9c6c4c578, which Kubescape watched from its start. */
  starterRestarted,
} as const;

/** The records of traffic and shop: run 3's, run 1's client container, and late's two ReplicaSets. */
export const TRAFFIC_RECORDS = [clientToServer, clientRecommender, clientOutsideHttp, clientOutsideTcp, clientRun1, server, recommender, late, lateOther] as const;
/** The records of mesh, as the node agent wrote them for Istio 1.32.0's native sidecar. */
export const MESH_RECORDS = [meshClientToServer, meshClientRecommender, meshClientOutsideHttp, meshClientOutsideTcp, meshClientProxy, meshServer, meshServerProxy] as const;
/** The records of init: starter's app before and after its restart; its init container fetch-config has none. */
export const INIT_RECORDS = [starterFirst, starterRestarted] as const;

/** The records with `old` replaced by `by`. */
export const replacing = (records: readonly unknown[], old: unknown, by: unknown) => records.map((x) => (x === old ? by : x));
/** The records without the ones given. */
export const without = (records: readonly unknown[], ...left: readonly unknown[]) => records.filter((x) => !left.includes(x));
/** The record as Kubescape writes one it watched from the container's start. */
export const complete = <T extends Parameters<typeof withStatus>[0]>(record: T) => withAnnotation(record, 'kubescape.io/completion', 'complete');

/** Records read as one poll reads them; the poll's size and time are not what the model reads. */
export const dataOf = (records: readonly unknown[]): ConnectionsData => connectionsData(records.map(readProfile), { bytes: 0, ms: 0 });

/** One workload's record as the observed model reads it from these records, with the namespaces the map hides at first hidden. */
export function observedOf(r: ClusterResources, records: readonly unknown[], id: string): ObservedWorkload {
  const w = observedModel(r, clusterGraph(r), dataOf(records), defaultHidden(r)).workloads.get(id);
  // A row about a workload the model does not hold would compare nothing, so it fails here, naming the workload.
  if (!w) throw new Error(`the observed model holds no workload ${id}`);
  return w;
}

/** The parsed record with some fields of its spec replaced, such as `egress`. */
export const withSpec = <T extends { readonly spec: object }>(record: T, spec: Readonly<Record<string, unknown>>): T => ({ ...record, spec: { ...record.spec, ...spec } }) as T;

/** The template hash of each workload of traffic and shop that runs; run 3's for the ones not named. */
export type Hashes = Readonly<Partial<Record<'client' | 'server' | 'recommender' | 'late', string>>>;

const RUN_3 = { client: '7bd77d9764', server: 'bd67554f', recommender: '587c8cb65', late: '66dbd65747' } as const;

/** What the Kubernetes API gives a pod's name after its ReplicaSet's; any five letters serve. */
const POD_SUFFIX = 'x2c9d';

interface PodSpec {
  readonly namespace: string;
  readonly name: string;
  readonly hash: string;
  readonly labels: Labels;
  readonly containers: readonly string[];
  readonly serviceAccount?: string;
  readonly ports?: readonly ContainerPort[];
}

/**
 * One running pod of a Deployment, as its ReplicaSet makes it: the template hash in its name and in its
 * pod-template-hash label, which Kubescape leaves out of the selectors it writes.
 */
export function podOf({ namespace, name, hash, labels, containers, serviceAccount = 'default', ports = [] }: PodSpec): PodInfo {
  return {
    name: `${name}-${hash}-${POD_SUFFIX}`,
    namespace,
    labels: { ...labels, 'pod-template-hash': hash },
    serviceAccount,
    workload: { kind: 'Deployment', name },
    phase: 'Running',
    ports,
    mesh: 'none',
    containers,
    initContainers: [],
    ips: [],
    hostNetwork: false,
  };
}

const appContainersOf = (p: PodInfo) => p.containers.filter((c) => !p.initContainers.includes(c));

/** The pod with these app containers, its init containers kept after them as PodInfo lists them. */
export const withAppContainers = (p: PodInfo, names: readonly string[]): PodInfo => ({ ...p, containers: [...names, ...p.initContainers] });

/** The pod with these init containers run before the ones it has. */
export function withInitContainers(p: PodInfo, names: readonly string[]): PodInfo {
  const init = [...names, ...p.initContainers];
  return { ...p, containers: [...appContainersOf(p), ...init], initContainers: init };
}

/**
 * The pod with Istio's sidecar, as Istio 1.32 injects it on a Kubernetes with native sidecars: istio-proxy runs as an
 * init container, and the pod carries Istio's labels, which Kubescape writes into the selectors of the calls it records.
 */
export function meshed(p: PodInfo): PodInfo {
  return {
    ...withInitContainers(p, ['istio-proxy']),
    labels: { ...p.labels, 'security.istio.io/tlsMode': 'istio', 'service.istio.io/canonical-name': p.workload.name, 'service.istio.io/canonical-revision': 'latest' },
    mesh: 'sidecar',
    proxyRole: 'sidecar',
  };
}

/** `r` with the pods of one workload, by id, changed. */
export const withPods = (r: ClusterResources, workload: string, change: (p: PodInfo) => PodInfo): ClusterResources => ({
  ...r,
  pods: r.pods.map((p) => (`${p.namespace}/${p.workload.kind}/${p.workload.name}` === workload ? change(p) : p)),
});

/** `r` with no pod of one workload, by id: the workload no longer runs. */
export const withoutPods = (r: ClusterResources, workload: string): ClusterResources => ({
  ...r,
  pods: r.pods.filter((p) => `${p.namespace}/${p.workload.kind}/${p.workload.name}` !== workload),
});

const namespace = (name: string, labels: Labels = {}) => ({ name, labels: { 'kubernetes.io/metadata.name': name, ...labels } });

/** The four load containers of client, each named after what it calls, in traffic and in mesh alike. */
const CLIENT_CONTAINERS = ['to-server', 'recommender', 'outside-http', 'outside-tcp'];
/** kubescape.io/max-sniffing-time ends server's records after 2 minutes, which their learning-period label says. */
const SERVER_LABELS = { app: 'server', 'kubescape.io/max-sniffing-time': '2m' };

/** server-allow of e2e/manifests/traffic-policies.yaml: server takes client's calls on TCP 8080, and Prometheus's scrape on 15020. */
export const SERVER_ALLOW = networkPolicy('traffic', 'server-allow', {
  podSelector: app('server'),
  policyTypes: ['Ingress'],
  ingress: [
    { from: [{ podSelector: app('client') }], ports: [{ protocol: 'TCP', port: 8080 }] },
    {
      from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'istio-system' } }, podSelector: { matchLabels: { 'app.kubernetes.io/name': 'prometheus' } } }],
      ports: [{ protocol: 'TCP', port: 15020 }],
    },
  ],
});

/** A policy of the cluster that lets into shop's recommender only client's calls on TCP 8080: it restricts who may call recommender, and refuses 10.244.0.1 now. */
export const RECOMMENDER_IN_FROM_CLIENT = networkPolicy('shop', 'recommender-ingress', {
  podSelector: app('recommender'),
  policyTypes: ['Ingress'],
  ingress: [{ from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'traffic' } }, podSelector: app('client') }], ports: [{ protocol: 'TCP', port: 8080 }] }],
});

/** The pod of a second Deployment labelled app=server, so the selector of client's call to server matches both workloads. */
export const SERVER_CANARY = podOf({ namespace: 'traffic', name: 'server-canary', hash: '6f7c9d8b4', labels: { app: 'server' }, containers: ['server'] });

/** client's to-server record with its call to server on TCP 8078, a port server-allow does not open. */
export const CLIENT_TO_SERVER_ON_8078 = withSpec(clientToServer, {
  egress: clientToServer.spec.egress.map((n) => (n.ports[0]?.port === 8080 ? { ...n, ports: [{ name: 'TCP-8078', protocol: 'TCP', port: 8078 }] } : n)),
});

/**
 * shop/recommender's record with a call in from an address outside the cluster, 10.244.0.1 on TCP 15021, the entry as
 * Kubescape wrote it into mesh/server's istio-proxy record. The three runs hold no such call into a workload's own
 * container: the one they hold is istio-proxy's, which the model lists apart, with Istio's containers.
 */
export const RECOMMENDER_CALLED_FROM_OUTSIDE = withSpec(recommender, {
  ingress: [...recommender.spec.ingress, ...meshServerProxy.spec.ingress.filter((n) => n.type === 'external')],
});

/**
 * A name for recommender's container port 15021, the port 10.244.0.1 calls in RECOMMENDER_CALLED_FROM_OUTSIDE. The node
 * agent's cluster gives recommender's pod no port, so a policy rule that names a port needs the pod to declare it.
 */
export const RECOMMENDER_STATUS_PORT = { name: 'status-port', port: 15021, protocol: 'TCP' } as const satisfies ContainerPort;

/**
 * traffic and shop/recommender, with no sidecar as in the node agent's cluster: the records of run 3 are of pods outside
 * the mesh, whose own containers hold their calls. kube-dns and istiod run as every such cluster runs them.
 */
export function trafficResources(hashes: Hashes = {}): ClusterResources {
  const h = { ...RUN_3, ...hashes };
  return {
    namespaces: [namespace('istio-system'), namespace('kube-system'), namespace('shop'), namespace('traffic')],
    pods: [
      podOf({ namespace: 'traffic', name: 'client', hash: h.client, labels: { app: 'client' }, containers: CLIENT_CONTAINERS }),
      podOf({ namespace: 'traffic', name: 'server', hash: h.server, labels: SERVER_LABELS, containers: ['server'] }),
      podOf({ namespace: 'traffic', name: 'late', hash: h.late, labels: { app: 'late' }, containers: ['app'] }),
      podOf({ namespace: 'shop', name: 'recommender', hash: h.recommender, labels: { app: 'recommender' }, serviceAccount: 'recommender', containers: ['app'] }),
      podOf({
        namespace: 'kube-system',
        name: 'coredns',
        hash: '5d78c9869d',
        labels: { 'k8s-app': 'kube-dns' },
        serviceAccount: 'coredns',
        containers: ['coredns'],
        ports: [
          { name: 'dns', port: 53, protocol: 'UDP' },
          { name: 'dns-tcp', port: 53, protocol: 'TCP' },
        ],
      }),
      podOf({ namespace: 'istio-system', name: 'istiod', hash: '79f74bbfc4', labels: { app: 'istiod', istio: 'pilot' }, serviceAccount: 'istiod', containers: ['discovery'], ports: [{ name: 'grpc-xds', port: 15012, protocol: 'TCP' }] }),
    ],
    networkPolicies: [SERVER_ALLOW],
    authorizationPolicies: [],
    readErrors: [],
    enforcer: 'Calico',
    istio: 'sidecars',
    istioSettings: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
    serviceEntries: [],
    sidecars: [],
    meshConfig: { state: 'found', outbound: 'unset' },
    nodeAgent: { desired: 1, ready: 1 },
    // The node agent's cluster serves no Gateway API.
    services: [],
    gateways: 'not-installed',
    gatewayClasses: 'not-installed',
    endpointSlices: [],
    ciliumPolicies: 'not-installed',
    ciliumSettings: { state: 'not-installed' },
    // It runs Istio's sidecars, so it serves Istio's kinds, and holds none of them.
    ingresses: [],
    ingressClasses: [],
    routes: ROUTES_NOT_INSTALLED,
    istioGateways: [],
    virtualServices: [],
    rbac: NO_RBAC,
  };
}

/**
 * trafficResources with mesh: client and server with Istio's sidecar, ReplicaSets 76b88bfdfd and bd67554f, labelled
 * as their records' selectors name them. client calls server of its own namespace and shop's recommender.
 */
export function meshResources(): ClusterResources {
  const r = trafficResources();
  return {
    ...r,
    namespaces: [...r.namespaces, namespace('mesh', { 'istio-injection': 'enabled' })],
    pods: [
      ...r.pods,
      meshed(podOf({ namespace: 'mesh', name: 'client', hash: '76b88bfdfd', labels: { app: 'client' }, containers: CLIENT_CONTAINERS })),
      meshed(podOf({ namespace: 'mesh', name: 'server', hash: 'bd67554f', labels: SERVER_LABELS, containers: ['server'] })),
    ],
  };
}

/** trafficResources with init: starter's pod of ReplicaSet `hash` (57578c9c4d before its restart, 9c6c4c578 after), whose init container fetch-config calls traffic's server. */
export function initResources(hash: string): ClusterResources {
  const r = trafficResources();
  const starter = podOf({ namespace: 'init', name: 'starter', hash, labels: { app: 'starter' }, containers: ['app'] });
  return { ...r, namespaces: [...r.namespaces, namespace('init')], pods: [...r.pods, withInitContainers(starter, ['fetch-config'])] };
}
