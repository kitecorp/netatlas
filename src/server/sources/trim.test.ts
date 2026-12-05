import type {
  KubernetesObject,
  V1ClusterRole,
  V1ClusterRoleBinding,
  V1DaemonSet,
  V1Endpoint,
  V1EndpointSlice,
  V1Ingress,
  V1IngressClass,
  V1Pod,
  V1PodStatus,
  V1PolicyRule,
  V1Role,
  V1RoleBinding,
  V1Service,
} from '@kubernetes/client-node';
import { describe, expect, it } from 'vitest';
import { compareText } from '@/model/classes';
import {
  AMBIENT_SHOP,
  deniedInto,
  disagreeInto,
  endpointSlice,
  gateway,
  legacyOf,
  RECOMMENDER_DENY_FRONTEND,
  RECOMMENDER_FRONTEND,
  recommenderWithoutWaypoint,
  service,
  serviceEntry,
  WAYPOINT_DENY_FRONTEND,
  WAYPOINT_FOR_ALL,
  withEndpointSlices,
  withGateways,
  withPodIps,
  withPolicies,
  withServiceEntries,
  withServices,
} from '@/model/fixtures/shop';
import type { ClusterResources, MeshSettings, PodInfo } from '@/model/types';
import { ambientWaysIn, workloadWays } from '@/model/waypoints';
import {
  digestOf,
  trimCiliumConfig,
  trimDaemonSet,
  trimEndpointSlice,
  trimGateway,
  trimGatewayClass,
  trimIngress,
  trimIngressClass,
  trimIstioGateway,
  trimMeshConfig,
  trimPod,
  trimBinding,
  trimPolicy,
  trimRole,
  trimRoute,
  trimService,
  trimVirtualService,
} from './trim';

/** A cart pod as the API returns it, with the fields netatlas must not keep: env from a Secret, volumes, status detail. */
const cartPod = (): V1Pod => ({
  apiVersion: 'v1',
  kind: 'Pod',
  metadata: {
    name: 'cart-6d5f7c9b8-4xkqz',
    namespace: 'shop',
    uid: '0b7e5a52-9c1d-4f7e-8a3b-2d6c1e9f4a70',
    resourceVersion: '48213',
    labels: { app: 'cart', 'pod-template-hash': '6d5f7c9b8' },
    annotations: { 'sidecar.istio.io/status': '{"initContainers":["istio-init","istio-proxy"]}' },
    ownerReferences: [{ apiVersion: 'apps/v1', kind: 'ReplicaSet', name: 'cart-6d5f7c9b8', uid: '5d1c', controller: true, blockOwnerDeletion: true }],
    managedFields: [{ manager: 'kube-controller-manager', operation: 'Update', apiVersion: 'v1' }],
  },
  spec: {
    serviceAccountName: 'cart',
    nodeName: 'worker-2',
    initContainers: [
      { name: 'istio-init', image: 'docker.io/istio/proxyv2:1.32.0', args: ['istio-iptables'] },
      {
        name: 'istio-proxy',
        image: 'docker.io/istio/proxyv2:1.32.0',
        restartPolicy: 'Always',
        ports: [{ name: 'http-envoy-prom', containerPort: 15090, protocol: 'TCP' }],
      },
    ],
    containers: [
      {
        name: 'cart',
        image: 'ghcr.io/example/cart:2.4.1',
        ports: [{ name: 'http', containerPort: 8080, protocol: 'TCP' }],
        env: [
          { name: 'LOG_LEVEL', value: 'info' },
          { name: 'DB_PASSWORD', valueFrom: { secretKeyRef: { name: 'cart-db', key: 'password' } } },
        ],
        volumeMounts: [{ name: 'config', mountPath: '/etc/cart' }],
      },
    ],
    volumes: [
      { name: 'config', configMap: { name: 'cart-config' } },
      { name: 'tls', secret: { secretName: 'cart-tls' } },
    ],
  },
  status: { phase: 'Running', podIP: '10.244.1.17', hostIP: '172.18.0.3' },
});

it('keeps only what the model reads from a pod', () =>
  expect(trimPod(cartPod())).toStrictEqual({
    name: 'cart-6d5f7c9b8-4xkqz',
    namespace: 'shop',
    labels: { app: 'cart', 'pod-template-hash': '6d5f7c9b8' },
    serviceAccount: 'cart',
    owner: { kind: 'ReplicaSet', name: 'cart-6d5f7c9b8' },
    phase: 'Running',
    ports: [{ name: 'http', port: 8080, protocol: 'TCP' }],
    mesh: 'sidecar',
    containers: ['cart', 'istio-init', 'istio-proxy'],
    initContainers: ['istio-init', 'istio-proxy'],
    ips: ['10.244.1.17'],
    hostNetwork: false,
  }));

/** The cart pod with this status in place of its own. */
const withStatus = (status: V1PodStatus): V1Pod => ({ ...cartPod(), status });

// An EndpointSlice may list a pod's address without naming the pod, and a call to that address reaches the pod all
// the same, so each pod keeps the addresses it was given: every one of a dual-stack pod's, else the one podIP, and none
// before it has one. Each is kept in one form, the one the slice's addresses are kept in, so that one address written
// two ways is still the same address: Istio compares the parsed address, not its text
// (pilot/pkg/serviceregistry/ambient/workloads.go:1121-1131 at 1.32.0).
it.each<[string, V1PodStatus, string[]]>([
  ['an address of each family in podIPs', { phase: 'Running', podIP: '10.244.1.7', podIPs: [{ ip: '10.244.1.7' }, { ip: 'fd00::7' }] }, ['10.244.1.7', 'fd00::7']],
  ['only a podIP', { phase: 'Running', podIP: '10.244.1.8' }, ['10.244.1.8']],
  ['neither, as a pod not yet scheduled', { phase: 'Pending' }, []],
  [
    'an IPv6 address in upper case with its zeros written out, in its short lower-case form',
    { phase: 'Running', podIP: '10.244.1.7', podIPs: [{ ip: '10.244.1.7' }, { ip: 'FD00:10:244:0:0:0:0:7' }] },
    ['10.244.1.7', 'fd00:10:244::7'],
  ],
  ['an IPv4 address written as IPv4-mapped IPv6, as the IPv4 address', { phase: 'Running', podIP: '::ffff:10.244.1.8' }, ['10.244.1.8']],
])('a pod keeps its addresses: %s', (_case, status, expected) => expect(trimPod(withStatus(status)).ips).toStrictEqual(expected));

// Kubescape may hold no record of an init container that has ended (the node-agent job found none for one that ran
// about a second; Istio's native sidecar, an init container that keeps running, has one). The model has to tell such a
// container from an app container, so a pod names its init containers apart; containers keeps listing them after the
// app's, as the findings page reads it.
it("names a pod's init containers, which containers still lists after its app containers", () => {
  const p = cartPod();
  const trimmed = trimPod({ ...p, spec: { ...spec(p), initContainers: [{ name: 'fetch-config', image: 'ghcr.io/example/fetch:1.0.0' }], containers: [{ name: 'app', image: 'ghcr.io/example/app:1.0.0' }] } });

  expect({ containers: trimmed.containers, initContainers: trimmed.initContainers }).toStrictEqual({ containers: ['app', 'fetch-config'], initContainers: ['fetch-config'] });
});

const withMesh = (change: (p: V1Pod) => V1Pod) => trimPod(change(cartPod())).mesh;
const spec = (p: V1Pod) => p.spec ?? { containers: [] };

it.each([
  ['an istio-proxy init container', (p: V1Pod) => p, 'sidecar'],
  ['an istio-proxy container', (p: V1Pod) => ({ ...p, spec: { ...spec(p), initContainers: [], containers: [...spec(p).containers, { name: 'istio-proxy' }] } }), 'sidecar'],
  [
    'the ambient redirection annotation',
    (p: V1Pod) => ({ ...p, metadata: { ...p.metadata, annotations: { 'ambient.istio.io/redirection': 'enabled' } }, spec: { ...spec(p), initContainers: [] } }),
    'ambient',
  ],
  ['neither', (p: V1Pod) => ({ ...p, spec: { ...spec(p), initContainers: [] } }), 'none'],
] as const)('reads the mesh of a pod with %s', (_case, change, expected) => expect(withMesh(change)).toBe(expected));

/** What the pod keeps of its revision: `{}` when the key is absent, so a key holding undefined fails too. */
const revisionOf = (extra: Record<string, string>) => {
  const p = cartPod();
  const kept = trimPod({ ...p, metadata: { ...p.metadata, annotations: { ...p.metadata?.annotations, ...extra } } });
  return Object.fromEntries(Object.entries(kept).filter(([key]) => key === 'istioRevision'));
};

it.each<[string, Record<string, string>, Record<string, string>]>([
  ['with', { 'istio.io/rev': 'canary' }, { istioRevision: 'canary' }],
  ['without', {}, {}],
])("keeps a pod's istio.io/rev annotation as istioRevision: %s it", (_case, extra, expected) => expect(revisionOf(extra)).toStrictEqual(expected));

/**
 * What istiod's pod keeps of its environment: `{}` when the key is absent, so a key holding undefined fails
 * too. The pod is the cart pod made istiod's, its discovery container run with `env`.
 */
const sharedMeshConfigOf = (env: { name: string; value?: string }[]) => {
  const p = cartPod();
  const istiod: V1Pod = {
    ...p,
    metadata: { ...p.metadata, name: 'istiod-79f74bbfc4-fbprk', namespace: 'istio-system', labels: { app: 'istiod', istio: 'pilot' } },
    spec: { ...spec(p), initContainers: [], containers: [{ name: 'discovery', image: 'docker.io/istio/pilot:1.32.0', env }] },
  };
  return Object.fromEntries(Object.entries(trimPod(istiod)).filter(([key]) => key === 'sharedMeshConfig'));
};

// istiod loads a second mesh ConfigMap when SHARED_MESH_CONFIG names one (pilot/pkg/features/pilot.go:219-220, bootstrap/mesh.go:112-114).
it.each<[string, { name: string; value?: string }[], Record<string, string>]>([
  ['named', [{ name: 'PILOT_ENABLE_AMBIENT', value: 'true' }, { name: 'SHARED_MESH_CONFIG', value: 'istio-shared' }], { sharedMeshConfig: 'istio-shared' }],
  // Istio's default is the empty string, which loads nothing.
  ['empty', [{ name: 'SHARED_MESH_CONFIG', value: '' }], {}],
])("keeps the ConfigMap istiod's SHARED_MESH_CONFIG names as sharedMeshConfig: %s", (_case, env, expected) => expect(sharedMeshConfigOf(env)).toStrictEqual(expected));

/** What the pod keeps of its proxy's role: `{}` when the key is absent, so a key holding undefined fails too. */
const roleOf = (change: (p: V1Pod) => V1Pod) => Object.fromEntries(Object.entries(trimPod(change(cartPod()))).filter(([key]) => key === 'proxyRole'));

/** The istio-proxy args of Istio 1.32's templates: injection-template.yaml:199-200, gateway-injection-template.yaml:38-39, waypoint.yaml:110-111. */
const proxyArgs = (role: string) => ['proxy', role, '--domain', '$(POD_NAMESPACE).svc.cluster.local'];

/** The cart pod with its istio-proxy init container, a native sidecar, run with `args`. */
const nativeProxy = (args: string[]) => (p: V1Pod): V1Pod => ({
  ...p,
  spec: { ...spec(p), initContainers: (spec(p).initContainers ?? []).map((c) => (c.name === 'istio-proxy' ? { ...c, args } : c)) },
});

/** The cart pod with istio-proxy as a container run with `args`, as a gateway's or a waypoint's pod has it. */
const proxyContainer = (args: string[]) => (p: V1Pod): V1Pod => ({ ...p, spec: { ...spec(p), initContainers: [], containers: [...spec(p).containers, { name: 'istio-proxy', args }] } });

it.each<[string, (p: V1Pod) => V1Pod, Record<string, string>]>([
  ['sidecar, in a native sidecar', nativeProxy(proxyArgs('sidecar')), { proxyRole: 'sidecar' }],
  ['router, in a container', proxyContainer(proxyArgs('router')), { proxyRole: 'router' }],
  ['waypoint, in a container', proxyContainer(proxyArgs('waypoint')), { proxyRole: 'waypoint' }],
  // A word none of Istio 1.32's templates writes.
  ['another word', proxyContainer(proxyArgs('gateway')), {}],
  ['no istio-proxy container', (p) => ({ ...p, spec: { ...spec(p), initContainers: [] } }), {}],
])("keeps the role of a pod's Istio proxy as proxyRole: %s", (_case, change, expected) => expect(roleOf(change)).toStrictEqual(expected));

/** What the pod keeps of hostNetwork: `{}` when the key is absent, so a key holding undefined fails too. */
const hostNetworkOf = (change: (p: V1Pod) => V1Pod) => Object.fromEntries(Object.entries(trimPod(change(cartPod()))).filter(([key]) => key === 'hostNetwork'));

// A pod on the host network has the node's address, so Cilium treats it as the node and not as a pod; a pod that does not
// say is not on the host network (Kubernetes defaults the field to false).
it.each<[string, (p: V1Pod) => V1Pod, Record<string, boolean>]>([
  ['on the host network', (p) => ({ ...p, spec: { ...spec(p), hostNetwork: true } }), { hostNetwork: true }],
  ['without the field', (p) => p, { hostNetwork: false }],
])('keeps whether a pod runs on the host network as hostNetwork: %s', (_case, change, expected) => expect(hostNetworkOf(change)).toStrictEqual(expected));

/**
 * What istiod's pod keeps of its ports and of the variable that keeps each gateway to its own namespace: `{}` for a key
 * that is absent. Its discovery container takes port 15017 on its node's port 8443 at the node address 10.1.2.3, and runs
 * with `env`.
 */
const istiodPortsAndScope = (env: { name: string; value?: string; valueFrom?: { configMapKeyRef: { name: string; key: string } } }[]) => {
  const p = cartPod();
  const istiod: V1Pod = {
    ...p,
    metadata: { ...p.metadata, name: 'istiod-79f74bbfc4-fbprk', namespace: 'istio-system', labels: { app: 'istiod', istio: 'pilot' } },
    spec: {
      ...spec(p),
      initContainers: [],
      containers: [{ name: 'discovery', image: 'docker.io/istio/pilot:1.32.0', ports: [{ name: 'https-webhook', containerPort: 15017, protocol: 'TCP', hostPort: 8443, hostIP: '10.1.2.3' }], env }],
    },
  };
  return Object.fromEntries(Object.entries(trimPod(istiod)).filter(([key]) => key === 'ports' || key === 'scopeGatewayToNamespace'));
};

const ISTIOD_PORTS = [{ name: 'https-webhook', port: 15017, protocol: 'TCP', hostPort: 8443, hostIP: '10.1.2.3' }];

// A port a pod takes on its node is a way in at the node's address. With PILOT_SCOPE_GATEWAY_TO_NAMESPACE, istiod lets a
// gateway take only the routes of its own namespace; a value from a ConfigMap is not read, so it is kept empty.
it.each<[string, Parameters<typeof istiodPortsAndScope>[0], Record<string, unknown>]>([
  ['set to true', [{ name: 'PILOT_SCOPE_GATEWAY_TO_NAMESPACE', value: 'true' }], { ports: ISTIOD_PORTS, scopeGatewayToNamespace: 'true' }],
  ['set from a ConfigMap', [{ name: 'PILOT_SCOPE_GATEWAY_TO_NAMESPACE', valueFrom: { configMapKeyRef: { name: 'istio-env', key: 'scope' } } }], { ports: ISTIOD_PORTS, scopeGatewayToNamespace: '' }],
  ['not set', [{ name: 'PILOT_ENABLE_AMBIENT', value: 'true' }], { ports: ISTIOD_PORTS }],
])("keeps a pod's node ports and istiod's gateway scope %s", (_case, env, expected) => expect(istiodPortsAndScope(env)).toStrictEqual(expected));

it.each<[Record<string, string> | undefined, MeshSettings]>([
  [undefined, { state: 'missing' }],
  [{ mesh: 'outboundTrafficPolicy:\n  mode: REGISTRY_ONLY\n' }, { state: 'found', outbound: 'REGISTRY_ONLY' }],
  [{ mesh: 'enablePrometheusMerge: true\n' }, { state: 'found', outbound: 'unset' }],
  [{}, { state: 'found', outbound: 'unset' }],
  [{ mesh: 'outboundTrafficPolicy: {}\n' }, { state: 'found', outbound: 'no-mode' }],
  [{ mesh: 'outboundTrafficPolicy:\n  mode: 3\n' }, { state: 'found', outbound: 'ALLOW_ANY_DYNAMIC_DNS' }],
  [{ mesh: 'outboundTrafficPolicy:\n  mode: SOMETHING\n' }, { state: 'found', outbound: { other: 'SOMETHING' } }],
  // serviceEntryVisibility is a message (api mesh/v1alpha1/config.proto:1785-1835): netatlas keeps whether
  // sidecars honour it, its default visibility as written, and how many policies it lists.
  [
    {
      mesh: [
        'serviceEntryVisibility:',
        '  defaultVisibility: NAMESPACE',
        '  applyToSidecars: true',
        '  policies:',
        '  - visibility: PUBLIC',
        '    matchingRules:',
        '    - namespaceSelector: {matchLabels: {team: platform}}',
        '  - visibility: NONE',
        '    matchingRules:',
        '    - namespaceSelector: {matchLabels: {team: sandbox}}',
        'defaultServiceExportTo: ["."]',
        '',
      ].join('\n'),
    },
    { state: 'found', outbound: 'unset', serviceEntryVisibility: { applyToSidecars: true, defaultVisibility: 'NAMESPACE', policies: 2 }, defaultServiceExportTo: ['.'] },
  ],
  // apply_to_sidecars is false and the policies none when left out.
  [{ mesh: 'serviceEntryVisibility:\n  defaultVisibility: NONE\n' }, { state: 'found', outbound: 'unset', serviceEntryVisibility: { applyToSidecars: false, defaultVisibility: 'NONE', policies: 0 } }],
  // istiod turns the mesh config into JSON with sigs.k8s.io/yaml (pkg/util/protomarshal/protomarshal.go:196-202, v1.6.0
  // by go.mod), which reads yes, on and y as true (go.yaml.in/yaml/v2 resolve.go:37,39), so a flag written `yes` is set.
  [
    { mesh: 'serviceEntryVisibility:\n  defaultVisibility: NAMESPACE\n  applyToSidecars: yes\n' },
    { state: 'found', outbound: 'unset', serviceEntryVisibility: { applyToSidecars: true, defaultVisibility: 'NAMESPACE', policies: 0 } },
  ],
  [
    { mesh: 'serviceEntryVisibility:\n  defaultVisibility: NAMESPACE\n  applyToSidecars: false\n' },
    { state: 'found', outbound: 'unset', serviceEntryVisibility: { applyToSidecars: false, defaultVisibility: 'NAMESPACE', policies: 0 } },
  ],
  // istiod reads the mesh config with jsonpb, which takes each field's proto name as well as its JSON name.
  [{ mesh: 'outbound_traffic_policy:\n  mode: REGISTRY_ONLY\n' }, { state: 'found', outbound: 'REGISTRY_ONLY' }],
  [{ mesh: 'default_service_export_to: ["."]\n' }, { state: 'found', outbound: 'unset', defaultServiceExportTo: ['.'] }],
  [
    { mesh: 'service_entry_visibility:\n  default_visibility: NAMESPACE\n  apply_to_sidecars: true\n' },
    { state: 'found', outbound: 'unset', serviceEntryVisibility: { applyToSidecars: true, defaultVisibility: 'NAMESPACE', policies: 0 } },
  ],
  // jsonpb sets the field from the proto name, then from the JSON name (golang/protobuf jsonpb decode.go:322-334).
  [{ mesh: 'outboundTrafficPolicy:\n  mode: ALLOW_ANY\noutbound_traffic_policy:\n  mode: REGISTRY_ONLY\n' }, { state: 'found', outbound: 'ALLOW_ANY' }],
  // Which namespaces a VirtualService that names none is exported to, read as the default for Services is.
  [{ mesh: 'defaultVirtualServiceExportTo: ["."]\n' }, { state: 'found', outbound: 'unset', defaultVirtualServiceExportTo: ['.'] }],
  [{ mesh: 'default_virtual_service_export_to: ["."]\n' }, { state: 'found', outbound: 'unset', defaultVirtualServiceExportTo: ['.'] }],
  [{ mesh: 'a: [' }, { state: 'unparsable' }],
])("reads the mesh config's outbound settings %#", (data, expected) => expect(trimMeshConfig(data)).toStrictEqual(expected));

// Cilium's settings ConfigMap holds every flag of the agent; netatlas keeps only the settings that change what Cilium
// lets through, and the namespace, which tells two such ConfigMaps apart.
it.each<[string, Record<string, string> | undefined, { namespace: string; data: Record<string, string> }]>([
  [
    'drops a setting that changes no verdict',
    { 'enable-policy': 'always', 'policy-audit-mode': 'true', 'cluster-name': 'prod', 'kube-proxy-replacement': 'true' },
    { namespace: 'kube-system', data: { 'enable-policy': 'always', 'policy-audit-mode': 'true', 'cluster-name': 'prod' } },
  ],
  [
    'keeps every setting that changes what Cilium lets through',
    {
      'enable-policy': 'default',
      'policy-audit-mode': 'false',
      'enable-k8s-networkpolicy': 'true',
      'enable-non-default-deny-policies': 'true',
      'enable-l7-proxy': 'true',
      'enable-node-selector-labels': 'false',
      'policy-cidr-match-mode': 'nodes',
      'enable-host-firewall': 'false',
      'cluster-name': 'prod',
      labels: 'k8s:app',
      'label-prefix-file': '/etc/cilium/labels.json',
      'allow-localhost': 'policy',
      'enable-ipv6': 'false',
      'tunnel-protocol': 'vxlan',
    },
    {
      namespace: 'kube-system',
      data: {
        'enable-policy': 'default',
        'policy-audit-mode': 'false',
        'enable-k8s-networkpolicy': 'true',
        'enable-non-default-deny-policies': 'true',
        'enable-l7-proxy': 'true',
        'enable-node-selector-labels': 'false',
        'policy-cidr-match-mode': 'nodes',
        'enable-host-firewall': 'false',
        'cluster-name': 'prod',
        labels: 'k8s:app',
        'label-prefix-file': '/etc/cilium/labels.json',
        'allow-localhost': 'policy',
      },
    },
  ],
  ['reads a ConfigMap with no data as one that sets nothing', undefined, { namespace: 'kube-system', data: {} }],
])("trims Cilium's settings ConfigMap: %s", (_case, data, expected) => expect(trimCiliumConfig('kube-system', data)).toStrictEqual(expected));

it('drops managedFields and status from a listed policy and names its kind', () =>
  expect(
    trimPolicy(
      {
        metadata: { name: 'cart-allow', namespace: 'shop', resourceVersion: '7', managedFields: [{ manager: 'kubectl' }] },
        spec: { podSelector: { matchLabels: { app: 'cart' } }, futureField: 'kept' },
        status: { conditions: [] },
      },
      { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy' },
    ),
  ).toStrictEqual({
    apiVersion: 'networking.k8s.io/v1',
    kind: 'NetworkPolicy',
    metadata: { name: 'cart-allow', namespace: 'shop', resourceVersion: '7' },
    spec: { podSelector: { matchLabels: { app: 'cart' } }, futureField: 'kept' },
  }));

// Cilium writes in a policy's status whether it took the policy and, when not, why: the condition Valid is all netatlas
// shows of it. The rest of the status, such as the policies Cilium derived from it, can be large and says nothing more.
it("keeps a Cilium policy's spec whole and, of its status, only the Valid condition's type, status and message", () =>
  expect(
    trimPolicy(
      {
        metadata: { name: 'cart-in', namespace: 'shop', resourceVersion: '9', managedFields: [{ manager: 'kubectl' }] },
        spec: { endpointSelector: { matchLabels: { app: 'cart' } }, x: 1 },
        status: {
          conditions: [
            { type: 'Valid', status: 'False', message: 'm', lastTransitionTime: '2026-12-04T09:00:00Z' },
            { type: 'Other', status: 'True' },
          ],
          derivativePolicies: { 'cart-in-derived': { enforcing: true } },
        },
      },
      { apiVersion: 'cilium.io/v2', kind: 'CiliumNetworkPolicy' },
    ),
  ).toStrictEqual({
    apiVersion: 'cilium.io/v2',
    kind: 'CiliumNetworkPolicy',
    metadata: { name: 'cart-in', namespace: 'shop', resourceVersion: '9' },
    spec: { endpointSelector: { matchLabels: { app: 'cart' } }, x: 1 },
    status: { conditions: [{ type: 'Valid', status: 'False', message: 'm' }] },
  }));

// A policy Cilium has not judged yet has no Valid condition, and netatlas keeps no status for it.
it.each<[string, Record<string, unknown>]>([
  ['no status', {}],
  ['no conditions', { status: { conditions: [] } }],
  ['only conditions of another type', { status: { conditions: [{ type: 'Other', status: 'True' }] } }],
])('keeps no status of a Cilium policy with %s', (_case, status) =>
  expect(
    trimPolicy(
      { metadata: { name: 'cart-in', namespace: 'shop', resourceVersion: '9' }, spec: { endpointSelector: { matchLabels: { app: 'cart' } } }, ...status },
      { apiVersion: 'cilium.io/v2', kind: 'CiliumNetworkPolicy' },
    ),
  ).toStrictEqual({
    apiVersion: 'cilium.io/v2',
    kind: 'CiliumNetworkPolicy',
    metadata: { name: 'cart-in', namespace: 'shop', resourceVersion: '9' },
    spec: { endpointSelector: { matchLabels: { app: 'cart' } } },
  }));

/** Kubescape's node agent as the API returns its DaemonSet: scheduled on 3 nodes, ready on 2, with what netatlas does not keep. */
const nodeAgentDaemonSet = (): V1DaemonSet => ({
  apiVersion: 'apps/v1',
  kind: 'DaemonSet',
  metadata: {
    name: 'node-agent',
    namespace: 'kubescape',
    resourceVersion: '7731',
    labels: { 'app.kubernetes.io/part-of': 'kubescape', 'app.kubernetes.io/component': 'node-agent', app: 'node-agent' },
    annotations: { 'deprecated.daemonset.template.generation': '1' },
    managedFields: [{ manager: 'helm', operation: 'Update', apiVersion: 'apps/v1' }],
  },
  spec: {
    selector: { matchLabels: { app: 'node-agent' } },
    template: {
      metadata: { labels: { app: 'node-agent' } },
      spec: { containers: [{ name: 'node-agent', image: 'quay.io/kubescape/node-agent:v0.3.310', env: [{ name: 'NODE_NAME', valueFrom: { fieldRef: { fieldPath: 'spec.nodeName' } } }] }] },
    },
  },
  status: { currentNumberScheduled: 3, desiredNumberScheduled: 3, numberMisscheduled: 0, numberReady: 2, numberAvailable: 2, numberUnavailable: 1 },
});

// Cilium's agent takes a setting from a variable of its environment named CILIUM_ and the setting's name, so the names
// of such variables are kept. No value is kept, since a variable may hold a secret, and no other variable's name.
it("keeps of a container's environment only the names of the variables Cilium's agent reads", () =>
  expect(
    trimDaemonSet({
      metadata: { name: 'cilium', namespace: 'kube-system', labels: { 'k8s-app': 'cilium' }, resourceVersion: '5120' },
      spec: {
        selector: { matchLabels: { 'k8s-app': 'cilium' } },
        template: {
          spec: {
            containers: [
              {
                name: 'cilium-agent',
                image: 'quay.io/cilium/cilium:v1.20.5',
                args: ['--config-dir=/tmp/cilium/config-map'],
                env: [
                  { name: 'CILIUM_ENABLE_POLICY', value: 'never' },
                  { name: 'CILIUM_K8S_NAMESPACE', value: 'kube-system' },
                  { name: 'GOMEMLIMIT', value: '1073741824' },
                ],
              },
            ],
          },
        },
      },
      status: { currentNumberScheduled: 3, desiredNumberScheduled: 3, numberMisscheduled: 0, numberReady: 3 },
    }),
  ).toStrictEqual({
    namespace: 'kube-system',
    name: 'cilium',
    labels: { 'k8s-app': 'cilium' },
    containers: [{ name: 'cilium-agent', args: ['--config-dir=/tmp/cilium/config-map'], envNames: ['CILIUM_ENABLE_POLICY', 'CILIUM_K8S_NAMESPACE'] }],
    desired: 3,
    ready: 3,
  }));

it("keeps a DaemonSet's labels and how many of its pods are scheduled and ready", () =>
  expect(trimDaemonSet(nodeAgentDaemonSet())).toStrictEqual({
    namespace: 'kubescape',
    name: 'node-agent',
    labels: { 'app.kubernetes.io/part-of': 'kubescape', 'app.kubernetes.io/component': 'node-agent', app: 'node-agent' },
    containers: [{ name: 'node-agent', args: [] }],
    desired: 3,
    ready: 2,
  }));

/** The cart Service as the API returns it, with what netatlas does not keep: its ports, addresses, annotations and status. */
const cartService = (clusterIP = '10.96.0.12'): V1Service => ({
  apiVersion: 'v1',
  kind: 'Service',
  metadata: {
    name: 'cart',
    namespace: 'shop',
    uid: '7c2e9a14-3b5d-4f81-9e6a-0d4b8c1f2a93',
    resourceVersion: '48190',
    labels: { app: 'cart', 'istio.io/use-waypoint': 'waypoint' },
    annotations: { 'kubectl.kubernetes.io/last-applied-configuration': '{"apiVersion":"v1","kind":"Service"}' },
    managedFields: [{ manager: 'kubectl-client-side-apply', operation: 'Update', apiVersion: 'v1' }],
  },
  spec: {
    type: 'ClusterIP',
    selector: { app: 'cart' },
    clusterIP,
    clusterIPs: [clusterIP],
    ports: [{ name: 'http', port: 8080, targetPort: 8080, protocol: 'TCP' }],
    sessionAffinity: 'None',
  },
  status: { loadBalancer: {} },
});

it('keeps only what the model reads from a Service', () =>
  expect(trimService(cartService())).toStrictEqual({
    namespace: 'shop',
    name: 'cart',
    labels: { app: 'cart', 'istio.io/use-waypoint': 'waypoint' },
    selector: { app: 'cart' },
    headless: false,
    type: 'ClusterIP',
    ports: [{ name: 'http', protocol: 'TCP', port: 8080, targetPort: 8080 }],
    externalIPs: [],
    loadBalancerIngress: [],
    loadBalancerSourceRanges: [],
    externalTrafficPolicy: 'Cluster',
  }));

// Calls to a Service with no cluster IP go to pod addresses, so which waypoint they pass is not known.
it('reads a Service whose clusterIP is None as headless', () => expect(trimService(cartService('None')).headless).toBe(true));

// A load balancer is a way in from outside the cluster: its ports, node ports, the addresses its status gives, the
// ranges it admits, its traffic policy and the namespaces Istio exports it to are kept. Its class and the deprecated
// loadBalancerIP are read by no rule, and the ports of its status are dropped.
it('keeps what a way in reads of a LoadBalancer Service, and drops its class', () =>
  expect(
    trimService({
      apiVersion: 'v1',
      kind: 'Service',
      metadata: {
        name: 'storefront',
        namespace: 'shop',
        uid: '3d9a1f62-8c4b-4e07-b5a3-7f2e6d1c9b84',
        resourceVersion: '50412',
        labels: { app: 'storefront' },
        annotations: { 'networking.istio.io/exportTo': 'shop, istio-ingress', 'kubectl.kubernetes.io/last-applied-configuration': '{"apiVersion":"v1","kind":"Service"}' },
        managedFields: [{ manager: 'kubectl-client-side-apply', operation: 'Update', apiVersion: 'v1' }],
      },
      spec: {
        type: 'LoadBalancer',
        selector: { app: 'storefront' },
        clusterIP: '10.96.0.40',
        ports: [
          { name: 'http', port: 80, targetPort: 'http', nodePort: 30080, protocol: 'TCP' },
          { name: 'https', port: 443, targetPort: 8443, nodePort: 30443 },
        ],
        externalIPs: ['192.0.2.50'],
        loadBalancerSourceRanges: ['198.51.100.0/24'],
        loadBalancerClass: 'example.com/load-balancer',
        loadBalancerIP: '10.0.0.7',
        externalTrafficPolicy: 'Local',
        sessionAffinity: 'None',
      },
      status: { loadBalancer: { ingress: [{ ip: '10.0.0.7', ports: [{ port: 80, protocol: 'TCP' }] }, { hostname: 'lb.example.net' }] } },
    }),
  ).toStrictEqual({
    namespace: 'shop',
    name: 'storefront',
    labels: { app: 'storefront' },
    selector: { app: 'storefront' },
    headless: false,
    type: 'LoadBalancer',
    ports: [
      { name: 'http', protocol: 'TCP', port: 80, targetPort: 'http', nodePort: 30080 },
      { name: 'https', protocol: 'TCP', port: 443, targetPort: 8443, nodePort: 30443 },
    ],
    externalIPs: ['192.0.2.50'],
    loadBalancerIngress: ['10.0.0.7', 'lb.example.net'],
    loadBalancerSourceRanges: ['198.51.100.0/24'],
    externalTrafficPolicy: 'Local',
    exportTo: ['shop', 'istio-ingress'],
  }));

// Kubernetes makes a Service that names no type a ClusterIP one, and one that names no traffic policy sends each request
// to any node's pod, the policy Cluster.
it("reads a Service with no type and no traffic policy as Kubernetes's defaults", () =>
  expect(trimService({ apiVersion: 'v1', kind: 'Service', metadata: { name: 'cart', namespace: 'shop' }, spec: { selector: { app: 'cart' }, clusterIP: '10.96.0.12' } })).toStrictEqual({
    namespace: 'shop',
    name: 'cart',
    labels: {},
    selector: { app: 'cart' },
    headless: false,
    type: 'ClusterIP',
    ports: [],
    externalIPs: [],
    loadBalancerIngress: [],
    loadBalancerSourceRanges: [],
    externalTrafficPolicy: 'Cluster',
  }));

// An ExternalName Service has no cluster IP and no selector: its name resolves to another host, so a call to it never
// reaches a pod through it, and it is never a way straight to one. It is read as a Service with no cluster IP, and
// marked as an ExternalName one, which Istio builds no Service of its own for in ambient mode
// (pilot/pkg/serviceregistry/ambient/services.go:253-260 at 1.32.0), so that an EndpointSlice labelled with its name
// adds nothing, where one of a headless Service still names the pods its calls go to. The host it is an alias of is
// kept beside the mark, so that an alias of another Service of the cluster can be followed there.
it('reads an ExternalName Service, which has no cluster IP, as one without a cluster IP, marked as an ExternalName Service with the host it is an alias of', () =>
  expect(
    trimService({
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'legacy', namespace: 'shop', uid: '2b8f4c61-7d3e-4a95-8c0b-5e1f9a7d3c42', resourceVersion: '48211' },
      spec: { type: 'ExternalName', externalName: 'legacy.shop.example', ports: [{ name: 'http', port: 80, protocol: 'TCP' }], sessionAffinity: 'None' },
      status: { loadBalancer: {} },
    }),
  ).toStrictEqual({
    namespace: 'shop',
    name: 'legacy',
    labels: {},
    selector: {},
    headless: true,
    externalName: true,
    externalNameHost: 'legacy.shop.example',
    type: 'ExternalName',
    ports: [{ name: 'http', protocol: 'TCP', port: 80 }],
    externalIPs: [],
    loadBalancerIngress: [],
    loadBalancerSourceRanges: [],
    externalTrafficPolicy: 'Cluster',
  }));

/**
 * An ExternalName Service that carries a selector matching recommender's pods and names the waypoint of shop. Kubernetes
 * ignores the selector ("Only applies to types ClusterIP, NodePort, and LoadBalancer. Ignored if type is ExternalName.",
 * ServiceSpec in the API reference): the Service selects no pod.
 */
const EXTERNAL_NAME_WITH_SELECTOR: V1Service = {
  apiVersion: 'v1',
  kind: 'Service',
  metadata: { name: 'legacy', namespace: 'shop', labels: { 'istio.io/use-waypoint': 'waypoint' }, uid: '7c3e9a15-4b2d-4f86-9e0a-1d5b8c6f2a47', resourceVersion: '48305' },
  spec: { type: 'ExternalName', externalName: 'legacy.shop.example', selector: { app: 'recommender' }, ports: [{ name: 'http', port: 80, protocol: 'TCP' }], sessionAffinity: 'None' },
  status: { loadBalancer: {} },
};

it('keeps no selector of an ExternalName Service, which Kubernetes ignores', () =>
  expect(trimService(EXTERNAL_NAME_WITH_SELECTOR)).toStrictEqual({
    namespace: 'shop',
    name: 'legacy',
    labels: { 'istio.io/use-waypoint': 'waypoint' },
    selector: {},
    headless: true,
    externalName: true,
    externalNameHost: 'legacy.shop.example',
    type: 'ExternalName',
    ports: [{ name: 'http', protocol: 'TCP', port: 80 }],
    externalIPs: [],
    loadBalancerIngress: [],
    loadBalancerSourceRanges: [],
    externalTrafficPolicy: 'Cluster',
  }));

// The host stays as written, its letter case and a final dot too: whoever follows the alias decides what they mean.
it('keeps the host an ExternalName Service is an alias of as written', () =>
  expect(
    trimService({
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'alias', namespace: 'shop', uid: '6a2d8e15-3c7b-4f90-a1e4-9b5c2d7f0e38', resourceVersion: '48420' },
      spec: { type: 'ExternalName', externalName: 'Web.Backend.svc.cluster.local.', sessionAffinity: 'None' },
      status: { loadBalancer: {} },
    }),
  ).toStrictEqual({
    namespace: 'shop',
    name: 'alias',
    labels: {},
    selector: {},
    headless: true,
    externalName: true,
    externalNameHost: 'Web.Backend.svc.cluster.local.',
    type: 'ExternalName',
    ports: [],
    externalIPs: [],
    loadBalancerIngress: [],
    loadBalancerSourceRanges: [],
    externalTrafficPolicy: 'Cluster',
  }));

// Only an ExternalName Service is an alias: a Service of another type keeps no host of that kind.
it('keeps no alias host of a NodePort Service', () =>
  expect(
    trimService({
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'web', namespace: 'backend', uid: '0f4b7c29-8e1d-4a63-b5f2-6c9a3e1d7b05', resourceVersion: '48433' },
      spec: { type: 'NodePort', selector: { app: 'web' }, clusterIP: '10.96.0.52', ports: [{ port: 80, targetPort: 8080, nodePort: 30180, protocol: 'TCP' }], sessionAffinity: 'None' },
      status: { loadBalancer: {} },
    }),
  ).toStrictEqual({
    namespace: 'backend',
    name: 'web',
    labels: {},
    selector: { app: 'web' },
    headless: false,
    type: 'NodePort',
    ports: [{ protocol: 'TCP', port: 80, targetPort: 8080, nodePort: 30180 }],
    externalIPs: [],
    loadBalancerIngress: [],
    loadBalancerSourceRanges: [],
    externalTrafficPolicy: 'Cluster',
  }));

// As read, the Service selects none of recommender's pods, so it is no way in to them and leaves nothing untold: only
// recommender's own Service and its pods use the waypoint.
it('gives recommender no way in and no reason through an ExternalName Service whose selector would match its pods', () =>
  expect(workloadWays(withServices(WAYPOINT_FOR_ALL, trimService(EXTERNAL_NAME_WITH_SELECTOR)), 'shop/Deployment/recommender')).toStrictEqual({
    waypoints: [{ waypoint: 'shop/waypoint', services: ['recommender'], serviceEntries: [], pods: true, policies: [] }],
    notKnown: [],
  }));

/** A headless Service legacy of shop, with no selector, that names the waypoint of shop, as the API returns it. */
const HEADLESS_LEGACY: V1Service = {
  apiVersion: 'v1',
  kind: 'Service',
  metadata: { name: 'legacy', namespace: 'shop', labels: { 'istio.io/use-waypoint': 'waypoint' }, uid: '4e2a7c19-8b5d-4f03-a6e1-9c3b7d5f2e80', resourceVersion: '48307' },
  spec: { clusterIP: 'None', ports: [{ name: 'http', port: 80, protocol: 'TCP' }], sessionAffinity: 'None' },
  status: { loadBalancer: {} },
};

// An EndpointSlice labelled with the name of an ExternalName Service names recommender's pod. Istio has no ambient
// Service for it, so the slice adds no way and leaves nothing to tell. A headless Service's slice still names the pod
// its calls go to, and as it names a waypoint, the panel keeps the reason a headless Service gives.
it.each<[string, V1Service, { service?: string; reason: string }[]]>([
  ['an ExternalName Service: no reason', EXTERNAL_NAME_WITH_SELECTOR, []],
  [
    'a headless Service: its reason',
    HEADLESS_LEGACY,
    [{ service: 'legacy', reason: "its Service legacy has no cluster IP, so calls to it go to pod addresses, and Istio's documentation does not say which waypoint they pass" }],
  ],
])("what netatlas cannot tell about recommender where an EndpointSlice of legacy names recommender's pod, and legacy is %s", (_name, legacy, notKnown) =>
  expect(
    workloadWays(withEndpointSlices(withServices(WAYPOINT_FOR_ALL, trimService(legacy)), endpointSlice('shop', 'legacy-1', 'legacy', [['shop', 'recommender-8f6b5d4c7-z5p9k']])), 'shop/Deployment/recommender'),
  ).toStrictEqual({
    waypoints: [{ waypoint: 'shop/waypoint', services: ['recommender'], serviceEntries: [], pods: true, policies: [] }],
    notKnown,
  }));

/** A Gateway's status as Istio writes it: with the address of the Service it made, or still pending, with none. */
interface GatewayStatus {
  addresses?: { type: string; value: string }[];
  conditions: { type: string; status: string; reason: string }[];
}

const PROGRAMMED: GatewayStatus = { addresses: [{ type: 'IPAddress', value: '10.96.15.23' }], conditions: [{ type: 'Programmed', status: 'True', reason: 'Programmed' }] };
const PENDING: GatewayStatus = { conditions: [{ type: 'Programmed', status: 'Unknown', reason: 'Pending' }] };

/** Istio's annotation that sends calls into a waypoint another way, which netatlas does not read. */
const INBOUND_BINDING = 'ambient.istio.io/waypoint-inbound-binding';

/** What a row changes of the waypoint: its status, annotations added, and its listener's `allowedRoutes.namespaces`. */
interface GatewayChanges {
  status?: GatewayStatus;
  annotations?: Record<string, string>;
  namespaces?: { from: string; selector?: { matchLabels: Record<string, string> } };
}

/**
 * The waypoint shop/waypoint as the API returns it: as istioctl waypoint generate writes it, with the listener's
 * allowedRoutes that the CRD's default fills in, its status, and what netatlas does not keep.
 */
const waypointGateway = ({ status = PROGRAMMED, annotations = {}, namespaces = { from: 'Same' } }: GatewayChanges = {}) => ({
  apiVersion: 'gateway.networking.k8s.io/v1',
  kind: 'Gateway',
  metadata: {
    name: 'waypoint',
    namespace: 'shop',
    uid: '2f8d6b31-9a47-4c0e-b5d2-61e3a7c94f08',
    resourceVersion: '50117',
    generation: 1,
    labels: { 'istio.io/waypoint-for': 'service' },
    annotations: { 'kubectl.kubernetes.io/last-applied-configuration': '{"apiVersion":"gateway.networking.k8s.io/v1","kind":"Gateway"}', ...annotations },
    managedFields: [{ manager: 'kubectl-client-side-apply', operation: 'Update', apiVersion: 'gateway.networking.k8s.io/v1' }],
  },
  spec: {
    gatewayClassName: 'istio-waypoint',
    listeners: [{ name: 'mesh', port: 15008, protocol: 'HBONE', allowedRoutes: { namespaces } }],
  },
  status,
});

it('keeps only what the model reads from a Gateway', () =>
  expect(trimGateway(waypointGateway())).toStrictEqual({
    namespace: 'shop',
    name: 'waypoint',
    labels: { 'istio.io/waypoint-for': 'service' },
    className: 'istio-waypoint',
    listeners: [{ name: 'mesh', port: 15008, protocol: 'HBONE', from: 'Same' }],
    addresses: ['10.96.15.23'],
  }));

// A Gateway with no address takes no calls, so a Service that names it has no waypoint.
it('reads a Gateway with no address in its status as one with no address', () => expect(trimGateway(waypointGateway({ status: PENDING })).addresses).toStrictEqual([]));

// Calls that reach a waypoint through an inbound binding take a way netatlas does not read, so the model has to know.
it("keeps a Gateway's inbound binding annotation as inboundBinding", () =>
  expect(trimGateway(waypointGateway({ annotations: { [INBOUND_BINDING]: 'PROXY/15088' } }))).toStrictEqual({
    namespace: 'shop',
    name: 'waypoint',
    labels: { 'istio.io/waypoint-for': 'service' },
    className: 'istio-waypoint',
    listeners: [{ name: 'mesh', port: 15008, protocol: 'HBONE', from: 'Same' }],
    addresses: ['10.96.15.23'],
    inboundBinding: 'PROXY/15088',
  }));

// A listener that admits namespaces by selector admits those whose labels the selector matches.
// A Gateway's addresses are where requests from outside reach it, whatever their type. Of the route kinds a listener
// admits, only the Gateway API's own are kept, a kind with no group being one of them.
it("keeps a Gateway's addresses of every type and, of the route kinds a listener admits, the Gateway API's", () => {
  // Bound to a name first: the API's objects reach the trim as client-node's KubernetesObject, which names no spec.
  const edge = {
    apiVersion: 'gateway.networking.k8s.io/v1',
    kind: 'Gateway',
    metadata: { name: 'public', namespace: 'edge', uid: '6a1c3e85-2f9d-4b70-a4e8-0c5d7b3f1e29', resourceVersion: '50520', managedFields: [{ manager: 'kubectl', operation: 'Update' }] },
    spec: {
      gatewayClassName: 'istio',
      listeners: [
        {
          name: 'web',
          port: 80,
          protocol: 'HTTP',
          hostname: '*.example.com',
          allowedRoutes: {
            namespaces: { from: 'All' },
            kinds: [{ kind: 'HTTPRoute' }, { group: 'example.com', kind: 'Other' }, { group: 'gateway.networking.k8s.io', kind: 'GRPCRoute' }],
          },
        },
        { name: 'secure', port: 443, protocol: 'HTTPS', tls: { mode: 'Terminate', certificateRefs: [{ name: 'edge-cert' }] } },
      ],
    },
    status: {
      addresses: [
        { type: 'IPAddress', value: '203.0.113.10' },
        { type: 'Hostname', value: 'edge.example.net' },
      ],
      conditions: [{ type: 'Programmed', status: 'True', reason: 'Programmed' }],
    },
  };

  expect(trimGateway(edge)).toStrictEqual({
    namespace: 'edge',
    name: 'public',
    labels: {},
    className: 'istio',
    listeners: [
      { name: 'web', port: 80, protocol: 'HTTP', hostname: '*.example.com', from: 'All', kinds: ['HTTPRoute', 'GRPCRoute'] },
      { name: 'secure', port: 443, protocol: 'HTTPS', from: 'Same' },
    ],
    addresses: ['203.0.113.10', 'edge.example.net'],
  });
});

it("keeps a listener's namespace selector when it admits namespaces by selector", () =>
  expect(trimGateway(waypointGateway({ namespaces: { from: 'Selector', selector: { matchLabels: { 'kubernetes.io/metadata.name': 'payments' } } } })).listeners).toStrictEqual([
    { name: 'mesh', port: 15008, protocol: 'HBONE', from: 'Selector', selector: { matchLabels: { 'kubernetes.io/metadata.name': 'payments' } } },
  ]));

/** Istio's waypoint class as the API returns it, here with no labels, with its status and what netatlas does not keep. */
const istioWaypointClass = (annotations?: Record<string, string>) => ({
  apiVersion: 'gateway.networking.k8s.io/v1',
  kind: 'GatewayClass',
  metadata: {
    name: 'istio-waypoint',
    uid: '9b04e6d2-5c18-47a3-8f9e-3a7d2c61b0e5',
    resourceVersion: '1203',
    generation: 1,
    ...(annotations && { annotations }),
    managedFields: [{ manager: 'pilot-discovery', operation: 'Update', apiVersion: 'gateway.networking.k8s.io/v1' }],
  },
  spec: { controllerName: 'istio.io/mesh-controller', description: 'The default Istio waypoint GatewayClass' },
  status: { conditions: [{ type: 'Accepted', status: 'True', reason: 'Accepted' }] },
});

it('keeps only what the model reads from a GatewayClass', () =>
  expect(trimGatewayClass(istioWaypointClass())).toStrictEqual({ name: 'istio-waypoint', controllerName: 'istio.io/mesh-controller', labels: {} }));

it("keeps a GatewayClass's inbound binding annotation as inboundBinding", () =>
  expect(trimGatewayClass(istioWaypointClass({ [INBOUND_BINDING]: 'PROXY/15088' }))).toStrictEqual({
    name: 'istio-waypoint',
    controllerName: 'istio.io/mesh-controller',
    labels: {},
    inboundBinding: 'PROXY/15088',
  }));

/**
 * A hand-made slice of the Service payments/legacy, which has no selector, as the API returns it, with what netatlas does
 * not keep: its ports, managedFields, and of the pod its first endpoint names, the UID, the host name, the node and the
 * zone. That endpoint names recommender's pod in shop and is not ready; the others name no pod, and are ready, unmarked
 * and not ready.
 */
const legacySlice = (): V1EndpointSlice => ({
  apiVersion: 'discovery.k8s.io/v1',
  kind: 'EndpointSlice',
  metadata: {
    name: 'legacy-x7k2p',
    namespace: 'payments',
    resourceVersion: '50231',
    labels: { 'kubernetes.io/service-name': 'legacy' },
    managedFields: [{ manager: 'kubectl-client-side-apply', operation: 'Update', apiVersion: 'discovery.k8s.io/v1' }],
  },
  addressType: 'IPv4',
  endpoints: [
    {
      addresses: ['10.244.1.7'],
      targetRef: { kind: 'Pod', namespace: 'shop', name: 'recommender-8f6b5d4c7-z5p9k', uid: 'u1' },
      conditions: { ready: false },
      hostname: 'recommender-0',
      nodeName: 'worker-1',
      zone: 'zone-a',
    },
    { addresses: ['10.244.2.9'], conditions: { ready: true } },
    { addresses: ['10.244.2.10'] },
    { addresses: ['10.244.2.11'], conditions: { ready: false } },
  ],
  ports: [{ name: 'http', port: 8080, protocol: 'TCP' }],
});

// A pod an endpoint names counts whatever the endpoint's conditions, since Istio takes a pod's health from the pod's
// own readiness (1.32.0 pilot/pkg/serviceregistry/ambient/workloads.go:706), and it keeps that endpoint's addresses:
// Istio's waypoints and sidecars send the Service's calls to the slice's address, not to the pod's
// (pilot/pkg/serviceregistry/kube/controller/endpointslice.go:317 and 349, endpoint_builder.go:121 at 1.32.0), so a pod
// that has that address may get them. An endpoint that names no pod is kept whatever its conditions too: Istio marks
// one that is not ready unhealthy (workloads.go:1114-1117), and where its Service publishes addresses that are not
// ready, a field netatlas does not read, Istio lets ztunnel use it all the same (services.go:668-673;
// src/state/service.rs:321-328 at ztunnel 1.32.0). The slice reaches the browser, so nothing else is kept.
it("a slice keeps its Service's name, its address type, each pod its endpoints name with that endpoint's addresses and readiness, and the addresses of the endpoints that name none", () =>
  expect(trimEndpointSlice(legacySlice())).toStrictEqual({
    namespace: 'payments',
    name: 'legacy-x7k2p',
    service: 'legacy',
    addressType: 'IPv4',
    pods: [{ namespace: 'shop', name: 'recommender-8f6b5d4c7-z5p9k', addresses: ['10.244.1.7'], ready: false }],
    addresses: ['10.244.2.9', '10.244.2.10', '10.244.2.11'],
  }));

/** The legacy slice holding only these endpoints. */
const sliceOf = (endpoints: V1EndpointSlice['endpoints']): V1EndpointSlice => ({ ...legacySlice(), endpoints });

/** What the slice keeps of its endpoints: the pods they name, each with its endpoint's addresses, and the addresses of those that name none. */
const endpointsOf = (s: V1EndpointSlice) => {
  const { pods, addresses } = trimEndpointSlice(s);
  return { pods, addresses };
};

// A targetRef may leave out the namespace, and then names an object of the slice's own namespace.
it("a Pod targetRef with no namespace names a pod of the slice's own namespace", () =>
  expect(endpointsOf(sliceOf([{ addresses: ['10.244.3.4'], targetRef: { kind: 'Pod', name: 'legacy-0' } }]))).toStrictEqual({
    pods: [{ namespace: 'payments', name: 'legacy-0', addresses: ['10.244.3.4'], ready: true }],
    addresses: [],
  }));

// The API leaves a targetRef's namespace out when it is empty, so an empty one, which only a hand-made object holds, is
// read as one left out.
it("a Pod targetRef with an empty namespace names a pod of the slice's own namespace too", () =>
  expect(endpointsOf(sliceOf([{ addresses: ['10.244.3.4'], targetRef: { kind: 'Pod', namespace: '', name: 'legacy-0' } }]))).toStrictEqual({
    pods: [{ namespace: 'payments', name: 'legacy-0', addresses: ['10.244.3.4'], ready: true }],
    addresses: [],
  }));

// The slice's addresses are kept in the one form the pods' addresses are kept in, so that one address written two ways
// is the same address, as Istio, which parses each one (workloads.go:1121-1131), reads it. Kubernetes 1.32 and older
// accept an IPv6 address of a slice in other spellings (pkg/apis/discovery/validation/validation.go:104-105 at
// v1.32.0), and a slice stored then keeps its spelling after an upgrade.
it.each<[string, V1EndpointSlice, Pick<ReturnType<typeof trimEndpointSlice>, 'pods' | 'addresses'>]>([
  [
    'IPv6 addresses in upper case or with their zeros written out, of an endpoint that names no pod and one that names a pod, in their short lower-case form',
    {
      ...sliceOf([
        { addresses: ['FD00:10:244:0:0:0:0:7'] },
        { addresses: ['FD00:10:244::9'], targetRef: { kind: 'Pod', namespace: 'shop', name: 'recommender-8f6b5d4c7-z5p9k' } },
      ]),
      addressType: 'IPv6',
    },
    { pods: [{ namespace: 'shop', name: 'recommender-8f6b5d4c7-z5p9k', addresses: ['fd00:10:244::9'], ready: true }], addresses: ['fd00:10:244::7'] },
  ],
  ['an IPv4 address written as IPv4-mapped IPv6, as the IPv4 address', sliceOf([{ addresses: ['::ffff:10.244.1.7'] }]), { pods: [], addresses: ['10.244.1.7'] }],
])('a slice keeps its addresses in one form: %s', (_name, slice, expected) => expect(endpointsOf(slice)).toStrictEqual(expected));

// Istio indexes an endpoint by its targetRef only when that names a Pod (workloads.go:798-848); any other endpoint is a
// workload of its own at its address (workloads.go:1028-1162).
it('a targetRef of another kind names no pod, and its endpoint counts by address', () =>
  expect(endpointsOf(sliceOf([{ addresses: ['10.0.0.5'], targetRef: { kind: 'Node', name: 'n1' } }]))).toStrictEqual({ pods: [], addresses: ['10.0.0.5'] }));

// Istio finds a slice's Service by that label alone, and skips a slice without it (workloads.go:798-848); an empty name
// matches no Service.
it('a slice with no service-name label belongs to no Service', () => {
  const s = legacySlice();

  expect(trimEndpointSlice({ ...s, metadata: { ...s.metadata, labels: {} } }).service).toBe('');
});

// Whether a pod behind a way in answers rests on its endpoint's readiness, which Kubernetes reads as ready when the
// condition is left out.
it('a pod an endpoint names keeps its readiness, ready when the endpoint does not say', () =>
  expect(
    endpointsOf(
      sliceOf([
        { addresses: ['10.244.3.4'], targetRef: { kind: 'Pod', name: 'legacy-0' }, conditions: { ready: true } },
        { addresses: ['10.244.3.5'], targetRef: { kind: 'Pod', name: 'legacy-1' }, conditions: { ready: false } },
        { addresses: ['10.244.3.6'], targetRef: { kind: 'Pod', name: 'legacy-2' } },
      ]),
    ).pods,
  ).toStrictEqual([
    { namespace: 'payments', name: 'legacy-0', addresses: ['10.244.3.4'], ready: true },
    { namespace: 'payments', name: 'legacy-1', addresses: ['10.244.3.5'], ready: false },
    { namespace: 'payments', name: 'legacy-2', addresses: ['10.244.3.6'], ready: true },
  ]));

// A ServiceEntry is kept as written, for the views that read its hosts, ports and endpoints, with its addresses and its
// endpoints' addresses in the one form the pods' addresses are kept in: an entry whose addresses cover a pod's address
// is a way in to that pod. A host name stays as written.
it("keeps a ServiceEntry as written, with its addresses and its endpoints' addresses in one form", () =>
  expect(
    trimPolicy(
      {
        metadata: { name: 'internal', namespace: 'shop', resourceVersion: '9', managedFields: [{ manager: 'kubectl' }] },
        spec: {
          hosts: ['internal.example'],
          addresses: ['10.244.0.0/16', 'FD00:10:244::/48', 'FD00:10:244:0:0:0:0:7', '::ffff:10.244.1.7'],
          ports: [{ number: 8080, name: 'http', protocol: 'HTTP' }],
          resolution: 'STATIC',
          endpoints: [{ address: '::ffff:10.244.1.8', ports: { http: 8081 } }, { address: 'legacy-0.example' }],
        },
        status: { conditions: [] },
      },
      { apiVersion: 'networking.istio.io/v1', kind: 'ServiceEntry' },
    ),
  ).toStrictEqual({
    apiVersion: 'networking.istio.io/v1',
    kind: 'ServiceEntry',
    metadata: { name: 'internal', namespace: 'shop', resourceVersion: '9' },
    spec: {
      hosts: ['internal.example'],
      addresses: ['10.244.0.0/16', 'fd00:10:244::/48', 'fd00:10:244::7', '10.244.1.7'],
      ports: [{ number: 8080, name: 'http', protocol: 'HTTP' }],
      resolution: 'STATIC',
      endpoints: [{ address: '10.244.1.8', ports: { http: 8081 } }, { address: 'legacy-0.example' }],
    },
  }));

const RECOMMENDER = 'shop/Deployment/recommender';
const RECOMMENDER_POD = 'recommender-8f6b5d4c7-z5p9k';
const CART_POD = 'cart-6d5f7c9b8-4xkqz';
const FRONTEND = 'shop/Deployment/frontend';
/** Who is refused into recommender for certain, and whose ways into it disagree, so that a recorded call of theirs is not judged. */
const intoRecommender = (r: ClusterResources) => ({ refused: deniedInto(r, RECOMMENDER), waysDisagree: disagreeInto(r, RECOMMENDER) });
/** frontend into recommender neither refused for certain nor let in every way. */
const FRONTEND_NOT_CERTAIN = { refused: [], waysDisagree: [FRONTEND] };
/** The pod named `name` in `r`; a name no pod has throws, so a row cannot pass on a pod it never read. */
const podNamed = (r: ClusterResources, name: string): PodInfo => {
  const pod = r.pods.find((p) => p.name === name);
  if (!pod) throw new Error(`no pod ${name}`);
  return pod;
};
/** The legacy slice moved to the Service `service` of `namespace` and named `name`, of this address type, holding only these endpoints. */
const sliceFor = (namespace: string, name: string, service: string, addressType: string, endpoints: V1Endpoint[]): V1EndpointSlice => {
  const s = legacySlice();
  return { ...s, metadata: { ...s.metadata, namespace, name, labels: { 'kubernetes.io/service-name': service } }, addressType, endpoints };
};

// The slices below reach the model through the reader's trim, as a cluster's do.
describe('an EndpointSlice as read, judged by the model', () => {
  /**
   * WAYPOINT_FOR_ALL with the DENY of frontend at shop/waypoint, legacy of payments on no waypoint, recommender's pod at
   * `address`, and legacy's slice, as read, holding only `endpoint`.
   */
  const legacyEndpointAt = (address: string, endpoint: V1Endpoint, addressType = 'IPv4'): ClusterResources =>
    withEndpointSlices(
      withPodIps(withPolicies(withServices(WAYPOINT_FOR_ALL, legacyOf('payments', {})), WAYPOINT_DENY_FRONTEND), RECOMMENDER_POD, [address]),
      trimEndpointSlice(sliceFor('payments', 'legacy-x7k2p', 'legacy', addressType, [endpoint])),
    );

  // ztunnel sends a call to legacy to an endpoint that names no pod in plain text (src/proxy/outbound.rs:915, ztunnel
  // 1.32.0), and a pod at that address judges it with no identity (src/proxy/inbound_passthrough.rs:156), which
  // netatlas does not judge: frontend's refusal at the waypoint is then not certain, whatever the endpoint's
  // conditions, and however its address is written.
  it.each<[string, string, V1Endpoint, string, { refused: string[]; waysDisagree: string[] }]>([
    ['that names no pod, marked ready', '10.244.1.7', { addresses: ['10.244.1.7'], conditions: { ready: true } }, 'IPv4', FRONTEND_NOT_CERTAIN],
    ['that names no pod, unmarked', '10.244.1.7', { addresses: ['10.244.1.7'] }, 'IPv4', FRONTEND_NOT_CERTAIN],
    ['that names no pod, marked not ready', '10.244.1.7', { addresses: ['10.244.1.7'], conditions: { ready: false } }, 'IPv4', FRONTEND_NOT_CERTAIN],
    ['that names no pod, its IPv6 address written as the pod has it', 'fd00:10:244::7', { addresses: ['fd00:10:244::7'] }, 'IPv6', FRONTEND_NOT_CERTAIN],
    ['that names no pod, its IPv6 address in upper case', 'fd00:10:244::7', { addresses: ['FD00:10:244::7'] }, 'IPv6', FRONTEND_NOT_CERTAIN],
    ['that names no pod, its IPv6 address with its zeros written out', 'fd00:10:244::7', { addresses: ['fd00:10:244:0:0:0:0:7'] }, 'IPv6', FRONTEND_NOT_CERTAIN],
    ['that names no pod, its IPv4 address written as IPv4-mapped IPv6', '10.244.1.7', { addresses: ['::ffff:10.244.1.7'] }, 'IPv4', FRONTEND_NOT_CERTAIN],
    // The pairing: an endpoint at an address no pod has leaves every way in through the waypoint.
    ['that names no pod, at an address no pod has', '10.244.1.7', { addresses: ['10.244.9.9'] }, 'IPv4', { refused: [FRONTEND], waysDisagree: [] }],
  ])("into recommender, by an endpoint of legacy's slice %s", (_name, address, endpoint, addressType, expected) =>
    expect(intoRecommender(legacyEndpointAt(address, endpoint, addressType))).toStrictEqual(expected),
  );

  // An address that does not parse is never dropped: it is kept as written, on the pod and in the slice, and the two
  // are compared as text.
  it("into recommender, by an endpoint of legacy's slice that names no pod, at an address that does not parse, written as recommender's pod has it", () => {
    const [asRead = ''] = trimPod(withStatus({ phase: 'Running', podIP: '10.244.1.x' })).ips;

    expect(intoRecommender(legacyEndpointAt(asRead, { addresses: ['10.244.1.x'] }))).toStrictEqual(FRONTEND_NOT_CERTAIN);
  });

  // A Pod targetRef with no namespace names the pod of that name in the slice's namespace, so legacy, on no waypoint,
  // is a way straight to recommender's pod that its waypoint's DENY never sees, whatever address the endpoint gives.
  it("an endpoint whose Pod targetRef names recommender's pod with no namespace, at an address no pod has: frontend into recommender is not refused for certain", () =>
    expect(
      intoRecommender(
        withEndpointSlices(
          withPolicies(withServices(WAYPOINT_FOR_ALL, legacyOf('shop', { 'istio.io/use-waypoint': 'none' })), WAYPOINT_DENY_FRONTEND),
          trimEndpointSlice(sliceFor('shop', 'legacy-x7k2p', 'legacy', 'IPv4', [{ addresses: ['10.244.9.9'], targetRef: { kind: 'Pod', name: RECOMMENDER_POD } }])),
        ),
      ),
    ).toStrictEqual(FRONTEND_NOT_CERTAIN));

  /**
   * WAYPOINT_FOR_ALL with legacy of shop on a second waypoint, shop/waypoint-b, recommender's pod and Service on no
   * waypoint with recommender-deny-frontend, and recommender's pod at 10.244.1.7.
   */
  const legacyOnWaypointB = withPodIps(
    withPolicies(recommenderWithoutWaypoint(withGateways(withServices(WAYPOINT_FOR_ALL, legacyOf('shop', { 'istio.io/use-waypoint': 'waypoint-b' })), gateway('shop', 'waypoint-b'))), RECOMMENDER_DENY_FRONTEND),
    RECOMMENDER_POD,
    ['10.244.1.7'],
  );
  /** legacyOnWaypointB with legacy's slice, as read, holding one endpoint at 10.244.1.7 whose targetRef is `targetRef`. */
  const namingAtRecommendersAddress = (targetRef: NonNullable<V1Endpoint['targetRef']>): ClusterResources =>
    withEndpointSlices(legacyOnWaypointB, trimEndpointSlice(sliceFor('shop', 'legacy-x7k2p', 'legacy', 'IPv4', [{ addresses: ['10.244.1.7'], targetRef }])));
  /** A targetRef to the pod `name` of shop. */
  const podOfShop = (name: string) => ({ kind: 'Pod', namespace: 'shop', name });
  /** cart's ways in through a waypoint, each as the waypoint and the Service a call is addressed to, sorted. */
  const cartThrough = (r: ClusterResources): string[] =>
    ambientWaysIn(r, 'shop/Deployment/cart', podNamed(r, CART_POD))
      .through.map((w) => `${w.waypoint} ${w.service ?? ''}`)
      .toSorted(compareText);

  // Istio's waypoints send a Service's calls to the slice's address, not to the address of the pod the endpoint names
  // (pilot/pkg/serviceregistry/kube/controller/endpointslice.go:317 and 349, endpoint_builder.go:121 at 1.32.0). So
  // waypoint-b sends legacy's calls to recommender, though the endpoint names cart, and they arrive with waypoint-b's
  // identity, which recommender-deny-frontend does not name.
  it("an endpoint that names cart at recommender's address: frontend into recommender is not refused for certain", () =>
    expect(intoRecommender(namingAtRecommendersAddress(podOfShop(CART_POD)))).toStrictEqual(FRONTEND_NOT_CERTAIN));

  // cart, the pod the endpoint names, keeps its way through waypoint-b to legacy, and its own address is not the one
  // listed.
  it("an endpoint that names cart at recommender's address leaves cart its way through waypoint-b to legacy, and nothing untold", () => {
    const r = namingAtRecommendersAddress(podOfShop(CART_POD));

    expect({ through: cartThrough(r), untold: ambientWaysIn(r, 'shop/Deployment/cart', podNamed(r, CART_POD)).untold }).toStrictEqual({
      through: ['shop/waypoint ', 'shop/waypoint cart', 'shop/waypoint-b legacy'],
      untold: [],
    });
  });

  // A Pod targetRef with no namespace, or an empty one, names the pod of that name in the slice's namespace, and its
  // endpoint's address is kept as for any endpoint that names a pod.
  it.each<[string, NonNullable<V1Endpoint['targetRef']>]>([
    ['with no namespace', { kind: 'Pod', name: CART_POD }],
    ['with an empty namespace', { kind: 'Pod', namespace: '', name: CART_POD }],
  ])(
    "an endpoint whose Pod targetRef names cart's pod %s, at recommender's address: cart keeps its way through waypoint-b to legacy, and frontend into recommender is not refused for certain",
    (_name, targetRef) => {
      const r = namingAtRecommendersAddress(targetRef);

      expect({ cart: cartThrough(r), intoRecommender: intoRecommender(r) }).toStrictEqual({
        cart: ['shop/waypoint ', 'shop/waypoint cart', 'shop/waypoint-b legacy'],
        intoRecommender: FRONTEND_NOT_CERTAIN,
      });
    },
  );

  // A pod named at its own address is reached as the endpoint names it, so the address adds nothing.
  it('an endpoint that names recommender at its own address leaves recommender nothing untold', () => {
    const r = namingAtRecommendersAddress(podOfShop(RECOMMENDER_POD));

    expect(ambientWaysIn(r, RECOMMENDER, podNamed(r, RECOMMENDER_POD)).untold).toStrictEqual([]);
  });
});

// Where netatlas reads every kind and can tell every waypoint, or the cluster serves no Gateway API, a caller that
// every way into recommender refuses is refused for certain, beside the objects a cluster holds anyway: the slices the
// controller of recommender's Service writes, which name its pod at its own address, ready or not and in another
// spelling of it; the API server's own slice, at the node's address; and a ServiceEntry with resolution NONE whose
// addresses cover no pod's.
describe('refusals that stay certain', () => {
  const API_SERVER = service('default', 'kubernetes', {}, { component: 'apiserver', provider: 'kubernetes' });
  const PARTNER_API = serviceEntry('shop', 'partner-api', { hosts: ['api.partner.example'], addresses: ['203.0.113.0/24'], ports: [{ number: 443, name: 'tls', protocol: 'TLS' }], resolution: 'NONE' });
  const NAMING_RECOMMENDER = { kind: 'Pod', namespace: 'shop', name: RECOMMENDER_POD };
  /** `r` with those objects, recommender's pod at an address of each family, and the slices as read. */
  const asAClusterHolds = (r: ClusterResources): ClusterResources =>
    withEndpointSlices(
      withServiceEntries(withServices(withPodIps(r, RECOMMENDER_POD, ['10.244.1.7', 'fd00:10:244::7']), API_SERVER), PARTNER_API),
      trimEndpointSlice(sliceFor('shop', 'recommender-x7k2p', 'recommender', 'IPv4', [{ addresses: ['10.244.1.7'], targetRef: NAMING_RECOMMENDER, conditions: { ready: true } }])),
      trimEndpointSlice(sliceFor('shop', 'recommender-q4m8n', 'recommender', 'IPv6', [{ addresses: ['FD00:10:244:0:0:0:0:7'], targetRef: NAMING_RECOMMENDER, conditions: { ready: false } }])),
      trimEndpointSlice(sliceFor('default', 'kubernetes', 'kubernetes', 'IPv4', [{ addresses: ['172.18.0.3'] }])),
    );

  it.each<[string, ClusterResources, { refused: string[]; waysDisagree: string[] }]>([
    ["recommender's Service and pods on the waypoint, whose DENY refuses frontend", asAClusterHolds(withPolicies(WAYPOINT_FOR_ALL, WAYPOINT_DENY_FRONTEND)), { refused: [FRONTEND], waysDisagree: [] }],
    [
      "recommender's Service and pods on the waypoint, and a selector ALLOW of frontend alone at the pods, which see the waypoint's identity",
      asAClusterHolds(withPolicies(WAYPOINT_FOR_ALL, RECOMMENDER_FRONTEND)),
      {
        refused: [
          'ingress/Deployment/gateway',
          'kube-system/Deployment/coredns',
          'payments/Deployment/api',
          'payments/Deployment/postgres',
          'shop/Deployment/cart',
          FRONTEND,
          'shop/Deployment/waypoint',
        ],
        waysDisagree: [],
      },
    ],
    [
      "recommender's Service and pods on no waypoint, and a selector DENY of frontend at the pods",
      asAClusterHolds(withPolicies(recommenderWithoutWaypoint(WAYPOINT_FOR_ALL), RECOMMENDER_DENY_FRONTEND)),
      { refused: [FRONTEND], waysDisagree: [] },
    ],
    [
      "recommender's pods in a cluster that serves no Gateway API, and a selector DENY of frontend at the pods",
      asAClusterHolds({ ...withPolicies(AMBIENT_SHOP, RECOMMENDER_DENY_FRONTEND), gateways: 'not-installed', gatewayClasses: 'not-installed' }),
      { refused: [FRONTEND], waysDisagree: [] },
    ],
  ])('into recommender, %s: each caller refused every way is refused for certain', (_name, r, expected) => expect(intoRecommender(r)).toStrictEqual(expected));
});

/**
 * An object as a list or a watch of the API gives it: its creationTimestamp is the text the API sends, which
 * client-node's type calls a Date, so the object is handed over as the trim receives it.
 */
const asListed = (o: object): KubernetesObject => o as KubernetesObject;

/**
 * The Ingress shop/storefront as the API returns it, its class named by the older annotation alone: a rule for
 * shop.example.com with a path to a Service by port number, one by port name and one to a bucket, a rule with no http,
 * a default backend, two TLS entries and two addresses in its status.
 */
const storefrontIngress = (): V1Ingress => ({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: {
    name: 'storefront',
    namespace: 'shop',
    uid: '8e2b4d71-6a3c-4f95-b0d8-1c7e5a9f3b26',
    resourceVersion: '50633',
    labels: { app: 'storefront' },
    annotations: { 'kubernetes.io/ingress.class': 'nginx', 'nginx.ingress.kubernetes.io/rewrite-target': '/' },
    managedFields: [{ manager: 'kubectl-client-side-apply', operation: 'Update', apiVersion: 'networking.k8s.io/v1' }],
  },
  spec: {
    defaultBackend: { service: { name: 'fallback', port: { number: 8080 } } },
    tls: [{ hosts: ['shop.example.com'], secretName: 'shop-tls' }, { hosts: ['static.example.com'], secretName: 'static-tls' }],
    rules: [
      {
        host: 'shop.example.com',
        http: {
          paths: [
            { path: '/', pathType: 'Prefix', backend: { service: { name: 'storefront', port: { number: 80 } } } },
            { path: '/api', pathType: 'Exact', backend: { service: { name: 'api', port: { name: 'http' } } } },
            { path: '/assets', pathType: 'ImplementationSpecific', backend: { resource: { apiGroup: 'storage.example.com', kind: 'StorageBucket', name: 'static-assets' } } },
          ],
        },
      },
      { host: 'static.example.com' },
    ],
  },
  status: { loadBalancer: { ingress: [{ ip: '198.51.100.7', ports: [{ port: 443, protocol: 'TCP' }] }, { hostname: 'ingress.example.net' }] } },
});

// An Ingress is a way in from outside the cluster: its class, each host and path with where it sends requests, its
// default backend, whether it serves TLS and the addresses its controller gives are kept. Kubernetes still honours the
// older class annotation where the field is absent; a rule with no http is kept with no paths, which differs from an
// empty list of them.
it('keeps what a way in reads of an Ingress, its class from the older annotation', () =>
  expect(trimIngress(storefrontIngress())).toStrictEqual({
    namespace: 'shop',
    name: 'storefront',
    className: 'nginx',
    rules: [
      {
        host: 'shop.example.com',
        paths: [
          { path: '/', pathType: 'Prefix', backend: { service: 'storefront', port: 80 } },
          { path: '/api', pathType: 'Exact', backend: { service: 'api', port: 'http' } },
          { path: '/assets', pathType: 'ImplementationSpecific', backend: { resource: 'StorageBucket static-assets' } },
        ],
      },
      { host: 'static.example.com', paths: null },
    ],
    defaultBackend: { service: 'fallback', port: 8080 },
    tlsHosts: ['shop.example.com', 'static.example.com'],
    addresses: ['198.51.100.7', 'ingress.example.net'],
  }));

// A TLS entry that names no host covers every host of the Ingress, the wildcard of its controller's load balancer, so
// it is kept as `*`. An Ingress with no TLS entry serves no HTTPS, which an empty list would not say apart from an
// entry with no host.
it.each<[string, V1Ingress['spec'], readonly string[] | null]>([
  ['an entry with hosts and one with none', { tls: [{ hosts: ['a.example.com'], secretName: 'a' }, { secretName: 'all' }] }, ['a.example.com', '*']],
  ['no TLS entry', {}, null],
  ['an empty list of TLS entries', { tls: [] }, null],
])("keeps the hosts of an Ingress's TLS entries: %s", (_case, spec, expected) => {
  const ingress = storefrontIngress();
  expect(trimIngress({ ...ingress, spec: { rules: ingress.spec?.rules, ...spec } }).tlsHosts).toStrictEqual(expected);
});

it("takes an Ingress's class from its ingressClassName over the older annotation", () => {
  const ingress = storefrontIngress();

  expect(trimIngress({ ...ingress, spec: { ...ingress.spec, ingressClassName: 'internal' } }).className).toBe('internal');
});

/** The IngressClass nginx as the API returns it, with these annotations. */
const nginxClass = (annotations: Record<string, string>): V1IngressClass => ({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'IngressClass',
  metadata: { name: 'nginx', uid: '1f7c9e24-5b3a-4d86-9e02-7a4c6b8d0f53', resourceVersion: '1204', annotations, managedFields: [{ manager: 'helm', operation: 'Update' }] },
  spec: { controller: 'k8s.io/ingress-nginx' },
});

// An Ingress that names no class is taken by the class marked as the cluster's default.
it.each<[string, Record<string, string>, { name: string; controller: string; isDefault: boolean }]>([
  ['marked as the default', { 'ingressclass.kubernetes.io/is-default-class': 'true' }, { name: 'nginx', controller: 'k8s.io/ingress-nginx', isDefault: true }],
  ['not marked', {}, { name: 'nginx', controller: 'k8s.io/ingress-nginx', isDefault: false }],
])('keeps an IngressClass and whether it is %s', (_case, annotations, expected) => expect(trimIngressClass(nginxClass(annotations))).toStrictEqual(expected));

/** The parent every route of these rows names: the Gateway public of the route's namespace, its group and kind filled. */
const PUBLIC_OF_SHOP = { group: 'gateway.networking.k8s.io', kind: 'Gateway', namespace: 'shop', name: 'public' };

/**
 * The HTTPRoute shop/storefront as the API returns it, its parent named by name alone: a rule with no matches and a
 * backend named by name and port alone, a rule that redirects, and the status its controller wrote, with messages.
 */
const STOREFRONT_ROUTE = {
  apiVersion: 'gateway.networking.k8s.io/v1',
  kind: 'HTTPRoute',
  metadata: {
    name: 'storefront',
    namespace: 'shop',
    uid: '5c8e1a93-7d2f-4b46-a1e9-3f6b0d8c2a57',
    resourceVersion: '50740',
    generation: 1,
    creationTimestamp: '2026-12-01T09:30:00Z',
    labels: { app: 'storefront' },
    managedFields: [{ manager: 'kubectl', operation: 'Update' }],
  },
  spec: {
    parentRefs: [{ name: 'public' }],
    hostnames: ['shop.example.com'],
    rules: [
      { backendRefs: [{ name: 'web', port: 80 }] },
      { matches: [{ path: { type: 'PathPrefix', value: '/old' } }], filters: [{ type: 'RequestRedirect', requestRedirect: { hostname: 'new.example.com', statusCode: 301 } }] },
    ],
  },
  status: {
    parents: [
      {
        parentRef: { group: 'gateway.networking.k8s.io', kind: 'Gateway', name: 'public' },
        controllerName: 'istio.io/gateway-controller',
        conditions: [
          { type: 'Accepted', status: 'True', reason: 'Accepted', message: 'Route was valid', lastTransitionTime: '2026-12-01T09:30:02Z', observedGeneration: 1 },
          { type: 'ResolvedRefs', status: 'True', reason: 'ResolvedRefs', message: 'All references resolved', lastTransitionTime: '2026-12-01T09:30:02Z', observedGeneration: 1 },
        ],
      },
    ],
  },
};

// A route that leaves out its parent's group, kind or namespace, a backend's group, kind, namespace or weight, or its
// matches, means what the Gateway API's defaults give, so those are filled in. Of its status only whether each parent
// accepted it and resolved its backends is kept, without the messages.
it("keeps what a way in reads of an HTTPRoute, with the Gateway API's defaults filled in", () =>
  expect(trimRoute('HTTPRoute', asListed(STOREFRONT_ROUTE))).toStrictEqual({
    kind: 'HTTPRoute',
    namespace: 'shop',
    name: 'storefront',
    createdAt: '2026-12-01T09:30:00Z',
    parentRefs: [PUBLIC_OF_SHOP],
    hostnames: ['shop.example.com'],
    rules: [
      {
        matches: [{ path: { type: 'PathPrefix', value: '/' }, headers: [], queryParams: [] }],
        backendRefs: [{ group: '', kind: 'Service', namespace: 'shop', name: 'web', port: 80, weight: 1 }],
        redirect: false,
      },
      { matches: [{ path: { type: 'PathPrefix', value: '/old' }, headers: [], queryParams: [] }], backendRefs: [], redirect: true },
    ],
    parents: [{ parentRef: PUBLIC_OF_SHOP, accepted: { status: 'True', reason: 'Accepted' }, resolvedRefs: { status: 'True', reason: 'ResolvedRefs' } }],
    defaultGateways: false,
  }));

// A path with no type is a prefix, and a header or query match with no type an exact one, as the Gateway API defaults
// them; the method is kept as written. The value a header or query parameter must have may be a shared key, and no
// page shows it, so only its digest is kept: enough to tell two matches apart.
it("keeps an HTTPRoute match's path and method, and a digest of each header and query parameter value, with their default types", () =>
  expect(
    trimRoute(
      'HTTPRoute',
      asListed({
        ...STOREFRONT_ROUTE,
        spec: {
          ...STOREFRONT_ROUTE.spec,
          rules: [
            {
              matches: [
                {
                  path: { value: '/cart' },
                  headers: [
                    { name: 'x-canary', value: '1' },
                    { type: 'RegularExpression', name: 'x-user', value: 'a.*' },
                  ],
                  queryParams: [{ name: 'debug', value: 'on' }],
                  method: 'POST',
                },
              ],
              backendRefs: [{ name: 'cart', port: 8080 }],
            },
          ],
        },
      }),
    ).rules,
  ).toStrictEqual([
    {
      matches: [
        {
          path: { type: 'PathPrefix', value: '/cart' },
          headers: ['Exact x-canary sha256:6b86b273ff34fce1', 'RegularExpression x-user sha256:9919aa164e8d3371'],
          queryParams: ['Exact debug sha256:b8d31e852725afb1'],
          method: 'POST',
        },
      ],
      backendRefs: [{ group: '', kind: 'Service', namespace: 'shop', name: 'cart', port: 8080, weight: 1 }],
      redirect: false,
    },
  ]));

// A route that asks for the cluster's default Gateways attaches to them without naming a parent.
it('keeps whether a route attaches to the default Gateways', () =>
  expect(trimRoute('HTTPRoute', asListed({ ...STOREFRONT_ROUTE, spec: { ...STOREFRONT_ROUTE.spec, useDefaultGateways: 'All' } })).defaultGateways).toBe(true));

// A GRPCRoute matches a service and a method, an exact match when no type is given.
it("keeps a GRPCRoute match's service and method as an exact gRPC match", () =>
  expect(
    trimRoute(
      'GRPCRoute',
      asListed({
        apiVersion: 'gateway.networking.k8s.io/v1',
        kind: 'GRPCRoute',
        metadata: { name: 'cart', namespace: 'shop', resourceVersion: '50811', creationTimestamp: '2026-12-01T10:00:00Z' },
        spec: { parentRefs: [{ name: 'public' }], rules: [{ matches: [{ method: { service: 'shop.Cart', method: 'Get' } }], backendRefs: [{ name: 'cart', port: 9090 }] }] },
      }),
    ).rules,
  ).toStrictEqual([
    {
      matches: [{ grpc: { type: 'Exact', service: 'shop.Cart', method: 'Get' }, headers: [], queryParams: [] }],
      backendRefs: [{ group: '', kind: 'Service', namespace: 'shop', name: 'cart', port: 9090, weight: 1 }],
      redirect: false,
    },
  ]));

// The digest is `sha256:` and the first 16 hex characters of the SHA-256 of the text, worked out apart from the code.
it.each([
  ['a header value', 'VALUE-OF-A-KEY', 'sha256:f4be5e37695fae84'],
  ['a regular expression', '/old/.*', 'sha256:e2bfbd67b608688b'],
])('the digest of %s is sha256 and 16 hex characters of its SHA-256', (_case, text, expected) => expect(digestOf(text)).toBe(expected));

/** shop/storefront with these rules in place of its own, as the API returns it. */
const storefrontWithRules = (rules: readonly object[]): KubernetesObject => asListed({ ...STOREFRONT_ROUTE, spec: { ...STOREFRONT_ROUTE.spec, rules } });

// A regular expression the path must match is kept only as its digest, like a header's value; a prefix or an exact path
// is kept as written, since the pages show it.
it.each([
  ['a regular expression, as its digest', 'RegularExpression', '^/api/v[0-9]+/.*', 'sha256:dbf6192f2b357312'],
  ['a prefix, as written', 'PathPrefix', '/api', '/api'],
  ['an exact path, as written', 'Exact', '/api/health', '/api/health'],
])('keeps an HTTPRoute path that is %s', (_case, type, value, kept) =>
  expect(trimRoute('HTTPRoute', storefrontWithRules([{ matches: [{ path: { type, value } }], backendRefs: [{ name: 'api', port: 8080 }] }])).rules).toStrictEqual([
    { matches: [{ path: { type, value: kept }, headers: [], queryParams: [] }], backendRefs: [{ group: '', kind: 'Service', namespace: 'shop', name: 'api', port: 8080, weight: 1 }], redirect: false },
  ]));

// A GRPCRoute that matches its service and method by regular expression keeps the digest of each in place of the
// expression, and of its header values.
it("keeps a GRPCRoute match of type RegularExpression as the digests of its service, its method and its header's value", () =>
  expect(
    trimRoute(
      'GRPCRoute',
      asListed({
        apiVersion: 'gateway.networking.k8s.io/v1',
        kind: 'GRPCRoute',
        metadata: { name: 'orders', namespace: 'shop', resourceVersion: '50822', creationTimestamp: '2026-12-01T10:05:00Z' },
        spec: {
          parentRefs: [{ name: 'public' }],
          rules: [
            {
              matches: [{ method: { type: 'RegularExpression', service: 'shop[.](Cart|Order)', method: 'Get.*' }, headers: [{ name: 'x-api-key', value: 'VALUE-OF-A-KEY' }] }],
              backendRefs: [{ name: 'orders', port: 9090 }],
            },
          ],
        },
      }),
    ).rules,
  ).toStrictEqual([
    {
      matches: [{ grpc: { type: 'RegularExpression', service: 'sha256:c24e54a452b0e369', method: 'sha256:1779c4978b724345' }, headers: ['Exact x-api-key sha256:f4be5e37695fae84'], queryParams: [] }],
      backendRefs: [{ group: '', kind: 'Service', namespace: 'shop', name: 'orders', port: 9090, weight: 1 }],
      redirect: false,
    },
  ]));

// A RequestMirror filter sends a copy of each request to its backend, whose answer is dropped: that workload still gets
// requests from outside. Its backend gets the defaults a backendRef gets, the weight among them.
it("keeps the backend of each RequestMirror filter of an HTTPRoute rule as a mirror, with the Gateway API's defaults filled in", () =>
  expect(
    trimRoute(
      'HTTPRoute',
      storefrontWithRules([
        {
          backendRefs: [{ name: 'web', port: 80 }],
          filters: [
            { type: 'RequestMirror', requestMirror: { backendRef: { name: 'shadow', port: 8080 } } },
            { type: 'RequestMirror', requestMirror: { backendRef: { group: '', kind: 'Service', namespace: 'audit', name: 'recorder', port: 9000 }, percent: 10 } },
          ],
        },
        { matches: [{ path: { type: 'PathPrefix', value: '/cart' } }], backendRefs: [{ name: 'cart', port: 8080 }] },
      ]),
    ).rules,
  ).toStrictEqual([
    {
      matches: [{ path: { type: 'PathPrefix', value: '/' }, headers: [], queryParams: [] }],
      backendRefs: [{ group: '', kind: 'Service', namespace: 'shop', name: 'web', port: 80, weight: 1 }],
      redirect: false,
      mirrors: [
        { group: '', kind: 'Service', namespace: 'shop', name: 'shadow', port: 8080, weight: 1 },
        { group: '', kind: 'Service', namespace: 'audit', name: 'recorder', port: 9000, weight: 1 },
      ],
    },
    { matches: [{ path: { type: 'PathPrefix', value: '/cart' }, headers: [], queryParams: [] }], backendRefs: [{ group: '', kind: 'Service', namespace: 'shop', name: 'cart', port: 8080, weight: 1 }], redirect: false },
  ]));

// Only a RequestRedirect filter answers in place of the backends: a rule that changes headers or rewrites the path still
// sends its requests on.
it('reads a rule whose filters change headers and rewrite the path as one that does not redirect', () =>
  expect(
    trimRoute(
      'HTTPRoute',
      storefrontWithRules([
        {
          backendRefs: [{ name: 'web', port: 80 }],
          filters: [
            { type: 'RequestHeaderModifier', requestHeaderModifier: { set: [{ name: 'x-from', value: 'edge' }] } },
            { type: 'URLRewrite', urlRewrite: { path: { type: 'ReplacePrefixMatch', replacePrefixMatch: '/' } } },
          ],
        },
      ]),
    ).rules,
  ).toStrictEqual([
    { matches: [{ path: { type: 'PathPrefix', value: '/' }, headers: [], queryParams: [] }], backendRefs: [{ group: '', kind: 'Service', namespace: 'shop', name: 'web', port: 80, weight: 1 }], redirect: false },
  ]));

// A route that admits only requests carrying a shared key: the key's value reaches no page and no browser, while the
// header's name still does.
it("keeps nothing of an HTTPRoute's header or query parameter value as written, and keeps the header's name", () => {
  const text = JSON.stringify(
    trimRoute(
      'HTTPRoute',
      storefrontWithRules([
        {
          matches: [{ path: { type: 'PathPrefix', value: '/admin' }, headers: [{ name: 'x-api-key', value: 'VALUE-OF-A-KEY' }], queryParams: [{ name: 'access', value: 'VALUE-OF-A-QUERY' }] }],
          backendRefs: [{ name: 'admin', port: 8080 }],
        },
      ]),
    ),
  );

  expect([text.includes('VALUE-OF-A-KEY'), text.includes('VALUE-OF-A-QUERY'), text.includes('x-api-key')]).toStrictEqual([false, false, true]);
});

/**
 * Istio's Gateway istio-ingress/public as the API returns it: a server on port 80 that sends every request to HTTPS, and
 * one on port 443 that passes TLS through by its server name, bound to one address.
 */
const ISTIO_PUBLIC = {
  apiVersion: 'networking.istio.io/v1',
  kind: 'Gateway',
  metadata: { name: 'public', namespace: 'istio-ingress', uid: '9d3f7b20-4e1a-4c58-8b6d-2a0e5c7f9d14', resourceVersion: '50902', managedFields: [{ manager: 'kubectl', operation: 'Update' }] },
  spec: {
    selector: { istio: 'ingressgateway' },
    servers: [
      { port: { number: 80, name: 'http', protocol: 'HTTP' }, hosts: ['shop/*.example.com'], tls: { httpsRedirect: true } },
      { port: { number: 443, name: 'tls', protocol: 'TLS' }, hosts: ['*.mesh.example.com'], tls: { mode: 'AUTO_PASSTHROUGH' }, bind: '10.0.0.9' },
    ],
  },
};

it("keeps what a way in reads of Istio's Gateway: its selector and each server's port, protocol, hosts, bind and TLS", () =>
  expect(trimIstioGateway(asListed(ISTIO_PUBLIC))).toStrictEqual({
    namespace: 'istio-ingress',
    name: 'public',
    selector: { istio: 'ingressgateway' },
    servers: [
      { port: 80, protocol: 'HTTP', hosts: ['shop/*.example.com'], httpsRedirect: true },
      { port: 443, protocol: 'TLS', hosts: ['*.mesh.example.com'], bind: '10.0.0.9', tlsMode: 'AUTO_PASSTHROUGH', httpsRedirect: false },
    ],
  }));

// With no selector Istio's Gateway selects no pod by labels, which differs from an empty selector.
it("keeps no selector of Istio's Gateway that names none", () => {
  const { selector: _selector, ...spec } = ISTIO_PUBLIC.spec;

  expect(trimIstioGateway(asListed({ ...ISTIO_PUBLIC, spec: { servers: [spec.servers[0]] } }))).toStrictEqual({
    namespace: 'istio-ingress',
    name: 'public',
    servers: [{ port: 80, protocol: 'HTTP', hosts: ['shop/*.example.com'], httpsRedirect: true }],
  });
});

/**
 * The VirtualService shop/storefront as the API returns it, with no gateways and exported to its own namespace: HTTP
 * routes with a match on headers, method and letter case, one with a match on the caller's labels, a redirect, a fixed
 * answer and a delegate that names no namespace; a TLS route by server name and a TCP route through one gateway.
 */
const STOREFRONT_VS = {
  apiVersion: 'networking.istio.io/v1',
  kind: 'VirtualService',
  metadata: { name: 'storefront', namespace: 'shop', uid: '2e6a8c41-9f3b-4d07-a5c2-8b1d4f6e0a39', resourceVersion: '51015', managedFields: [{ manager: 'kubectl', operation: 'Update' }] },
  spec: {
    hosts: ['shop.example.com'],
    exportTo: ['.'],
    http: [
      {
        match: [{ uri: { prefix: '/api' }, headers: { 'x-canary': { exact: '1' } }, method: { exact: 'GET' }, ignoreUriCase: true, port: 80 }],
        route: [
          { destination: { host: 'api.shop.svc.cluster.local', subset: 'v2', port: { number: 8080 } }, weight: 90 },
          { destination: { host: 'api' }, weight: 10 },
        ],
        timeout: '5s',
      },
      { match: [{ sourceLabels: { app: 'frontend' }, uri: { exact: '/cart' } }], route: [{ destination: { host: 'cart' } }] },
      { match: [{ uri: { regex: '/old/.*' } }], redirect: { uri: '/new' } },
      { match: [{ uri: { prefix: '/down' } }], directResponse: { status: 503 } },
      { delegate: { name: 'shop-routes' } },
    ],
    tls: [{ match: [{ port: 443, sniHosts: ['secure.example.com'] }], route: [{ destination: { host: 'secure', port: { number: 8443 } } }] }],
    tcp: [{ match: [{ port: 5432, gateways: ['istio-ingress/public'] }], route: [{ destination: { host: 'postgres.payments.svc.cluster.local', port: { number: 5432 } } }] }],
  },
};

// A VirtualService that names no gateway serves the mesh alone. Each match keeps what decides which requests it takes:
// the conditions a way in shows by name, in one order, each with the digest of what it asks, and apart from them the
// ones about the caller, which netatlas does not read. A regular expression the path must match is kept as its digest.
// A delegate with no namespace names one of the VirtualService's own.
it('keeps what a way in reads of a VirtualService: its gateways, exports, matches, destinations and actions', () =>
  expect(trimVirtualService(asListed(STOREFRONT_VS))).toStrictEqual({
    namespace: 'shop',
    name: 'storefront',
    hosts: ['shop.example.com'],
    gateways: ['mesh'],
    exportTo: ['.'],
    http: [
      {
        matches: [
          {
            uri: { kind: 'prefix', value: '/api' },
            port: 80,
            gateways: [],
            sniHosts: [],
            others: ['headers sha256:572f292747215400', 'method sha256:44b82c7fdcca8550', 'letter case sha256:b5bea41b6c623f7c'],
            unread: [],
          },
        ],
        destinations: [
          { host: 'api.shop.svc.cluster.local', subset: 'v2', port: 8080, weight: 90 },
          { host: 'api', weight: 10 },
        ],
        action: 'route',
      },
      { matches: [{ uri: { kind: 'exact', value: '/cart' }, gateways: [], sniHosts: [], others: [], unread: ['source labels'] }], destinations: [{ host: 'cart' }], action: 'route' },
      { matches: [{ uri: { kind: 'regex', value: 'sha256:e2bfbd67b608688b' }, gateways: [], sniHosts: [], others: [], unread: [] }], destinations: [], action: 'redirect' },
      { matches: [{ uri: { kind: 'prefix', value: '/down' }, gateways: [], sniHosts: [], others: [], unread: [] }], destinations: [], action: 'direct-response' },
      { matches: [], destinations: [], action: 'delegate', delegate: { namespace: 'shop', name: 'shop-routes' } },
    ],
    tls: [{ matches: [{ port: 443, gateways: [], sniHosts: ['secure.example.com'], others: [], unread: [] }], destinations: [{ host: 'secure', port: 8443 }], action: 'route' }],
    tcp: [
      {
        matches: [{ port: 5432, gateways: ['istio-ingress/public'], sniHosts: [], others: [], unread: [] }],
        destinations: [{ host: 'postgres.payments.svc.cluster.local', port: 5432 }],
        action: 'route',
      },
    ],
  }));

/** shop/storefront bound to istio-ingress/public with these HTTP routes and nothing else, as the API returns it. */
const storefrontVsWithHttp = (http: readonly object[]): KubernetesObject =>
  asListed({ ...STOREFRONT_VS, spec: { hosts: ['shop.example.com'], gateways: ['istio-ingress/public'], http } });

/** The `others` of each match of each HTTP route of the VirtualService as kept. */
const othersOf = (o: KubernetesObject): readonly (readonly string[])[][] => trimVirtualService(o).http.map((r) => r.matches.map((m) => m.others));

// A regular expression the path must match is kept as its digest; a prefix or an exact path as written, since the
// pages show it.
it.each([
  ['a regular expression, as its digest', { regex: '/old/.*' }, { kind: 'regex', value: 'sha256:e2bfbd67b608688b' }],
  ['a prefix, as written', { prefix: '/api' }, { kind: 'prefix', value: '/api' }],
  ['an exact path, as written', { exact: '/api/health' }, { kind: 'exact', value: '/api/health' }],
])('keeps a VirtualService uri that is %s', (_case, uri, kept) =>
  expect(trimVirtualService(storefrontVsWithHttp([{ match: [{ uri }], route: [{ destination: { host: 'api' } }] }])).http[0]?.matches).toStrictEqual([
    { uri: kept, gateways: [], sniHosts: [], others: [], unread: [] },
  ]));

// Two rules that differ only in what a condition asks take different requests, so what each keeps must differ: a later
// rule is then not read as one an earlier rule always takes first.
it.each([
  ["a header's value", { headers: { 'x-tenant': { exact: 'a' } } }, { headers: { 'x-tenant': { exact: 'b' } } }, 'headers sha256:6e8a2d935a11a94e', 'headers sha256:e29f7a6854982711'],
  ["the method's value", { method: { exact: 'GET' } }, { method: { exact: 'POST' } }, 'method sha256:44b82c7fdcca8550', 'method sha256:c33b5c4c76766f80'],
  ["the authority's value", { authority: { exact: 'shop.example.com' } }, { authority: { exact: 'admin.example.com' } }, 'authority sha256:f2ba97c2eca3acaf', 'authority sha256:90e3e9251d77118e'],
  ["a query parameter's value", { queryParams: { debug: { exact: 'on' } } }, { queryParams: { debug: { exact: 'off' } } }, 'query parameters sha256:aa4a8b36842c3297', 'query parameters sha256:eb884f2e4d7c6eb3'],
  ["the scheme's value", { scheme: { exact: 'https' } }, { scheme: { exact: 'http' } }, 'scheme sha256:b5f1dfc147747c63', 'scheme sha256:d17f0bbba73ea977'],
])('keeps different conditions for two VirtualService matches that differ only in %s', (_case, first, second, keptFirst, keptSecond) =>
  expect(
    othersOf(
      storefrontVsWithHttp([
        { match: [{ uri: { prefix: '/api' }, ...first }], route: [{ destination: { host: 'frontend' } }] },
        { match: [{ uri: { prefix: '/api' }, ...second }], route: [{ destination: { host: 'cart' } }] },
      ]),
    ),
  ).toStrictEqual([[[keptFirst]], [[keptSecond]]]));

// Two matches that ask the same keep the same conditions, whatever order the object as written gives its keys in.
it.each([
  ['headers in another order', { headers: { 'x-tenant': { exact: 'a' }, 'x-region': { prefix: 'eu' } } }, { headers: { 'x-region': { prefix: 'eu' }, 'x-tenant': { exact: 'a' } } }, 'headers sha256:90e9a06da5c46f94'],
  ['query parameters in another order', { queryParams: { lang: { prefix: 'en' }, debug: { exact: 'on' } } }, { queryParams: { debug: { exact: 'on' }, lang: { prefix: 'en' } } }, 'query parameters sha256:951ebe0912332971'],
  ['the same method', { method: { exact: 'GET' } }, { method: { exact: 'GET' } }, 'method sha256:44b82c7fdcca8550'],
  ['the same authority', { authority: { exact: 'shop.example.com' } }, { authority: { exact: 'shop.example.com' } }, 'authority sha256:f2ba97c2eca3acaf'],
  ['the same scheme', { scheme: { exact: 'https' } }, { scheme: { exact: 'https' } }, 'scheme sha256:b5f1dfc147747c63'],
])('keeps equal conditions for two VirtualService matches that ask for %s', (_case, first, second, kept) =>
  expect(
    othersOf(
      storefrontVsWithHttp([
        { match: [{ uri: { prefix: '/api' }, ...first }], route: [{ destination: { host: 'frontend' } }] },
        { match: [{ uri: { prefix: '/api' }, ...second }], route: [{ destination: { host: 'cart' } }] },
      ]),
    ),
  ).toStrictEqual([[[kept]], [[kept]]]));

// A VirtualService that admits only requests carrying a shared key: the key's value reaches no page and no browser,
// while the header condition itself is still kept.
it("keeps nothing of a VirtualService's header value as written, and keeps its header condition", () => {
  const text = JSON.stringify(trimVirtualService(storefrontVsWithHttp([{ match: [{ uri: { prefix: '/admin' }, headers: { 'x-api-key': { exact: 'VALUE-OF-A-KEY' } } }], route: [{ destination: { host: 'admin' } }] }])));

  expect([text.includes('VALUE-OF-A-KEY'), text.includes('"headers sha256:')]).toStrictEqual([false, true]);
});

// Istio sends a copy of each request to `mirror` and to the destination of each entry of `mirrors`, and drops their
// answers: those workloads still get requests from outside. Both are kept, in that order.
it.each([
  [
    'mirror',
    { mirror: { host: 'shadow', subset: 'v1', port: { number: 8080 } }, mirrorPercentage: { value: 50 } },
    { mirrors: [{ host: 'shadow', subset: 'v1', port: 8080 }] },
  ],
  ['mirrors', { mirrors: [{ destination: { host: 'shadow-2' }, percentage: { value: 10 } }, { destination: { host: 'recorder.audit.svc.cluster.local', port: { number: 9000 } } }] }, { mirrors: [{ host: 'shadow-2' }, { host: 'recorder.audit.svc.cluster.local', port: 9000 }] }],
  ['both mirror and mirrors', { mirror: { host: 'shadow' }, mirrors: [{ destination: { host: 'shadow-2' } }] }, { mirrors: [{ host: 'shadow' }, { host: 'shadow-2' }] }],
  ['neither', {}, {}],
])('keeps the mirrors of a VirtualService route with %s', (_case, written, kept) =>
  expect(trimVirtualService(storefrontVsWithHttp([{ route: [{ destination: { host: 'frontend' } }], ...written }])).http).toStrictEqual([
    { matches: [], destinations: [{ host: 'frontend' }], action: 'route', ...kept },
  ]));

// A weight of 0 sends that destination no request, which differs from a destination that names no weight.
it('keeps a VirtualService destination of weight 0 with its weight', () =>
  expect(
    trimVirtualService(
      storefrontVsWithHttp([
        {
          route: [
            { destination: { host: 'frontend' }, weight: 100 },
            { destination: { host: 'frontend-canary' }, weight: 0 },
          ],
        },
      ]),
    ).http[0]?.destinations,
  ).toStrictEqual([
    { host: 'frontend', weight: 100 },
    { host: 'frontend-canary', weight: 0 },
  ]));

// Access reads of a role only its rules, its kind, namespace and name, and whether Kubernetes or a cloud provider made
// it; of a binding, the role it names and its subjects. Everything else of each object is dropped before it is kept.
describe('Roles and bindings, as netatlas keeps them', () => {
  /** A Role or ClusterRole as the API returns it, with fields netatlas drops. */
  const roleObject = (kind: 'Role' | 'ClusterRole', namespace: string | undefined, name: string, rules: V1PolicyRule[] | undefined, labels: Record<string, string> = {}): V1Role => ({
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind,
    metadata: {
      name,
      ...(namespace === undefined ? {} : { namespace }),
      uid: '3f1c2a7e-5b6d-4e8f-9a0b-1c2d3e4f5a6b',
      resourceVersion: '7710',
      labels,
      annotations: { 'kubectl.kubernetes.io/last-applied-configuration': '{}' },
      managedFields: [{ manager: 'kubectl-client-side-apply', operation: 'Update', apiVersion: 'rbac.authorization.k8s.io/v1' }],
    },
    ...(rules === undefined ? {} : { rules }),
  });

  /** A RoleBinding or ClusterRoleBinding as the API returns it. */
  const bindingObject = (
    kind: 'RoleBinding' | 'ClusterRoleBinding',
    namespace: string | undefined,
    name: string,
    roleRef: { kind: string; name: string },
    subjects: { kind: string; name: string; apiGroup?: string; namespace?: string }[] | undefined,
  ): V1RoleBinding => ({
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind,
    metadata: {
      name,
      ...(namespace === undefined ? {} : { namespace }),
      uid: '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a',
      managedFields: [{ manager: 'kubectl-client-side-apply', operation: 'Update', apiVersion: 'rbac.authorization.k8s.io/v1' }],
    },
    roleRef: { apiGroup: 'rbac.authorization.k8s.io', ...roleRef },
    ...(subjects === undefined ? {} : { subjects }),
  });

  /** A rule whose one verb tells it from the others: the verbs v0, v1, and so on. */
  const numbered = (count: number): V1PolicyRule[] => Array.from({ length: count }, (_, i) => ({ apiGroups: [''], resources: ['pods'], verbs: [`v${i}`] }));

  it('keeps of a Role its kind, namespace, name and rules, each rule with all five lists', () =>
    expect(
      trimRole(
        roleObject('Role', 'shop', 'deployer', [
          { apiGroups: ['apps'], resources: ['deployments'], verbs: ['create', 'patch'] },
          { apiGroups: [''], resources: ['secrets'], verbs: ['get'], resourceNames: ['db-password'] },
        ], { app: 'x' }),
        'Role',
      ),
    ).toStrictEqual({
      kind: 'Role',
      namespace: 'shop',
      name: 'deployer',
      rules: [
        { apiGroups: ['apps'], resources: ['deployments'], verbs: ['create', 'patch'], resourceNames: [], nonResourceURLs: [] },
        { apiGroups: [''], resources: ['secrets'], verbs: ['get'], resourceNames: ['db-password'], nonResourceURLs: [] },
      ],
      platform: false,
      cut: false,
    }));

  // The control plane writes an aggregated ClusterRole's rules from the roles it selects, and Krane reads those rules
  // and follows no aggregation: netatlas keeps the rules as written and drops the aggregation rule.
  it('keeps the rules of an aggregated ClusterRole as written, and nothing of its aggregation', () => {
    const monitoring: V1ClusterRole = {
      ...roleObject('ClusterRole', undefined, 'monitoring', [{ apiGroups: [''], resources: ['pods'], verbs: ['get', 'list', 'watch'] }]),
      aggregationRule: { clusterRoleSelectors: [{ matchLabels: { 'rbac.example.com/aggregate-to-monitoring': 'true' } }] },
    };

    expect(trimRole(monitoring, 'ClusterRole')).toStrictEqual({
      kind: 'ClusterRole',
      namespace: '',
      name: 'monitoring',
      rules: [{ apiGroups: [''], resources: ['pods'], verbs: ['get', 'list', 'watch'], resourceNames: [], nonResourceURLs: [] }],
      platform: false,
      cut: false,
    });
  });

  it('keeps a rule of URLs that are not resources with no API group and no resource, and a role with no rules as one with none', () =>
    expect([
      trimRole(roleObject('ClusterRole', undefined, 'health-reader', [{ nonResourceURLs: ['/healthz'], verbs: ['get'] }]), 'ClusterRole').rules,
      trimRole(roleObject('ClusterRole', undefined, 'empty', undefined), 'ClusterRole').rules,
    ]).toStrictEqual([[{ apiGroups: [], resources: [], verbs: ['get'], resourceNames: [], nonResourceURLs: ['/healthz'] }], []]));

  // The labels are dropped once they have told whether Kubernetes made the role.
  it("marks a ClusterRole with Kubernetes' label of its default roles as made by Kubernetes, and keeps no label", () =>
    expect(
      trimRole(
        roleObject('ClusterRole', undefined, 'system:controller:job-controller', [{ apiGroups: ['batch'], resources: ['jobs'], verbs: ['create'] }], {
          'kubernetes.io/bootstrapping': 'rbac-defaults',
        }),
        'ClusterRole',
      ),
    ).toStrictEqual({
      kind: 'ClusterRole',
      namespace: '',
      name: 'system:controller:job-controller',
      rules: [{ apiGroups: ['batch'], resources: ['jobs'], verbs: ['create'], resourceNames: [], nonResourceURLs: [] }],
      platform: true,
      cut: false,
    }));

  // A person with rights in one namespace can name a Role anything and label it as they like, so a name or label of a
  // cloud provider marks a Role as made by the platform only where such a person cannot write one: a ClusterRole, and a
  // Role in kube-system or kube-public.
  const EKS_LABEL = { 'eks.amazonaws.com/component': 'kube-proxy' };
  const KUBERNETES_LABEL = { 'kubernetes.io/bootstrapping': 'rbac-defaults' };
  it.each<[string, 'Role' | 'ClusterRole', string | undefined, string, Record<string, string>, boolean]>([
    ['a Role in shop with a provider prefix in its name', 'Role', 'shop', 'aks-reader', {}, false],
    ['a Role in shop with a provider label', 'Role', 'shop', 'reader', EKS_LABEL, false],
    ['a Role in shop with the label of Kubernetes default roles', 'Role', 'shop', 'reader', KUBERNETES_LABEL, false],
    ['a Role in kube-system with a provider prefix in its name', 'Role', 'kube-system', 'aks-reader', {}, true],
    ['a Role in kube-system with a provider label', 'Role', 'kube-system', 'reader', EKS_LABEL, true],
    ['a Role in kube-public with a provider prefix in its name', 'Role', 'kube-public', 'eks:addon-manager', {}, true],
    ['a Role in kube-system with an ordinary name and no label', 'Role', 'kube-system', 'reader', {}, false],
    ['a ClusterRole with a provider prefix in its name', 'ClusterRole', undefined, 'aks-reader', {}, true],
    ['a ClusterRole with a provider label', 'ClusterRole', undefined, 'reader', EKS_LABEL, true],
  ])('tells %s as made by the platform or not', (_name, kind, namespace, name, labels, expected) => {
    expect(trimRole(roleObject(kind, namespace, name, [], labels), kind).platform).toBe(expected);
  });

  // A role of more rules, or a rule of longer lists, than netatlas keeps is kept in part and marked, so a rule that
  // matched nothing in it says it cannot tell.
  it.each<[string, V1PolicyRule[], [number, string | undefined, boolean]]>([
    ['1000 rules whole', numbered(1000), [1000, 'v999', false]],
    ['the first 1000 of 1001 rules, marked as kept in part', numbered(1001), [1000, 'v999', true]],
    ['a rule of 1000 verbs whole', [{ apiGroups: [''], resources: ['pods'], verbs: numbered(1000).flatMap((r) => r.verbs) }], [1000, 'v999', false]],
    ['the first 1000 of a rule of 1001 verbs, marked as kept in part', [{ apiGroups: [''], resources: ['pods'], verbs: numbered(1001).flatMap((r) => r.verbs) }], [1000, 'v999', true]],
  ])('keeps %s', (_name, rules, expected) => {
    const kept = trimRole(roleObject('Role', 'shop', 'huge', rules), 'Role');
    const counted = kept.rules.length === 1 ? kept.rules[0]?.verbs ?? [] : kept.rules.map((r) => r.verbs[0]);

    expect([counted.length, counted.at(-1), kept.cut]).toStrictEqual(expected);
  });

  // A name is at most 253 characters in Kubernetes; a longer text is cut as an alert's text is.
  it.each<[string, string, string]>([
    ['253 characters as it is', 'a'.repeat(253), 'a'.repeat(253)],
    ['300 characters cut to its first 252 and an ellipsis', 'a'.repeat(300), `${'a'.repeat(252)}…`],
  ])("keeps a role's name of %s", (_name, name, expected) => {
    expect(trimRole(roleObject('ClusterRole', undefined, name, []), 'ClusterRole').name).toBe(expected);
  });

  it("keeps of a RoleBinding the role it names and each subject's kind, name and namespace as written", () =>
    expect(
      trimBinding(
        bindingObject('RoleBinding', 'shop', 'deployer', { kind: 'Role', name: 'deployer' }, [
          { kind: 'ServiceAccount', name: 'deployer' },
          { kind: 'User', apiGroup: 'rbac.authorization.k8s.io', name: 'alice', namespace: 'x' },
          { kind: 'Group', apiGroup: 'rbac.authorization.k8s.io', name: 'auditors' },
        ]),
        'RoleBinding',
      ),
    ).toStrictEqual({
      kind: 'RoleBinding',
      namespace: 'shop',
      name: 'deployer',
      roleRef: { kind: 'Role', name: 'deployer' },
      subjects: [
        { kind: 'ServiceAccount', name: 'deployer', namespace: '' },
        { kind: 'User', name: 'alice', namespace: 'x' },
        { kind: 'Group', name: 'auditors', namespace: '' },
      ],
      cut: false,
    }));

  it('keeps a ClusterRoleBinding with no namespace, and its ServiceAccount with the namespace it names', () => {
    const wide: V1ClusterRoleBinding = bindingObject('ClusterRoleBinding', undefined, 'wide', { kind: 'ClusterRole', name: 'wide-admin' }, [
      { kind: 'ServiceAccount', name: 'client', namespace: 'legacy' },
    ]);

    expect(trimBinding(wide, 'ClusterRoleBinding')).toStrictEqual({
      kind: 'ClusterRoleBinding',
      namespace: '',
      name: 'wide',
      roleRef: { kind: 'ClusterRole', name: 'wide-admin' },
      subjects: [{ kind: 'ServiceAccount', name: 'client', namespace: 'legacy' }],
      cut: false,
    });
  });

  // The API server takes any name for a User or a Group: a page shows it as text, so it is kept as written, but a
  // character that turns the direction of the text is shown as U+FFFD, as in an alert.
  it.each<[string, string, string]>([
    ['a character that turns the direction of the text, shown as U+FFFD', 'access-example-‮resu', 'access-example-�resu'],
    ['markup, as written', '<b>access-example-user</b>', '<b>access-example-user</b>'],
  ])("keeps a User's name holding %s", (_name, name, expected) => {
    expect(trimBinding(bindingObject('RoleBinding', 'shop', 'example', { kind: 'Role', name: 'reader' }, [{ kind: 'User', name }]), 'RoleBinding').subjects).toStrictEqual([
      { kind: 'User', name: expected, namespace: '' },
    ]);
  });

  // The API server refuses a subject of any other kind, so one is not a subject netatlas can show.
  it('drops a subject of a kind other than ServiceAccount, User and Group', () =>
    expect(
      trimBinding(bindingObject('RoleBinding', 'shop', 'example', { kind: 'Role', name: 'reader' }, [{ kind: 'Robot', name: 'r2' }, { kind: 'Group', name: 'auditors' }]), 'RoleBinding')
        .subjects,
    ).toStrictEqual([{ kind: 'Group', name: 'auditors', namespace: '' }]));

  const subjects = (count: number) => Array.from({ length: count }, (_, i) => ({ kind: 'User', name: `s${i}` }));

  it.each<[string, ReturnType<typeof subjects> | undefined, [number, string | undefined, boolean]]>([
    ['1000 subjects whole', subjects(1000), [1000, 's999', false]],
    ['the first 1000 of 1001 subjects, marked as kept in part', subjects(1001), [1000, 's999', true]],
    ['no subjects field as no subject', undefined, [0, undefined, false]],
  ])('keeps of a binding %s', (_name, written, expected) => {
    const kept = trimBinding(bindingObject('ClusterRoleBinding', undefined, 'many', { kind: 'ClusterRole', name: 'view' }, written), 'ClusterRoleBinding');

    expect([kept.subjects.length, kept.subjects.at(-1)?.name, kept.cut]).toStrictEqual(expected);
  });
});
