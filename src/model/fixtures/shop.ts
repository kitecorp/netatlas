// The example cluster the model's tests read, and the objects the kind journeys deploy: a gateway in
// `ingress` calls the shop's frontend, which calls cart, which calls the payments api, which calls
// postgres. Every egress side also reaches kube-dns.
import { compareText, refOf } from '../classes';
import { evaluateAuthorizationPolicies } from '../istio';
import { NO_RBAC } from '../types';
import type {
  AuthorizationPolicyObject,
  AuthorizationPolicySpec,
  ClusterResources,
  ContainerPort,
  EndpointSliceInfo,
  GatewayClassInfo,
  GatewayInfo,
  GatewayListener,
  Labels,
  MeshSettings,
  NetworkPolicyObject,
  NetworkPolicySpec,
  PodInfo,
  ServiceEntryObject,
  ServiceEntrySpec,
  ServiceInfo,
} from '../types';
import type { DaemonSetInfo, OwnedObject, RawPod } from '../workloads';
import { ROUTES_NOT_INSTALLED, serviceOf } from './exposure';

export const networkPolicy = (namespace: string, name: string, spec: NetworkPolicySpec): NetworkPolicyObject => ({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name, namespace },
  spec,
});

export const authorizationPolicy = (namespace: string, name: string, spec: AuthorizationPolicySpec): AuthorizationPolicyObject => ({
  apiVersion: 'security.istio.io/v1',
  kind: 'AuthorizationPolicy',
  metadata: { name, namespace },
  spec,
});

const MESHED = new Set(['shop', 'payments']);

export const deployment = (namespace: string, name: string, podNames: readonly string[], ports: readonly ContainerPort[], extraLabels = {}): PodInfo[] =>
  podNames.map((pod) => ({
    name: pod,
    namespace,
    labels: { app: name, ...extraLabels },
    serviceAccount: name,
    workload: { kind: 'Deployment', name },
    phase: 'Running',
    ports,
    mesh: MESHED.has(namespace) ? 'sidecar' : 'none',
    containers: MESHED.has(namespace) ? ['app', 'istio-init', 'istio-proxy'] : ['app'],
    // Istio injects both of its containers as init containers: istio-proxy runs as a native sidecar.
    initContainers: MESHED.has(namespace) ? ['istio-init', 'istio-proxy'] : [],
    ips: [],
    hostNetwork: false,
  }));

const inNamespace = (ns: string) => ({ matchLabels: { 'kubernetes.io/metadata.name': ns } });
export const app = (name: string) => ({ matchLabels: { app: name } });
const tcp = (port: number) => ({ protocol: 'TCP' as const, port });

/** The egress rule every policy carries, so that each workload can still resolve names. */
const kubeDns = {
  to: [{ namespaceSelector: inNamespace('kube-system'), podSelector: { matchLabels: { 'k8s-app': 'kube-dns' } } }],
  ports: [
    { protocol: 'UDP' as const, port: 53 },
    { protocol: 'TCP' as const, port: 53 },
  ],
};

export const SHOP: ClusterResources = {
  namespaces: [
    { name: 'ingress', labels: { 'kubernetes.io/metadata.name': 'ingress' } },
    { name: 'shop', labels: { 'kubernetes.io/metadata.name': 'shop', 'istio-injection': 'enabled' } },
    { name: 'payments', labels: { 'kubernetes.io/metadata.name': 'payments', 'istio-injection': 'enabled' } },
    { name: 'kube-system', labels: { 'kubernetes.io/metadata.name': 'kube-system' } },
  ],
  pods: [
    ...deployment('ingress', 'gateway', ['gateway-7b9c6d5f4-h2k8p', 'gateway-7b9c6d5f4-q7m4x'], [{ name: 'https', port: 443, protocol: 'TCP' }]),
    ...deployment('shop', 'frontend', ['frontend-5c8d7f6b9-j3n6w', 'frontend-5c8d7f6b9-r8t2v'], [{ name: 'http', port: 8080, protocol: 'TCP' }]),
    ...deployment(
      'shop',
      'cart',
      ['cart-6d5f7c9b8-4xkqz', 'cart-6d5f7c9b8-9wjm2', 'cart-6d5f7c9b8-tn7hc'],
      [{ name: 'http', port: 8080, protocol: 'TCP' }],
    ),
    ...deployment('shop', 'recommender', ['recommender-8f6b5d4c7-z5p9k'], []),
    ...deployment('payments', 'api', ['api-6b7d9c8f5-m4w7s', 'api-6b7d9c8f5-x2c9d'], [{ name: 'https', port: 8443, protocol: 'TCP' }]),
    ...deployment('payments', 'postgres', ['postgres-9d8c7b6f5-b6v3n'], [{ name: 'postgres', port: 5432, protocol: 'TCP' }]),
    ...deployment(
      'kube-system',
      'coredns',
      ['coredns-5d78c9869d-k7xwq', 'coredns-5d78c9869d-p4rzt'],
      [
        { name: 'dns', port: 53, protocol: 'UDP' },
        { name: 'dns-tcp', port: 53, protocol: 'TCP' },
      ],
      { 'k8s-app': 'kube-dns' },
    ),
  ],
  networkPolicies: [
    networkPolicy('ingress', 'gateway-allow', {
      podSelector: app('gateway'),
      policyTypes: ['Ingress', 'Egress'],
      ingress: [{ from: [{ ipBlock: { cidr: '0.0.0.0/0' } }], ports: [tcp(443)] }],
      egress: [{ to: [{ namespaceSelector: inNamespace('shop'), podSelector: app('frontend') }], ports: [tcp(8080)] }, kubeDns],
    }),
    networkPolicy('shop', 'frontend-allow', {
      podSelector: app('frontend'),
      policyTypes: ['Ingress', 'Egress'],
      ingress: [{ from: [{ namespaceSelector: inNamespace('ingress'), podSelector: app('gateway') }], ports: [tcp(8080)] }],
      egress: [{ to: [{ podSelector: app('cart') }], ports: [tcp(8080)] }, kubeDns],
    }),
    networkPolicy('shop', 'cart-allow', {
      podSelector: app('cart'),
      policyTypes: ['Ingress', 'Egress'],
      ingress: [{ from: [{ podSelector: app('frontend') }], ports: [tcp(8080)] }],
      egress: [{ to: [{ namespaceSelector: inNamespace('payments'), podSelector: app('api') }], ports: [tcp(8443)] }, kubeDns],
    }),
    networkPolicy('payments', 'api-allow', {
      podSelector: app('api'),
      policyTypes: ['Ingress', 'Egress'],
      ingress: [{ from: [{ namespaceSelector: inNamespace('shop'), podSelector: app('cart') }], ports: [tcp(8443)] }],
      egress: [{ to: [{ podSelector: app('postgres') }], ports: [tcp(5432)] }, kubeDns],
    }),
    networkPolicy('payments', 'postgres-allow', {
      podSelector: app('postgres'),
      policyTypes: ['Ingress'],
      ingress: [{ from: [{ podSelector: app('api') }, { namespaceSelector: inNamespace('shop'), podSelector: app('recommender') }], ports: [tcp(5432)] }],
    }),
  ],
  authorizationPolicies: [
    authorizationPolicy('shop', 'cart-callers', {
      selector: { matchLabels: { app: 'cart' } },
      action: 'ALLOW',
      rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'] } }], to: [{ operation: { methods: ['GET'], paths: ['/cart'] } }] }],
    }),
    authorizationPolicy('payments', 'api-callers', {
      selector: { matchLabels: { app: 'api' } },
      action: 'ALLOW',
      rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/cart'] } }], to: [{ operation: { methods: ['POST'], paths: ['/pay'] } }] }],
    }),
  ],
  readErrors: [],
  enforcer: 'Calico',
  istio: 'sidecars',
  istioSettings: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
  serviceEntries: [],
  sidecars: [],
  meshConfig: { state: 'found', outbound: 'unset' },
  // Kubescape is not installed here: no DaemonSet of its node agent runs.
  nodeAgent: null,
  // No Gateway API here, so no waypoint can exist; Services matter only through one, so none are listed.
  services: [],
  gateways: 'not-installed',
  gatewayClasses: 'not-installed',
  endpointSlices: [],
  ciliumPolicies: 'not-installed',
  ciliumSettings: { state: 'not-installed' },
  // Every cluster serves Ingresses; Istio's own kinds are served here, as its sidecars are, and hold nothing.
  ingresses: [],
  ingressClasses: [],
  routes: ROUTES_NOT_INSTALLED,
  istioGateways: [],
  virtualServices: [],
  // Only Access reads Roles and bindings: the shop holds none, and src/model/fixtures/rbac.ts adds them.
  rbac: NO_RBAC,
};

/**
 * SHOP with Istio's control plane: istiod's two pods in the root namespace, labelled app=istiod and
 * serving xDS on the port named grpc-xds, as the istiod chart deploys them. The shop's egress policies
 * leave istiod out, as the example does.
 */
export const WITH_ISTIOD: ClusterResources = {
  ...SHOP,
  namespaces: [...SHOP.namespaces, { name: 'istio-system', labels: { 'kubernetes.io/metadata.name': 'istio-system' } }],
  pods: [...SHOP.pods, ...deployment('istio-system', 'istiod', ['istiod-79f74bbfc4-fbprk', 'istiod-79f74bbfc4-w6x2n'], [{ name: 'grpc-xds', port: 15012, protocol: 'TCP' }])],
};

/**
 * A DENY policy that refuses one address on one port, the only Istio policy of recommender. Every other
 * request gets in because no ALLOW policy selects recommender ("If there are no ALLOW policies for the
 * workload, allow the request", istio/api security/v1beta1/authorization_policy.proto:31 at 97748e4), not
 * because this policy allows it. netatlas knows no pod's address, so the policy may refuse any caller's request.
 */
export const RECOMMENDER_DENY: AuthorizationPolicyObject = authorizationPolicy('shop', 'recommender-deny', {
  selector: app('recommender'),
  action: 'DENY',
  rules: [{ from: [{ source: { ipBlocks: ['10.244.0.16/32'] } }], to: [{ operation: { ports: ['8078'] } }] }],
});

/**
 * A DENY policy whose one rule names no source, no operation and no condition. "An empty rule is always matched" and
 * Istio denies a request that any DENY policy matches (https://istio.io/latest/docs/reference/config/security/authorization-policy/),
 * so it refuses every request to recommender, whoever makes it.
 */
export const RECOMMENDER_DENY_ALL: AuthorizationPolicyObject = authorizationPolicy('shop', 'recommender-deny-all', { selector: app('recommender'), action: 'DENY', rules: [{}] });

/**
 * A DENY policy in the root namespace with no selector, so it applies to every workload in the mesh: it keeps
 * frontend from the admin paths. netatlas does not see paths, so it may refuse some of frontend's requests to
 * any workload, and none of another caller's.
 */
export const MESH_DENY_ADMIN: AuthorizationPolicyObject = authorizationPolicy('istio-system', 'mesh-deny-admin', {
  action: 'DENY',
  rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'] } }], to: [{ operation: { paths: ['/admin*'] } }] }],
});

// Lets any caller in on every port: its one ingress rule names no peer and no port.
export const RECOMMENDER_ANY_CALLER: NetworkPolicyObject = networkPolicy('shop', 'recommender-any', { podSelector: { matchLabels: { app: 'recommender' } }, policyTypes: ['Ingress'], ingress: [{}] });

/** A pod's ReplicaSet is its name without the last part, as Kubernetes names a Deployment's pods. */
const replicaSetOf = (pod: PodInfo) => pod.name.slice(0, pod.name.lastIndexOf('-'));

/**
 * SHOP as a source's caches hold it: each pod owned by its ReplicaSet, each ReplicaSet by its
 * Deployment, and Calico's DaemonSet. Built from SHOP, so the two cannot drift apart.
 */
export const SHOP_LISTED: { readonly pods: readonly RawPod[]; readonly replicaSets: readonly OwnedObject[]; readonly daemonSets: readonly DaemonSetInfo[] } = {
  pods: SHOP.pods.map((p) => ({
    name: p.name,
    namespace: p.namespace,
    labels: p.labels,
    serviceAccount: p.serviceAccount,
    owner: { kind: 'ReplicaSet', name: replicaSetOf(p) },
    phase: p.phase,
    ports: p.ports,
    mesh: p.mesh,
    containers: p.containers,
    initContainers: p.initContainers,
    ips: p.ips,
    hostNetwork: p.hostNetwork,
  })),
  replicaSets: [...new Map(SHOP.pods.map((p) => [`${p.namespace}/${replicaSetOf(p)}`, { namespace: p.namespace, name: replicaSetOf(p), owner: p.workload }])).values()],
  daemonSets: [{ namespace: 'calico-system', name: 'calico-node', labels: { 'k8s-app': 'calico-node' }, containers: [{ name: 'calico-node', args: [] }], desired: 3, ready: 3 }],
};

const sameRef = (a: NetworkPolicyObject | AuthorizationPolicyObject, b: NetworkPolicyObject | AuthorizationPolicyObject) => {
  const x = refOf(a), y = refOf(b);
  return x.kind === y.kind && x.namespace === y.namespace && x.name === y.name;
};

/** `list` with `p` replacing the item `same` matches it with, or added after the others. */
export const upsert = <T>(list: readonly T[], p: T, same: (a: T, b: T) => boolean): T[] =>
  list.some((q) => same(q, p)) ? list.map((q) => (same(q, p) ? p : q)) : [...list, p];

/** `r` with each policy given replacing the one of the same kind, namespace and name, or added. */
export function withPolicies(r: ClusterResources, ...policies: readonly (NetworkPolicyObject | AuthorizationPolicyObject)[]): ClusterResources {
  let { networkPolicies, authorizationPolicies } = r;
  for (const p of policies) {
    if (refOf(p).kind === 'NetworkPolicy') networkPolicies = upsert(networkPolicies, p as NetworkPolicyObject, sameRef);
    else authorizationPolicies = upsert(authorizationPolicies === 'not-installed' ? [] : authorizationPolicies, p as AuthorizationPolicyObject, sameRef);
  }
  return { ...r, networkPolicies, authorizationPolicies };
}

/** The callers of the pairs into one callee that Istio refuses whole, sorted. */
export const deniedInto = (r: ClusterResources, to: string): string[] =>
  evaluateAuthorizationPolicies(r)
    .denied.filter((d) => d.to === to)
    .map((d) => d.from)
    .toSorted(compareText);

/** The callers of the pairs into one callee whose ways in give different answers, so a recorded call of one is not judged, sorted. */
export const disagreeInto = (r: ClusterResources, to: string): string[] =>
  evaluateAuthorizationPolicies(r)
    .waysDisagree.filter((d) => d.to === to)
    .map((d) => d.from)
    .toSorted(compareText);

// Waypoints. Istio's sentences behind these objects are quoted in the AuthorizationPolicy and waypoint pages of
// Istio 1.32 (https://istio.io/latest/docs/ambient/usage/waypoint/, read on 2 December 2026).

/** A Service as the reader keeps it: the pods its selector names, its labels, and whether it has no cluster IP. */
export const service = (namespace: string, name: string, selector: Labels, labels: Labels = {}, headless = false): ServiceInfo => serviceOf(namespace, name, selector, { labels, headless });

/** The listener `istioctl waypoint generate` writes: HBONE on 15008, with no allowedRoutes, which reads as Same. */
const HBONE_SAME: GatewayListener = { name: 'mesh', port: 15008, protocol: 'HBONE', from: 'Same' };

export interface GatewayOptions {
  readonly className?: string;
  readonly labels?: Labels;
  readonly listeners?: readonly GatewayListener[];
  /** The addresses in its status; a waypoint with none takes no calls. */
  readonly addresses?: readonly string[];
  readonly inboundBinding?: string;
}

/** A Gateway, by default a waypoint for Services as `istioctl waypoint generate` writes one, with an address in its status. */
export const gateway = (
  namespace: string,
  name: string,
  { className = 'istio-waypoint', labels = { 'istio.io/waypoint-for': 'service' }, listeners = [HBONE_SAME], addresses = ['10.96.0.20'], inboundBinding }: GatewayOptions = {},
): GatewayInfo => ({ namespace, name, labels, className, listeners, addresses, ...(inboundBinding === undefined ? {} : { inboundBinding }) });

/** The class istiod makes for waypoints. */
export const ISTIO_WAYPOINT_CLASS: GatewayClassInfo = { name: 'istio-waypoint', controllerName: 'istio.io/mesh-controller', labels: {} };

const sameObject = (a: { readonly namespace: string; readonly name: string }, b: { readonly namespace: string; readonly name: string }) => a.namespace === b.namespace && a.name === b.name;

/** `r` with each Service given replacing the one of the same namespace and name, or added. */
export const withServices = (r: ClusterResources, ...services: readonly ServiceInfo[]): ClusterResources => ({
  ...r,
  services: services.reduce<readonly ServiceInfo[]>((list, s) => upsert(list, s, sameObject), r.services),
});

/** A Service named legacy, with no selector and these labels: the endpoints it sends calls to are those its EndpointSlices list. */
export const legacyOf = (namespace: string, labels: Labels): ServiceInfo => service(namespace, 'legacy', {}, labels);

/**
 * An EndpointSlice as the reader keeps it: of the Service `service` in its own namespace, naming each pod in `pods` by
 * namespace and name, and listing the addresses of the endpoints that name no pod. A pod named here comes with no
 * address of its endpoint, so it is no other pod's way in; a row that needs one goes through the reader's trim.
 */
export const endpointSlice = (
  namespace: string,
  name: string,
  service: string,
  pods: readonly (readonly [namespace: string, name: string])[],
  addresses: readonly string[] = [],
  addressType = 'IPv4',
): EndpointSliceInfo => ({
  namespace,
  name,
  service,
  addressType,
  pods: pods.map(([podNamespace, podName]) => ({ namespace: podNamespace, name: podName, addresses: [], ready: true })),
  addresses,
});

/** `r` with these EndpointSlices after its own. */
export const withEndpointSlices = (r: ClusterResources, ...slices: readonly EndpointSliceInfo[]): ClusterResources => ({ ...r, endpointSlices: [...r.endpointSlices, ...slices] });

/** `r` with the pod `pod` at these addresses. A name no pod has throws, so a row cannot pass on a pod it never changed. */
export function withPodIps(r: ClusterResources, pod: string, ips: readonly string[]): ClusterResources {
  if (!r.pods.some((p) => p.name === pod)) throw new Error(`no pod ${pod}`);
  return { ...r, pods: r.pods.map((p) => (p.name === pod ? { ...p, ips } : p)) };
}

/** `r` with each Gateway given replacing the one of the same namespace and name, or added; a cluster without the Gateway API gains it. */
export const withGateways = (r: ClusterResources, ...gateways: readonly GatewayInfo[]): ClusterResources => ({
  ...r,
  gateways: gateways.reduce<readonly GatewayInfo[]>((list, g) => upsert(list, g, sameObject), typeof r.gateways === 'string' ? [] : r.gateways),
});

/** The rule of the policies below that admits frontend alone. */
export const FRONTEND_ONLY = { from: [{ source: { principals: ['cluster.local/ns/shop/sa/frontend'] } }] };

/** recommender's Service, aimed at by a policy's targetRefs: only a waypoint the Service uses applies it. */
export const RECOMMENDER_AT_SERVICE: AuthorizationPolicyObject = authorizationPolicy('shop', 'recommender-at-service', {
  targetRefs: [{ group: '', kind: 'Service', name: 'recommender' }],
  rules: [FRONTEND_ONLY],
});

/** The same rule as RECOMMENDER_AT_SERVICE, by a selector: ztunnel or a sidecar applies it at recommender's pods. */
export const RECOMMENDER_FRONTEND: AuthorizationPolicyObject = authorizationPolicy('shop', 'recommender-frontend', { selector: app('recommender'), rules: [FRONTEND_ONLY] });

/** A DENY of frontend by a selector: ztunnel applies it at recommender's pods, to the identity a call carries there. */
export const RECOMMENDER_DENY_FRONTEND: AuthorizationPolicyObject = authorizationPolicy('shop', 'recommender-deny-frontend', {
  selector: app('recommender'),
  action: 'DENY',
  rules: [FRONTEND_ONLY],
});

/** Istio's remedy for calls that skip the waypoint: a selector policy that admits the waypoint's identity alone ("Require traffic to traverse the waypoint"). */
export const REQUIRE_WAYPOINT: AuthorizationPolicyObject = authorizationPolicy('shop', 'require-waypoint', {
  selector: app('recommender'),
  rules: [{ from: [{ source: { principals: ['cluster.local/ns/shop/sa/waypoint'] } }] }],
});

/** The waypoint shop/waypoint itself, aimed at by a Gateway target: it applies to every call the waypoint receives. */
export const WAYPOINT_FRONTEND: AuthorizationPolicyObject = authorizationPolicy('shop', 'waypoint-frontend', {
  targetRefs: [{ group: 'gateway.networking.k8s.io', kind: 'Gateway', name: 'waypoint' }],
  rules: [FRONTEND_ONLY],
});

/** At the waypoint shop/waypoint, a DENY of frontend: every call from frontend that passes the waypoint is refused. */
export const WAYPOINT_DENY_FRONTEND: AuthorizationPolicyObject = authorizationPolicy('shop', 'waypoint-deny-frontend', {
  targetRefs: [{ group: 'gateway.networking.k8s.io', kind: 'Gateway', name: 'waypoint' }],
  action: 'DENY',
  rules: [FRONTEND_ONLY],
});

/**
 * The pods of the waypoint `namespace/name` as Istio deploys them: labelled with their Gateway and class, and as
 * managed by the mesh controller, their proxy run as the Gateway's name. Their proxy container is named istio-proxy and
 * they carry no ambient redirection, so the reader gives them mesh `sidecar`, which the shop's and the payments'
 * namespaces give here too.
 */
export const waypointPodsOf = (namespace: string, name: string, podNames: readonly string[]): PodInfo[] =>
  deployment(namespace, name, podNames, [], {
    'gateway.networking.k8s.io/gateway-name': name,
    'gateway.networking.k8s.io/gateway-class-name': 'istio-waypoint',
    'gateway.istio.io/managed': 'istio.io-mesh-controller',
  }).map((p) => ({ ...p, proxyRole: 'waypoint' as const }));

/** The pod of the waypoint shop/waypoint. */
const WAYPOINT_PODS: readonly PodInfo[] = waypointPodsOf('shop', 'waypoint', ['waypoint-6c8f9d7b5-w2x7k']);

/** The shop's and the payments' namespaces in ambient mode: their pods carry no sidecar, so injection's label is gone. */
const ambientNamespaces = (shopLabels: Labels) =>
  SHOP.namespaces.map((n) =>
    n.name === 'shop' || n.name === 'payments' ? { name: n.name, labels: { 'kubernetes.io/metadata.name': n.name, 'istio.io/dataplane-mode': 'ambient', ...(n.name === 'shop' ? shopLabels : {}) } } : n,
  );

/** Every workload of shop and payments has a Service that selects its pods by `app`. */
const SHOP_SERVICES: readonly ServiceInfo[] = [
  service('shop', 'frontend', { app: 'frontend' }),
  service('shop', 'cart', { app: 'cart' }),
  service('shop', 'recommender', { app: 'recommender' }),
  service('payments', 'api', { app: 'api' }),
  service('payments', 'postgres', { app: 'postgres' }),
];

/**
 * SHOP in ambient mode with a waypoint: the shop's and the payments' pods in ambient mode, and namespace shop labelled
 * to use the waypoint shop/waypoint, a waypoint for Services with an address. The waypoint's own Service, which Istio
 * labels as managed by the mesh controller, selects its pods by their Gateway's name.
 */
export const WAYPOINT_SHOP: ClusterResources = {
  ...SHOP,
  istio: 'ambient',
  namespaces: ambientNamespaces({ 'istio.io/use-waypoint': 'waypoint' }),
  pods: [...SHOP.pods.map((p) => (p.mesh === 'sidecar' ? { ...p, mesh: 'ambient' as const } : p)), ...WAYPOINT_PODS],
  services: [...SHOP_SERVICES, service('shop', 'waypoint', { 'gateway.networking.k8s.io/gateway-name': 'waypoint' }, { 'gateway.istio.io/managed': 'istio.io-mesh-controller' })],
  gateways: [gateway('shop', 'waypoint')],
  gatewayClasses: [ISTIO_WAYPOINT_CLASS],
};

/** The same mesh with no waypoint: no namespace names one, and the waypoint's pod, Gateway and Service are gone. */
export const AMBIENT_SHOP: ClusterResources = {
  ...WAYPOINT_SHOP,
  namespaces: ambientNamespaces({}),
  pods: WAYPOINT_SHOP.pods.filter((p) => p.workload.name !== 'waypoint'),
  services: SHOP_SERVICES,
  gateways: [],
};

/**
 * WAYPOINT_SHOP with its waypoint for all traffic: it takes the calls addressed to the pods of shop's workloads as well
 * as those addressed to their Services.
 */
export const WAYPOINT_FOR_ALL: ClusterResources = withGateways(WAYPOINT_SHOP, gateway('shop', 'waypoint', { labels: { 'istio.io/waypoint-for': 'all' } }));

/**
 * WAYPOINT_SHOP with no pod of its waypoint that netatlas sees: its Gateway still has an address, so ztunnel still sends
 * the calls to it, but netatlas does not know the identity the waypoint's pods run as.
 */
export const WAYPOINT_UNSEEN: ClusterResources = { ...WAYPOINT_SHOP, pods: WAYPOINT_SHOP.pods.filter((p) => p.workload.name !== 'waypoint') };

/** WAYPOINT_SHOP with payments/postgres's Service naming the waypoint of shop, whose HBONE listener admits every namespace. */
export const POSTGRES_THROUGH_SHOP: ClusterResources = withServices(
  withGateways(WAYPOINT_SHOP, gateway('shop', 'waypoint', { listeners: [{ name: 'mesh', port: 15008, protocol: 'HBONE', from: 'All' }] })),
  service('payments', 'postgres', { app: 'postgres' }, { 'istio.io/use-waypoint': 'waypoint', 'istio.io/use-waypoint-namespace': 'shop' }),
);

/** The waypoint shop/waypoint, aimed at by a Gateway target, admitting payments/api alone. */
export const WAYPOINT_API: AuthorizationPolicyObject = authorizationPolicy('shop', 'waypoint-api', {
  targetRefs: [{ group: 'gateway.networking.k8s.io', kind: 'Gateway', name: 'waypoint' }],
  rules: [{ from: [{ source: { principals: ['cluster.local/ns/payments/sa/api'] } }] }],
});

/**
 * `r` with shop/recommender run as these pods in place of its one, each named and with labels of its own beside
 * app: recommender, as the pods of two ReplicaSets or the slots of a StatefulSet carry theirs: a Service may then select
 * some of its pods only.
 */
export function recommenderAs(r: ClusterResources, ...pods: readonly (readonly [name: string, labels: Labels])[]): ClusterResources {
  return {
    ...r,
    pods: r.pods.flatMap((p) => (p.workload.name === 'recommender' ? pods.map(([name, labels]) => ({ ...p, name, labels: { ...p.labels, ...labels } })) : [p])),
  };
}

/**
 * `r` with shop/recommender's pod and its Service each labelled istio.io/use-waypoint: none, which opts both out of the
 * waypoint their namespace names: no waypoint takes a call addressed to either.
 */
export const recommenderWithoutWaypoint = (r: ClusterResources): ClusterResources => {
  const none = { 'istio.io/use-waypoint': 'none' };
  return withServices(recommenderAs(r, ['recommender-8f6b5d4c7-z5p9k', none]), service('shop', 'recommender', { app: 'recommender' }, none));
};

/** A ServiceEntry as the reader keeps it: this spec as written, and these labels where it has any. */
export const serviceEntryOf = (namespace: string, name: string, spec: ServiceEntrySpec, labels?: Labels): ServiceEntryObject => ({
  apiVersion: 'networking.istio.io/v1',
  kind: 'ServiceEntry',
  metadata: { name, namespace, ...(labels === undefined ? {} : { labels }) },
  spec,
});

/** A ServiceEntry for one host at static addresses, with `spec` over that. */
export const serviceEntry = (namespace: string, name: string, spec: Partial<ServiceEntrySpec>, labels?: Labels): ServiceEntryObject =>
  serviceEntryOf(namespace, name, { hosts: ['legacy.example'], resolution: 'STATIC', ...spec }, labels);

/** `r` with each ServiceEntry given replacing the one of the same namespace and name, or added; a cluster without the CRD gains it. */
export const withServiceEntries = (r: ClusterResources, ...entries: readonly ServiceEntryObject[]): ClusterResources => ({
  ...r,
  serviceEntries: entries.reduce<readonly ServiceEntryObject[]>(
    (list, se) => upsert(list, se, (a, b) => sameObject(a.metadata, b.metadata)),
    r.serviceEntries === 'not-installed' ? [] : r.serviceEntries,
  ),
});

/** `r` with this mesh config. */
export const withMeshConfig = (r: ClusterResources, meshConfig: MeshSettings): ClusterResources => ({ ...r, meshConfig });

/**
 * The ServiceEntry shop/legacy-vm, whose workloadSelector selects recommender's pods, with `spec` over that and these
 * labels: Istio lists it among the Services of those pods, as a Service that selects them
 * (pilot/pkg/serviceregistry/ambient/workloads.go:694-702 at 1.32.0).
 */
export const legacyVm = (spec: Partial<ServiceEntrySpec> = {}, labels?: Labels): ServiceEntryObject =>
  serviceEntry('shop', 'legacy-vm', { workloadSelector: { labels: { app: 'recommender' } }, ...spec }, labels);

/** recommender's ServiceEntry legacy-vm, aimed at by a policy's targetRefs, admitting frontend alone. */
export const LEGACY_VM_FRONTEND: AuthorizationPolicyObject = authorizationPolicy('shop', 'legacy-vm-frontend', {
  targetRefs: [{ group: 'networking.istio.io', kind: 'ServiceEntry', name: 'legacy-vm' }],
  rules: [FRONTEND_ONLY],
});

/**
 * `r` with legacy-vm labelled to use payments/waypoint-b, a waypoint for Services of another namespace whose HBONE
 * listener admits every namespace, and with this mesh config, whose serviceEntryVisibility decides whether Istio takes
 * a waypoint of another namespace for the entry (pilot/pkg/serviceregistry/ambient/waypoints.go:182-193 at 1.32.0).
 */
export const legacyVmOnPaymentsWaypoint = (r: ClusterResources, meshConfig: MeshSettings): ClusterResources =>
  withMeshConfig(
    withGateways(
      withServiceEntries(r, legacyVm({}, { 'istio.io/use-waypoint': 'waypoint-b', 'istio.io/use-waypoint-namespace': 'payments' })),
      gateway('payments', 'waypoint-b', { listeners: [{ name: 'mesh', port: 15008, protocol: 'HBONE', from: 'All' }] }),
    ),
    meshConfig,
  );
