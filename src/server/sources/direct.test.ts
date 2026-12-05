import { createServer, type ServerResponse } from 'node:http';
import { KubeConfig } from '@kubernetes/client-node';
import { afterEach, expect, it } from 'vitest';
import {
  backendRef,
  httpRoute,
  ingressClassOf,
  ingressOf,
  ingressPath,
  ingressRule,
  ingressService,
  istioGatewayOf,
  istioServer,
  parentRef,
  parentStatus,
  pathMatch,
  routeRule,
} from '@/model/fixtures/exposure';
import { clusterRole, clusterRoleBinding, group as subjectGroup, rbacOf, role, roleBinding, sa, user } from '@/model/fixtures/rbac';
import { SHOP, SHOP_LISTED } from '@/model/fixtures/shop';
import type { CiliumSettings, ClusterResources, MeshSettings } from '@/model/types';
import type { RawPod } from '@/model/workloads';
import type { ClusterConfig } from '../registry';
import { directSource } from './direct';
import type { SourceUpdate } from './source';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

const owned = (kind: string, name: string) => [{ apiVersion: 'apps/v1', kind, name, uid: `${name}-uid`, controller: true }];

/** A pod as the API returns it, built back from the form the source keeps. */
const podJson = (p: RawPod) => ({
  metadata: { name: p.name, namespace: p.namespace, labels: p.labels, resourceVersion: '1', ownerReferences: p.owner && owned(p.owner.kind, p.owner.name) },
  spec: {
    serviceAccountName: p.serviceAccount,
    hostNetwork: p.hostNetwork,
    initContainers: p.initContainers.map((name) => ({ name, ...(name === 'istio-proxy' && { restartPolicy: 'Always' }) })),
    containers: [{ name: 'app', ports: p.ports.map((c) => ({ name: c.name, containerPort: c.port, protocol: c.protocol })) }],
  },
  status: { phase: p.phase },
});

const RBAC_PATH = '/apis/rbac.authorization.k8s.io/v1/';
const ROLE_BINDINGS_PATH = `${RBAC_PATH}rolebindings`;
const CLUSTER_ROLE_BINDINGS_PATH = `${RBAC_PATH}clusterrolebindings`;

/** What a write through kubectl apply leaves on every object, none of which a rule reads. */
const APPLIED = {
  annotations: { 'kubectl.kubernetes.io/last-applied-configuration': '{}' },
  managedFields: [{ manager: 'kubectl', operation: 'Apply', apiVersion: 'rbac.authorization.k8s.io/v1', fieldsType: 'FieldsV1', fieldsV1: { 'f:rules': {} } }],
};

/**
 * One object of each of the four kinds that say who may do what, as the API server lists them: the Role shop/deployer and
 * the RoleBinding of it, as the rows of what netatlas keeps of them write them, and the ClusterRole monitoring that a
 * ClusterRoleBinding gives Prometheus's account.
 */
const RBAC_LISTS: Record<string, unknown[]> = {
  [`${RBAC_PATH}roles`]: [
    {
      metadata: { name: 'deployer', namespace: 'shop', resourceVersion: '1', labels: { app: 'x' }, ...APPLIED },
      rules: [
        { apiGroups: ['apps'], resources: ['deployments'], verbs: ['create', 'patch'] },
        { apiGroups: [''], resources: ['secrets'], verbs: ['get'], resourceNames: ['db-password'] },
      ],
    },
  ],
  [`${RBAC_PATH}clusterroles`]: [{ metadata: { name: 'monitoring', resourceVersion: '1', ...APPLIED }, rules: [{ apiGroups: [''], resources: ['pods'], verbs: ['get', 'list', 'watch'] }] }],
  [ROLE_BINDINGS_PATH]: [
    {
      metadata: { name: 'deployer', namespace: 'shop', resourceVersion: '1', ...APPLIED },
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'deployer' },
      subjects: [
        { kind: 'ServiceAccount', name: 'deployer' },
        { kind: 'User', apiGroup: 'rbac.authorization.k8s.io', name: 'alice', namespace: 'x' },
        { kind: 'Group', apiGroup: 'rbac.authorization.k8s.io', name: 'auditors' },
      ],
    },
  ],
  [CLUSTER_ROLE_BINDINGS_PATH]: [
    {
      metadata: { name: 'monitoring', resourceVersion: '1', ...APPLIED },
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'monitoring' },
      subjects: [{ kind: 'ServiceAccount', name: 'prometheus', namespace: 'monitoring' }],
    },
  ],
};

/** What netatlas keeps of RBAC_LISTS' four objects: only what the rules read. */
const DEPLOYER_ROLE = role('shop', 'deployer', [
  [['apps'], ['deployments'], ['create', 'patch']],
  [[''], ['secrets'], ['get'], ['db-password']],
]);
const MONITORING_ROLE = clusterRole('monitoring', [[[''], ['pods'], ['get', 'list', 'watch']]]);
const DEPLOYER_BINDING = roleBinding('shop', 'deployer', DEPLOYER_ROLE, [sa('', 'deployer'), user('alice', 'x'), subjectGroup('auditors')]);
const MONITORING_BINDING = clusterRoleBinding('monitoring', MONITORING_ROLE, [sa('monitoring', 'prometheus')]);

const SERVICES_PATH = '/api/v1/services';
const ENDPOINT_SLICES_PATH = '/apis/discovery.k8s.io/v1/endpointslices';

/** The list each path answers with: SHOP, and Calico's DaemonSet. */
const LISTS: Record<string, unknown[]> = {
  '/api/v1/namespaces': SHOP.namespaces.map((n) => ({ metadata: { name: n.name, labels: n.labels, resourceVersion: '1' } })),
  '/api/v1/pods': SHOP_LISTED.pods.map(podJson),
  '/apis/apps/v1/replicasets': SHOP_LISTED.replicaSets.map((r) => ({
    metadata: { name: r.name, namespace: r.namespace, resourceVersion: '1', ownerReferences: r.owner && owned(r.owner.kind, r.owner.name) },
  })),
  '/apis/apps/v1/daemonsets': SHOP_LISTED.daemonSets.map((d) => ({
    metadata: { name: d.name, namespace: d.namespace, labels: d.labels, resourceVersion: '1' },
    spec: { template: { spec: { containers: d.containers } } },
    status: { desiredNumberScheduled: d.desired, numberReady: d.ready },
  })),
  '/apis/batch/v1/jobs': [],
  '/apis/networking.k8s.io/v1/networkpolicies': SHOP.networkPolicies.map(({ apiVersion: _a, kind: _k, ...p }) => p),
  // SHOP lists no Service, so the fake lists one of its own: a refusal's empty list then differs from what it lists.
  [SERVICES_PATH]: [
    {
      metadata: { name: 'cart', namespace: 'shop', labels: { app: 'cart' }, resourceVersion: '1' },
      spec: { selector: { app: 'cart' }, clusterIP: '10.96.0.12', ports: [{ name: 'http', port: 8080, protocol: 'TCP' }] },
    },
  ],
  // The slice of that Service, as its controller writes it, naming one of cart's pods: likewise a list of its own.
  [ENDPOINT_SLICES_PATH]: [
    {
      metadata: { name: 'cart-4kq8d', namespace: 'shop', labels: { 'kubernetes.io/service-name': 'cart' }, resourceVersion: '1' },
      addressType: 'IPv4',
      endpoints: [{ addresses: ['10.244.1.17'], conditions: { ready: true }, targetRef: { kind: 'Pod', namespace: 'shop', name: 'cart-6d5f7c9b8-4xkqz', uid: 'cart-uid' } }],
      ports: [{ name: 'http', port: 8080, protocol: 'TCP' }],
    },
  ],
  // Every cluster serves networking.k8s.io, so the fake lists an Ingress and the class that takes it, of its own.
  '/apis/networking.k8s.io/v1/ingresses': [
    {
      metadata: { name: 'storefront', namespace: 'shop', resourceVersion: '1', annotations: { 'kubernetes.io/ingress.class': 'nginx' } },
      spec: { rules: [{ host: 'shop.example.com', http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'storefront', port: { number: 80 } } } }] } }] },
      status: { loadBalancer: { ingress: [{ ip: '198.51.100.7' }] } },
    },
  ],
  '/apis/networking.k8s.io/v1/ingressclasses': [
    { metadata: { name: 'nginx', resourceVersion: '1', annotations: { 'ingressclass.kubernetes.io/is-default-class': 'true' } }, spec: { controller: 'k8s.io/ingress-nginx' } },
  ],
  ...RBAC_LISTS,
};

const json = (res: ServerResponse, status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

const NP_PATH = '/apis/networking.k8s.io/v1/networkpolicies';
const AUTHORIZATION_POLICIES_PATH = '/apis/security.istio.io/v1/authorizationpolicies';
const SIDECARS_PATH = '/apis/networking.istio.io/v1/sidecars';
const VIRTUAL_SERVICES_PATH = '/apis/networking.istio.io/v1/virtualservices';
const MESH_CONFIG_PATH = '/api/v1/namespaces/istio-system/configmaps';
/** The one ConfigMap the reader role names, which RBAC lets a list or watch read with this selector alone. */
const MESH_CONFIG_SELECTOR = 'metadata.name=istio';

/**
 * What the networking.istio.io group adds: a ServiceEntry with a field client-node's typed serializer would drop, Istio's
 * Gateway istio-ingress/public, which shares its resource name with the Gateway API's Gateways, no VirtualService, and
 * the mesh config.
 */
const NETWORKING_LISTS: Record<string, unknown[]> = {
  '/apis/networking.istio.io/v1/gateways': [
    {
      metadata: { name: 'public', namespace: 'istio-ingress', resourceVersion: '1' },
      spec: { selector: { istio: 'ingressgateway' }, servers: [{ port: { number: 80, name: 'http', protocol: 'HTTP' }, hosts: ['shop/shop.example.com'] }] },
    },
  ],
  [VIRTUAL_SERVICES_PATH]: [],
  '/apis/networking.istio.io/v1/serviceentries': [
    {
      metadata: { name: 'partner-api', namespace: 'shop', resourceVersion: '1' },
      spec: { hosts: ['api.partner.example'], ports: [{ number: 443, name: 'tls', protocol: 'TLS' }], location: 'MESH_EXTERNAL', resolution: 'DNS', subjectAltNames: ['spiffe://x'] },
    },
  ],
  [MESH_CONFIG_PATH]: [{ metadata: { name: 'istio', namespace: 'istio-system', resourceVersion: '1' }, data: { mesh: 'outboundTrafficPolicy:\n  mode: REGISTRY_ONLY\n' } }],
};

/** What the gateway.networking.k8s.io group adds: the waypoint shop/waypoint, addressed, and its class. */
const GATEWAY_LISTS: Record<string, unknown[]> = {
  '/apis/gateway.networking.k8s.io/v1/gateways': [
    {
      metadata: { name: 'waypoint', namespace: 'shop', labels: { 'istio.io/waypoint-for': 'service' }, resourceVersion: '1' },
      spec: { gatewayClassName: 'istio-waypoint', listeners: [{ name: 'mesh', port: 15008, protocol: 'HBONE', allowedRoutes: { namespaces: { from: 'Same' } } }] },
      status: { addresses: [{ type: 'IPAddress', value: '10.96.15.23' }] },
    },
  ],
  '/apis/gateway.networking.k8s.io/v1/gatewayclasses': [{ metadata: { name: 'istio-waypoint', resourceVersion: '1' }, spec: { controllerName: 'istio.io/mesh-controller' } }],
};

/**
 * What a Gateway API release before 1.5 adds beside them: HTTPRoutes at v1, here the route shop/storefront to the Gateway
 * public, and TLSRoutes only at v1alpha2, where the fake lists none.
 */
const ROUTE_LISTS: Record<string, unknown[]> = {
  '/apis/gateway.networking.k8s.io/v1/httproutes': [
    {
      metadata: { name: 'storefront', namespace: 'shop', resourceVersion: '1', creationTimestamp: '2026-12-01T09:30:00Z' },
      spec: { parentRefs: [{ name: 'public' }], hostnames: ['shop.example.com'], rules: [{ matches: [{ path: { type: 'PathPrefix', value: '/' } }], backendRefs: [{ name: 'storefront', port: 80 }] }] },
      status: {
        parents: [
          {
            parentRef: { group: 'gateway.networking.k8s.io', kind: 'Gateway', namespace: 'shop', name: 'public' },
            controllerName: 'istio.io/gateway-controller',
            conditions: [{ type: 'Accepted', status: 'True', reason: 'Accepted', message: 'Route was valid' }],
          },
        ],
      },
    },
  ],
  '/apis/gateway.networking.k8s.io/v1alpha2/tlsroutes': [],
};

const CILIUM_PATH = '/apis/cilium.io/v2/';
/** Cilium's settings ConfigMap is in whichever namespace Cilium was installed in, so it is read across all of them. */
const CILIUM_CONFIG_PATH = '/api/v1/configmaps';
/** The other ConfigMap the reader role names, which RBAC lets a list or watch read with this selector alone. */
const CILIUM_CONFIG_SELECTOR = 'metadata.name=cilium-config';

/**
 * What the cilium.io group adds at v2: a CiliumNetworkPolicy, and a CiliumClusterwideNetworkPolicy, which the API gives
 * no namespace.
 */
const CILIUM_LISTS: Record<string, unknown[]> = {
  [`${CILIUM_PATH}ciliumnetworkpolicies`]: [
    {
      apiVersion: 'cilium.io/v2',
      kind: 'CiliumNetworkPolicy',
      metadata: { name: 'cart-in', namespace: 'shop', resourceVersion: '1' },
      spec: { endpointSelector: { matchLabels: { app: 'cart' } }, ingress: [{ fromEndpoints: [{ matchLabels: { app: 'frontend' } }] }] },
    },
  ],
  [`${CILIUM_PATH}ciliumclusterwidenetworkpolicies`]: [
    {
      apiVersion: 'cilium.io/v2',
      kind: 'CiliumClusterwideNetworkPolicy',
      metadata: { name: 'refuse-legacy-to-cart', resourceVersion: '1' },
      spec: {
        endpointSelector: { matchLabels: { app: 'cart', 'k8s:io.kubernetes.pod.namespace': 'shop' } },
        ingressDeny: [{ fromEndpoints: [{ matchLabels: { app: 'legacy', 'k8s:io.kubernetes.pod.namespace': 'payments' } }] }],
      },
    },
  ],
};

/** An API group as `/apis` lists it, served at these versions (v1 when none is given), the first one preferred. */
const group = (name: string, ...served: string[]) => {
  const [preferred = 'v1', ...others] = served;
  return {
    name,
    versions: [preferred, ...others].map((version) => ({ groupVersion: `${name}/${version}`, version })),
    preferredVersion: { groupVersion: `${name}/${preferred}`, version: preferred },
  };
};

/** A group's list of kinds at one version, as the API server answers `/apis/<group>/<version>`, each kind with its status. */
const kindList = (groupVersion: string, kinds: readonly string[]) => ({
  kind: 'APIResourceList',
  apiVersion: 'v1',
  groupVersion,
  resources: kinds.flatMap((name) => [
    { name, singularName: '', namespaced: true, kind: '', verbs: ['get', 'list', 'watch'] },
    { name: `${name}/status`, singularName: '', namespaced: true, kind: '', verbs: ['get'] },
  ]),
});

const CILIUM_KINDS = ['ciliumnetworkpolicies', 'ciliumclusterwidenetworkpolicies'] as const;

const forbidden = (res: ServerResponse, path: string) =>
  json(res, 403, { kind: 'Status', apiVersion: 'v1', status: 'Failure', reason: 'Forbidden', code: 403, message: `${path} is forbidden` });

/**
 * An API server that lists SHOP, holds every watch open without events, lists Istio among its API
 * groups, and refuses to list AuthorizationPolicies and ConfigMaps as RBAC would; it lets a request
 * read the ConfigMap `istio` only by its name. `networking` adds the networking.istio.io group, whose
 * Sidecars it refuses. `configMaps` replaces what a read of `istio` by name lists, with or without
 * `networking` (the source reads the mesh config only while that group is served), or refuses every
 * configmaps request with 'forbidden'. `gatewayApi` adds the gateway.networking.k8s.io group at that one
 * version, listing a waypoint and its class at v1 only, and `services: 'forbidden'` refuses every Services request, as
 * `endpointSlices: 'forbidden'` does every EndpointSlices request. `revokeNetworkPolicies` acts as a role edited
 * mid-session: the NetworkPolicies watch ends, and every request for them is refused from then on. `cilium` adds the
 * cilium.io group at v2, listing a CiliumNetworkPolicy and a CiliumClusterwideNetworkPolicy, or at v2alpha1 alone with
 * nothing at v2; `cilium: 'forbidden'` serves the group at v2 and refuses every request for its two policy kinds.
 * `ciliumMissing` leaves one policy kind out of cilium.io/v2, so that its list and watch are not found (404), as in a
 * cluster where that kind's CRD is not installed while the group serves other kinds at v2.
 * `ciliumConfig` is what a read of `cilium-config` by name lists across all namespaces (none unless given), or
 * 'forbidden' refuses it. `daemonSets` replaces the DaemonSets it lists, or 'forbidden' refuses every DaemonSets request.
 * `gatewayRoutes`, beside `gatewayApi: 'v1'`, serves the group at v1alpha2 too, as a Gateway API release before 1.5
 * does: HTTPRoutes at v1, listing one, and TLSRoutes at v1alpha2 alone. `virtualServices: 'forbidden'` refuses every
 * VirtualServices request. `istioDiscovery` answers the list of kinds of networking.istio.io/v1 with that status.
 * For each group it serves, the fake answers `/apis/<group>/<version>` with the kinds it lists or refuses there, and the
 * Cilium kind `ciliumMissing` names, which is gone by the time the source lists it. It lists one Role, ClusterRole,
 * RoleBinding and ClusterRoleBinding, and `clusterRoleBindings: 'forbidden'` refuses every ClusterRoleBindings request.
 * It keeps the path and query of every request in `requests`, and `send` writes a watch event to each watch open on a
 * path, answering how many it wrote to.
 */
async function fakeApiServer({
  networking = false,
  configMaps,
  gatewayApi,
  gatewayRoutes,
  services,
  endpointSlices,
  virtualServices,
  istioDiscovery,
  cilium,
  ciliumMissing,
  ciliumConfig,
  daemonSets,
  clusterRoleBindings,
}: {
  networking?: boolean;
  configMaps?: 'forbidden' | unknown[];
  gatewayApi?: 'v1' | 'v1beta1';
  gatewayRoutes?: true;
  services?: 'forbidden';
  endpointSlices?: 'forbidden';
  virtualServices?: 'forbidden';
  istioDiscovery?: number;
  cilium?: 'v2' | 'v2alpha1' | 'forbidden';
  ciliumMissing?: 'ciliumnetworkpolicies' | 'ciliumclusterwidenetworkpolicies';
  ciliumConfig?: 'forbidden' | unknown[];
  daemonSets?: 'forbidden' | unknown[];
  clusterRoleBindings?: 'forbidden';
} = {}): Promise<{
  url: string;
  revokeNetworkPolicies: () => void;
  requests: readonly string[];
  send: (path: string, event: { type: string; object: unknown }) => number;
}> {
  const watches: { path: string; res: ServerResponse }[] = [];
  const requests: string[] = [];
  const lists: Record<string, unknown[]> = {
    ...LISTS,
    ...(networking && NETWORKING_LISTS),
    ...(gatewayApi === 'v1' && GATEWAY_LISTS),
    ...(gatewayApi === 'v1' && gatewayRoutes && ROUTE_LISTS),
    ...(cilium === 'v2' && Object.fromEntries(Object.entries(CILIUM_LISTS).filter(([path]) => path !== `${CILIUM_PATH}${ciliumMissing}`))),
    ...(Array.isArray(configMaps) && { [MESH_CONFIG_PATH]: configMaps }),
    [CILIUM_CONFIG_PATH]: Array.isArray(ciliumConfig) ? ciliumConfig : [],
    ...(Array.isArray(daemonSets) && { '/apis/apps/v1/daemonsets': daemonSets }),
  };
  /** The kinds a role refuses: the cluster serves them, so its lists of kinds name them. */
  const refused = [
    AUTHORIZATION_POLICIES_PATH,
    ...(networking ? [SIDECARS_PATH] : []),
    ...(virtualServices === 'forbidden' ? [VIRTUAL_SERVICES_PATH] : []),
    ...(cilium === 'forbidden' ? CILIUM_KINDS.map((k) => `${CILIUM_PATH}${k}`) : []),
    ...(clusterRoleBindings === 'forbidden' ? [CLUSTER_ROLE_BINDINGS_PATH] : []),
  ];
  const groups = [
    group('security.istio.io'),
    ...(networking ? [group('networking.istio.io')] : []),
    ...(gatewayApi ? [group('gateway.networking.k8s.io', gatewayApi, ...(gatewayRoutes ? ['v1alpha2'] : []))] : []),
    ...(cilium ? [group('cilium.io', cilium === 'v2alpha1' ? 'v2alpha1' : 'v2')] : []),
  ];
  const servesAt = (groupVersion: string) => groups.some((g) => g.versions.some((v) => v.groupVersion === groupVersion));
  /** The kinds the group lists at that version: every kind under its path that the fake lists, refuses, or took away meanwhile. */
  const kindsAt = (groupVersion: string) => {
    const prefix = `/apis/${groupVersion}/`;
    return [...Object.keys(lists), ...refused, ...(ciliumMissing ? [`${CILIUM_PATH}${ciliumMissing}`] : [])].filter((path) => path.startsWith(prefix)).map((path) => path.slice(prefix.length));
  };
  let revoked = false;
  const server = createServer((req, res) => {
    requests.push(req.url ?? '');
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/apis') return json(res, 200, { kind: 'APIGroupList', apiVersion: 'v1', groups });
    const groupVersion = /^\/apis\/([^/]+\/[^/]+)$/.exec(url.pathname)?.[1];
    if (groupVersion && servesAt(groupVersion)) {
      if (istioDiscovery !== undefined && groupVersion === 'networking.istio.io/v1') return json(res, istioDiscovery, { kind: 'Status', apiVersion: 'v1', status: 'Failure', code: istioDiscovery });
      return json(res, 200, kindList(groupVersion, kindsAt(groupVersion)));
    }
    const selector = url.searchParams.get('fieldSelector');
    const byName = (url.pathname === MESH_CONFIG_PATH && selector === MESH_CONFIG_SELECTOR) || (url.pathname === CILIUM_CONFIG_PATH && selector === CILIUM_CONFIG_SELECTOR);
    if (
      refused.includes(url.pathname) ||
      (services === 'forbidden' && url.pathname === SERVICES_PATH) ||
      (endpointSlices === 'forbidden' && url.pathname === ENDPOINT_SLICES_PATH) ||
      (ciliumConfig === 'forbidden' && url.pathname === CILIUM_CONFIG_PATH) ||
      (daemonSets === 'forbidden' && url.pathname === '/apis/apps/v1/daemonsets') ||
      (url.pathname.endsWith('/configmaps') && (!byName || configMaps === 'forbidden')) ||
      (revoked && url.pathname === NP_PATH)
    )
      return forbidden(res, url.pathname);
    const items = lists[url.pathname];
    if (!items) return json(res, 404, { kind: 'Status', apiVersion: 'v1', status: 'Failure', reason: 'NotFound', code: 404 });
    if (url.searchParams.get('watch') === 'true') {
      res.writeHead(200, { 'content-type': 'application/json' }).flushHeaders();
      watches.push({ path: url.pathname, res });
      return;
    }
    json(res, 200, { kind: 'List', apiVersion: 'v1', metadata: { resourceVersion: '1' }, items });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    for (const w of watches) w.res.destroy();
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    revokeNetworkPolicies: () => {
      revoked = true;
      for (const w of watches.filter((x) => x.path === NP_PATH)) w.res.end();
    },
    requests,
    send: (path, event) => {
      const open = watches.filter((w) => w.path === path && !w.res.writableEnded);
      for (const w of open) w.res.write(`${JSON.stringify(event)}\n`);
      return open.length;
    },
  };
}

const cluster: ClusterConfig = {
  name: 'shop',
  server: 'unused',
  login: { type: 'token', tokenFile: 'unused' },
  istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
};

/** The resources an update carries: the direct source sends no other kind of update. */
function resourcesOf(u: SourceUpdate): ClusterResources {
  if (u.kind !== 'resources') throw new Error(`the direct source sent a ${u.kind} update`);
  return u.resources;
}

async function kubeConfigAt(url: string): Promise<KubeConfig> {
  const kc = new KubeConfig();
  // client-node speaks plain HTTP only with TLS verification off; the fake server has no TLS to verify.
  kc.loadFromClusterAndUser({ name: 'shop', server: url, skipTLSVerify: true }, { name: 'shop' });
  return kc;
}

it('reports a kind it may not read and still loads the others', async () => {
  const kc = await kubeConfigAt((await fakeApiServer()).url);
  const source = directSource(kc, cluster);
  cleanups.unshift(() => source.stop());

  const first = await new Promise<ClusterResources>((resolve, reject) => {
    source.start({ update: (u) => resolve(resourcesOf(u)), lost: reject }).catch(reject);
  });

  expect({
    readErrors: first.readErrors,
    networkPolicies: first.networkPolicies.length,
    pods: first.pods.length,
    deployments: new Set(first.pods.filter((p) => p.workload.kind === 'Deployment').map((p) => p.workload.name)).size,
    enforcer: first.enforcer,
    // The fake lists no networking.istio.io group, so netatlas reads none of Istio's outbound settings.
    serviceEntries: first.serviceEntries,
    sidecars: first.sidecars,
    meshConfig: first.meshConfig,
  }).toStrictEqual({
    readErrors: [{ kind: 'authorizationpolicies', reason: 'forbidden' }],
    networkPolicies: 5,
    pods: 13,
    deployments: 7,
    enforcer: 'Calico',
    serviceEntries: 'not-installed',
    sidecars: 'not-installed',
    meshConfig: { state: 'not-installed' },
  });
});

// A role edited mid-session stops the kind's informer; what it had cached is no longer the cluster's.
it('drops what it held of a kind that becomes forbidden', async () => {
  const api = await fakeApiServer();
  const source = directSource(await kubeConfigAt(api.url), cluster);
  cleanups.unshift(() => source.stop());
  const snapshots: ClusterResources[] = [];
  const revoked = new Promise<ClusterResources>((resolve, reject) => {
    source
      .start({
        update: (u) => {
          const resources = resourcesOf(u);
          snapshots.push(resources);
          if (snapshots.length === 1) api.revokeNetworkPolicies();
          if (resources.readErrors.some((e) => e.kind === 'networkpolicies')) resolve(resources);
        },
        lost: reject,
      })
      .catch(reject);
  });
  const after = await revoked;
  expect({ readErrors: after.readErrors.map((e) => e.kind), networkPolicies: after.networkPolicies.length, before: snapshots[0]?.networkPolicies.length }).toStrictEqual({
    readErrors: ['networkpolicies', 'authorizationpolicies'],
    networkPolicies: 0,
    before: 5,
  });
}, 10_000);

it('reads ServiceEntries as plain JSON, and the mesh config by name only', async () => {
  const kc = await kubeConfigAt((await fakeApiServer({ networking: true })).url);
  const source = directSource(kc, cluster);
  cleanups.unshift(() => source.stop());

  const first = await new Promise<ClusterResources>((resolve, reject) => {
    source.start({ update: (u) => resolve(resourcesOf(u)), lost: reject }).catch(reject);
  });

  const entries = first.serviceEntries;
  expect({
    hosts: Array.isArray(entries) ? entries.map((e) => e.spec.hosts) : entries,
    subjectAltNames: Array.isArray(entries) ? entries.map((e) => e.spec.subjectAltNames) : entries,
    sidecars: first.sidecars,
    readErrors: first.readErrors.map((e) => e.kind),
    meshConfig: first.meshConfig,
  }).toStrictEqual({
    hosts: [['api.partner.example']],
    subjectAltNames: [['spiffe://x']],
    sidecars: [],
    readErrors: ['sidecars', 'authorizationpolicies'],
    meshConfig: { state: 'found', outbound: 'REGISTRY_ONLY' },
  });
});

// The mesh config is no kind of its own, so a refusal to read it shows in meshConfig and never in readErrors.
it.each<[string, 'forbidden' | unknown[], MeshSettings]>([
  ['every configmaps request refused', 'forbidden', { state: 'forbidden' }],
  ['no ConfigMap istio', [], { state: 'missing' }],
  ["the ConfigMap istio with no data, which is Istio's defaults", [{ metadata: { name: 'istio', namespace: 'istio-system', resourceVersion: '1' } }], { state: 'found', outbound: 'unset' }],
])('reads the mesh config %#: %s', async (_name, configMaps, meshConfig) => {
  const kc = await kubeConfigAt((await fakeApiServer({ networking: true, configMaps })).url);
  const source = directSource(kc, cluster);
  cleanups.unshift(() => source.stop());

  const first = await new Promise<ClusterResources>((resolve, reject) => {
    source.start({ update: (u) => resolve(resourcesOf(u)), lost: reject }).catch(reject);
  });

  expect({ meshConfig: first.meshConfig, readErrors: first.readErrors.map((e) => e.kind) }).toStrictEqual({ meshConfig, readErrors: ['sidecars', 'authorizationpolicies'] });
});

/** The first snapshot a direct source sends, reading a fake API server started with `api`. */
async function firstResources(api: Parameters<typeof fakeApiServer>[0]): Promise<ClusterResources> {
  const source = directSource(await kubeConfigAt((await fakeApiServer(api)).url), cluster);
  cleanups.unshift(() => source.stop());
  return new Promise<ClusterResources>((resolve, reject) => {
    source.start({ update: (u) => resolve(resourcesOf(u)), lost: reject }).catch(reject);
  });
}

/** Each object read, as `namespace/name` or, for a kind with no namespace, `name`; a kind the cluster does not serve stays as the source says it. */
const namesOf = (read: readonly { namespace?: string; name: string }[] | 'not-installed' | 'no-v1') => (Array.isArray(read) ? read.map((o) => (o.namespace ? `${o.namespace}/${o.name}` : o.name)) : read);

// A refused kind reads as an empty list beside its read error, as every kind does; the fake lists one Service when it
// does not refuse them, so the empty list is the refusal's.
it.each<[string, 'forbidden' | undefined, { services: readonly string[]; readErrors: ClusterResources['readErrors'] }]>([
  ['lists them', undefined, { services: ['shop/cart'], readErrors: [{ kind: 'authorizationpolicies', reason: 'forbidden' }] }],
  [
    'refuses them',
    'forbidden',
    {
      services: [],
      readErrors: [
        { kind: 'services', reason: 'forbidden' },
        { kind: 'authorizationpolicies', reason: 'forbidden' },
      ],
    },
  ],
])('reads Services from an API server that %s', async (_name, services, expected) => {
  const first = await firstResources({ services });

  expect({ services: namesOf(first.services), readErrors: first.readErrors }).toStrictEqual(expected);
});

type GatewayApiRead = readonly string[] | 'not-installed' | 'no-v1';

// The Gateway API is served only where its CRDs are installed, which many clusters leave out: a cluster without it is
// a normal case, read as not installed, with no read error. netatlas reads version v1 alone, so a cluster that serves
// the group without it is read as such, which is not the same as having no Gateway API.
it.each<[string, 'v1' | 'v1beta1' | undefined, { gateways: GatewayApiRead; gatewayClasses: GatewayApiRead; readErrors: string[] }]>([
  ['serves no gateway.networking.k8s.io', undefined, { gateways: 'not-installed', gatewayClasses: 'not-installed', readErrors: ['authorizationpolicies'] }],
  ['serves gateway.networking.k8s.io/v1', 'v1', { gateways: ['shop/waypoint'], gatewayClasses: ['istio-waypoint'], readErrors: ['authorizationpolicies'] }],
  ['serves gateway.networking.k8s.io at v1beta1 only', 'v1beta1', { gateways: 'no-v1', gatewayClasses: 'no-v1', readErrors: ['authorizationpolicies'] }],
])('reads Gateways and GatewayClasses from a cluster that %s', async (_name, gatewayApi, expected) => {
  const first = await firstResources({ gatewayApi });

  expect({ gateways: namesOf(first.gateways), gatewayClasses: namesOf(first.gatewayClasses), readErrors: first.readErrors.map((e) => e.kind) }).toStrictEqual(expected);
});

// EndpointSlices are always served, so a refusal of them is a read error like any other kind's, with an empty list. A
// slice keeps only what the model matches pods with: the fake lists one when it does not refuse them.
it.each<[string, 'forbidden' | undefined, Pick<ClusterResources, 'endpointSlices' | 'readErrors'>]>([
  [
    'lists them',
    undefined,
    {
      endpointSlices: [
        { namespace: 'shop', name: 'cart-4kq8d', service: 'cart', addressType: 'IPv4', pods: [{ namespace: 'shop', name: 'cart-6d5f7c9b8-4xkqz', addresses: ['10.244.1.17'], ready: true }], addresses: [] },
      ],
      readErrors: [{ kind: 'authorizationpolicies', reason: 'forbidden' }],
    },
  ],
  [
    'refuses them',
    'forbidden',
    {
      endpointSlices: [],
      readErrors: [
        { kind: 'endpointslices', reason: 'forbidden' },
        { kind: 'authorizationpolicies', reason: 'forbidden' },
      ],
    },
  ],
])('reads EndpointSlices from an API server that %s', async (_name, endpointSlices, expected) => {
  const first = await firstResources({ endpointSlices });

  expect({ endpointSlices: first.endpointSlices, readErrors: first.readErrors }).toStrictEqual(expected);
});

/** Each Cilium policy read, as `[kind, namespace, name]`; a cluster that does not serve the kinds stays as the source says it. */
const ciliumRefsOf = (read: ClusterResources['ciliumPolicies']) => (Array.isArray(read) ? read.map((p) => [p.kind, p.metadata.namespace, p.metadata.name]) : read);

// Cilium's group is served only where Cilium is installed, so a cluster without it is a normal case with no read error.
// netatlas reads its policies at v2 alone, and a cluster that serves the group without v2 has none it can read. Every
// row's fake refuses AuthorizationPolicies, as all fakes of this file do.
it.each<[string, 'v2' | 'v2alpha1' | undefined, { ciliumPolicies: ReturnType<typeof ciliumRefsOf>; readErrors: string[] }]>([
  ['serves no cilium.io', undefined, { ciliumPolicies: 'not-installed', readErrors: ['authorizationpolicies'] }],
  ['serves cilium.io at v2alpha1 only', 'v2alpha1', { ciliumPolicies: 'not-installed', readErrors: ['authorizationpolicies'] }],
  [
    'serves cilium.io/v2',
    'v2',
    {
      ciliumPolicies: [
        ['CiliumClusterwideNetworkPolicy', '', 'refuse-legacy-to-cart'],
        ['CiliumNetworkPolicy', 'shop', 'cart-in'],
      ],
      readErrors: ['authorizationpolicies'],
    },
  ],
])("reads Cilium's policies from a cluster that %s", async (_name, cilium, expected) => {
  const first = await firstResources({ cilium });

  expect({ ciliumPolicies: ciliumRefsOf(first.ciliumPolicies), readErrors: first.readErrors.map((e) => e.kind) }).toStrictEqual(expected);
});

// cilium.io/v2 is served by Cilium's other kinds too (CiliumEndpoint, CiliumIdentity), so a cluster may serve the group
// without the CRD of one policy kind: a managed dataplane installs the cluster-wide kind only once that feature is turned
// on. The missing kind is not installed, which is no read error, and the cluster is read with the other kind.
it.each<['ciliumnetworkpolicies' | 'ciliumclusterwidenetworkpolicies', { ciliumPolicies: ReturnType<typeof ciliumRefsOf>; readErrors: string[] }]>([
  ['ciliumclusterwidenetworkpolicies', { ciliumPolicies: [['CiliumNetworkPolicy', 'shop', 'cart-in']], readErrors: ['authorizationpolicies'] }],
  ['ciliumnetworkpolicies', { ciliumPolicies: [['CiliumClusterwideNetworkPolicy', '', 'refuse-legacy-to-cart']], readErrors: ['authorizationpolicies'] }],
])('reads a cluster that serves cilium.io/v2 and answers not found for the list of %s, with the other kind', async (ciliumMissing, expected) => {
  const first = await firstResources({ cilium: 'v2', ciliumMissing });

  expect({ ciliumPolicies: ciliumRefsOf(first.ciliumPolicies), readErrors: first.readErrors.map((e) => e.kind) }).toStrictEqual(expected);
});

// A role from before netatlas read Cilium's kinds refuses them in a cluster that serves them. Each is a read error, in
// the order the source reads its kinds, and the policies read as an empty list beside them, never as not installed, so
// that no page reads the refusal as having none.
it("reports both of Cilium's policy kinds when the role refuses them", async () => {
  const first = await firstResources({ cilium: 'forbidden' });

  expect({ ciliumPolicies: first.ciliumPolicies, readErrors: first.readErrors.map((e) => e.kind) }).toStrictEqual({
    ciliumPolicies: [],
    readErrors: ['ciliumclusterwidenetworkpolicies', 'ciliumnetworkpolicies', 'authorizationpolicies'],
  });
});

/** Cilium's agent as its chart deploys it in kube-system, which names no setting in its own flags. */
const CILIUM_AGENT = {
  metadata: { name: 'cilium', namespace: 'kube-system', labels: { 'k8s-app': 'cilium' }, resourceVersion: '1' },
  spec: { template: { spec: { containers: [{ name: 'cilium-agent', args: ['--config-dir=/tmp/cilium/config-map'] }] } } },
  status: { desiredNumberScheduled: 3, numberReady: 3 },
};

/** Cilium's settings ConfigMap where its chart writes it, setting the enforcement mode to always. */
const CILIUM_CONFIG = { metadata: { name: 'cilium-config', namespace: 'kube-system', resourceVersion: '1' }, data: { 'enable-policy': 'always', 'kube-proxy-replacement': 'true' } };

// Cilium's settings are no kind of their own, so a refusal to read them shows in the settings and never in readErrors.
// netatlas reads them while the cluster serves cilium.io and not otherwise: a cluster that does not serve it has no
// Cilium settings, whatever ConfigMap it holds.
it.each<[string, Parameters<typeof fakeApiServer>[0], { ciliumSettings: CiliumSettings; readErrors: string[] }]>([
  [
    'netatlas reads them from the ConfigMap cilium-config',
    { cilium: 'v2', ciliumConfig: [CILIUM_CONFIG], daemonSets: [CILIUM_AGENT] },
    {
      ciliumSettings: {
        state: 'found',
        mode: 'always',
        audit: false,
        k8sNetworkPolicy: true,
        nonDefaultDeny: true,
        l7Proxy: true,
        nodeSelectorLabels: false,
        hostFirewall: false,
        cidrMatchNodes: false,
        customLabels: false,
        clusterName: 'default',
        // The ConfigMap sets no allow-localhost, so it is auto, which the agent turns into always in Kubernetes.
        allowLocalhost: 'always',
      },
      readErrors: ['authorizationpolicies'],
    },
  ],
  ['netatlas finds no ConfigMap cilium-config', { cilium: 'v2', ciliumConfig: [], daemonSets: [CILIUM_AGENT] }, { ciliumSettings: { state: 'missing' }, readErrors: ['authorizationpolicies'] }],
  ['netatlas may not read the ConfigMap cilium-config', { cilium: 'v2', ciliumConfig: 'forbidden', daemonSets: [CILIUM_AGENT] }, { ciliumSettings: { state: 'forbidden' }, readErrors: ['authorizationpolicies'] }],
  ['the cluster serves no cilium.io', { ciliumConfig: [CILIUM_CONFIG], daemonSets: [CILIUM_AGENT] }, { ciliumSettings: { state: 'not-installed' }, readErrors: ['authorizationpolicies'] }],
  [
    'the cluster serves cilium.io at v2alpha1 only',
    { cilium: 'v2alpha1', ciliumConfig: [CILIUM_CONFIG], daemonSets: [CILIUM_AGENT] },
    { ciliumSettings: { state: 'not-installed' }, readErrors: ['authorizationpolicies'] },
  ],
  // Whether the agent's own flags override the ConfigMap is read from its DaemonSet, so without it the settings are
  // not known even where the ConfigMap is there.
  [
    'netatlas may not read DaemonSets',
    { cilium: 'v2', ciliumConfig: [CILIUM_CONFIG], daemonSets: 'forbidden' },
    { ciliumSettings: { state: 'forbidden' }, readErrors: ['daemonsets', 'authorizationpolicies'] },
  ],
  // A role from before netatlas read Cilium refuses its two policy kinds and its settings alike.
  [
    "netatlas may read neither Cilium's policies nor its settings",
    { cilium: 'forbidden', ciliumConfig: 'forbidden', daemonSets: [CILIUM_AGENT] },
    { ciliumSettings: { state: 'forbidden' }, readErrors: ['ciliumclusterwidenetworkpolicies', 'ciliumnetworkpolicies', 'authorizationpolicies'] },
  ],
])("Cilium's settings in a cluster where %s", async (_name, api, expected) => {
  const first = await firstResources(api);

  expect({ ciliumSettings: first.ciliumSettings, readErrors: first.readErrors.map((e) => e.kind) }).toStrictEqual(expected);
});

// A Gateway API release before 1.5 serves the group at v1 and TLSRoutes only at v1alpha2. netatlas reads v1 alone, so it
// cannot read those TLSRoutes, which is not the same as their kind not being installed; a kind the cluster serves at no
// version is not installed.
it('reads each route kind only where the cluster serves it at v1, and says why it reads one not', async () => {
  const first = await firstResources({ gatewayApi: 'v1', gatewayRoutes: true });

  expect(first.routes).toStrictEqual({
    HTTPRoute: [
      httpRoute('shop', 'storefront', {
        createdAt: '2026-12-01T09:30:00Z',
        parentRefs: [parentRef('shop', 'public')],
        hostnames: ['shop.example.com'],
        rules: [routeRule([backendRef('shop', 'storefront', 80)], [pathMatch('PathPrefix', '/')])],
        parents: [parentStatus(parentRef('shop', 'public'))],
      }),
    ],
    GRPCRoute: 'not-installed',
    TLSRoute: 'no-v1',
    TCPRoute: 'not-installed',
    UDPRoute: 'not-installed',
  });
});

// Istio's Gateways and the Gateway API's share the resource name gateways, each in its own group: each is read as its own
// kind.
it("reads Istio's Gateways and the Gateway API's Gateways each as its own kind", async () => {
  const first = await firstResources({ networking: true, gatewayApi: 'v1' });

  expect({ istioGateways: first.istioGateways, gateways: namesOf(first.gateways) }).toStrictEqual({
    istioGateways: [istioGatewayOf('istio-ingress', 'public', [istioServer(80, 'HTTP', ['shop/shop.example.com'])])],
    gateways: ['shop/waypoint'],
  });
});

// A role from before netatlas read VirtualServices refuses them in a cluster that serves them: a read error, in the order
// the source reads its kinds, and an empty list beside it, never not installed.
it('reports VirtualServices when the role refuses them, and reads them as none beside the read error', async () => {
  const first = await firstResources({ networking: true, virtualServices: 'forbidden' });

  expect({ virtualServices: first.virtualServices, readErrors: first.readErrors }).toStrictEqual({
    virtualServices: [],
    readErrors: [
      { kind: 'sidecars', reason: 'forbidden' },
      { kind: 'virtualservices', reason: 'forbidden' },
      { kind: 'authorizationpolicies', reason: 'forbidden' },
    ],
  });
});

// Without the list of kinds of a served group, netatlas cannot tell which of them it can read, so it does not start, as
// when the list of groups fails.
it('does not start when the list of kinds of a served group fails', async () =>
  expect(firstResources({ networking: true, istioDiscovery: 500 })).rejects.toThrow(new Error('cannot read the list of kinds of networking.istio.io/v1: 500')));

it('reads Ingresses and IngressClasses, which every cluster serves', async () => {
  const first = await firstResources({});

  expect({ ingresses: first.ingresses, ingressClasses: first.ingressClasses }).toStrictEqual({
    ingresses: [
      ingressOf('shop', 'storefront', [ingressRule('shop.example.com', [ingressPath('/', ingressService('storefront', 80))])], { className: 'nginx', addresses: ['198.51.100.7'] }),
    ],
    ingressClasses: [ingressClassOf('nginx', 'k8s.io/ingress-nginx', true)],
  });
});

/**
 * A direct source reading a fake API server started with `api`: the fake, and `snapshot(holds)`, which resolves with the
 * first snapshot sent, from the start on, that `holds` is true of.
 */
async function reading(api: Parameters<typeof fakeApiServer>[0]) {
  const fake = await fakeApiServer(api);
  const source = directSource(await kubeConfigAt(fake.url), cluster);
  cleanups.unshift(() => source.stop());
  const sent: ClusterResources[] = [];
  const waiting: { holds: (r: ClusterResources) => boolean; resolve: (r: ClusterResources) => void }[] = [];
  const failed = new Promise<never>((_resolve, reject) => {
    source
      .start({
        update: (u) => {
          const resources = resourcesOf(u);
          sent.push(resources);
          for (const w of waiting.filter((x) => x.holds(resources))) w.resolve(resources);
        },
        lost: reject,
      })
      .catch(reject);
  });
  const snapshot = (holds: (r: ClusterResources) => boolean = () => true) =>
    Promise.race([failed, new Promise<ClusterResources>((resolve) => (sent.some(holds) ? resolve(sent.find(holds) as ClusterResources) : waiting.push({ holds, resolve })))]);
  return { fake, snapshot };
}

// Roles, ClusterRoles and their bindings are read as every other kind is, and kept with only what the rules read: their
// managedFields, annotations and labels never reach the cache.
it('reads Roles, ClusterRoles, RoleBindings and ClusterRoleBindings, keeping only what the rules read', async () => {
  const first = await firstResources({});

  expect({ rbac: first.rbac, readErrors: first.readErrors }).toStrictEqual({
    rbac: rbacOf(DEPLOYER_ROLE, MONITORING_ROLE, DEPLOYER_BINDING, MONITORING_BINDING),
    readErrors: [{ kind: 'authorizationpolicies', reason: 'forbidden' }],
  });
});

// The first snapshot comes once every kind's list is in and its watch is open, so by then the source has asked for the
// RoleBindings twice: their list, then their watch from the list's resourceVersion.
it('lists RoleBindings, then watches them from the version the list gave', async () => {
  const { fake, snapshot } = await reading({});
  await snapshot();

  expect(fake.requests.filter((r) => r.split('?')[0] === ROLE_BINDINGS_PATH)).toStrictEqual([ROLE_BINDINGS_PATH, `${ROLE_BINDINGS_PATH}?watch=true&resourceVersion=1`]);
});

// A role from before netatlas read who may do what refuses one of the four kinds: a read error beside an empty list, the
// other three read as usual. The read error is what keeps a page from showing the other three as the whole picture.
it('reports ClusterRoleBindings when the role refuses them, reads them as none beside the read error, and still reads the other three kinds', async () => {
  const first = await firstResources({ clusterRoleBindings: 'forbidden' });

  expect({ rbac: first.rbac, readErrors: first.readErrors }).toStrictEqual({
    rbac: rbacOf(DEPLOYER_ROLE, MONITORING_ROLE, DEPLOYER_BINDING),
    readErrors: [
      { kind: 'clusterrolebindings', reason: 'forbidden' },
      { kind: 'authorizationpolicies', reason: 'forbidden' },
    ],
  });
});

// A RoleBinding made after the list comes as a watch event, trimmed as the listed ones are, and the next snapshot holds it.
it('a RoleBinding added after the list is in the next snapshot, trimmed', async () => {
  const { fake, snapshot } = await reading({});
  await snapshot();
  const added = {
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind: 'RoleBinding',
    metadata: { name: 'cart-reader', namespace: 'shop', resourceVersion: '2', ...APPLIED },
    roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'deployer' },
    subjects: [{ kind: 'ServiceAccount', name: 'cart', namespace: 'shop' }],
  };

  const written = fake.send(ROLE_BINDINGS_PATH, { type: 'ADDED', object: added });
  // With no watch open, no snapshot would ever hold it: the row then shows that nothing was written.
  const next = written === 1 ? await snapshot((r) => r.rbac.roleBindings.some((b) => b.name === 'cart-reader')) : undefined;

  expect({ written, roleBindings: next?.rbac.roleBindings }).toStrictEqual({
    written: 1,
    roleBindings: [DEPLOYER_BINDING, roleBinding('shop', 'cart-reader', DEPLOYER_ROLE, [sa('shop', 'cart')])],
  });
});
