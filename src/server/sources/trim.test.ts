import type { V1DaemonSet, V1Pod, V1Service } from '@kubernetes/client-node';
import { expect, it } from 'vitest';
import { WAYPOINT_FOR_ALL, withServices } from '@/model/fixtures/shop';
import type { MeshSettings } from '@/model/types';
import { workloadWays } from '@/model/waypoints';
import { trimDaemonSet, trimGateway, trimGatewayClass, trimMeshConfig, trimPod, trimPolicy, trimService } from './trim';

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
  }));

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
  [{ mesh: 'a: [' }, { state: 'unparsable' }],
])("reads the mesh config's outbound settings %#", (data, expected) => expect(trimMeshConfig(data)).toStrictEqual(expected));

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
  }));

// Calls to a Service with no cluster IP go to pod addresses, so which waypoint they pass is not known.
it('reads a Service whose clusterIP is None as headless', () => expect(trimService(cartService('None')).headless).toBe(true));

// An ExternalName Service has no cluster IP and no selector: its name resolves to another host, so a call to it never
// reaches a pod through it, and it is never a way straight to one. It is read as a Service with no cluster IP.
it('reads an ExternalName Service, which has no cluster IP, as one without a cluster IP', () =>
  expect(
    trimService({
      apiVersion: 'v1',
      kind: 'Service',
      metadata: { name: 'legacy', namespace: 'shop', uid: '2b8f4c61-7d3e-4a95-8c0b-5e1f9a7d3c42', resourceVersion: '48211' },
      spec: { type: 'ExternalName', externalName: 'legacy.shop.example', ports: [{ name: 'http', port: 80, protocol: 'TCP' }], sessionAffinity: 'None' },
      status: { loadBalancer: {} },
    }),
  ).toStrictEqual({ namespace: 'shop', name: 'legacy', labels: {}, selector: {}, headless: true }));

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
  }));

// As read, the Service selects none of recommender's pods, so it is no way in to them and leaves nothing untold: only
// recommender's own Service and its pods use the waypoint.
it('gives recommender no way in and no reason through an ExternalName Service whose selector would match its pods', () =>
  expect(workloadWays(withServices(WAYPOINT_FOR_ALL, trimService(EXTERNAL_NAME_WITH_SELECTOR)), 'shop/Deployment/recommender')).toStrictEqual({
    waypoints: [{ waypoint: 'shop/waypoint', services: ['recommender'], pods: true, policies: [] }],
    notKnown: [],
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
    listeners: [{ port: 15008, protocol: 'HBONE', from: 'Same' }],
    addressed: true,
  }));

// A Gateway with no address takes no calls, so a Service that names it has no waypoint.
it('reads a Gateway with no address in its status as not addressed', () => expect(trimGateway(waypointGateway({ status: PENDING })).addressed).toBe(false));

// Calls that reach a waypoint through an inbound binding take a way netatlas does not read, so the model has to know.
it("keeps a Gateway's inbound binding annotation as inboundBinding", () =>
  expect(trimGateway(waypointGateway({ annotations: { [INBOUND_BINDING]: 'PROXY/15088' } }))).toStrictEqual({
    namespace: 'shop',
    name: 'waypoint',
    labels: { 'istio.io/waypoint-for': 'service' },
    className: 'istio-waypoint',
    listeners: [{ port: 15008, protocol: 'HBONE', from: 'Same' }],
    addressed: true,
    inboundBinding: 'PROXY/15088',
  }));

// A listener that admits namespaces by selector admits those whose labels the selector matches.
it("keeps a listener's namespace selector when it admits namespaces by selector", () =>
  expect(trimGateway(waypointGateway({ namespaces: { from: 'Selector', selector: { matchLabels: { 'kubernetes.io/metadata.name': 'payments' } } } })).listeners).toStrictEqual([
    { port: 15008, protocol: 'HBONE', from: 'Selector', selector: { matchLabels: { 'kubernetes.io/metadata.name': 'payments' } } },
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
