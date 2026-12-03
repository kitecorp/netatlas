// The objects netatlas reads from a cluster. Policy objects mirror networking.k8s.io/v1 and
// security.istio.io/v1, and each carries `[k: string]: unknown` so that keys netatlas does not
// know (newer API fields, vendor annotations) survive a round trip through the editor.
import type { ConnectionsSnapshot } from './connections-status';
import type { FindingsSnapshot } from './findings-status';
import type { ClusterStatus } from './status';
import type { TrafficSnapshot } from './traffic-status';
import type { NodeAgent } from './workloads';

export type Labels = Readonly<Record<string, string>>;
export type Protocol = 'TCP' | 'UDP' | 'SCTP';
export type Mesh = 'sidecar' | 'ambient' | 'none';
export type Enforcer = 'Calico' | 'Cilium' | 'AWS VPC CNI';
export type IstioMode = 'sidecars' | 'ambient' | 'none';
/** What a pod's Istio proxy runs as: the word after `proxy` in the istio-proxy container's args. */
export type ProxyRole = 'sidecar' | 'router' | 'waypoint';
export type WatchedKind =
  | 'namespaces'
  | 'pods'
  | 'replicasets'
  | 'jobs'
  | 'daemonsets'
  | 'networkpolicies'
  | 'authorizationpolicies'
  | 'serviceentries'
  | 'sidecars'
  | 'services'
  | 'gateways'
  | 'gatewayclasses'
  | 'endpointslices';

export interface PolicyRef {
  readonly kind: 'NetworkPolicy' | 'AuthorizationPolicy';
  readonly namespace: string;
  readonly name: string;
}

export interface WorkloadRef {
  readonly kind: string;
  readonly name: string;
}

export interface ContainerPort {
  readonly name?: string;
  readonly port: number;
  readonly protocol: Protocol;
}

export interface PodInfo {
  readonly name: string;
  readonly namespace: string;
  readonly labels: Labels;
  readonly serviceAccount: string;
  readonly workload: WorkloadRef;
  readonly phase: string;
  readonly ports: readonly ContainerPort[];
  readonly mesh: Mesh;
  /** The names of the pod's containers, then of its init containers, in the order of its spec. */
  readonly containers: readonly string[];
  /** The names of its init containers alone, so a page can tell them from the app containers `containers` lists first. */
  readonly initContainers: readonly string[];
  /**
   * Its addresses: each of `status.podIPs`, else `status.podIP`, else none yet, in the one form the reader keeps every
   * address in (`canonicalAddress`). An endpoint of an EndpointSlice, or a ServiceEntry, may give a pod's address
   * without naming the pod, and a call to that address still reaches the pod, so only the address tells which pod it
   * is.
   */
  readonly ips: readonly string[];
  readonly istioRevision?: string;
  readonly proxyRole?: ProxyRole;
  /**
   * The ConfigMap a non-empty `SHARED_MESH_CONFIG` in one of the pod's containers names: istiod loads it
   * as a second source of the mesh config (pilot/pkg/features/pilot.go:219-220, bootstrap/mesh.go:112-114).
   */
  readonly sharedMeshConfig?: string;
}

export interface ObjectMeta {
  readonly name: string;
  readonly namespace: string;
  readonly resourceVersion?: string;
  readonly labels?: Labels;
  readonly annotations?: Labels;
  readonly [k: string]: unknown;
}

export interface LabelSelectorRequirement {
  readonly key: string;
  readonly operator: 'In' | 'NotIn' | 'Exists' | 'DoesNotExist';
  readonly values?: readonly string[];
  readonly [k: string]: unknown;
}

export interface LabelSelector {
  readonly matchLabels?: Labels;
  readonly matchExpressions?: readonly LabelSelectorRequirement[];
  readonly [k: string]: unknown;
}

export interface IPBlock {
  readonly cidr: string;
  readonly except?: readonly string[];
  readonly [k: string]: unknown;
}

export interface Peer {
  readonly podSelector?: LabelSelector;
  readonly namespaceSelector?: LabelSelector;
  readonly ipBlock?: IPBlock;
  readonly [k: string]: unknown;
}

export interface PolicyPort {
  readonly protocol?: Protocol;
  readonly port?: number | string;
  readonly endPort?: number;
  readonly [k: string]: unknown;
}

/** An ingress rule carries `from`, an egress rule `to`; both carry `ports`. */
export interface PolicyRule {
  readonly from?: readonly Peer[];
  readonly to?: readonly Peer[];
  readonly ports?: readonly PolicyPort[];
  readonly [k: string]: unknown;
}

export interface NetworkPolicySpec {
  readonly podSelector: LabelSelector;
  readonly policyTypes?: readonly ('Ingress' | 'Egress')[];
  readonly ingress?: readonly PolicyRule[];
  readonly egress?: readonly PolicyRule[];
  readonly [k: string]: unknown;
}

export interface NetworkPolicyObject {
  readonly apiVersion?: string;
  readonly kind?: string;
  readonly metadata: ObjectMeta;
  readonly spec: NetworkPolicySpec;
  readonly [k: string]: unknown;
}

export interface IstioSource {
  readonly principals?: readonly string[];
  readonly notPrincipals?: readonly string[];
  readonly requestPrincipals?: readonly string[];
  readonly notRequestPrincipals?: readonly string[];
  readonly namespaces?: readonly string[];
  readonly notNamespaces?: readonly string[];
  readonly serviceAccounts?: readonly string[];
  readonly notServiceAccounts?: readonly string[];
  readonly ipBlocks?: readonly string[];
  readonly notIpBlocks?: readonly string[];
  readonly remoteIpBlocks?: readonly string[];
  readonly notRemoteIpBlocks?: readonly string[];
  readonly trustDomains?: readonly string[];
  readonly notTrustDomains?: readonly string[];
  readonly [k: string]: unknown;
}

export interface IstioOperation {
  readonly hosts?: readonly string[];
  readonly notHosts?: readonly string[];
  readonly ports?: readonly string[];
  readonly notPorts?: readonly string[];
  readonly methods?: readonly string[];
  readonly notMethods?: readonly string[];
  readonly paths?: readonly string[];
  readonly notPaths?: readonly string[];
  readonly [k: string]: unknown;
}

export interface IstioCondition {
  readonly key: string;
  readonly values?: readonly string[];
  readonly notValues?: readonly string[];
  readonly [k: string]: unknown;
}

export interface IstioRule {
  readonly from?: readonly { readonly source?: IstioSource; readonly [k: string]: unknown }[];
  readonly to?: readonly { readonly operation?: IstioOperation; readonly [k: string]: unknown }[];
  readonly when?: readonly IstioCondition[];
  readonly [k: string]: unknown;
}

export interface IstioTargetRef {
  readonly group?: string;
  readonly kind: string;
  readonly name: string;
  readonly namespace?: string;
  readonly [k: string]: unknown;
}

export interface AuthorizationPolicySpec {
  readonly selector?: { readonly matchLabels?: Labels; readonly [k: string]: unknown };
  readonly targetRef?: IstioTargetRef;
  readonly targetRefs?: readonly IstioTargetRef[];
  readonly action?: 'ALLOW' | 'DENY' | 'AUDIT' | 'CUSTOM';
  readonly provider?: { readonly name: string; readonly [k: string]: unknown };
  readonly rules?: readonly IstioRule[];
  readonly [k: string]: unknown;
}

export interface AuthorizationPolicyObject {
  readonly apiVersion?: string;
  readonly kind?: string;
  readonly metadata: ObjectMeta;
  readonly spec: AuthorizationPolicySpec;
  readonly [k: string]: unknown;
}

export interface ServiceEntrySpec {
  readonly hosts: readonly string[];
  readonly addresses?: readonly string[];
  readonly ports?: readonly { readonly number: number; readonly name: string; readonly protocol?: string; readonly targetPort?: number }[];
  readonly location?: 'MESH_EXTERNAL' | 'MESH_INTERNAL';
  readonly resolution?: string;
  /** `ports` maps a port's name to the endpoint's own port for it (WorkloadEntry.ports). */
  readonly endpoints?: readonly { readonly address?: string; readonly ports?: Readonly<Record<string, number>> }[];
  readonly exportTo?: readonly string[];
  /** The pods of its own namespace it sends calls to, by their labels; it selects none with no labels. */
  readonly workloadSelector?: { readonly labels?: Labels };
  readonly [k: string]: unknown;
}

export interface ServiceEntryObject {
  readonly apiVersion: 'networking.istio.io/v1';
  readonly kind: 'ServiceEntry';
  readonly metadata: ObjectMeta;
  readonly spec: ServiceEntrySpec;
}

export interface SidecarObject {
  readonly apiVersion: 'networking.istio.io/v1';
  readonly kind: 'Sidecar';
  readonly metadata: ObjectMeta;
  readonly spec: {
    readonly workloadSelector?: { readonly labels?: Labels };
    readonly egress?: readonly { readonly hosts: readonly string[]; readonly port?: unknown; readonly [k: string]: unknown }[];
    readonly outboundTrafficPolicy?: { readonly mode?: string; readonly [k: string]: unknown };
    readonly [k: string]: unknown;
  };
}

export type OutboundSetting = 'ALLOW_ANY' | 'REGISTRY_ONLY' | 'ALLOW_ANY_DYNAMIC_DNS';

/**
 * The mesh config's serviceEntryVisibility, a message (api mesh/v1alpha1/config.proto:1689-1693,
 * 1785-1835), as netatlas reads it: whether sidecars honour it, its default visibility as written, and
 * how many policies it lists.
 */
export interface ServiceEntryVisibility {
  readonly applyToSidecars: boolean;
  readonly defaultVisibility?: string;
  readonly policies: number;
}

/** The mesh config's settings netatlas reads, from the ConfigMap `istio` in the Istio root namespace. */
export type MeshSettings =
  | {
      readonly state: 'found';
      readonly outbound: OutboundSetting | 'unset' | 'no-mode' | { readonly other: string };
      readonly serviceEntryVisibility?: ServiceEntryVisibility;
      readonly defaultServiceExportTo?: readonly string[];
    }
  | { readonly state: 'missing' | 'forbidden' | 'not-installed' | 'unparsable' };

/** A Service as far as waypoints read it: the waypoint its labels may name, and the pods it selects. */
export interface ServiceInfo {
  readonly namespace: string;
  readonly name: string;
  readonly labels: Labels;
  /** Its `spec.selector`; empty for a Service without one, whose pods only its EndpointSlices name. */
  readonly selector: Labels;
  /**
   * No cluster IP: `clusterIP: None`, whose calls go to pod addresses, or type ExternalName, whose name resolves to another
   * host. A call to it is never addressed to a Service address.
   */
  readonly headless: boolean;
  /** Type ExternalName, which Istio builds no Service for in ambient mode, so that an EndpointSlice of it sends no call. */
  readonly externalName?: true;
}

/**
 * An EndpointSlice of discovery.k8s.io/v1 as far as the ways in to a pod read it: the Service it belongs to, and the pods
 * and addresses its endpoints send that Service's calls to, in any namespace. It reaches the browser, so nothing else of
 * it is kept: no UID of the pod an endpoint names, no ports, hostname, node or zone.
 */
export interface EndpointSliceInfo {
  readonly namespace: string;
  readonly name: string;
  /** Its label `kubernetes.io/service-name`, or `''` when absent: an empty name matches no Service. */
  readonly service: string;
  /** Its `addressType` as written: `IPv4`, `IPv6` or `FQDN`. */
  readonly addressType: string;
  /**
   * For each endpoint whose targetRef is a Pod, that pod, in the slice's own namespace when the targetRef names none,
   * whatever the endpoint's conditions, with the endpoint's addresses, which another pod may have.
   */
  readonly pods: readonly { readonly namespace: string; readonly name: string; readonly addresses: readonly string[] }[];
  /** The addresses, in order, of each endpoint with no Pod targetRef, whatever its conditions. */
  readonly addresses: readonly string[];
}

/** A Gateway listener as Istio reads it to tell which namespaces may use a waypoint. */
export interface GatewayListener {
  readonly port: number;
  readonly protocol: string;
  /** `allowedRoutes.namespaces.from`. */
  readonly from: 'All' | 'Same' | 'Selector';
  /**
   * `allowedRoutes.namespaces.selector`, kept only when `from` is `Selector`. Absent there, the listener admits no
   * namespace: Istio reads a missing selector as one that matches nothing (apimachinery LabelSelectorAsSelector).
   */
  readonly selector?: LabelSelector;
}

/** A Gateway of gateway.networking.k8s.io/v1; a waypoint is one of them. */
export interface GatewayInfo {
  readonly namespace: string;
  readonly name: string;
  readonly labels: Labels;
  readonly className: string;
  readonly listeners: readonly GatewayListener[];
  /** Whether its status has an address: a waypoint with none takes no calls, and ztunnel sends them straight on. */
  readonly addressed: boolean;
  /** The value of `ambient.istio.io/waypoint-inbound-binding`, present only when the Gateway carries it. */
  readonly inboundBinding?: string;
}

/** A GatewayClass of gateway.networking.k8s.io/v1, which has no namespace. */
export interface GatewayClassInfo {
  readonly name: string;
  readonly controllerName: string;
  readonly labels: Labels;
  /** The value of `ambient.istio.io/waypoint-inbound-binding`, present only when the GatewayClass carries it. */
  readonly inboundBinding?: string;
}

/**
 * Why netatlas reads no object of a kind whose group a cluster may leave out: the cluster serves no such group, or
 * serves it without v1, the one version netatlas reads. Neither is the same as having none.
 */
export type NotServed = 'not-installed' | 'no-v1';

export interface ClusterResources {
  readonly namespaces: readonly { readonly name: string; readonly labels: Labels }[];
  readonly pods: readonly PodInfo[];
  readonly networkPolicies: readonly NetworkPolicyObject[];
  /** 'not-installed' when the cluster has no AuthorizationPolicy CRD, which differs from having none. */
  readonly authorizationPolicies: readonly AuthorizationPolicyObject[] | 'not-installed';
  readonly readErrors: readonly { readonly kind: WatchedKind; readonly reason: 'forbidden' }[];
  readonly enforcer: Enforcer | null;
  readonly istio: IstioMode;
  readonly istioSettings: { readonly rootNamespace: string; readonly trustDomain: string };
  readonly serviceEntries: readonly ServiceEntryObject[] | 'not-installed';
  readonly sidecars: readonly SidecarObject[] | 'not-installed';
  readonly meshConfig: MeshSettings;
  /** Kubescape's node agent; null when no DaemonSet of it runs, or when the role may not read DaemonSets (readErrors says which). */
  readonly nodeAgent: NodeAgent | null;
  readonly services: readonly ServiceInfo[];
  /** Many clusters leave out the Gateway API's CRDs: a cluster without them has no Gateway and so no waypoint. */
  readonly gateways: readonly GatewayInfo[] | NotServed;
  readonly gatewayClasses: readonly GatewayClassInfo[] | NotServed;
  /** Every cluster serves EndpointSlices, so a list is all there is to say: empty when none exist or readErrors names the kind. */
  readonly endpointSlices: readonly EndpointSliceInfo[];
}

/** One cluster as the views read it: its status, and the last resources read from it (kept while it is unreachable). */
export interface ClusterSnapshot {
  readonly name: string;
  readonly status: ClusterStatus;
  readonly resources?: ClusterResources;
  /**
   * The last moment the resources were known to be the cluster's: each snapshot sets it, and so does
   * each answer of the API server while the reader runs. It stops when the reader does, so it is the
   * one age of the data every page shows.
   */
  readonly syncedAt?: Date;
  /** Whether the reader runs and holds the cluster's current state. */
  readonly synced: boolean;
  /** The cluster's traffic source; absent when its registry entry names no Prometheus. */
  readonly traffic?: TrafficSnapshot;
  /** The cluster's findings source, Kubescape. */
  readonly findings?: FindingsSnapshot;
  /** The connections Kubescape saw, from the same source. */
  readonly connections?: ConnectionsSnapshot;
  /**
   * What a person should do about netatlas's access to a cluster added on the page, from its record and netatlas's
   * check of it at start: set it up again, or why netatlas never reads it. Absent when there is nothing to do.
   */
  readonly setupNote?: string;
  /**
   * Why netatlas could not renew its token in a cluster added on the page, or that the token expired: a cell of its own,
   * so a renewal that works clears it and leaves the setup's note. Absent while the renewal works.
   */
  readonly renewalNote?: string;
}
