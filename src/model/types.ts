// The objects netatlas reads from a cluster. Policy objects mirror networking.k8s.io/v1 and
// security.istio.io/v1, and each carries `[k: string]: unknown` so that keys netatlas does not
// know (newer API fields, vendor annotations) survive a round trip through the editor.
import type { ClusterAlerts } from './alerts-status';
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
  | 'endpointslices'
  | 'ciliumnetworkpolicies'
  | 'ciliumclusterwidenetworkpolicies'
  | 'ingresses'
  | 'ingressclasses'
  | 'httproutes'
  | 'grpcroutes'
  | 'tlsroutes'
  | 'tcproutes'
  | 'udproutes'
  /** Istio's Gateways (networking.istio.io), named apart from the Gateway API's, whose resource name is the same. */
  | 'istiogateways'
  | 'virtualservices'
  | 'roles'
  | 'clusterroles'
  | 'rolebindings'
  | 'clusterrolebindings';

export interface PolicyRef {
  readonly kind: 'NetworkPolicy' | 'AuthorizationPolicy' | 'CiliumNetworkPolicy' | 'CiliumClusterwideNetworkPolicy';
  /** `''` for a CiliumClusterwideNetworkPolicy, which belongs to no namespace. */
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
  /** The port of its node that forwards to it: a way into the pod from outside the cluster. */
  readonly hostPort?: number;
  /** The node's address `hostPort` is bound to; absent, every address of the node. */
  readonly hostIP?: string;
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
  /** `spec.hostNetwork`: such a pod has its node's address, so Cilium sees it as the node and not as a pod. */
  readonly hostNetwork: boolean;
  readonly istioRevision?: string;
  readonly proxyRole?: ProxyRole;
  /**
   * The ConfigMap a non-empty `SHARED_MESH_CONFIG` in one of the pod's containers names: istiod loads it
   * as a second source of the mesh config (pilot/pkg/features/pilot.go:219-220, bootstrap/mesh.go:112-114).
   */
  readonly sharedMeshConfig?: string;
  /**
   * `PILOT_SCOPE_GATEWAY_TO_NAMESPACE` in one of its containers' env, its value as written; `''` when set through
   * valueFrom, whose value netatlas cannot read. It changes which Istio Gateways a gateway pod takes.
   */
  readonly scopeGatewayToNamespace?: string;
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

// Cilium's policy kinds, cilium.io/v2, with the field names of Cilium's pkg/policy/api. Cilium writes a port as a string
// and a protocol as any word (ANY, ICMP among them), so both stay strings here and their reader decides what they mean.

/** A port of a `toPorts` entry: a number or a name as a string, up to `endPort`; `0` is every port. */
export interface CiliumPortProtocol {
  readonly port?: string;
  readonly endPort?: number;
  readonly protocol?: string;
  readonly [k: string]: unknown;
}

/** Rules on the requests of a port (HTTP, Kafka, DNS, or a proxy's own protocol), which act per request and not per call. */
export interface CiliumL7Rules {
  readonly http?: readonly unknown[];
  readonly kafka?: readonly unknown[];
  readonly dns?: readonly unknown[];
  readonly l7proto?: string;
  readonly l7?: readonly unknown[];
  readonly [k: string]: unknown;
}

export interface CiliumPortRule {
  readonly ports?: readonly CiliumPortProtocol[];
  readonly rules?: CiliumL7Rules;
  readonly serverNames?: readonly string[];
  readonly terminatingTLS?: { readonly [k: string]: unknown };
  readonly originatingTLS?: { readonly [k: string]: unknown };
  readonly listener?: { readonly [k: string]: unknown };
  readonly [k: string]: unknown;
}

export interface CiliumICMPRule {
  readonly fields?: readonly { readonly type: number | string; readonly family?: string; readonly [k: string]: unknown }[];
  readonly [k: string]: unknown;
}

/** An address range, written out or taken from a CiliumCIDRGroup, less its `except` ranges. */
export interface CiliumCIDRRule {
  readonly cidr?: string;
  readonly cidrGroupRef?: string;
  readonly cidrGroupSelector?: LabelSelector;
  readonly except?: readonly string[];
  readonly [k: string]: unknown;
}

/** A Service by name, or the Services a selector picks; `namespace` may be left out. */
export interface CiliumService {
  readonly k8sService?: { readonly serviceName?: string; readonly namespace?: string; readonly [k: string]: unknown };
  readonly k8sServiceSelector?: { readonly selector: LabelSelector; readonly namespace?: string; readonly [k: string]: unknown };
  readonly [k: string]: unknown;
}

export interface CiliumFQDNSelector {
  readonly matchName?: string;
  readonly matchPattern?: string;
  readonly [k: string]: unknown;
}

/** Cilium names a peer group by its cloud provider (`aws`), whose groups it resolves to addresses outside the cluster. */
export interface CiliumGroups {
  readonly aws?: { readonly [k: string]: unknown };
  readonly [k: string]: unknown;
}

/** What both directions of a rule may hold besides their peers. */
interface CiliumRuleCommon {
  readonly toPorts?: readonly CiliumPortRule[];
  readonly icmps?: readonly CiliumICMPRule[];
  readonly authentication?: { readonly mode: string; readonly [k: string]: unknown };
  readonly [k: string]: unknown;
}

/** One entry of `ingress` or `ingressDeny`. Cilium refuses an entry that names more than one kind of peer. */
export interface CiliumIngressRule extends CiliumRuleCommon {
  readonly fromEndpoints?: readonly LabelSelector[];
  readonly fromRequires?: readonly LabelSelector[];
  readonly fromEntities?: readonly string[];
  readonly fromCIDR?: readonly string[];
  readonly fromCIDRSet?: readonly CiliumCIDRRule[];
  readonly fromNodes?: readonly LabelSelector[];
  readonly fromGroups?: readonly CiliumGroups[];
}

/** One entry of `egress` or `egressDeny`. */
export interface CiliumEgressRule extends CiliumRuleCommon {
  readonly toEndpoints?: readonly LabelSelector[];
  readonly toRequires?: readonly LabelSelector[];
  readonly toEntities?: readonly string[];
  readonly toCIDR?: readonly string[];
  readonly toCIDRSet?: readonly CiliumCIDRRule[];
  readonly toServices?: readonly CiliumService[];
  readonly toFQDNs?: readonly CiliumFQDNSelector[];
  readonly toNodes?: readonly LabelSelector[];
  readonly toGroups?: readonly CiliumGroups[];
}

/** One rule of a Cilium policy: the pods (`endpointSelector`) or the nodes (`nodeSelector`) it selects, and what it does to each direction. */
export interface CiliumRule {
  readonly endpointSelector?: LabelSelector;
  readonly nodeSelector?: LabelSelector;
  readonly ingress?: readonly CiliumIngressRule[];
  readonly ingressDeny?: readonly CiliumIngressRule[];
  readonly egress?: readonly CiliumEgressRule[];
  readonly egressDeny?: readonly CiliumEgressRule[];
  readonly enableDefaultDeny?: { readonly ingress?: boolean; readonly egress?: boolean; readonly [k: string]: unknown };
  readonly [k: string]: unknown;
}

/**
 * A CiliumNetworkPolicy or a CiliumClusterwideNetworkPolicy, both kept in one list. An object holds its rule in `spec`,
 * a list of rules in `specs`, or both. The cluster-wide kind belongs to no namespace, so its `metadata.namespace` is `''`.
 */
export interface CiliumPolicyObject {
  readonly apiVersion?: string;
  readonly kind: 'CiliumNetworkPolicy' | 'CiliumClusterwideNetworkPolicy';
  readonly metadata: ObjectMeta;
  readonly spec?: CiliumRule;
  readonly specs?: readonly CiliumRule[];
  /** Cilium writes a condition of type `Valid` here, with the reason when it refused the policy. */
  readonly status?: {
    readonly conditions?: readonly { readonly type: string; readonly status: string; readonly message?: string; readonly [k: string]: unknown }[];
    readonly [k: string]: unknown;
  };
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
      readonly defaultVirtualServiceExportTo?: readonly string[];
    }
  | { readonly state: 'missing' | 'forbidden' | 'not-installed' | 'unparsable' };

/**
 * Cilium's settings that change what its policies do, from the ConfigMap `cilium-config`. Each state but `found` means no
 * setting is known, so a verdict a setting could change cannot be told: `overridden` is a cluster whose Cilium agent
 * names one of these settings in its own arguments, which win over the ConfigMap.
 */
export type CiliumSettings =
  | {
      readonly state: 'found';
      /** `enable-policy`: `always` puts every pod in default deny both ways, `never` enforces no policy. */
      readonly mode: 'default' | 'always' | 'never';
      /** `policy-audit-mode`: what a policy would refuse passes and is logged. */
      readonly audit: boolean;
      /** `enable-k8s-networkpolicy`: off, Cilium ignores NetworkPolicies. */
      readonly k8sNetworkPolicy: boolean;
      /** `enable-non-default-deny-policies`: off, a rule's `enableDefaultDeny` is ignored and read as true. */
      readonly nonDefaultDeny: boolean;
      /** `enable-l7-proxy`: the proxy that applies the rules on requests. */
      readonly l7Proxy: boolean;
      /** `enable-node-selector-labels`: only with it do `fromNodes` and `toNodes` select nodes. */
      readonly nodeSelectorLabels: boolean;
      /** `enable-host-firewall`: only with it do policies on nodes apply. */
      readonly hostFirewall: boolean;
      /** `policy-cidr-match-mode` names nodes: address rules then match nodes too. */
      readonly cidrMatchNodes: boolean;
      /** `labels` or `label-prefix-file` is set: Cilium may then leave out of its view a label a selector names. */
      readonly customLabels: boolean;
      /** `cluster-name`, which Cilium adds to each pod's labels. */
      readonly clusterName: string;
      /** `allow-localhost`: `always` lets each node into the pods on it whatever policy says; `policy` leaves that to policy. */
      readonly allowLocalhost: 'always' | 'policy';
    }
  | { readonly state: 'not-installed' | 'forbidden' | 'missing' | 'unparsable' | 'overridden' };

export type ServiceType = 'ClusterIP' | 'NodePort' | 'LoadBalancer' | 'ExternalName';

/** A port of a Service: `nodePort` only where its type opens one on every node. */
export interface ServicePortInfo {
  readonly name?: string;
  readonly protocol: Protocol;
  readonly port: number;
  /** The pods' port, a number or a container port's name; absent, the same as `port`. */
  readonly targetPort?: number | string;
  readonly nodePort?: number;
}

/**
 * A Service as far as waypoints and the ways into the cluster read it: the waypoint its labels may name, the pods it
 * selects, and how it may be reached from outside the cluster.
 */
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
  /**
   * The host a Service of type ExternalName is an alias of, its `spec.externalName` as written, letter case and a final
   * dot included: an alias of another Service of the cluster leads to that Service's workloads.
   */
  readonly externalNameHost?: string;
  readonly type: ServiceType;
  readonly ports: readonly ServicePortInfo[];
  readonly externalIPs: readonly string[];
  /** Each entry of `status.loadBalancer.ingress`: its ip, else its hostname. */
  readonly loadBalancerIngress: readonly string[];
  readonly loadBalancerSourceRanges: readonly string[];
  readonly externalTrafficPolicy: 'Cluster' | 'Local';
  /** The annotation `networking.istio.io/exportTo`, split at commas and trimmed; absent when the Service carries none. */
  readonly exportTo?: readonly string[];
}

/**
 * An EndpointSlice of discovery.k8s.io/v1 as far as the ways in to a pod read it: the Service it belongs to, and the pods
 * and addresses its endpoints send that Service's calls to, in any namespace, and whether each pod is ready. It reaches
 * the browser, so nothing else of it is kept: no UID of the pod an endpoint names, no ports, hostname, node or zone.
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
   * whatever the endpoint's conditions, with the endpoint's addresses, which another pod may have, and its condition
   * `ready`: proxies and load balancers leave a pod that is not ready out of the Service's endpoints.
   */
  readonly pods: readonly { readonly namespace: string; readonly name: string; readonly addresses: readonly string[]; readonly ready: boolean }[];
  /** The addresses, in order, of each endpoint with no Pod targetRef, whatever its conditions. */
  readonly addresses: readonly string[];
}

/** A Gateway listener as Istio reads it to tell which namespaces may use a waypoint, and a route which listener takes it. */
export interface GatewayListener {
  readonly name: string;
  readonly port: number;
  readonly protocol: string;
  /** `allowedRoutes.namespaces.from`. */
  readonly from: 'All' | 'Same' | 'Selector';
  /**
   * `allowedRoutes.namespaces.selector`, kept only when `from` is `Selector`. Absent there, the listener admits no
   * namespace: Istio reads a missing selector as one that matches nothing (apimachinery LabelSelectorAsSelector).
   */
  readonly selector?: LabelSelector;
  /** The host it takes requests for; absent, every host. */
  readonly hostname?: string;
  /** `allowedRoutes.kinds[].kind` of the Gateway API's group; absent, the kinds its protocol allows. */
  readonly kinds?: readonly string[];
}

/** A Gateway of gateway.networking.k8s.io/v1; a waypoint is one of them. */
export interface GatewayInfo {
  readonly namespace: string;
  readonly name: string;
  readonly labels: Labels;
  readonly className: string;
  readonly listeners: readonly GatewayListener[];
  /** The values of `status.addresses`: a waypoint with none takes no calls, and ztunnel sends them straight on. */
  readonly addresses: readonly string[];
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

/** Where an Ingress sends a request: a Service on a port (a number or a name), or another object, as `<Kind> <name>`. */
export type IngressBackendInfo = { readonly service: string; readonly port?: number | string } | { readonly resource: string };

export interface IngressPathInfo {
  readonly path: string;
  readonly pathType: 'Exact' | 'Prefix' | 'ImplementationSpecific';
  readonly backend: IngressBackendInfo;
}

export interface IngressRuleInfo {
  /** Absent, every host. */
  readonly host?: string;
  /** `null` where the rule has no http, which routes nothing. */
  readonly paths: readonly IngressPathInfo[] | null;
}

/** An Ingress of networking.k8s.io/v1. */
export interface IngressInfo {
  readonly namespace: string;
  readonly name: string;
  readonly className?: string;
  readonly rules: readonly IngressRuleInfo[];
  readonly defaultBackend?: IngressBackendInfo;
  /**
   * The hosts of every `tls` entry, `'*'` for an entry that names none (it covers every host of the Ingress). `null` where
   * the Ingress has no `tls` entry, so a line's HTTPS port can be told per host.
   */
  readonly tlsHosts: readonly string[] | null;
  /** Each entry of `status.loadBalancer.ingress`: its ip, else its hostname. */
  readonly addresses: readonly string[];
}

/** An IngressClass of networking.k8s.io/v1, which has no namespace. */
export interface IngressClassInfo {
  readonly name: string;
  readonly controller: string;
  /** The annotation `ingressclass.kubernetes.io/is-default-class` is true: an Ingress that names no class takes it. */
  readonly isDefault: boolean;
}

export type RouteKind = 'HTTPRoute' | 'GRPCRoute' | 'TLSRoute' | 'TCPRoute' | 'UDPRoute';

/** A route's parent, with the Gateway API's defaults filled in: the namespace is the route's own where it names none. */
export interface RouteParentRef {
  readonly group: string;
  readonly kind: string;
  readonly namespace: string;
  readonly name: string;
  readonly sectionName?: string;
  readonly port?: number;
}

/** A route's backend, with the defaults filled in: the core group, kind Service, the route's namespace and weight 1. */
export interface RouteBackendRef {
  readonly group: string;
  readonly kind: string;
  readonly namespace: string;
  readonly name: string;
  readonly port?: number;
  readonly weight: number;
}

/**
 * A value a request must match is kept only as its digest (`digestOf` in the reader): the rules need only whether two
 * values are equal, and a header's value can be a shared key, which must reach neither a page nor the browser.
 */
export interface RouteMatch {
  /** A prefix or an exact path as written, since the pages show it; a regular expression as its digest. */
  readonly path?: { readonly type: 'Exact' | 'PathPrefix' | 'RegularExpression'; readonly value: string };
  /** The service and method as written for an exact match; for a match of type RegularExpression, the digest of each. */
  readonly grpc?: { readonly type: 'Exact' | 'RegularExpression'; readonly service?: string; readonly method?: string };
  readonly method?: string;
  /** Each as `<type> <name> <digest of the value>`. */
  readonly headers: readonly string[];
  /** Each as `<type> <name> <digest of the value>`. */
  readonly queryParams: readonly string[];
}

export interface RouteRule {
  readonly matches: readonly RouteMatch[];
  readonly backendRefs: readonly RouteBackendRef[];
  /** A filter of the rule answers with a redirect, so its requests reach no backend. */
  readonly redirect: boolean;
  /**
   * The backend of each RequestMirror filter, with the same defaults as `backendRefs`: it gets a copy of each request,
   * so its workloads are reached from outside too. Absent where the rule mirrors nothing.
   */
  readonly mirrors?: readonly RouteBackendRef[];
}

export interface RouteCondition {
  readonly status: string;
  readonly reason: string;
}

/** What a controller wrote in the route's status for one of its parents. */
export interface RouteParentStatus {
  readonly parentRef: RouteParentRef;
  readonly accepted?: RouteCondition;
  readonly resolvedRefs?: RouteCondition;
}

/** A route of the Gateway API, of any of its five kinds. */
export interface RouteInfo {
  readonly kind: RouteKind;
  readonly namespace: string;
  readonly name: string;
  /** Its creation time: the Gateway API gives the older of two routes that match alike the request. */
  readonly createdAt: string;
  readonly parentRefs: readonly RouteParentRef[];
  readonly hostnames: readonly string[];
  readonly rules: readonly RouteRule[];
  readonly parents: readonly RouteParentStatus[];
  /** It asks for the cluster's default Gateways rather than naming its parents. */
  readonly defaultGateways: boolean;
}

/** A server of an Istio Gateway. */
export interface IstioServer {
  readonly port: number;
  readonly protocol: string;
  /** Each as written, `<namespace>/<host>` or a bare host. */
  readonly hosts: readonly string[];
  readonly bind?: string;
  readonly tlsMode?: string;
  readonly httpsRedirect: boolean;
}

/** A Gateway of networking.istio.io/v1, which configures the gateway pods its selector picks. */
export interface IstioGatewayInfo {
  readonly namespace: string;
  readonly name: string;
  readonly selector?: Labels;
  readonly servers: readonly IstioServer[];
}

export interface VsDestination {
  readonly host: string;
  readonly subset?: string;
  readonly port?: number;
  readonly weight?: number;
}

/**
 * A value a request must match is kept only as its digest (`digestOf` in the reader): the rules need only whether two
 * values are equal, and a header's value can be a shared key, which must reach neither a page nor the browser.
 */
export interface VsMatch {
  /** An exact path or a prefix as written, since the pages show it; a regular expression (`regex`) as its digest. */
  readonly uri?: { readonly kind: 'exact' | 'prefix' | 'regex'; readonly value: string };
  readonly port?: number;
  readonly gateways: readonly string[];
  readonly sniHosts: readonly string[];
  /**
   * The other conditions the match sets, which narrow its requests but not where they go, each as its name, a space and
   * the digest of what it asks (its JSON with the keys sorted at every level), so that two matches differ exactly where
   * the conditions do. A page shows the names alone.
   */
  readonly others: readonly string[];
  /** The conditions netatlas does not read, which may narrow its requests in a way it cannot tell. */
  readonly unread: readonly string[];
}

export interface VsRoute {
  readonly matches: readonly VsMatch[];
  readonly destinations: readonly VsDestination[];
  readonly action: 'route' | 'redirect' | 'direct-response' | 'delegate';
  /**
   * `mirror`, then the destination of each entry of `mirrors`: each gets a copy of the requests, so its workloads are
   * reached from outside too. Absent where the route mirrors nothing.
   */
  readonly mirrors?: readonly VsDestination[];
  /** The VirtualService a delegate route hands its requests to. */
  readonly delegate?: { readonly namespace: string; readonly name: string };
}

/** A VirtualService of networking.istio.io/v1. */
export interface VirtualServiceInfo {
  readonly namespace: string;
  readonly name: string;
  readonly hosts: readonly string[];
  readonly gateways: readonly string[];
  readonly exportTo?: readonly string[];
  readonly http: readonly VsRoute[];
  readonly tls: readonly VsRoute[];
  readonly tcp: readonly VsRoute[];
}

/**
 * Why netatlas reads no object of a kind whose group a cluster may leave out: the cluster serves no such group, or
 * serves it without v1, the one version netatlas reads. Neither is the same as having none.
 */
export type NotServed = 'not-installed' | 'no-v1';

/** One rule of a Role or ClusterRole; a list the object leaves out is empty. */
export interface RbacRule {
  readonly apiGroups: readonly string[];
  readonly resources: readonly string[];
  readonly verbs: readonly string[];
  readonly resourceNames: readonly string[];
  readonly nonResourceURLs: readonly string[];
}

/** A Role or ClusterRole, with only what Krane's rules read of it. */
export interface RoleInfo {
  readonly kind: 'Role' | 'ClusterRole';
  /** `''` for a ClusterRole, which belongs to no namespace. */
  readonly namespace: string;
  readonly name: string;
  readonly rules: readonly RbacRule[];
  /** Made by Kubernetes or a cloud provider, as Krane tells: the rules that leave default roles out leave it out. */
  readonly platform: boolean;
  /** More rules, or longer lists, than netatlas keeps: a rule that matched nothing cannot be sure of it. */
  readonly cut: boolean;
}

/** A subject of a binding as it is written: a ServiceAccount named without a namespace keeps `''`. */
export interface SubjectInfo {
  readonly kind: 'User' | 'Group' | 'ServiceAccount';
  readonly name: string;
  readonly namespace: string;
}

/** A RoleBinding or ClusterRoleBinding: the role it names, which the cluster may not hold, and its subjects. */
export interface BindingInfo {
  readonly kind: 'RoleBinding' | 'ClusterRoleBinding';
  /** `''` for a ClusterRoleBinding, which grants in every namespace. */
  readonly namespace: string;
  readonly name: string;
  readonly roleRef: { readonly kind: string; readonly name: string };
  readonly subjects: readonly SubjectInfo[];
  /** More subjects than netatlas keeps. */
  readonly cut: boolean;
}

export interface RbacObjects {
  readonly roles: readonly RoleInfo[];
  readonly clusterRoles: readonly RoleInfo[];
  readonly roleBindings: readonly BindingInfo[];
  readonly clusterRoleBindings: readonly BindingInfo[];
}

/** A cluster with no Role and no binding: empty when none exist or readErrors names the kinds. */
export const NO_RBAC: RbacObjects = { roles: [], clusterRoles: [], roleBindings: [], clusterRoleBindings: [] };

/**
 * The most netatlas keeps of one RBAC object. The API server bounds none of these lists, and each object is kept in
 * memory for every snapshot; a name is at most 253 characters in Kubernetes, and a User's or a Group's is not checked.
 */
export const RBAC_MOST = { rules: 1000, entries: 1000, subjects: 1000, text: 253 } as const;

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
  /** Both of Cilium's kinds in one list; 'not-installed' when the cluster does not serve them, which differs from having none. */
  readonly ciliumPolicies: readonly CiliumPolicyObject[] | 'not-installed';
  readonly ciliumSettings: CiliumSettings;
  /** Every cluster serves networking.k8s.io/v1: empty when none exist or readErrors names the kind. */
  readonly ingresses: readonly IngressInfo[];
  readonly ingressClasses: readonly IngressClassInfo[];
  /** Each route kind on its own, since a cluster may serve some of the Gateway API's kinds and not others. */
  readonly routes: Readonly<Record<RouteKind, readonly RouteInfo[] | NotServed>>;
  readonly istioGateways: readonly IstioGatewayInfo[] | NotServed;
  readonly virtualServices: readonly VirtualServiceInfo[] | NotServed;
  /** Every cluster serves rbac.authorization.k8s.io/v1: each list empty when none exist or readErrors names the kind. */
  readonly rbac: RbacObjects;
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
  /** What Kubescape's node agents detected, read from their logs; absent until the first poll. */
  readonly alerts?: ClusterAlerts;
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
