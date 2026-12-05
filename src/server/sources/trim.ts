// The direct source keeps only what the model reads. A pod as the API returns it carries env values
// (some from Secrets), volumes and managedFields; none of that reaches the cache or the browser, but
// for two values of istiod's environment: the name of the ConfigMap SHARED_MESH_CONFIG gives, and
// PILOT_SCOPE_GATEWAY_TO_NAMESPACE. A value a route's request must match (a header's, a query
// parameter's, a regular expression, what a VirtualService's condition asks) is kept only as its
// digest: the rules need only whether two such values are equal, and a header's value can be a shared
// key. Hosts, and paths that are not regular expressions, are kept as written, since the pages show them.
import { createHash } from 'node:crypto';
import type {
  KubernetesObject,
  V1Container,
  V1DaemonSet,
  V1Endpoint,
  V1EndpointSlice,
  V1Ingress,
  V1IngressBackend,
  V1IngressClass,
  V1Job,
  V1Namespace,
  V1ObjectMeta,
  V1Pod,
  V1ReplicaSet,
  V1Service,
} from '@kubernetes/client-node';
import { parse } from 'yaml';
import { isPlatformRole } from '@/model/access-default-roles';
import { cutText } from '@/model/alerts';
import { canonicalAddress } from '@/model/cidr';
import { isRecord } from '@/model/is-record';
import { isIstiod } from '@/model/istio-proxies';
import { CILIUM_ENV_PREFIX, CILIUM_SETTING_KEYS, type CiliumConfig } from '@/model/snapshot';
import {
  type BindingInfo,
  type EndpointSliceInfo,
  type GatewayClassInfo,
  type GatewayInfo,
  type GatewayListener,
  type IngressBackendInfo,
  type IngressClassInfo,
  type IngressInfo,
  type IstioGatewayInfo,
  type LabelSelector,
  type Labels,
  type Mesh,
  type MeshSettings,
  type OutboundSetting,
  type Protocol,
  type ProxyRole,
  RBAC_MOST,
  type RbacRule,
  type RoleInfo,
  type RouteBackendRef,
  type RouteCondition,
  type RouteInfo,
  type RouteKind,
  type RouteMatch,
  type RouteParentRef,
  type RouteRule,
  type ServiceEntryVisibility,
  type ServiceInfo,
  type ServiceType,
  type SubjectInfo,
  type VirtualServiceInfo,
  type VsDestination,
  type VsMatch,
  type VsRoute,
  type WorkloadRef,
} from '@/model/types';
import type { DaemonSetInfo, OwnedObject, RawPod } from '@/model/workloads';

/**
 * `sha256:` and the first 16 hex characters of the SHA-256 of the text: enough to tell two values apart, and nothing a
 * page or the browser could show of the value itself.
 */
export function digestOf(text: string): string {
  return `sha256:${createHash('sha256').update(text).digest('hex').slice(0, 16)}`;
}

/**
 * The JSON text of a value with the keys of every mapping sorted and no spaces, so that two objects that ask the same,
 * written with their keys in another order, give the same text and so the same digest.
 */
function canonicalJsonOf(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJsonOf).join(',')}]`;
  if (isRecord(v))
    return `{${Object.keys(v)
      .filter((key) => v[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJsonOf(v[key])}`)
      .join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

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
 * istiod's PILOT_SCOPE_GATEWAY_TO_NAMESPACE, which keeps each gateway to the Istio Gateways of its own namespace. Only
 * istiod reads it, and only that one value of its environment is kept: a value set through valueFrom is not read here,
 * so it is kept as the empty string, which says the variable is set to something netatlas cannot tell.
 */
function scopeGatewayToNamespaceOf(p: V1Pod): string | undefined {
  if (!isIstiod({ labels: p.metadata?.labels ?? {} })) return undefined;
  const set = (p.spec?.containers ?? []).flatMap((c) => c.env ?? []).find((e) => e.name === 'PILOT_SCOPE_GATEWAY_TO_NAMESPACE');
  return set && (set.valueFrom ? '' : (set.value ?? ''));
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
  const scopeGatewayToNamespace = scopeGatewayToNamespaceOf(p);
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
        // A port taken on the node is a way into the pod from outside the cluster, at the node's address.
        ...(port.hostPort !== undefined && { hostPort: port.hostPort }),
        ...(port.hostIP && { hostIP: port.hostIP }),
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
    ...(scopeGatewayToNamespace !== undefined && { scopeGatewayToNamespace }),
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
  const virtualServiceExportTo = fieldOf(mesh, 'defaultVirtualServiceExportTo', 'default_virtual_service_export_to');
  return {
    state: 'found',
    outbound,
    ...(visibility && { serviceEntryVisibility: visibility }),
    ...(Array.isArray(exportTo) && { defaultServiceExportTo: exportTo.map(String) }),
    ...(Array.isArray(virtualServiceExportTo) && { defaultVirtualServiceExportTo: virtualServiceExportTo.map(String) }),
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

/** Each entry of a load balancer's status: its address, else its host name, as either a Service or an Ingress has them. */
const loadBalancerAddresses = (ingress: readonly { ip?: string; hostname?: string }[] | undefined): string[] =>
  (ingress ?? []).flatMap((i) => (i.ip ? [i.ip] : i.hostname ? [i.hostname] : []));

/** Istio's annotation that limits the namespaces a Service is visible in, written as a list split by commas. */
const EXPORT_TO = 'networking.istio.io/exportTo';

/**
 * Of a Service's ways in from outside the cluster, what a rule reads. Its class and the deprecated loadBalancerIP are
 * read by no rule, and the ports of its status add nothing to its spec's, so neither is kept.
 */
export function trimService(s: V1Service): ServiceInfo {
  const externalName = s.spec?.type === 'ExternalName';
  const exportTo = s.metadata?.annotations?.[EXPORT_TO];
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
    // As written: whoever follows the alias decides what its letter case and a final dot mean.
    ...(externalName && s.spec?.externalName !== undefined && { externalNameHost: s.spec.externalName }),
    // Kubernetes makes a Service that names no type a ClusterIP one.
    type: (s.spec?.type ?? 'ClusterIP') as ServiceType,
    ports: (s.spec?.ports ?? []).map((port) => ({
      ...(port.name && { name: port.name }),
      protocol: (port.protocol ?? 'TCP') as Protocol,
      port: port.port,
      // Absent, the pods' port is the Service's own, which the reader of the field applies.
      ...(port.targetPort !== undefined && { targetPort: port.targetPort }),
      ...(port.nodePort !== undefined && { nodePort: port.nodePort }),
    })),
    externalIPs: s.spec?.externalIPs ?? [],
    loadBalancerIngress: loadBalancerAddresses(s.status?.loadBalancer?.ingress),
    loadBalancerSourceRanges: s.spec?.loadBalancerSourceRanges ?? [],
    // A Service that names no policy sends each request to a pod on any node.
    externalTrafficPolicy: s.spec?.externalTrafficPolicy === 'Local' ? 'Local' : 'Cluster',
    ...(exportTo !== undefined && { exportTo: exportTo.split(',').map((ns) => ns.trim()) }),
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
    pods: endpoints
      .filter(namesPod)
      // Kubernetes reads a readiness the endpoint leaves out as ready.
      .map((e) => ({ namespace: e.targetRef?.namespace || namespace, name: e.targetRef?.name ?? '', addresses: addressesOf(e), ready: e.conditions?.ready !== false })),
    addresses: endpoints.filter((e) => !namesPod(e)).flatMap(addressesOf),
  };
}

// client-node has no type for the Gateway API, so these give its objects as the API sends them, in the fields netatlas
// reads. Their strings stay plain strings, so the trim decides what a value it does not know means.

interface ListenerObject {
  readonly name?: string;
  readonly port?: number;
  readonly protocol?: string;
  readonly hostname?: string;
  readonly allowedRoutes?: {
    readonly namespaces?: { readonly from?: string; readonly selector?: LabelSelector };
    readonly kinds?: readonly { readonly group?: string; readonly kind?: string }[];
  };
}

interface GatewayObject extends KubernetesObject {
  readonly spec?: { readonly gatewayClassName?: string; readonly listeners?: readonly ListenerObject[] };
  readonly status?: { readonly addresses?: readonly { readonly value?: string }[] };
}

interface GatewayClassObject extends KubernetesObject {
  readonly spec?: { readonly controllerName?: string };
}

/** The Gateway API's group, which a route's parent and a listener's kind are in when they name none. */
const GATEWAY_API = 'gateway.networking.k8s.io';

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
  const kinds = l.allowedRoutes?.kinds;
  return {
    name: l.name ?? '',
    port: l.port ?? 0,
    protocol: l.protocol ?? '',
    from,
    ...(from === 'Selector' && namespaces?.selector && { selector: namespaces.selector }),
    ...(l.hostname && { hostname: l.hostname }),
    // An absent list admits the kinds the listener's protocol allows, and a list of other groups' kinds admits none of
    // the Gateway API's, so the two stay apart: no field, or an empty list.
    ...(kinds && { kinds: kinds.flatMap((k) => ((k.group === undefined || k.group === GATEWAY_API) && k.kind ? [k.kind] : [])) }),
  };
}

export function trimGateway(g: GatewayObject): GatewayInfo {
  return {
    namespace: g.metadata?.namespace ?? '',
    name: g.metadata?.name ?? '',
    labels: g.metadata?.labels ?? {},
    className: g.spec?.gatewayClassName ?? '',
    listeners: (g.spec?.listeners ?? []).map(trimListener),
    // The Gateway API requires a value on every address, so one without is not an address.
    addresses: (g.status?.addresses ?? []).flatMap((a) => (a.value ? [a.value] : [])),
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

/** The older annotation that names an Ingress's class, which Kubernetes still honours where `ingressClassName` is absent. */
const INGRESS_CLASS = 'kubernetes.io/ingress.class';
/** The annotation that makes an IngressClass the one an Ingress naming no class takes. */
const DEFAULT_INGRESS_CLASS = 'ingressclass.kubernetes.io/is-default-class';

function ingressBackendOf(b: V1IngressBackend): IngressBackendInfo {
  if (b.resource) return { resource: `${b.resource.kind} ${b.resource.name}` };
  const port = b.service?.port?.number ?? b.service?.port?.name;
  return { service: b.service?.name ?? '', ...(port !== undefined && { port }) };
}

const PATH_TYPES: ReadonlySet<string> = new Set(['Exact', 'Prefix', 'ImplementationSpecific']);

/**
 * The hosts an Ingress serves HTTPS for. Kubernetes reads an entry with no hosts as the wildcard host of the controller's
 * load balancer, so it covers every host of the Ingress and is kept as `*`. No entry at all is `null`: no HTTPS, which an
 * empty list would not tell apart from an entry with no hosts.
 */
function tlsHostsOf(tls: NonNullable<V1Ingress['spec']>['tls']): readonly string[] | null {
  if (!tls?.length) return null;
  return [...new Set(tls.flatMap((entry) => (entry.hosts?.length ? entry.hosts : ['*'])))];
}

export function trimIngress(o: V1Ingress): IngressInfo {
  const className = o.spec?.ingressClassName || o.metadata?.annotations?.[INGRESS_CLASS];
  const defaultBackend = o.spec?.defaultBackend;
  return {
    namespace: o.metadata?.namespace ?? '',
    name: o.metadata?.name ?? '',
    ...(className && { className }),
    rules: (o.spec?.rules ?? []).map((r) => ({
      ...(r.host && { host: r.host }),
      // A rule with no http routes nothing, which an empty list of paths would not say.
      paths: r.http
        ? r.http.paths.map((path) => ({
            path: path.path ?? '',
            // Every path of networking.k8s.io/v1 names its type; one that does not is left to its controller.
            pathType: (PATH_TYPES.has(path.pathType) ? path.pathType : 'ImplementationSpecific') as 'Exact' | 'Prefix' | 'ImplementationSpecific',
            backend: ingressBackendOf(path.backend),
          }))
        : null,
    })),
    ...(defaultBackend && { defaultBackend: ingressBackendOf(defaultBackend) }),
    tlsHosts: tlsHostsOf(o.spec?.tls),
    addresses: loadBalancerAddresses(o.status?.loadBalancer?.ingress),
  };
}

export function trimIngressClass(o: V1IngressClass): IngressClassInfo {
  return { name: o.metadata?.name ?? '', controller: o.spec?.controller ?? '', isDefault: o.metadata?.annotations?.[DEFAULT_INGRESS_CLASS] === 'true' };
}

// client-node has no type for the routes, Istio's Gateways or VirtualServices either: these give them in the fields read.

interface ParentRefObject {
  readonly group?: string;
  readonly kind?: string;
  readonly namespace?: string;
  readonly name?: string;
  readonly sectionName?: string;
  readonly port?: number;
}

interface ValueMatchObject {
  readonly type?: string;
  readonly name?: string;
  readonly value?: string;
}

interface RouteMatchObject {
  readonly path?: { readonly type?: string; readonly value?: string };
  readonly headers?: readonly ValueMatchObject[];
  readonly queryParams?: readonly ValueMatchObject[];
  /** A string on an HTTPRoute, the service and method on a GRPCRoute. */
  readonly method?: string | { readonly type?: string; readonly service?: string; readonly method?: string };
}

interface RouteObject extends KubernetesObject {
  readonly spec?: {
    readonly parentRefs?: readonly ParentRefObject[];
    readonly hostnames?: readonly string[];
    readonly useDefaultGateways?: string;
    readonly rules?: readonly {
      readonly matches?: readonly RouteMatchObject[];
      readonly backendRefs?: readonly (ParentRefObject & { readonly weight?: number })[];
      readonly filters?: readonly { readonly type?: string; readonly requestMirror?: { readonly backendRef?: ParentRefObject } }[];
    }[];
  };
  readonly status?: {
    readonly parents?: readonly { readonly parentRef?: ParentRefObject; readonly conditions?: readonly { readonly type?: string; readonly status?: string; readonly reason?: string }[] }[];
  };
}

/** A parent with the Gateway API's defaults filled in: its group, kind Gateway, and the route's namespace. */
function parentRefOf(r: ParentRefObject, namespace: string): RouteParentRef {
  return {
    group: r.group ?? GATEWAY_API,
    kind: r.kind ?? 'Gateway',
    namespace: r.namespace ?? namespace,
    name: r.name ?? '',
    ...(r.sectionName !== undefined && { sectionName: r.sectionName }),
    ...(r.port !== undefined && { port: r.port }),
  };
}

/** A backend with the Gateway API's defaults filled in: the core group, kind Service, the route's namespace and weight 1. */
function backendRefOf(r: ParentRefObject & { readonly weight?: number }, namespace: string): RouteBackendRef {
  return { group: r.group ?? '', kind: r.kind ?? 'Service', namespace: r.namespace ?? namespace, name: r.name ?? '', ...(r.port !== undefined && { port: r.port }), weight: r.weight ?? 1 };
}

/** A header or query parameter match as `<type> <name> <digest of the value>`, exact where it names no type. */
const valueMatchesOf = (list: readonly ValueMatchObject[] | undefined): string[] => (list ?? []).map((m) => `${m.type ?? 'Exact'} ${m.name ?? ''} ${digestOf(m.value ?? '')}`);

function routeMatchOf(kind: RouteKind, m: RouteMatchObject): RouteMatch {
  const common = { headers: valueMatchesOf(m.headers), queryParams: kind === 'HTTPRoute' ? valueMatchesOf(m.queryParams) : [] };
  if (kind === 'GRPCRoute') {
    const method = typeof m.method === 'object' ? m.method : undefined;
    const type = (method?.type ?? 'Exact') as 'Exact' | 'RegularExpression';
    const kept = (text: string) => (type === 'RegularExpression' ? digestOf(text) : text);
    return {
      ...(method && {
        grpc: {
          type,
          ...(method.service !== undefined && { service: kept(method.service) }),
          ...(method.method !== undefined && { method: kept(method.method) }),
        },
      }),
      ...common,
    };
  }
  // A path with no type, or a match with no path, is a prefix match on `/`, as the Gateway API's CRD defaults them.
  const type = (m.path?.type ?? 'PathPrefix') as 'Exact' | 'PathPrefix' | 'RegularExpression';
  const value = m.path?.value ?? '/';
  const path = { type, value: type === 'RegularExpression' ? digestOf(value) : value };
  return { path, ...(typeof m.method === 'string' && { method: m.method }), ...common };
}

/** An HTTPRoute rule with no matches takes every request, the match the Gateway API gives it: a prefix of `/`. */
const EVERY_REQUEST: RouteMatchObject = { path: { type: 'PathPrefix', value: '/' } };

/** The kinds whose rules match requests: the others only forward a connection. */
const MATCHING_KINDS: ReadonlySet<RouteKind> = new Set(['HTTPRoute', 'GRPCRoute']);

function conditionOf(conditions: readonly { readonly type?: string; readonly status?: string; readonly reason?: string }[] | undefined, type: string): RouteCondition | undefined {
  const c = conditions?.find((x) => x.type === type);
  return c && { status: c.status ?? '', reason: c.reason ?? '' };
}

/**
 * A route of the Gateway API with its defaults filled in. Its creation time stays the text the API sends, which a
 * comparison of two routes' ages reads as it is. Of its status, each parent's Accepted and ResolvedRefs conditions,
 * without their messages.
 */
export function trimRoute(kind: RouteKind, o: KubernetesObject): RouteInfo {
  const r = o as RouteObject;
  const namespace = r.metadata?.namespace ?? '';
  // client-node types the field as a Date, while a list or watch read as plain JSON holds the API's text.
  const createdAt: unknown = r.metadata?.creationTimestamp;
  const backend = (b: ParentRefObject & { readonly weight?: number }) => backendRefOf(b, namespace);
  return {
    kind,
    namespace,
    name: r.metadata?.name ?? '',
    createdAt: typeof createdAt === 'string' ? createdAt : '',
    parentRefs: (r.spec?.parentRefs ?? []).map((p) => parentRefOf(p, namespace)),
    hostnames: r.spec?.hostnames ?? [],
    rules: (r.spec?.rules ?? []).map(
      (rule): RouteRule => {
        const filters = rule.filters ?? [];
        // The Gateway API requires a mirror's backendRef, so a filter without one, which only skipped validation lets
        // through, mirrors nowhere.
        const mirrors = filters.flatMap((f) => (f.type === 'RequestMirror' && f.requestMirror?.backendRef ? [backend(f.requestMirror.backendRef)] : []));
        return {
          matches: !MATCHING_KINDS.has(kind)
            ? []
            : (kind === 'HTTPRoute' && !rule.matches?.length ? [EVERY_REQUEST] : (rule.matches ?? [])).map((m) => routeMatchOf(kind, m)),
          backendRefs: (rule.backendRefs ?? []).map(backend),
          redirect: filters.some((f) => f.type === 'RequestRedirect'),
          ...(mirrors.length > 0 && { mirrors }),
        };
      },
    ),
    parents: (r.status?.parents ?? []).map((p) => {
      const accepted = conditionOf(p.conditions, 'Accepted');
      const resolvedRefs = conditionOf(p.conditions, 'ResolvedRefs');
      return { parentRef: parentRefOf(p.parentRef ?? {}, namespace), ...(accepted && { accepted }), ...(resolvedRefs && { resolvedRefs }) };
    }),
    defaultGateways: r.spec?.useDefaultGateways === 'All',
  };
}

interface IstioGatewayObject extends KubernetesObject {
  readonly spec?: {
    readonly selector?: Labels;
    readonly servers?: readonly {
      readonly port?: { readonly number?: number; readonly protocol?: string };
      readonly hosts?: readonly string[];
      readonly bind?: string;
      readonly tls?: { readonly mode?: string; readonly httpsRedirect?: boolean };
    }[];
  };
}

/** Istio's Gateway: with no selector it picks no pod by labels, which differs from an empty one, so absent stays absent. */
export function trimIstioGateway(o: KubernetesObject): IstioGatewayInfo {
  const g = o as IstioGatewayObject;
  const selector = g.spec?.selector;
  return {
    namespace: g.metadata?.namespace ?? '',
    name: g.metadata?.name ?? '',
    ...(selector && { selector }),
    servers: (g.spec?.servers ?? []).map((server) => ({
      port: server.port?.number ?? 0,
      protocol: server.port?.protocol ?? '',
      hosts: server.hosts ?? [],
      ...(server.bind && { bind: server.bind }),
      ...(server.tls?.mode && { tlsMode: server.tls.mode }),
      httpsRedirect: server.tls?.httpsRedirect === true,
    })),
  };
}

interface StringMatchObject {
  readonly exact?: string;
  readonly prefix?: string;
  readonly regex?: string;
}

interface VsMatchObject {
  readonly uri?: StringMatchObject;
  readonly port?: number;
  readonly gateways?: readonly string[];
  readonly sniHosts?: readonly string[];
  readonly headers?: Record<string, unknown>;
  readonly method?: StringMatchObject;
  readonly authority?: StringMatchObject;
  readonly queryParams?: Record<string, unknown>;
  readonly scheme?: StringMatchObject;
  readonly withoutHeaders?: Record<string, unknown>;
  readonly ignoreUriCase?: boolean;
  readonly sourceLabels?: Record<string, unknown>;
  readonly sourceNamespace?: string;
  readonly destinationSubnets?: readonly string[];
}

interface DestinationObject {
  readonly host?: string;
  readonly subset?: string;
  readonly port?: { readonly number?: number };
}

interface VsRouteObject {
  readonly match?: readonly VsMatchObject[];
  readonly route?: readonly { readonly destination?: DestinationObject; readonly weight?: number }[];
  readonly mirror?: DestinationObject;
  readonly mirrors?: readonly { readonly destination?: DestinationObject }[];
  readonly redirect?: unknown;
  readonly directResponse?: unknown;
  readonly delegate?: { readonly name?: string; readonly namespace?: string };
}

interface VirtualServiceObject extends KubernetesObject {
  readonly spec?: {
    readonly hosts?: readonly string[];
    readonly gateways?: readonly string[];
    readonly exportTo?: readonly string[];
    readonly http?: readonly VsRouteObject[];
    readonly tls?: readonly VsRouteObject[];
    readonly tcp?: readonly VsRouteObject[];
  };
}

/** A condition is set when it holds something: an empty map or list narrows no request. */
const isSet = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : isRecord(v) ? Object.keys(v).length > 0 : v !== undefined && v !== null && v !== '' && v !== false);

/** The request conditions a way in names, in the order it shows them. */
const OTHER_CONDITIONS: readonly [keyof VsMatchObject, string][] = [
  ['headers', 'headers'],
  ['method', 'method'],
  ['authority', 'authority'],
  ['queryParams', 'query parameters'],
  ['scheme', 'scheme'],
  ['withoutHeaders', 'without headers'],
  ['ignoreUriCase', 'letter case'],
];

/** The conditions on the caller, which netatlas does not read, so a match that sets one may take fewer requests than it can tell. */
const UNREAD_CONDITIONS: readonly [keyof VsMatchObject, string][] = [
  ['sourceLabels', 'source labels'],
  ['sourceNamespace', 'source namespace'],
  ['destinationSubnets', 'destination subnets'],
];

function uriOf(u: StringMatchObject | undefined): VsMatch['uri'] {
  if (u?.exact !== undefined) return { kind: 'exact', value: u.exact };
  if (u?.prefix !== undefined) return { kind: 'prefix', value: u.prefix };
  if (u?.regex !== undefined) return { kind: 'regex', value: digestOf(u.regex) };
  return undefined;
}

function vsMatchOf(m: VsMatchObject): VsMatch {
  const uri = uriOf(m.uri);
  const set = (conditions: readonly [keyof VsMatchObject, string][]) => conditions.filter(([key]) => isSet(m[key]));
  return {
    ...(uri && { uri }),
    ...(m.port !== undefined && { port: m.port }),
    gateways: m.gateways ?? [],
    sniHosts: m.sniHosts ?? [],
    others: set(OTHER_CONDITIONS).map(([key, word]) => `${word} ${digestOf(canonicalJsonOf(m[key]))}`),
    unread: set(UNREAD_CONDITIONS).map(([, word]) => word),
  };
}

function vsDestinationOf(d: DestinationObject | undefined): VsDestination {
  return { host: d?.host ?? '', ...(d?.subset && { subset: d.subset }), ...(d?.port?.number !== undefined && { port: d.port.number }) };
}

function vsRouteOf(r: VsRouteObject, namespace: string): VsRoute {
  // Istio requires a destination on each entry of `mirrors`, so one without, which only skipped validation lets
  // through, mirrors nowhere.
  const mirrors = [...(r.mirror ? [r.mirror] : []), ...(r.mirrors ?? []).flatMap((m) => (m.destination ? [m.destination] : []))].map(vsDestinationOf);
  const route = {
    matches: (r.match ?? []).map(vsMatchOf),
    destinations: (r.route ?? []).map((d) => ({ ...vsDestinationOf(d.destination), ...(d.weight !== undefined && { weight: d.weight }) })),
    ...(mirrors.length > 0 && { mirrors }),
  };
  if (r.redirect) return { ...route, action: 'redirect' };
  if (r.directResponse) return { ...route, action: 'direct-response' };
  // A delegate that names no namespace hands its requests to a VirtualService of its own namespace.
  if (r.delegate) return { ...route, action: 'delegate', delegate: { namespace: r.delegate.namespace || namespace, name: r.delegate.name ?? '' } };
  return { ...route, action: 'route' };
}

/** A VirtualService that names no gateway serves the mesh alone, as Istio reads an empty list of them. */
const MESH_ONLY: readonly string[] = ['mesh'];

export function trimVirtualService(o: KubernetesObject): VirtualServiceInfo {
  const v = o as VirtualServiceObject;
  const namespace = v.metadata?.namespace ?? '';
  const exportTo = v.spec?.exportTo;
  const routes = (list: readonly VsRouteObject[] | undefined) => (list ?? []).map((r) => vsRouteOf(r, namespace));
  return {
    namespace,
    name: v.metadata?.name ?? '',
    hosts: v.spec?.hosts ?? [],
    gateways: v.spec?.gateways?.length ? v.spec.gateways : MESH_ONLY,
    ...(exportTo && { exportTo }),
    http: routes(v.spec?.http),
    tls: routes(v.spec?.tls),
    tcp: routes(v.spec?.tcp),
  };
}

// Access reads of a role only its rules, kind, namespace and name, and whether Kubernetes or a cloud provider made it;
// of a binding, the role it names and its subjects. The API server bounds none of their lists, and a User's or a
// Group's name may be any text, so each list is kept to RBAC_MOST and each text cut as an alert's is.

/** The first `most` strings of a list, each cut as a name is, and whether the list held more. */
function keptStrings(v: unknown, most: number): { readonly list: readonly string[]; readonly cut: boolean } {
  const all = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  return { list: all.slice(0, most).map((x) => cutText(x, RBAC_MOST.text)), cut: all.length > most };
}

function ruleOf(r: Record<string, unknown>): { readonly rule: RbacRule; readonly cut: boolean } {
  let cut = false;
  const list = (key: keyof RbacRule): readonly string[] => {
    const kept = keptStrings(r[key], RBAC_MOST.entries);
    cut ||= kept.cut;
    return kept.list;
  };
  const rule: RbacRule = { apiGroups: list('apiGroups'), resources: list('resources'), verbs: list('verbs'), resourceNames: list('resourceNames'), nonResourceURLs: list('nonResourceURLs') };
  return { rule, cut };
}

const nameOf = (o: KubernetesObject): string => cutText(o.metadata?.name ?? '', RBAC_MOST.text);

/** A ClusterRole's namespace is `''`, whatever its object says, as a ClusterRoleBinding's is. */
const namespaceOf = (o: KubernetesObject, clusterWide: boolean): string => (clusterWide ? '' : cutText(o.metadata?.namespace ?? '', RBAC_MOST.text));

/**
 * A Role or ClusterRole as Access keeps it. An aggregated ClusterRole's rules are kept as the control plane wrote them,
 * since Krane reads those and follows no aggregation.
 */
export function trimRole(o: KubernetesObject & { rules?: unknown }, kind: 'Role' | 'ClusterRole'): RoleInfo {
  const all = Array.isArray(o.rules) ? o.rules.filter(isRecord) : [];
  const rules = all.slice(0, RBAC_MOST.rules).map(ruleOf);
  const namespace = namespaceOf(o, kind === 'ClusterRole');
  return {
    kind,
    namespace,
    name: nameOf(o),
    rules: rules.map((r) => r.rule),
    platform: isPlatformRole(namespace, o.metadata?.name ?? '', o.metadata?.labels ?? {}),
    cut: all.length > RBAC_MOST.rules || rules.some((r) => r.cut),
  };
}

const SUBJECT_KINDS: ReadonlySet<unknown> = new Set<SubjectInfo['kind']>(['User', 'Group', 'ServiceAccount']);

const isSubject = (s: unknown): s is Record<string, unknown> & { kind: SubjectInfo['kind'] } => isRecord(s) && SUBJECT_KINDS.has(s.kind);

const textOf = (v: unknown): string => cutText(typeof v === 'string' ? v : '', RBAC_MOST.text);

/**
 * A RoleBinding or ClusterRoleBinding as Access keeps it. A subject of a kind the API server refuses is dropped, and a
 * ServiceAccount keeps the namespace it was written with: the grants fill in the binding's, as Kubernetes does.
 */
export function trimBinding(o: KubernetesObject & { roleRef?: unknown; subjects?: unknown }, kind: 'RoleBinding' | 'ClusterRoleBinding'): BindingInfo {
  const all = Array.isArray(o.subjects) ? o.subjects.filter(isSubject) : [];
  const ref = isRecord(o.roleRef) ? o.roleRef : {};
  return {
    kind,
    namespace: namespaceOf(o, kind === 'ClusterRoleBinding'),
    name: nameOf(o),
    roleRef: { kind: textOf(ref.kind), name: textOf(ref.name) },
    subjects: all.slice(0, RBAC_MOST.subjects).map((s) => ({ kind: s.kind, name: textOf(s.name), namespace: textOf(s.namespace) })),
    cut: all.length > RBAC_MOST.subjects,
  };
}
