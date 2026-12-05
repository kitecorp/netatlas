import { expect, it } from 'vitest';
import {
  httpRoute,
  ingressClassOf,
  ingressOf,
  ingressPath,
  ingressRule,
  ingressService,
  istioGatewayOf,
  istioServer,
  parentRef,
  ROUTES_NOT_INSTALLED,
} from './fixtures/exposure';
import { rbacOf, role, roleBinding, sa } from './fixtures/rbac';
import { SHOP, SHOP_LISTED } from './fixtures/shop';
import { buildResources, ciliumSettingsOf } from './snapshot';
import { NO_RBAC, type CiliumSettings, type PodInfo } from './types';
import type { DaemonSetInfo } from './workloads';

/** Kubescape's node agent as its chart labels the DaemonSet, scheduled on 3 nodes and ready on 2. */
const nodeAgent: DaemonSetInfo = {
  namespace: 'kubescape',
  name: 'node-agent',
  labels: { 'app.kubernetes.io/part-of': 'kubescape', 'app.kubernetes.io/component': 'node-agent' },
  containers: [{ name: 'node-agent', args: [] }],
  desired: 3,
  ready: 2,
};

const istiodPod = {
  name: 'istiod-7d4b9c6f5-x2k9m',
  namespace: 'istio-system',
  labels: { app: 'istiod', istio: 'pilot' },
  serviceAccount: 'istiod',
  phase: 'Running',
  ports: [{ name: 'grpc-xds', port: 15010, protocol: 'TCP' }],
  mesh: 'none',
  containers: ['discovery'],
  initContainers: [],
  ips: [],
  hostNetwork: false,
} as const satisfies Omit<PodInfo, 'workload'>;

it("names each pod by its workload and finds the enforcer, Istio and Kubescape's node agent from what the caches hold", () =>
  expect(
    buildResources({
      namespaces: SHOP.namespaces,
      pods: [...SHOP_LISTED.pods, { ...istiodPod, owner: { kind: 'ReplicaSet', name: 'istiod-7d4b9c6f5' } }],
      replicaSets: [...SHOP_LISTED.replicaSets, { namespace: 'istio-system', name: 'istiod-7d4b9c6f5', owner: { kind: 'Deployment', name: 'istiod' } }],
      jobs: [],
      daemonSets: [...SHOP_LISTED.daemonSets, nodeAgent],
      networkPolicies: SHOP.networkPolicies,
      authorizationPolicies: SHOP.authorizationPolicies,
      readErrors: [],
      rbac: NO_RBAC,
      istioSettings: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
      serviceEntries: [],
      sidecars: [],
      meshConfig: { state: 'found', outbound: 'unset' },
      services: SHOP.services,
      gateways: SHOP.gateways,
      gatewayClasses: SHOP.gatewayClasses,
      endpointSlices: [],
      ciliumPolicies: SHOP.ciliumPolicies,
      ciliumSettings: SHOP.ciliumSettings,
      ingresses: SHOP.ingresses,
      ingressClasses: SHOP.ingressClasses,
      routes: SHOP.routes,
      istioGateways: SHOP.istioGateways,
      virtualServices: SHOP.virtualServices,
    }),
  ).toEqual({ ...SHOP, pods: [...SHOP.pods, { ...istiodPod, workload: { kind: 'Deployment', name: 'istiod' } }], nodeAgent: { desired: 3, ready: 2 } }));

// A finished Job's pod keeps no workload running, so it is neither a workload nor a peer.
it('leaves out pods that finished', () => {
  const finished = (phase: string) => ({ ...istiodPod, name: `report-${phase.toLowerCase()}`, labels: { app: 'report' }, phase, owner: { kind: 'Job', name: 'report-29101' } });
  const r = buildResources({
    namespaces: SHOP.namespaces,
    pods: [...SHOP_LISTED.pods, finished('Succeeded'), finished('Failed'), finished('Running')],
    replicaSets: SHOP_LISTED.replicaSets,
    jobs: [],
    daemonSets: SHOP_LISTED.daemonSets,
    networkPolicies: [],
    authorizationPolicies: 'not-installed',
    readErrors: [],
    rbac: NO_RBAC,
    istioSettings: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
    serviceEntries: 'not-installed',
    sidecars: 'not-installed',
    meshConfig: { state: 'not-installed' },
    services: [],
    gateways: 'not-installed',
    gatewayClasses: 'not-installed',
    endpointSlices: [],
    ciliumPolicies: 'not-installed',
    ciliumSettings: { state: 'not-installed' },
    ingresses: [],
    ingressClasses: [],
    routes: ROUTES_NOT_INSTALLED,
    istioGateways: 'not-installed',
    virtualServices: 'not-installed',
  });
  expect(r.pods.filter((p) => p.labels.app === 'report').map((p) => p.name)).toStrictEqual(['report-running']);
});

// The model matches a Service's EndpointSlices with pods by name and by address, so the snapshot carries both as the
// source read them.
it("the snapshot carries the EndpointSlices and each pod's addresses as read", () => {
  const r = buildResources({
    namespaces: SHOP.namespaces,
    pods: [{ ...istiodPod, ips: ['10.244.1.7'], owner: { kind: 'ReplicaSet', name: 'istiod-7d4b9c6f5' } }],
    replicaSets: [{ namespace: 'istio-system', name: 'istiod-7d4b9c6f5', owner: { kind: 'Deployment', name: 'istiod' } }],
    jobs: [],
    daemonSets: [],
    networkPolicies: [],
    authorizationPolicies: 'not-installed',
    readErrors: [],
    rbac: NO_RBAC,
    istioSettings: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
    serviceEntries: 'not-installed',
    sidecars: 'not-installed',
    meshConfig: { state: 'not-installed' },
    services: [],
    gateways: 'not-installed',
    gatewayClasses: 'not-installed',
    endpointSlices: [
      {
        namespace: 'payments',
        name: 'legacy-x7k2p',
        service: 'legacy',
        addressType: 'IPv4',
        pods: [{ namespace: 'istio-system', name: 'istiod-7d4b9c6f5-x2k9m', addresses: ['10.244.1.7'], ready: true }],
        addresses: ['10.244.2.9'],
      },
    ],
    ciliumPolicies: 'not-installed',
    ciliumSettings: { state: 'not-installed' },
    ingresses: [],
    ingressClasses: [],
    routes: ROUTES_NOT_INSTALLED,
    istioGateways: 'not-installed',
    virtualServices: 'not-installed',
  });

  expect({ endpointSlices: r.endpointSlices, ips: r.pods.map((p) => [p.name, p.ips]) }).toStrictEqual({
    endpointSlices: [
      {
        namespace: 'payments',
        name: 'legacy-x7k2p',
        service: 'legacy',
        addressType: 'IPv4',
        pods: [{ namespace: 'istio-system', name: 'istiod-7d4b9c6f5-x2k9m', addresses: ['10.244.1.7'], ready: true }],
        addresses: ['10.244.2.9'],
      },
    ],
    ips: [['istiod-7d4b9c6f5-x2k9m', ['10.244.1.7']]],
  });
});

// A cluster that serves Cilium's policy kinds and holds none lists none, which differs from not serving them; and a
// settings ConfigMap the cluster does not hold is its own state. The snapshot must carry both as the source read them.
it("the snapshot carries Cilium's policies and the state of its settings as read", () => {
  const r = buildResources({
    namespaces: SHOP.namespaces,
    pods: [],
    replicaSets: [],
    jobs: [],
    daemonSets: [],
    networkPolicies: [],
    authorizationPolicies: 'not-installed',
    readErrors: [],
    rbac: NO_RBAC,
    istioSettings: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
    serviceEntries: 'not-installed',
    sidecars: 'not-installed',
    meshConfig: { state: 'not-installed' },
    services: [],
    gateways: 'not-installed',
    gatewayClasses: 'not-installed',
    endpointSlices: [],
    ciliumPolicies: [],
    ciliumSettings: { state: 'missing' },
    ingresses: [],
    ingressClasses: [],
    routes: ROUTES_NOT_INSTALLED,
    istioGateways: 'not-installed',
    virtualServices: 'not-installed',
  });

  expect({ ciliumPolicies: r.ciliumPolicies, ciliumSettings: r.ciliumSettings }).toStrictEqual({ ciliumPolicies: [], ciliumSettings: { state: 'missing' } });
});

// The ways in rest on these kinds as the source read them: a route kind served without v1 differs from one not
// installed, and both from one with no route.
it('the snapshot carries the Ingresses, IngressClasses, routes, Istio Gateways and VirtualServices as read', () => {
  const r = buildResources({
    namespaces: SHOP.namespaces,
    pods: [],
    replicaSets: [],
    jobs: [],
    daemonSets: [],
    networkPolicies: [],
    authorizationPolicies: [],
    readErrors: [],
    rbac: NO_RBAC,
    istioSettings: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
    serviceEntries: [],
    sidecars: [],
    meshConfig: { state: 'found', outbound: 'unset' },
    services: [],
    gateways: [],
    gatewayClasses: [],
    endpointSlices: [],
    ciliumPolicies: 'not-installed',
    ciliumSettings: { state: 'not-installed' },
    ingresses: [ingressOf('shop', 'storefront', [ingressRule('shop.example.com', [ingressPath('/', ingressService('storefront', 80))])], { className: 'nginx' })],
    ingressClasses: [ingressClassOf('nginx', 'k8s.io/ingress-nginx', true)],
    routes: { HTTPRoute: [httpRoute('shop', 'storefront', { parentRefs: [parentRef('edge', 'public')] })], GRPCRoute: [], TLSRoute: 'no-v1', TCPRoute: 'not-installed', UDPRoute: [] },
    istioGateways: [istioGatewayOf('istio-ingress', 'public', [istioServer(80, 'HTTP', ['shop/shop.example.com'])])],
    virtualServices: 'no-v1',
  });

  expect({ ingresses: r.ingresses, ingressClasses: r.ingressClasses, routes: r.routes, istioGateways: r.istioGateways, virtualServices: r.virtualServices }).toStrictEqual({
    ingresses: [
      {
        namespace: 'shop',
        name: 'storefront',
        className: 'nginx',
        rules: [{ host: 'shop.example.com', paths: [{ path: '/', pathType: 'Prefix', backend: { service: 'storefront', port: 80 } }] }],
        tlsHosts: null,
        addresses: [],
      },
    ],
    ingressClasses: [{ name: 'nginx', controller: 'k8s.io/ingress-nginx', isDefault: true }],
    routes: {
      HTTPRoute: [
        {
          kind: 'HTTPRoute',
          namespace: 'shop',
          name: 'storefront',
          createdAt: '2026-12-01T12:00:00Z',
          parentRefs: [{ group: 'gateway.networking.k8s.io', kind: 'Gateway', namespace: 'edge', name: 'public' }],
          hostnames: [],
          rules: [],
          parents: [],
          defaultGateways: false,
        },
      ],
      GRPCRoute: [],
      TLSRoute: 'no-v1',
      TCPRoute: 'not-installed',
      UDPRoute: [],
    },
    istioGateways: [{ namespace: 'istio-ingress', name: 'public', selector: { istio: 'ingressgateway' }, servers: [{ port: 80, protocol: 'HTTP', hosts: ['shop/shop.example.com'], httpsRedirect: false }] }],
    virtualServices: 'no-v1',
  });
});

/** Cilium's agent as its chart deploys it, in `namespace`, its container started with these args. */
const ciliumAgent = (namespace: string, args: readonly string[], envNames?: readonly string[]): DaemonSetInfo => ({
  namespace,
  name: 'cilium',
  labels: { 'k8s-app': 'cilium' },
  containers: [{ name: 'cilium-agent', args, ...(envNames && { envNames }) }],
  desired: 3,
  ready: 3,
});

/** Where Cilium's chart points its agent at the settings ConfigMap, which names no setting itself. */
const CONFIG_DIR = '--config-dir=/tmp/cilium/config-map';

/** Cilium's own value of every setting netatlas reads, which a setting left out of the ConfigMap takes. */
const CILIUM_DEFAULTS: Extract<CiliumSettings, { state: 'found' }> = {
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
  // allow-localhost is auto, which the agent turns into always in Kubernetes (daemon/cmd/daemon.go:93-94 at v1.20.5).
  allowLocalhost: 'always',
};

// What Cilium enforces rests on these settings, so netatlas takes a setting only as Cilium would and never guesses:
// a value Cilium would refuse, two ConfigMaps it cannot tell apart, or an agent whose own flags set what the ConfigMap
// says, each leaves the settings unknown.
it.each<[string, Parameters<typeof ciliumSettingsOf>[0], readonly DaemonSetInfo[], CiliumSettings]>([
  [
    'one ConfigMap that sets only the enforcement mode takes the defaults for the rest',
    [{ namespace: 'kube-system', data: { 'enable-policy': 'always' } }],
    [ciliumAgent('kube-system', [CONFIG_DIR])],
    { ...CILIUM_DEFAULTS, mode: 'always' },
  ],
  [
    'audit mode, NetworkPolicies ignored, address rules that match nodes and its own label filter',
    [{ namespace: 'kube-system', data: { 'policy-audit-mode': 'true', 'enable-k8s-networkpolicy': 'false', 'policy-cidr-match-mode': 'nodes', labels: 'k8s:app' } }],
    [ciliumAgent('kube-system', [CONFIG_DIR])],
    { ...CILIUM_DEFAULTS, audit: true, k8sNetworkPolicy: false, cidrMatchNodes: true, customLabels: true },
  ],
  [
    'a label filter from a file',
    [{ namespace: 'kube-system', data: { 'label-prefix-file': '/etc/cilium/labels.json' } }],
    [ciliumAgent('kube-system', [CONFIG_DIR])],
    { ...CILIUM_DEFAULTS, customLabels: true },
  ],
  ['an enforcement mode Cilium does not take', [{ namespace: 'kube-system', data: { 'enable-policy': 'sometimes' } }], [ciliumAgent('kube-system', [CONFIG_DIR])], { state: 'unparsable' }],
  [
    "two ConfigMaps, one of them in the namespace of Cilium's agent",
    [
      { namespace: 'kube-system', data: { 'enable-policy': 'always' } },
      { namespace: 'cilium-test', data: { 'enable-policy': 'never' } },
    ],
    [ciliumAgent('kube-system', [CONFIG_DIR])],
    { ...CILIUM_DEFAULTS, mode: 'always' },
  ],
  [
    "two ConfigMaps, neither in the namespace of Cilium's agent, so neither is its settings",
    [
      { namespace: 'kube-system', data: { 'enable-policy': 'always' } },
      { namespace: 'cilium-test', data: { 'enable-policy': 'never' } },
    ],
    [ciliumAgent('cilium-system', [CONFIG_DIR])],
    { state: 'missing' },
  ],
  [
    'two ConfigMaps and no DaemonSet of Cilium found, so nothing tells which one its agent reads',
    [
      { namespace: 'kube-system', data: { 'enable-policy': 'always' } },
      { namespace: 'cilium-test', data: { 'enable-policy': 'never' } },
    ],
    [],
    { state: 'unparsable' },
  ],
  ['no ConfigMap', [], [ciliumAgent('kube-system', [CONFIG_DIR])], { state: 'missing' }],
  ['a role that may not read the ConfigMap', 'forbidden', [ciliumAgent('kube-system', [CONFIG_DIR])], { state: 'forbidden' }],
  ['a cluster that does not serve cilium.io', 'not-installed', [], { state: 'not-installed' }],
  [
    "the agent's own flag sets the enforcement mode",
    [{ namespace: 'kube-system', data: { 'enable-policy': 'always' } }],
    [ciliumAgent('kube-system', [CONFIG_DIR, '--enable-policy=never'])],
    { state: 'overridden' },
  ],
  [
    "the agent's own flag turns audit mode on",
    [{ namespace: 'kube-system', data: {} }],
    [ciliumAgent('kube-system', [CONFIG_DIR, '--policy-audit-mode'])],
    { state: 'overridden' },
  ],
  ["the agent's flags name only where the ConfigMap is", [{ namespace: 'kube-system', data: {} }], [ciliumAgent('kube-system', [CONFIG_DIR])], CILIUM_DEFAULTS],
  // Cilium's agent reads the ConfigMap of its own namespace, so one elsewhere is not its settings.
  ["one ConfigMap, outside the namespace of Cilium's agent", [{ namespace: 'cilium-test', data: { 'enable-policy': 'always' } }], [ciliumAgent('kube-system', [CONFIG_DIR])], { state: 'missing' }],
  // Where no agent is found, nothing tells which namespace Cilium runs in, and the one ConfigMap is still its settings.
  ['one ConfigMap, and no DaemonSet of Cilium found', [{ namespace: 'kube-system', data: { 'enable-policy': 'always' } }], [], { ...CILIUM_DEFAULTS, mode: 'always' }],
  // The agent takes a setting from a variable of its environment named CILIUM_ and the setting's name in capitals with
  // underscores, and such a variable wins over the ConfigMap (pkg/option/config.go:1115-1126 and 3521-3540 at v1.20.5).
  [
    "the agent's environment sets the enforcement mode",
    [{ namespace: 'kube-system', data: { 'enable-policy': 'always' } }],
    [ciliumAgent('kube-system', [CONFIG_DIR], ['CILIUM_ENABLE_POLICY'])],
    { state: 'overridden' },
  ],
  [
    "the agent's environment names only a setting netatlas does not read",
    [{ namespace: 'kube-system', data: { 'enable-policy': 'always' } }],
    [ciliumAgent('kube-system', [CONFIG_DIR], ['CILIUM_K8S_NAMESPACE'])],
    { ...CILIUM_DEFAULTS, mode: 'always' },
  ],
  // Whether the agent reads the cluster's name from its environment was not found in Cilium's source; a variable named
  // for it may change the name, so the ConfigMap's name is not taken as sure.
  [
    "the agent's environment names the cluster's name",
    [{ namespace: 'kube-system', data: { 'cluster-name': 'prod' } }],
    [ciliumAgent('kube-system', [CONFIG_DIR], ['CILIUM_CLUSTER_NAME'])],
    { state: 'overridden' },
  ],
  [
    "the agent's own flag leaves the node's calls into its pods to policy",
    [{ namespace: 'kube-system', data: {} }],
    [ciliumAgent('kube-system', [CONFIG_DIR, '--allow-localhost=policy'])],
    { state: 'overridden' },
  ],
  // Cilium reads the enforcement mode in lower case (pkg/option/config.go:2457 at v1.20.5).
  [
    'an enforcement mode written in capitals',
    [{ namespace: 'kube-system', data: { 'enable-policy': 'Always' } }],
    [ciliumAgent('kube-system', [CONFIG_DIR])],
    { ...CILIUM_DEFAULTS, mode: 'always' },
  ],
])("Cilium's settings: %s", (_case, read, daemonSets, expected) => expect(ciliumSettingsOf(read, daemonSets)).toStrictEqual(expected));

// netatlas takes these settings only in the spellings it knows Cilium to mean, and reads any other as settings it
// cannot tell: a boolean is 'true' or 'false', and address rules match nodes with 'nodes' and pods alone when left empty.
it.each<[Record<string, string>, CiliumSettings]>([
  [{ 'policy-audit-mode': 'True' }, { state: 'unparsable' }],
  [{ 'enable-l7-proxy': '1' }, { state: 'unparsable' }],
  [{ 'policy-cidr-match-mode': 'pods' }, { state: 'unparsable' }],
  [{ 'policy-cidr-match-mode': '' }, { ...CILIUM_DEFAULTS, cidrMatchNodes: false }],
  // allow-localhost is read in lower case, and an agent given any value but auto, always or policy does not start
  // (daemon/cmd/daemon_main.go:994-1000 at v1.20.5); auto is always in Kubernetes (daemon/cmd/daemon.go:93-94).
  [{ 'allow-localhost': 'policy' }, { ...CILIUM_DEFAULTS, allowLocalhost: 'policy' }],
  [{ 'allow-localhost': 'Policy' }, { ...CILIUM_DEFAULTS, allowLocalhost: 'policy' }],
  [{ 'allow-localhost': 'always' }, { ...CILIUM_DEFAULTS, allowLocalhost: 'always' }],
  [{ 'allow-localhost': 'auto' }, { ...CILIUM_DEFAULTS, allowLocalhost: 'always' }],
  [{ 'allow-localhost': 'sometimes' }, { state: 'unparsable' }],
])("Cilium's settings from the ConfigMap data %j", (data, expected) =>
  expect(ciliumSettingsOf([{ namespace: 'kube-system', data }], [ciliumAgent('kube-system', [CONFIG_DIR])])).toStrictEqual(expected));

// Roles and bindings are read by the source and passed to every page as read: the snapshot keeps the four lists whole.
it('the snapshot carries the Roles, ClusterRoles and their bindings as read', () => {
  const deployer = role('shop', 'deployer', [[['apps'], ['deployments'], ['create', 'patch']]]);
  const r = buildResources({
    namespaces: SHOP.namespaces,
    pods: SHOP_LISTED.pods,
    replicaSets: SHOP_LISTED.replicaSets,
    jobs: [],
    daemonSets: SHOP_LISTED.daemonSets,
    networkPolicies: [],
    authorizationPolicies: 'not-installed',
    readErrors: [],
    rbac: rbacOf(deployer, roleBinding('shop', 'deployer', deployer, [sa('shop', 'deployer')])),
    istioSettings: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
    serviceEntries: 'not-installed',
    sidecars: 'not-installed',
    meshConfig: { state: 'not-installed' },
    services: [],
    gateways: 'not-installed',
    gatewayClasses: 'not-installed',
    endpointSlices: [],
    ciliumPolicies: 'not-installed',
    ciliumSettings: { state: 'not-installed' },
    ingresses: [],
    ingressClasses: [],
    routes: ROUTES_NOT_INSTALLED,
    istioGateways: 'not-installed',
    virtualServices: 'not-installed',
  });

  expect(r.rbac).toStrictEqual({
    roles: [
      {
        kind: 'Role',
        namespace: 'shop',
        name: 'deployer',
        rules: [{ apiGroups: ['apps'], resources: ['deployments'], verbs: ['create', 'patch'], resourceNames: [], nonResourceURLs: [] }],
        platform: false,
        cut: false,
      },
    ],
    clusterRoles: [],
    roleBindings: [
      {
        kind: 'RoleBinding',
        namespace: 'shop',
        name: 'deployer',
        roleRef: { kind: 'Role', name: 'deployer' },
        subjects: [{ kind: 'ServiceAccount', name: 'deployer', namespace: 'shop' }],
        cut: false,
      },
    ],
    clusterRoleBindings: [],
  });
});
