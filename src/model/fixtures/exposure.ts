// The objects the rows of the ways into a cluster read: an empty cluster that serves every kind those ways rest on, and
// a builder for each object as the reader keeps it, every field a row does not name at the value a cluster gives it
// when the manifest leaves the field out. Each builder takes the fields a row cares about over those values, so a row
// names only what it is about.
import type { BehindWorkload, HostBehind, WayIn, WayInLine, WaysIn } from '../exposure-types';
import type {
  ClusterResources,
  EndpointSliceInfo,
  GatewayInfo,
  GatewayListener,
  IngressBackendInfo,
  IngressClassInfo,
  IngressInfo,
  IngressPathInfo,
  IngressRuleInfo,
  IstioGatewayInfo,
  IstioServer,
  Labels,
  PodInfo,
  RouteBackendRef,
  RouteCondition,
  RouteInfo,
  RouteKind,
  RouteMatch,
  RouteParentRef,
  RouteParentStatus,
  RouteRule,
  ServiceInfo,
  ServicePortInfo,
  VirtualServiceInfo,
  VsDestination,
  VsMatch,
  VsRoute,
  WatchedKind,
} from '../types';
import { NO_RBAC } from '../types';

/** The Gateway API's group, which its Gateways and routes carry. */
export const GATEWAY_API_GROUP = 'gateway.networking.k8s.io';

/** A cluster that serves every route kind of the Gateway API and holds no route. */
export const NO_ROUTES: ClusterResources['routes'] = { HTTPRoute: [], GRPCRoute: [], TLSRoute: [], TCPRoute: [], UDPRoute: [] };

/** A cluster without the Gateway API: no route kind is served, which differs from having none. */
export const ROUTES_NOT_INSTALLED: ClusterResources['routes'] = {
  HTTPRoute: 'not-installed',
  GRPCRoute: 'not-installed',
  TLSRoute: 'not-installed',
  TCPRoute: 'not-installed',
  UDPRoute: 'not-installed',
};

/**
 * A cluster with no object at all that serves Istio's kinds and the Gateway API, with the mesh config found and nothing
 * set in it, and `over` over that. Every kind is served, so a row that leaves one out of the cluster says so in `over`,
 * and a way in is never missing because a kind was quietly absent.
 */
export const exposureResources = (over: Partial<ClusterResources> = {}): ClusterResources => ({
  namespaces: [],
  pods: [],
  networkPolicies: [],
  authorizationPolicies: [],
  readErrors: [],
  enforcer: null,
  istio: 'sidecars',
  istioSettings: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
  serviceEntries: [],
  sidecars: [],
  meshConfig: { state: 'found', outbound: 'unset' },
  nodeAgent: null,
  services: [],
  gateways: [],
  gatewayClasses: [],
  endpointSlices: [],
  ciliumPolicies: 'not-installed',
  ciliumSettings: { state: 'not-installed' },
  ingresses: [],
  ingressClasses: [],
  routes: NO_ROUTES,
  istioGateways: [],
  virtualServices: [],
  rbac: NO_RBAC,
  ...over,
});

/** The namespace `name` as the reader keeps it, with the label Kubernetes gives every namespace and these labels. */
export const namespaceOf = (name: string, labels: Labels = {}): ClusterResources['namespaces'][number] => ({
  name,
  labels: { 'kubernetes.io/metadata.name': name, ...labels },
});

/**
 * A running pod of the Deployment `workload`, labelled `app: <workload>` and named as a Deployment names its pods, out of
 * the mesh and off its node's network, with `over` over that. Two pods of one workload need a `name` each.
 */
export const workloadPod = (namespace: string, workload: string, over: Partial<PodInfo> = {}): PodInfo => ({
  name: `${workload}-7c9d8f6b5-k2m4x`,
  namespace,
  labels: { app: workload },
  serviceAccount: workload,
  workload: { kind: 'Deployment', name: workload },
  phase: 'Running',
  ports: [],
  mesh: 'none',
  containers: ['app'],
  initContainers: [],
  ips: [],
  hostNetwork: false,
  ...over,
});

/** A port of a Service: TCP unless `over` says otherwise. */
export const servicePort = (port: number, over: Partial<ServicePortInfo> = {}): ServicePortInfo => ({ protocol: 'TCP', port, ...over });

/**
 * A Service of type ClusterIP selecting pods by `selector`, with no port, no external address and the traffic policy
 * Cluster, which Kubernetes gives a Service whose manifest names none, and `over` over that.
 */
export const serviceOf = (namespace: string, name: string, selector: Labels, over: Partial<ServiceInfo> = {}): ServiceInfo => ({
  namespace,
  name,
  labels: {},
  selector,
  headless: false,
  type: 'ClusterIP',
  ports: [],
  externalIPs: [],
  loadBalancerIngress: [],
  loadBalancerSourceRanges: [],
  externalTrafficPolicy: 'Cluster',
  ...over,
});

/** A pod an endpoint of a slice names, with no address of its own; ready unless the row says otherwise. */
export interface SlicePod {
  readonly namespace: string;
  readonly name: string;
  readonly ready?: boolean;
}

/** An EndpointSlice of IPv4 addresses for the Service `service` of its namespace, whose endpoints name these pods. */
export const sliceOf = (namespace: string, name: string, service: string, pods: readonly SlicePod[], over: Partial<EndpointSliceInfo> = {}): EndpointSliceInfo => ({
  namespace,
  name,
  service,
  addressType: 'IPv4',
  pods: pods.map((p) => ({ namespace: p.namespace, name: p.name, addresses: [], ready: p.ready ?? true })),
  addresses: [],
  ...over,
});

/** A backend of an Ingress that is a Service on this port, a number or a name. */
export const ingressService = (service: string, port?: number | string): IngressBackendInfo => (port === undefined ? { service } : { service, port });

/** A path of an Ingress rule, of type Prefix unless the row names another. */
export const ingressPath = (path: string, backend: IngressBackendInfo, pathType: IngressPathInfo['pathType'] = 'Prefix'): IngressPathInfo => ({ path, pathType, backend });

/** A rule of an Ingress for this host, or for every host with none, with these paths; `null` paths is a rule with no http. */
export const ingressRule = (host: string | undefined, paths: readonly IngressPathInfo[] | null): IngressRuleInfo => (host === undefined ? { paths } : { host, paths });

/** An Ingress with these rules, no class named, no TLS entry and no address in its status, and `over` over that. */
export const ingressOf = (namespace: string, name: string, rules: readonly IngressRuleInfo[], over: Partial<IngressInfo> = {}): IngressInfo => ({
  namespace,
  name,
  rules,
  tlsHosts: null,
  addresses: [],
  ...over,
});

/** An IngressClass run by `controller`, not the cluster's default unless the row says so. */
export const ingressClassOf = (name: string, controller: string, isDefault = false): IngressClassInfo => ({ name, controller, isDefault });

/** A listener of a Gateway that admits routes of its own namespace only, the Gateway API's default, and `over` over that. */
export const listenerOf = (name: string, port: number, protocol: string, over: Partial<GatewayListener> = {}): GatewayListener => ({ name, port, protocol, from: 'Same', ...over });

/**
 * A Gateway of class `istio` with these listeners and an address in its status from the range kept for examples
 * (RFC 5737), so that it takes requests, and `over` over that.
 */
export const gatewayOf = (namespace: string, name: string, listeners: readonly GatewayListener[], over: Partial<GatewayInfo> = {}): GatewayInfo => ({
  namespace,
  name,
  labels: {},
  className: 'istio',
  listeners,
  addresses: ['203.0.113.10'],
  ...over,
});

/** A route's reference to the Gateway `namespace/name`, and to one of its listeners or ports where `over` names it. */
export const parentRef = (namespace: string, name: string, over: Partial<RouteParentRef> = {}): RouteParentRef => ({ group: GATEWAY_API_GROUP, kind: 'Gateway', namespace, name, ...over });

/** A route's backend that is the Service `namespace/name` on this port, of weight 1, the Gateway API's default. */
export const backendRef = (namespace: string, name: string, port?: number, over: Partial<RouteBackendRef> = {}): RouteBackendRef => ({
  group: '',
  kind: 'Service',
  namespace,
  name,
  ...(port === undefined ? {} : { port }),
  weight: 1,
  ...over,
});

/** A match on the path alone, with no header, query or method. */
export const pathMatch = (type: NonNullable<RouteMatch['path']>['type'], value: string): RouteMatch => ({ path: { type, value }, headers: [], queryParams: [] });

/** A rule of a route that sends what `matches` takes to these backends; no matches is the Gateway API's match of every request. */
export const routeRule = (backendRefs: readonly RouteBackendRef[], matches: readonly RouteMatch[] = [], over: Partial<RouteRule> = {}): RouteRule => ({ matches, backendRefs, redirect: false, ...over });

/** A condition as a route's status gives it. */
export const condition = (status: string, reason: string): RouteCondition => ({ status, reason });

/** The status a controller writes for one parent of a route: Accepted True unless the row names another condition. */
export const parentStatus = (ref: RouteParentRef, accepted: RouteCondition | undefined = condition('True', 'Accepted'), resolvedRefs?: RouteCondition): RouteParentStatus => ({
  parentRef: ref,
  ...(accepted === undefined ? {} : { accepted }),
  ...(resolvedRefs === undefined ? {} : { resolvedRefs }),
});

/**
 * A route of this kind with no parent, host, rule or status, made at noon on 1 December 2026, and `over` over that. Rows
 * that order routes by age give each its own `createdAt`.
 */
export const routeOf = (kind: RouteKind, namespace: string, name: string, over: Partial<RouteInfo> = {}): RouteInfo => ({
  kind,
  namespace,
  name,
  createdAt: '2026-12-01T12:00:00Z',
  parentRefs: [],
  hostnames: [],
  rules: [],
  parents: [],
  defaultGateways: false,
  ...over,
});

/** An HTTPRoute, as `routeOf` builds one. */
export const httpRoute = (namespace: string, name: string, over: Partial<RouteInfo> = {}): RouteInfo => routeOf('HTTPRoute', namespace, name, over);

/** A server of an Istio Gateway on this port and protocol for these hosts, bound to every address and with no redirect to HTTPS. */
export const istioServer = (port: number, protocol: string, hosts: readonly string[], over: Partial<IstioServer> = {}): IstioServer => ({ port, protocol, hosts, httpsRedirect: false, ...over });

/** An Istio Gateway selecting the pods labelled `istio: ingressgateway`, as Istio's ingress gateway chart labels them. */
export const istioGatewayOf = (namespace: string, name: string, servers: readonly IstioServer[], over: Partial<IstioGatewayInfo> = {}): IstioGatewayInfo => ({
  namespace,
  name,
  selector: { istio: 'ingressgateway' },
  servers,
  ...over,
});

/** A destination of a VirtualService route: this host, on this port where the row names one. */
export const vsDestination = (host: string, port?: number, over: Partial<VsDestination> = {}): VsDestination => ({ host, ...(port === undefined ? {} : { port }), ...over });

/** A match of a VirtualService route that names no gateway, SNI host or other condition, with `over` over that. */
export const vsMatch = (over: Partial<VsMatch> = {}): VsMatch => ({ gateways: [], sniHosts: [], others: [], unread: [], ...over });

/** A route of a VirtualService that sends what `matches` takes to these destinations; no matches takes every request. */
export const vsRoute = (destinations: readonly VsDestination[], matches: readonly VsMatch[] = [], over: Partial<VsRoute> = {}): VsRoute => ({ matches, destinations, action: 'route', ...over });

/** A VirtualService for these hosts bound to these gateways, with no route, and `over` over that. */
export const virtualServiceOf = (namespace: string, name: string, hosts: readonly string[], gateways: readonly string[], over: Partial<VirtualServiceInfo> = {}): VirtualServiceInfo => ({
  namespace,
  name,
  hosts,
  gateways,
  http: [],
  tls: [],
  tcp: [],
  ...over,
});

/** A workload behind a way in, named by its id (`<namespace>/<kind>/<name>`); sure unless the row says otherwise. */
export const behindOf = (id: string, sure = true): BehindWorkload => ({ id, sure });

/** What names a way in: its kind, its id in the cluster, its namespace and the cell that names it. */
export type WayInName = Pick<WayIn, 'kind' | 'id' | 'namespace' | 'object'>;

/**
 * One host and path of a way in and the workloads its requests reach, at the address and ports the row names, or with
 * neither where the line is at those of its whole way, which `wayIn` then gives it.
 */
export type HostLine = Pick<HostBehind, 'host' | 'behind'> & Partial<Pick<HostBehind, 'address' | 'ports'>>;

/** One host and path of a way in and the workloads its requests reach, named by `behindOf`, at its way's address and ports. */
export const hostBehindOf = (host: string, ...behind: readonly BehindWorkload[]): HostLine => ({ host, behind });

/**
 * A way's host and path entries as the workloads each leads to, without their address and ports, for a row about where
 * each line leads and not where it is reached.
 */
export const hostLinesOf = (way: WayIn): readonly HostLine[] => way.hostsBehind.map(({ host, behind }) => ({ host, behind }));

/** What a row says of a way in: any field of it, its host and path entries with or without their own address and ports. */
export type WayInOver = Partial<Omit<WayIn, 'hostsBehind'>> & { readonly hostsBehind?: readonly HostLine[] };

/**
 * A way in that opens, with no address, port, host, source, workload or note, and `over` over that. A host and path the
 * row names leads to no workload unless the row also names `hostsBehind`, so the two lists always hold the same hosts.
 * An entry that names no address and ports of its own is at the way's, as every line of an Ingress or a route on one
 * listener is.
 */
export const wayIn = (name: WayInName, over: WayInOver = {}): WayIn => {
  const { hostsBehind, ...rest } = over;
  const at = { address: over.address ?? [], ports: over.ports ?? [] };
  return {
    ...name,
    address: [],
    ports: [],
    hosts: [],
    from: [],
    behind: [],
    notes: [],
    anyWorkload: false,
    opens: true,
    ...rest,
    hostsBehind: (hostsBehind ?? (over.hosts ?? []).map((host) => hostBehindOf(host))).map((line) => ({ ...at, ...line })),
  };
};

/** The way at this address or with these ports, and every host and path of it too, as a way of one server or listener is. */
export const reachedAt = (way: WayIn, at: Partial<Pick<WayIn, 'address' | 'ports'>>): WayIn => ({ ...way, ...at, hostsBehind: way.hostsBehind.map((line) => ({ ...line, ...at })) });

/** One line of a workload's ways in, at its way's address and ports unless the row names the line's own. */
export const wayInLine = (host: string | null, way: WayIn, sure: boolean, at: Pick<WayInLine, 'address' | 'ports'> = way): WayInLine => ({
  host,
  way,
  sure,
  address: at.address,
  ports: at.ports,
});

/** The ids of the ways whose host and path entries do not name, in order, the hosts and paths of their Hosts cell. */
export const waysWhoseHostsDiffer = (ways: readonly WayIn[]): readonly string[] =>
  ways.filter((w) => JSON.stringify(w.hostsBehind.map((h) => h.host)) !== JSON.stringify(w.hosts)).map((w) => w.id);

/** The ways in of a cluster that netatlas read whole: every kind read, nothing it is unsure of, and the Gateway API there. */
export const waysIn = (ways: readonly WayIn[], over: Partial<WaysIn> = {}): WaysIn => ({ ways, unread: [], grant: false, unsure: false, gatewayApiAbsent: false, ...over });

/** What the reader records when the role may not list these kinds, so a row about a refused kind names only the kinds. */
export const refused = (...kinds: readonly WatchedKind[]): ClusterResources['readErrors'] => kinds.map((kind) => ({ kind, reason: 'forbidden' as const }));
