// The direct source keeps only what the model reads. A pod as the API returns it carries env values
// (some from Secrets), volumes and managedFields; none of that reaches the cache or the browser, but
// for one value of istiod's environment, the name of the ConfigMap SHARED_MESH_CONFIG gives.
import type {
  KubernetesObject,
  V1Container,
  V1DaemonSet,
  V1Endpoint,
  V1EndpointSlice,
  V1Job,
  V1Namespace,
  V1ObjectMeta,
  V1Pod,
  V1ReplicaSet,
  V1Service,
} from '@kubernetes/client-node';
import { parse } from 'yaml';
import { canonicalAddress } from '@/model/cidr';
import { isRecord } from '@/model/is-record';
import { isIstiod } from '@/model/istio-proxies';
import { CILIUM_ENV_PREFIX, CILIUM_SETTING_KEYS, type CiliumConfig } from '@/model/snapshot';
import type {
  EndpointSliceInfo,
  GatewayClassInfo,
  GatewayInfo,
  GatewayListener,
  LabelSelector,
  Labels,
  Mesh,
  MeshSettings,
  OutboundSetting,
  Protocol,
  ProxyRole,
  ServiceEntryVisibility,
  ServiceInfo,
  WorkloadRef,
} from '@/model/types';
import type { DaemonSetInfo, OwnedObject, RawPod } from '@/model/workloads';

const ISTIO_PROXY = 'istio-proxy';
/** The control plane revision that injected the pod's proxy; absent means the default one. */
const ISTIO_REVISION = 'istio.io/rev';

/** The controlling owner, which is the one Kubernetes acts through; any owner when none is marked. */
function ownerOf(meta: V1ObjectMeta | undefined): WorkloadRef | undefined {
  const refs = meta?.ownerReferences ?? [];
  const ref = refs.find((r) => r.controller) ?? refs[0];
  return ref && { kind: ref.kind, name: ref.name };
}

/** The pod's Istio proxy: an init container on Kubernetes with native sidecars, a container before that and in gateways and waypoints. */
function istioProxyOf(p: V1Pod): V1Container | undefined {
  return [...(p.spec?.initContainers ?? []), ...(p.spec?.containers ?? [])].find((c) => c.name === ISTIO_PROXY);
}

function meshOf(p: V1Pod): Mesh {
  if (p.metadata?.annotations?.['ambient.istio.io/redirection'] === 'enabled') return 'ambient';
  return istioProxyOf(p) ? 'sidecar' : 'none';
}

/**
 * The words Istio 1.32 runs its proxy with, after `proxy` in the istio-proxy container's args (files under
 * manifests/charts/istio-control/istio-discovery/files/): `sidecar` (injection-template.yaml:199-200),
 * `router` for every gateway (gateway-injection-template.yaml:38-39) and `waypoint` (waypoint.yaml:110-111).
 */
const PROXY_ROLES: ReadonlySet<string> = new Set<ProxyRole>(['sidecar', 'router', 'waypoint']);

const isProxyRole = (word: string | undefined): word is ProxyRole => word !== undefined && PROXY_ROLES.has(word);

/** What the pod's Istio proxy runs as, so a gateway is known whatever its labels; undefined without a proxy or for another word. */
function proxyRoleOf(p: V1Pod): ProxyRole | undefined {
  const args = istioProxyOf(p)?.args ?? [];
  const at = args.indexOf('proxy');
  const word = at < 0 ? undefined : args[at + 1];
  return isProxyRole(word) ? word : undefined;
}

/**
 * The ConfigMap istiod loads as a second mesh config, named by a non-empty SHARED_MESH_CONFIG in one of
 * its containers (pilot/pkg/features/pilot.go:219-220, bootstrap/mesh.go:112-114). Only that one value of
 * istiod's environment is kept: the rest may come from Secrets.
 */
function sharedMeshConfigOf(p: V1Pod): string | undefined {
  if (!isIstiod({ labels: p.metadata?.labels ?? {} })) return undefined;
  return (p.spec?.containers ?? []).flatMap((c) => c.env ?? []).find((e) => e.name === 'SHARED_MESH_CONFIG' && e.value)?.value;
}

/**
 * Every address of the pod, so that an EndpointSlice endpoint or a ServiceEntry that gives an address without naming
 * its pod can still be matched to the pod, each in the one form the slices' and entries' addresses are kept in
 * (`canonicalAddress`). podIPs holds each family's address on a dual-stack pod; podIP alone is the first of them, and a
 * pod not yet scheduled has neither.
 */
function ipsOf(p: V1Pod): string[] {
  const listed = (p.status?.podIPs ?? []).map((a) => a.ip);
  return (listed.length > 0 ? listed : p.status?.podIP ? [p.status.podIP] : []).map(canonicalAddress);
}

export function trimPod(p: V1Pod): RawPod {
  const owner = ownerOf(p.metadata);
  const istioRevision = p.metadata?.annotations?.[ISTIO_REVISION];
  const proxyRole = proxyRoleOf(p);
  const sharedMeshConfig = sharedMeshConfigOf(p);
  return {
    name: p.metadata?.name ?? '',
    namespace: p.metadata?.namespace ?? '',
    labels: p.metadata?.labels ?? {},
    serviceAccount: p.spec?.serviceAccountName ?? 'default',
    ...(owner && { owner }),
    phase: p.status?.phase ?? 'Unknown',
    // Only the app containers: the ports of an init container, the mesh proxy's among them, are not the workload's.
    ports: (p.spec?.containers ?? []).flatMap((c) =>
      (c.ports ?? []).map((port) => ({
        ...(port.name && { name: port.name }),
        port: port.containerPort,
        protocol: (port.protocol ?? 'TCP') as Protocol,
      })),
    ),
    mesh: meshOf(p),
    containers: [...(p.spec?.containers ?? []), ...(p.spec?.initContainers ?? [])].map((c) => c.name),
    initContainers: (p.spec?.initContainers ?? []).map((c) => c.name),
    ips: ipsOf(p),
    // Kubernetes reads an absent field as false.
    hostNetwork: p.spec?.hostNetwork ?? false,
    ...(istioRevision && { istioRevision }),
    ...(proxyRole && { proxyRole }),
    ...(sharedMeshConfig && { sharedMeshConfig }),
  };
}

/**
 * A ServiceEntry's spec with its addresses and its endpoints' addresses in the one form the pods' addresses are kept in
 * (`canonicalAddress`): an entry whose addresses cover a pod's address may send calls to that pod. A field that is not
 * a list of the shape the API gives is kept as it is.
 */
function canonicalEntrySpec(spec: unknown): unknown {
  if (!isRecord(spec)) return spec;
  const { addresses, endpoints } = spec;
  return {
    ...spec,
    ...(Array.isArray(addresses) && { addresses: addresses.map((a: unknown) => (typeof a === 'string' ? canonicalAddress(a) : a)) }),
    ...(Array.isArray(endpoints) && {
      endpoints: endpoints.map((e: unknown) => (isRecord(e) && typeof e.address === 'string' ? { ...e, address: canonicalAddress(e.address) } : e)),
    }),
  };
}

const CILIUM_POLICY_KINDS: ReadonlySet<unknown> = new Set(['CiliumNetworkPolicy', 'CiliumClusterwideNetworkPolicy']);

/**
 * Of a Cilium policy's status, the condition `Valid` alone, with its type, status and message: Cilium writes there
 * whether it took the policy and why not. The rest, such as the policies Cilium derived from it, can be large and tells
 * nothing more. A policy without that condition keeps no status.
 */
function ciliumStatusOf(status: unknown): { status?: { conditions: { type: 'Valid'; status: string; message?: string }[] } } {
  const conditions = isRecord(status) && Array.isArray(status.conditions) ? (status.conditions as unknown[]) : [];
  const valid = conditions.find((c) => isRecord(c) && c.type === 'Valid');
  if (!isRecord(valid) || typeof valid.status !== 'string') return {};
  const { message } = valid;
  return { status: { conditions: [{ type: 'Valid', status: valid.status, ...(typeof message === 'string' && { message }) }] } };
}

/**
 * A policy as the editor shows it. List responses leave apiVersion and kind off each item, and the
 * editor's YAML starts with them, so they are set from the list's own kind when absent. A ServiceEntry's addresses are
 * kept in one form (`canonicalEntrySpec`). A Cilium policy keeps its rules whole and only the part of its status that
 * says whether Cilium took it (`ciliumStatusOf`).
 */
export function trimPolicy<T extends object>(o: T, type: { apiVersion: string; kind: string }): T {
  const { status, metadata, ...rest } = o as T & { status?: unknown; metadata?: Record<string, unknown>; kind?: unknown; spec?: unknown };
  const { managedFields: _managedFields, ...meta } = metadata ?? {};
  const kind = rest.kind ?? type.kind;
  const entry = kind === 'ServiceEntry' && 'spec' in rest;
  // An item's own apiVersion and kind, when it has them, replace the defaults and keep these first places.
  return {
    apiVersion: type.apiVersion,
    kind: type.kind,
    metadata: meta,
    ...rest,
    ...(entry && { spec: canonicalEntrySpec(rest.spec) }),
    ...(CILIUM_POLICY_KINDS.has(kind) && ciliumStatusOf(status)),
  } as unknown as T;
}

export function trimNamespace(n: V1Namespace): { name: string; labels: Labels } {
  return { name: n.metadata?.name ?? '', labels: n.metadata?.labels ?? {} };
}

export function trimOwned(o: V1ReplicaSet | V1Job): OwnedObject {
  const owner = ownerOf(o.metadata);
  return { namespace: o.metadata?.namespace ?? '', name: o.metadata?.name ?? '', ...(owner && { owner }) };
}

type Outbound = Extract<MeshSettings, { state: 'found' }>['outbound'];

/** OutboundTrafficPolicy.Mode by number, as the mesh config may give it (istio/api mesh/v1alpha1/config.proto:175-211). */
const MODES: Readonly<Record<number, OutboundSetting>> = { 0: 'REGISTRY_ONLY', 1: 'ALLOW_ANY', 3: 'ALLOW_ANY_DYNAMIC_DNS' };
const MODE_NAMES: readonly string[] = Object.values(MODES);

/** The mesh's outbound mode; undefined when the policy is not one Istio could read. */
function outboundOf(policy: unknown): Outbound | undefined {
  if (policy === undefined || policy === null) return 'unset';
  if (!isRecord(policy)) return undefined;
  const { mode } = policy;
  if (mode === undefined || mode === null) return 'no-mode';
  if (typeof mode === 'number') return MODES[mode] ?? { other: String(mode) };
  if (typeof mode === 'string') return MODE_NAMES.includes(mode) ? (mode as OutboundSetting) : { other: mode };
  return undefined;
}

/**
 * A field of a mesh config message under its JSON name, else its proto name. istiod decodes the mesh
 * config with jsonpb (pkg/util/protomarshal/protomarshal.go:175-177, 196-202), which takes a field under
 * either name and, when both are there, the JSON one, even a null (golang/protobuf jsonpb/decode.go:322-334).
 */
const fieldOf = (message: Record<string, unknown>, jsonName: string, protoName: string): unknown => (Object.hasOwn(message, jsonName) ? message[jsonName] : message[protoName]);

/** ServiceEntryVisibility.Visibility by number (istio/api mesh/v1alpha1/config.proto:1795-1821). */
const VISIBILITIES: Readonly<Record<number, string>> = { 0: 'VISIBILITY_UNSPECIFIED', 1: 'NONE', 2: 'NAMESPACE', 3: 'PUBLIC' };

/**
 * The mesh's serviceEntryVisibility, a message (config.proto:1785-1835); null when it is left out, and
 * undefined when it is not one Istio could read. Its default visibility is kept as written, by name.
 */
function visibilityOf(message: unknown): ServiceEntryVisibility | null | undefined {
  if (message === undefined || message === null) return null;
  if (!isRecord(message)) return undefined;
  const defaultVisibility = fieldOf(message, 'defaultVisibility', 'default_visibility');
  const policies = message.policies;
  const name = typeof defaultVisibility === 'number' ? (VISIBILITIES[defaultVisibility] ?? String(defaultVisibility)) : typeof defaultVisibility === 'string' ? defaultVisibility : undefined;
  // istiod turns the YAML into JSON with sigs.k8s.io/yaml (pkg/util/protomarshal/protomarshal.go:196-202, v1.6.0 by
  // go.mod:118), which reads y, yes and on as true (go.yaml.in/yaml/v2 resolve.go:37-39), while the YAML 1.2 read here
  // keeps them as words. So every value but absent, null and false counts as set: a word such as no or off then reads
  // "depends" too, never a false "listed".
  const applies = fieldOf(message, 'applyToSidecars', 'apply_to_sidecars');
  return { applyToSidecars: applies !== undefined && applies !== null && applies !== false, ...(name !== undefined && { defaultVisibility: name }), policies: Array.isArray(policies) ? policies.length : 0 };
}

/**
 * The settings netatlas reads from the mesh config, the `mesh` key of the ConfigMap `istio`'s data.
 * A setting the mesh config leaves out stays out, so its reader applies Istio's default.
 */
export function trimMeshConfig(data: Record<string, string> | undefined): MeshSettings {
  if (!data) return { state: 'missing' };
  let mesh: unknown;
  try {
    mesh = parse(data.mesh ?? '') ?? {};
  } catch {
    return { state: 'unparsable' };
  }
  if (!isRecord(mesh)) return { state: 'unparsable' };
  const outbound = outboundOf(fieldOf(mesh, 'outboundTrafficPolicy', 'outbound_traffic_policy'));
  const visibility = visibilityOf(fieldOf(mesh, 'serviceEntryVisibility', 'service_entry_visibility'));
  if (outbound === undefined || visibility === undefined) return { state: 'unparsable' };
  const exportTo = fieldOf(mesh, 'defaultServiceExportTo', 'default_service_export_to');
  return {
    state: 'found',
    outbound,
    ...(visibility && { serviceEntryVisibility: visibility }),
    ...(Array.isArray(exportTo) && { defaultServiceExportTo: exportTo.map(String) }),
  };
}

/**
 * Cilium's settings ConfigMap holds every setting of its agent, some of which describe the cluster: only the settings
 * that change what Cilium lets through are kept, with the namespace, which tells two such ConfigMaps apart. A ConfigMap
 * with no data sets nothing, so every setting takes Cilium's default.
 */
export function trimCiliumConfig(namespace: string, data: Record<string, string> | undefined): CiliumConfig {
  return { namespace, data: Object.fromEntries(Object.entries(data ?? {}).filter(([key]) => CILIUM_SETTING_KEYS.includes(key))) };
}

/**
 * The names of a container's variables that Cilium's agent reads as settings, which win over its ConfigMap. Only names
 * are kept: a value may come from a Secret, and none may outlive this trim.
 */
function ciliumEnvNamesOf(c: V1Container): { envNames?: string[] } {
  const envNames = (c.env ?? []).map((e) => e.name).filter((name) => name.startsWith(CILIUM_ENV_PREFIX));
  return envNames.length > 0 ? { envNames } : {};
}

export function trimDaemonSet(d: V1DaemonSet): DaemonSetInfo {
  return {
    namespace: d.metadata?.namespace ?? '',
    name: d.metadata?.name ?? '',
    labels: d.metadata?.labels ?? {},
    containers: (d.spec?.template.spec?.containers ?? []).map((c) => ({ name: c.name, args: c.args ?? [], ...ciliumEnvNamesOf(c) })),
    desired: d.status?.desiredNumberScheduled ?? 0,
    ready: d.status?.numberReady ?? 0,
  };
}

export function trimService(s: V1Service): ServiceInfo {
  const externalName = s.spec?.type === 'ExternalName';
  return {
    namespace: s.metadata?.namespace ?? '',
    name: s.metadata?.name ?? '',
    labels: s.metadata?.labels ?? {},
    // Kubernetes ignores an ExternalName Service's selector ("Ignored if type is ExternalName", ServiceSpec in the API
    // reference), so the Service selects no pod.
    selector: externalName ? {} : (s.spec?.selector ?? {}),
    // An ExternalName Service has no cluster IP either: its name resolves to another host.
    headless: s.spec?.clusterIP === 'None' || externalName,
    // Istio builds no ambient Service for it (pilot/pkg/serviceregistry/ambient/services.go:253-260 at 1.32.0), so an
    // EndpointSlice labelled with its name sends no call anywhere.
    ...(externalName && { externalName: true as const }),
  };
}

/** The label that names a slice's Service, the only way Istio finds it (1.32.0 pilot/pkg/serviceregistry/ambient/workloads.go:798-848). */
const SERVICE_NAME = 'kubernetes.io/service-name';

/**
 * A slice keeps the Service it belongs to and where its endpoints send that Service's calls, every endpoint whatever
 * its conditions, its addresses in the one form the pods' are kept in (`canonicalAddress`). An endpoint that names a
 * Pod gives that pod, because Istio takes a pod's health from the pod's own readiness and not from the slice (1.32.0
 * pilot/pkg/serviceregistry/ambient/workloads.go:706), and keeps its addresses: Istio's waypoints and sidecars send the
 * Service's calls to the slice's address, not to the pod's
 * (pilot/pkg/serviceregistry/kube/controller/endpointslice.go:317 and 349, endpoint_builder.go:121), so another pod at
 * that address may get them. The pod is kept by namespace and name, with no UID: the waypoints and sidecars match it
 * that way (endpointslice.go:276-357), and ztunnel's further UID check can only take a way away, so leaving it out
 * never adds a refusal. A targetRef that leaves its namespace out names a pod of the slice's own namespace, and an
 * empty one, which only a hand-made object holds, is read the same: Istio keys the pod by the namespace as written
 * (workloads.go:1490-1495), so that may count a way Istio does not take, which never adds a refusal either. Any other
 * endpoint is a workload of its own at its address (workloads.go:1028-1162), unhealthy when marked not ready
 * (workloads.go:1114-1117), which ztunnel still uses where its Service publishes addresses that are not ready
 * (services.go:668-673; src/state/service.rs:321-328 at ztunnel 1.32.0), a field netatlas does not read: so that
 * endpoint is kept too, and a way counted never adds a refusal.
 */
export function trimEndpointSlice(s: V1EndpointSlice): EndpointSliceInfo {
  const namespace = s.metadata?.namespace ?? '';
  const endpoints = s.endpoints ?? [];
  const namesPod = (e: V1Endpoint) => e.targetRef?.kind === 'Pod';
  const addressesOf = (e: V1Endpoint) => e.addresses.map(canonicalAddress);
  return {
    namespace,
    name: s.metadata?.name ?? '',
    service: s.metadata?.labels?.[SERVICE_NAME] ?? '',
    addressType: s.addressType,
    pods: endpoints.filter(namesPod).map((e) => ({ namespace: e.targetRef?.namespace || namespace, name: e.targetRef?.name ?? '', addresses: addressesOf(e) })),
    addresses: endpoints.filter((e) => !namesPod(e)).flatMap(addressesOf),
  };
}

// client-node has no type for the Gateway API, so these give its objects as the API sends them, in the fields netatlas
// reads. Their strings stay plain strings, so the trim decides what a value it does not know means.

interface ListenerObject {
  readonly port?: number;
  readonly protocol?: string;
  readonly allowedRoutes?: { readonly namespaces?: { readonly from?: string; readonly selector?: LabelSelector } };
}

interface GatewayObject extends KubernetesObject {
  readonly spec?: { readonly gatewayClassName?: string; readonly listeners?: readonly ListenerObject[] };
  readonly status?: { readonly addresses?: readonly unknown[] };
}

interface GatewayClassObject extends KubernetesObject {
  readonly spec?: { readonly controllerName?: string };
}

/** Istio's annotation that sends calls into a waypoint another way, on the Gateway or its GatewayClass. */
const INBOUND_BINDING = 'ambient.istio.io/waypoint-inbound-binding';

/** The annotation's value as `inboundBinding`, or nothing when the object does not carry it. */
function inboundBindingOf(meta: V1ObjectMeta | undefined): { inboundBinding?: string } {
  const value = meta?.annotations?.[INBOUND_BINDING];
  return value === undefined ? {} : { inboundBinding: value };
}

/**
 * Istio reads an absent `from`, and any value but All and Selector, as Same, and the selector only for Selector
 * (1.32.0 pilot/pkg/serviceregistry/ambient/waypoints.go, makeWaypointSelector and AllowsAttachmentFromNamespace).
 */
function trimListener(l: ListenerObject): GatewayListener {
  const namespaces = l.allowedRoutes?.namespaces;
  const raw = namespaces?.from;
  const from = raw === 'All' || raw === 'Selector' ? raw : 'Same';
  return {
    port: l.port ?? 0,
    protocol: l.protocol ?? '',
    from,
    ...(from === 'Selector' && namespaces?.selector && { selector: namespaces.selector }),
  };
}

export function trimGateway(g: GatewayObject): GatewayInfo {
  return {
    namespace: g.metadata?.namespace ?? '',
    name: g.metadata?.name ?? '',
    labels: g.metadata?.labels ?? {},
    className: g.spec?.gatewayClassName ?? '',
    listeners: (g.spec?.listeners ?? []).map(trimListener),
    addressed: (g.status?.addresses ?? []).length > 0,
    ...inboundBindingOf(g.metadata),
  };
}

export function trimGatewayClass(c: GatewayClassObject): GatewayClassInfo {
  return {
    name: c.metadata?.name ?? '',
    controllerName: c.spec?.controllerName ?? '',
    labels: c.metadata?.labels ?? {},
    ...inboundBindingOf(c.metadata),
  };
}
