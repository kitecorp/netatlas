import { coversAddress } from './cidr';
import { compareText, workloadIdOf } from './classes';
import { cannotReadDepends, forbidden, mayNotReadText, workloadText } from './format';
import { GATEWAY_NAME, isWaypoint } from './istio-proxies';
import { PUBLIC_VISIBILITY, istiodSharedMeshConfig } from './mesh-config';
import { matchesSelector } from './selectors';
import type { AuthorizationPolicyObject, ClusterResources, GatewayClassInfo, GatewayInfo, IstioTargetRef, Labels, Mesh, PodInfo, ServiceEntryObject, ServiceInfo } from './types';

// Which waypoint takes the calls to a Service or a pod follows Istio 1.32's documentation where it is clear
// (https://istio.io/latest/docs/ambient/usage/waypoint/ and the labels reference
// https://istio.io/latest/docs/reference/config/labels/, read on 2 December 2026) and its code where it is not
// (pilot/pkg/serviceregistry/ambient/waypoints.go, services.go and workloads.go at 1.32.0). A case on which the two
// disagree, or that rests on a kind netatlas cannot read, is not known, with the reason the panel gives.

/** The waypoint a Service or a pod uses: `waypoint` is `<namespace>/<name>` of its Gateway. */
export type Binding = { readonly kind: 'none' } | { readonly kind: 'waypoint'; readonly waypoint: string } | { readonly kind: 'not-known'; readonly reason: string };

const NONE: Binding = { kind: 'none' };
const notKnown = (reason: string): Binding => ({ kind: 'not-known', reason });

/** `shop/waypoint` as its namespace and name. */
const splitName = (id: string): [string, string] => {
  const i = id.indexOf('/');
  return [id.slice(0, i), id.slice(i + 1)];
};

/** `shop / waypoint`: a waypoint as the texts name it. */
export const waypointText = (waypoint: string): string => workloadText(...splitName(waypoint));

const USE_WAYPOINT = 'istio.io/use-waypoint';
const USE_WAYPOINT_NAMESPACE = 'istio.io/use-waypoint-namespace';
const CANARY = 'istio.io/use-waypoint-canary';
const CANARY_NAMESPACE = 'istio.io/use-waypoint-canary-namespace';
const WAYPOINT_FOR = 'istio.io/waypoint-for';
const INGRESS_USE_WAYPOINT = 'istio.io/ingress-use-waypoint';
/** A waypoint's own Service and an east-west gateway's carry these, and neither takes a waypoint (fetchWaypointForService). */
const MANAGED = 'gateway.istio.io/managed';
const NO_WAYPOINT_FOR = new Set(['istio.io-mesh-controller', 'istio.io-eastwest-controller']);
/** The controller of the class istiod makes for waypoints; netatlas reads what a Gateway of that class enforces. */
const MESH_CONTROLLER = 'istio.io/mesh-controller';
/** The group of Istio's ServiceEntry, which Istio matches a ServiceEntry target with (matchesGroupKind, policyattachment.go). */
export const SERVICE_ENTRY_GROUP = 'networking.istio.io';
/** The class a root-namespace policy aims at to apply at every waypoint (policyattachment.go, ShouldAttachPolicy). */
const WAYPOINT_CLASS = 'istio-waypoint';
export const GATEWAY_API_GROUP = 'gateway.networking.k8s.io';

const NO_V1 = 'the cluster serves the Gateway API without version v1, which netatlas reads';

/** The values Go's strconv.ParseBool reads as true. */
const GO_TRUE = new Set(['1', 't', 'T', 'TRUE', 'true', 'True']);

/**
 * Whether Istio reads a label's or an annotation's value as true: it reads each with Go's strconv.ParseBool, and takes a
 * value that fails to parse, an empty one too, as not true.
 */
const readsAsTrue = (value: string | undefined): boolean => value !== undefined && GO_TRUE.has(value);

/** What netatlas knows of the cluster's Gateways: none can exist, they cannot be read, or they and their classes as read. */
type Gateways =
  | { readonly kind: 'none' }
  | { readonly kind: 'not-known'; readonly reason: string }
  | { readonly kind: 'read'; readonly gateways: readonly GatewayInfo[]; readonly classes: readonly GatewayClassInfo[] };

export function gatewaysOf(r: ClusterResources): Gateways {
  // No Gateway API, so no Gateway and no waypoint.
  if (r.gateways === 'not-installed') return { kind: 'none' };
  // Served without v1, the cluster may hold waypoints netatlas does not read: it is no cluster without a Gateway API.
  if (r.gateways === 'no-v1' || r.gatewayClasses === 'no-v1') return { kind: 'not-known', reason: NO_V1 };
  if (forbidden(r, 'gateways')) return { kind: 'not-known', reason: mayNotReadText(['gateways']) };
  if (forbidden(r, 'gatewayclasses')) return { kind: 'not-known', reason: mayNotReadText(['gatewayclasses']) };
  return { kind: 'read', gateways: r.gateways, classes: r.gatewayClasses === 'not-installed' ? [] : r.gatewayClasses };
}

const classOf = (g: Extract<Gateways, { kind: 'read' }>, gw: GatewayInfo) => g.classes.find((c) => c.name === gw.className);

/** A Gateway whose class istiod's mesh controller runs, whether or not it has an address yet: one netatlas reads as a waypoint. */
export const isWaypointGateway = (g: Extract<Gateways, { kind: 'read' }>, gw: GatewayInfo): boolean => classOf(g, gw)?.controllerName === MESH_CONTROLLER;

/** The traffic a waypoint takes: its Gateway's istio.io/waypoint-for, else its class's, else service (gatewayToWaypointTransform). */
const trafficOf = (gw: GatewayInfo, cls: GatewayClassInfo | undefined): string => gw.labels[WAYPOINT_FOR] ?? cls?.labels[WAYPOINT_FOR] ?? 'service';

/** Whether a waypoint takes calls of this kind: `all` takes both. */
const takes = (traffic: string, kind: 'service' | 'workload') => traffic === kind || traffic === 'all';

/**
 * Whether the waypoint's HBONE listener admits objects of namespace `namespace`: Same, All, or a Selector on the
 * namespace's labels; Same when it has no such listener (makeAllowedRoutes). A Selector with no selector admits none.
 */
function admits(gw: GatewayInfo, namespace: string, namespaceLabels: Labels): boolean {
  const hbone = gw.listeners.find((l) => l.port === 15008 && l.protocol === 'HBONE');
  switch (hbone?.from ?? 'Same') {
    case 'All':
      return true;
    case 'Selector':
      return hbone?.selector ? matchesSelector(hbone.selector, namespaceLabels) : false;
    case 'Same':
      return gw.namespace === namespace;
  }
}

const labelsOfNamespace = (r: ClusterResources, namespace: string): Labels => r.namespaces.find((n) => n.name === namespace)?.labels ?? {};

/** A waypoint named by a label: its namespace and name, and whether the object itself carries the label. */
interface Named {
  readonly namespace: string;
  readonly name: string;
  readonly own: boolean;
}

/**
 * The waypoint the object's istio.io/use-waypoint names, else its namespace's (GetUseWaypoint): in the namespace the
 * same object's istio.io/use-waypoint-namespace names, else in the object's. `none` on either opts out.
 */
function namedWaypoint(labels: Labels, namespace: string, namespaceLabels: Labels): Named | undefined {
  const [carrier, own] = labels[USE_WAYPOINT] !== undefined ? [labels, true] : [namespaceLabels, false];
  const name = carrier[USE_WAYPOINT];
  if (name === undefined || name === 'none') return undefined;
  return { namespace: carrier[USE_WAYPOINT_NAMESPACE] ?? namespace, name, own };
}

/**
 * The named waypoint for an object of `namespace`, if it is one that admits it; `wrong-traffic` when it does not take
 * calls of this kind. Istio 1.32 takes any Gateway with an address as the waypoint a label names, whatever its class
 * (gatewayToWaypointTransform), and reads its traffic type the same way for every class; netatlas reads what a Gateway
 * enforces only for the class of istiod's mesh controller, so another class cannot be told.
 */
function bindTo(g: Gateways, named: Named, namespace: string, namespaceLabels: Labels, kind: 'service' | 'workload'): Binding | { readonly kind: 'wrong-traffic' } {
  if (g.kind === 'none') return NONE;
  if (g.kind === 'not-known') return notKnown(g.reason);
  // ztunnel sends calls straight on when the waypoint does not exist or has no address.
  const gw = g.gateways.find((x) => x.namespace === named.namespace && x.name === named.name);
  if (!gw || gw.addresses.length === 0) return NONE;
  const cls = classOf(g, gw), text = workloadText(gw.namespace, gw.name);
  if (gw.inboundBinding !== undefined || cls?.inboundBinding !== undefined) {
    return notKnown(`its waypoint ${text} receives calls through an inbound binding (ambient.istio.io/waypoint-inbound-binding), which netatlas does not read`);
  }
  if (!admits(gw, namespace, namespaceLabels)) return NONE;
  if (!takes(trafficOf(gw, cls), kind)) return { kind: 'wrong-traffic' };
  if (!isWaypointGateway(g, gw)) {
    return notKnown(`its waypoint ${text} is a Gateway of class ${gw.className}, which Istio's waypoint controller does not run, and netatlas does not read what it enforces`);
  }
  return { kind: 'waypoint', waypoint: `${gw.namespace}/${gw.name}` };
}

/** Whether a label may name a Gateway that takes calls: one with an address, of any class, or Gateways netatlas cannot read. */
function mayHaveWaypoint(g: Gateways): boolean {
  return g.kind === 'not-known' || (g.kind === 'read' && g.gateways.some((gw) => gw.addresses.length > 0));
}

/**
 * What an edge between two workloads in ambient mode depends on where netatlas cannot read what could place a waypoint
 * between them, or which Services reach the callee: why it cannot read the Gateways (the Gateway API served without v1,
 * or the first refused of Gateways and GatewayClasses), else refused Services while it reads a Gateway API, else
 * refused EndpointSlices (`slicesUnread`) or ServiceEntries (`entriesUnread`), whatever the Gateway API, since an
 * endpoint or an entry netatlas cannot read may take a call at the callee's address with no identity. Undefined where
 * it reads them all, or where the cluster serves no Gateway API and only Services are refused, as no waypoint exists
 * there. A refused kind reads as `cannotReadDepends` writes it, the reason being `mayNotReadText`.
 */
export function waypointDepends(r: ClusterResources): string | undefined {
  const g = gatewaysOf(r);
  if (g.kind === 'not-known') return `depends: ${g.reason}`;
  if (g.kind === 'read' && forbidden(r, 'services')) return cannotReadDepends(['services']);
  if (slicesUnread(r)) return cannotReadDepends(['endpointslices']);
  return entriesUnread(r) ? cannotReadDepends(['serviceentries']) : undefined;
}

/**
 * What a call may be addressed to where a waypoint takes it: a Service or a ServiceEntry, whose waypoint Istio finds
 * alike (fetchWaypointForService, pilot/pkg/serviceregistry/ambient/waypoints.go:152-177 at 1.32.0), with the labels
 * it carries.
 */
interface Addressed {
  readonly namespace: string;
  readonly name: string;
  readonly labels: Labels;
}

/**
 * The second waypoint a Service or a ServiceEntry sends a share of its calls to, as `<namespace>/<name>`: its own
 * istio.io/use-waypoint-canary, else its namespace's while it names no waypoint of its own
 * (ResolveUseWaypointCanary); `none` names none.
 */
function canaryOf(o: Addressed, namespaceLabels: Labels): string | undefined {
  const carrier = o.labels[CANARY] === undefined && o.labels[USE_WAYPOINT] === undefined ? namespaceLabels : o.labels;
  const name = carrier[CANARY];
  return !name || name === 'none' ? undefined : `${carrier[CANARY_NAMESPACE] ?? o.namespace}/${name}`;
}

/**
 * Whether the pod is one of a Gateway's own: Istio treats a pod whose gateway-name label names a Gateway of its
 * namespace with an address as that Gateway, which takes no waypoint (computeWaypoint, workloads.go). While the
 * Gateways cannot be read, the label alone says so.
 */
function isInstance(g: Gateways, pod: Pick<PodInfo, 'namespace' | 'labels'>): boolean {
  const name = pod.labels[GATEWAY_NAME];
  return name !== undefined && (g.kind !== 'read' || g.gateways.some((gw) => gw.namespace === pod.namespace && gw.name === name && gw.addresses.length > 0));
}

/**
 * The waypoint that takes calls addressed to a Service or a ServiceEntry (`kind` names which in a reason), read alike
 * for both. A headless Service's calls go to pod addresses.
 */
function addressedBinding(r: ClusterResources, g: Gateways, kind: 'Service' | 'ServiceEntry', o: Addressed, headless = false): Binding {
  if (NO_WAYPOINT_FOR.has(o.labels[MANAGED] ?? '')) return NONE;
  const namespaceLabels = labelsOfNamespace(r, o.namespace);
  const named = namedWaypoint(o.labels, o.namespace, namespaceLabels);
  if (!named) return NONE;
  const its = `its ${kind} ${o.name}`;
  const bound = bindTo(g, named, o.namespace, namespaceLabels, 'service');
  if (bound.kind === 'wrong-traffic') {
    // The documentation says the namespace's waypoint then takes the calls; the code gives none (waypoints.go:152-177).
    const fromNamespace = named.own ? namedWaypoint({}, o.namespace, namespaceLabels) : undefined;
    const theirs = fromNamespace ? bindTo(g, fromNamespace, o.namespace, namespaceLabels, 'service') : NONE;
    if (theirs.kind === 'not-known') return theirs;
    return theirs.kind === 'waypoint'
      ? notKnown(
          `${its} names the waypoint ${workloadText(named.namespace, named.name)}, which does not handle service traffic, and Istio's documentation and code differ on whether the namespace's waypoint then takes the calls`,
        )
      : NONE;
  }
  if (bound.kind !== 'waypoint') return bound;
  if (headless) return notKnown(`${its} has no cluster IP, so calls to it go to pod addresses, and Istio's documentation does not say which waypoint they pass`);
  // A canary of the same name is no second waypoint (buildWeightedWaypoints).
  const canary = canaryOf(o, namespaceLabels);
  if (canary && canary !== bound.waypoint) return notKnown(`${its} sends a share of its calls to a second waypoint, ${waypointText(canary)} (istio.io/use-waypoint-canary)`);
  return bound;
}

/** The waypoint that takes calls addressed to the Service `namespace/name`. */
export function serviceBinding(r: ClusterResources, namespace: string, name: string): Binding {
  const g = gatewaysOf(r);
  if (g.kind === 'none') return NONE;
  if (forbidden(r, 'services')) return mayHaveWaypoint(g) ? notKnown(mayNotReadText(['services'])) : NONE;
  const s = r.services.find((x) => x.namespace === namespace && x.name === name);
  return s ? addressedBinding(r, g, 'Service', s, s.headless) : NONE;
}

/**
 * What the mesh config's serviceEntryVisibility makes of a ServiceEntry, as far as its default tells it, the same for
 * every namespace: `public` where it is left out, `namespace` or `none` where its default says so with no policy, and
 * `not-known` where a policy may pick entries by their namespace's labels, which netatlas keeps only the count of, or
 * where netatlas cannot read the mesh config whole (pilot/pkg/model/serviceentry_visibility.go:90-139 at 1.32.0). A
 * ConfigMap istiod also loads may set it where the ConfigMap istio leaves it out.
 */
function entriesVisibility(r: ClusterResources): 'public' | 'namespace' | 'none' | 'not-known' {
  if (r.meshConfig.state !== 'found' || istiodSharedMeshConfig(r)) return 'not-known';
  const v = r.meshConfig.serviceEntryVisibility;
  if (!v) return 'public';
  if (v.policies > 0) return 'not-known';
  if (PUBLIC_VISIBILITY.has(v.defaultVisibility)) return 'public';
  return v.defaultVisibility === 'NAMESPACE' ? 'namespace' : v.defaultVisibility === 'NONE' ? 'none' : 'not-known';
}

/**
 * The way a ServiceEntry gives into the pods it selects: through the waypoint it uses, straight where it uses none, or
 * one netatlas cannot judge (`not-known`, with the panel's reason); null where it gives none. ztunnel sends a call to
 * the entry's address to the pods of the entry's namespace that its non-empty workloadSelector selects
 * (pilot/pkg/serviceregistry/ambient/workloads.go:694-702 and services.go:471 at 1.32.0), through the waypoint found
 * as for a Service (services.go:439, waypoints.go:152-177). None where:
 * - its workloadSelector has no labels, which selects nothing (workloads.go:695);
 * - its resolution is NONE, the API's default (networking/v1alpha3/service_entry.proto:533-540 and 590 of istio/api
 *   1.32.0), whose calls ztunnel sends on to the address called, not to the pods (services.go:566-570);
 * - serviceEntryVisibility hides every entry, which drops it (services.go:499-505).
 * Istio skips a waypoint of another namespace where serviceEntryVisibility keeps the entry to its own namespace
 * (waypoints.go:179-193), so the calls go straight. Istio reads neither exportTo nor location for ambient, so neither
 * is read here. Where Istio may drop an entry netatlas cannot tell it drops, netatlas counts its way: a way counted
 * never adds a refusal.
 */
export function serviceEntryBinding(r: ClusterResources, se: ServiceEntryObject): Binding | null {
  if (Object.keys(se.spec.workloadSelector?.labels ?? {}).length === 0) return null;
  if ((se.spec.resolution ?? 'NONE') === 'NONE') return null;
  const visibility = entriesVisibility(r);
  if (visibility === 'none') return null;
  const { namespace, name, labels = {} } = se.metadata;
  const bound = addressedBinding(r, gatewaysOf(r), 'ServiceEntry', { namespace, name, labels });
  if (bound.kind !== 'waypoint' || splitName(bound.waypoint)[0] === namespace || visibility === 'public') return bound;
  if (visibility === 'namespace') return NONE;
  return notKnown(
    `its ServiceEntry ${name} names the waypoint ${waypointText(bound.waypoint)} of another namespace, which Istio skips where the mesh config's serviceEntryVisibility keeps the entry to its own namespace, and netatlas cannot tell what that setting does here`,
  );
}

/** The waypoint that takes calls addressed to the pod; Istio reads a canary for Services only. */
export function podBinding(r: ClusterResources, pod: Pick<PodInfo, 'namespace' | 'labels'>): Binding {
  const g = gatewaysOf(r);
  if (g.kind === 'none' || isInstance(g, pod)) return NONE;
  const namespaceLabels = labelsOfNamespace(r, pod.namespace);
  const named = namedWaypoint(pod.labels, pod.namespace, namespaceLabels);
  if (!named) return NONE;
  const bound = bindTo(g, named, pod.namespace, namespaceLabels, 'workload');
  return bound.kind === 'wrong-traffic' ? NONE : bound;
}

/**
 * The service accounts a callee sees on calls through the waypoint `namespace/name`, each once and sorted: those of its
 * pods, which run in its namespace (waypoints.go:380-386). Empty when netatlas sees no pod of it.
 */
export function waypointAccounts(r: ClusterResources, waypoint: string): readonly { readonly namespace: string; readonly serviceAccount: string }[] {
  const [namespace, name] = splitName(waypoint);
  const accounts = r.pods.filter((p) => p.namespace === namespace && p.labels[GATEWAY_NAME] === name).map((p) => p.serviceAccount);
  return [...new Set(accounts)].sort(compareText).map((serviceAccount) => ({ namespace, serviceAccount }));
}

/** The identities a callee sees on calls through the waypoint `namespace/name` (`waypointAccounts`). */
export function waypointIdentities(r: ClusterResources, waypoint: string): string[] {
  return waypointAccounts(r, waypoint).map((a) => `${r.istioSettings.trustDomain}/ns/${a.namespace}/sa/${a.serviceAccount}`);
}

/** Whether the Service's selector matches a pod's labels; a Service with no selector matches no pod by them. */
export const selects = (s: ServiceInfo, labels: Labels): boolean => Object.keys(s.selector).length > 0 && matchesSelector({ matchLabels: s.selector }, labels);

/**
 * Whether a call addressed to the Service may reach its pods with no waypoint between: it has a cluster IP, and uses no
 * waypoint or one netatlas cannot tell. ztunnel sends a call addressed to a Service through that Service's waypoint only,
 * and skips the pod's own (src/proxy/outbound.rs at ztunnel 1.32.0). A call to a Service with no cluster IP is addressed
 * to a pod, and passes the pod's waypoint, or, for an ExternalName Service, to another host.
 */
const mayGoStraight = (s: ServiceInfo, b: Binding): boolean => !s.headless && b.kind !== 'waypoint';

/**
 * The API server's own Service, which every cluster has, with no selector: the endpoint its controller writes names no
 * pod and holds the API server's address, which on kind is the node's, shared by the pods of the host network. Istio
 * treats it as any other Service otherwise (pilot/pkg/serviceregistry/ambient/workloads.go:805-848 at 1.32.0).
 */
const isApiServerService = (s: Pick<ServiceInfo, 'namespace' | 'name'>): boolean => s.namespace === 'default' && s.name === 'kubernetes';

/**
 * Whether istio.io/ingress-use-waypoint on the Service or ServiceEntry, else on its own namespace, is true
 * (ingressUseWaypointFromLabels, pilot/pkg/serviceregistry/ambient/services.go:268-277 and 479-481 at 1.32.0). Never the
 * namespace of the pods it reaches, which an EndpointSlice may put in another.
 */
const ingressUsesWaypoint = (r: ClusterResources, o: Pick<Addressed, 'namespace' | 'labels'>): boolean =>
  readsAsTrue(o.labels[INGRESS_USE_WAYPOINT] ?? labelsOfNamespace(r, o.namespace)[INGRESS_USE_WAYPOINT]);

/** A Service as a workload of `namespace` names it in a sentence or an edge note: its name there, `<namespace> / <name>` from another. */
const serviceText = (s: Pick<ServiceInfo, 'namespace' | 'name'>, namespace: string): string => (s.namespace === namespace ? s.name : workloadText(s.namespace, s.name));

/** What the ways in are worked out for: one pod, or a class of pods alike in their labels, named by its pods. */
export type WaysTarget = Pick<PodInfo, 'namespace' | 'labels'> & ({ readonly name: string } | { readonly pods: readonly string[] });

/** `<namespace>/<name>` of each pod of the target. */
const podKeys = (t: WaysTarget): string[] => ('pods' in t ? t.pods : [t.name]).map((name) => `${t.namespace}/${name}`);

/** An endpoint that names no pod, at a pod's address: the Service it belongs to, and whether an ingress gateway may take its way. */
interface AddressMatch {
  readonly namespace: string;
  readonly name: string;
  readonly ingress: boolean;
}

/** Why an AddressMatch leaves a pod's ways untold, as the panel gives it after the Service it names. */
const ADDRESS_ONLY =
  'an EndpointSlice of it lists the address of a pod of this workload without naming the pod, so a call to it may reach that pod with no identity, which netatlas does not judge';

/** What the cluster's EndpointSlices say about each pod, by `<namespace>/<name>`, worked out once per resources object. */
interface SliceIndex {
  /** The Services whose EndpointSlices name the pod. */
  readonly naming: ReadonlyMap<string, readonly ServiceInfo[]>;
  /** The Services whose EndpointSlices list the pod's address in an endpoint that names no pod, or names another pod, each once. */
  readonly atAddress: ReadonlyMap<string, readonly AddressMatch[]>;
  /** The pods an EndpointSlice names, whether or not netatlas may read its Service. */
  readonly named: ReadonlySet<string>;
}

const sliceIndexes = new WeakMap<ClusterResources, SliceIndex>();

const podsByAddress = new WeakMap<ClusterResources, ReadonlyMap<string, readonly PodInfo[]>>();

/**
 * The pods that hold an address, worked out once per resources object. An endpoint of a slice may give an address and
 * name no pod, and a call to that address still reaches the pod that holds it. Pods on the host network share their
 * node's address, so one address can name several.
 */
export function podsAtAddress(r: ClusterResources, address: string): readonly PodInfo[] {
  let byAddress = podsByAddress.get(r);
  if (!byAddress) {
    const held = new Map<string, PodInfo[]>();
    for (const pod of r.pods) {
      for (const ip of pod.ips) {
        const list = held.get(ip);
        if (list) list.push(pod);
        else held.set(ip, [pod]);
      }
    }
    byAddress = held;
    podsByAddress.set(r, byAddress);
  }
  return byAddress.get(address) ?? [];
}

const podKeyOf = (p: Pick<PodInfo, 'namespace' | 'name'>): string => `${p.namespace}/${p.name}`;

/** Adds `value` to the list under `key`, unless the list holds one `same` finds. */
function addOnce<T>(m: Map<string, T[]>, key: string, value: T, same: (x: T) => boolean) {
  const list = m.get(key);
  if (!list) m.set(key, [value]);
  else if (!list.some(same)) list.push(value);
}

function sliceIndexOf(r: ClusterResources): SliceIndex {
  const cached = sliceIndexes.get(r);
  if (cached) return cached;
  const byName = new Map(r.services.map((s) => [`${s.namespace}/${s.name}`, s] as const));
  const servicesUnread = forbidden(r, 'services');
  const naming = new Map<string, ServiceInfo[]>(), atAddress = new Map<string, AddressMatch[]>(), named = new Set<string>();
  for (const slice of r.endpointSlices) {
    // Istio skips a slice of host names and one with no Service label, and finds the Service by that label in the slice's
    // own namespace (pilot/pkg/serviceregistry/ambient/workloads.go:798-848 at 1.32.0). It builds no Service for an
    // ExternalName one (services.go:253-260), so a slice of it sends no call.
    const ref = { namespace: slice.namespace, name: slice.service };
    if (slice.addressType === 'FQDN' || !slice.service) continue;
    const s = byName.get(`${ref.namespace}/${ref.name}`);
    if (s?.externalName) continue;
    // A Pod targetRef names its pod by namespace and name, and its UID is not compared: Istio's waypoints and sidecars
    // match it that way (pilot/pkg/serviceregistry/kube/controller/endpointslice.go:276-357), and the UID check ztunnel
    // adds (workloads.go:1460-1497) can only take a way away, so leaving it out never adds a refusal.
    for (const pod of slice.pods) {
      named.add(`${pod.namespace}/${pod.name}`);
      if (s) addOnce(naming, `${pod.namespace}/${pod.name}`, s, (x) => x === s);
    }
    // ztunnel sends a call to an endpoint that names no pod in plain text (src/proxy/outbound.rs:915, ztunnel 1.32.0), and
    // a pod at that address judges it with no identity (src/proxy/inbound_passthrough.rs:156), which netatlas does not
    // judge yet. Only a Service with a cluster IP sends calls that way: a call to one with none is addressed to the pod and
    // takes the pod's own ways (services.go:738-750; src/proxy/outbound.rs:859-889). While the Services may not be read,
    // netatlas cannot tell whether the Service exists or has a cluster IP, nor read its labels, so it counts one that does,
    // which an ingress gateway may use too.
    const match: AddressMatch | undefined = servicesUnread ? { ...ref, ingress: true } : s && !s.headless ? { ...ref, ingress: ingressUsesWaypoint(r, s) } : undefined;
    if (!match) continue;
    const add = (pod: string) => addOnce(atAddress, pod, match, (x) => x.namespace === match.namespace && x.name === match.name);
    // An endpoint of the API server's own Service that names no pod is the API server's own address.
    for (const address of isApiServerService(ref) ? [] : slice.addresses) for (const pod of podsAtAddress(r, address)) add(podKeyOf(pod));
    // Istio's waypoints and sidecars send the Service's calls to an endpoint's address, not to the address of the pod
    // it names (pilot/pkg/serviceregistry/kube/controller/endpointslice.go:317 and 349, endpoint_builder.go:121), so
    // another pod at that address may get them, as from an endpoint that names no pod.
    for (const pod of slice.pods) {
      const key = `${pod.namespace}/${pod.name}`;
      for (const address of pod.addresses) for (const at of podsAtAddress(r, address)) if (podKeyOf(at) !== key) add(podKeyOf(at));
    }
  }
  const index: SliceIndex = { naming, atAddress, named };
  sliceIndexes.set(r, index);
  return index;
}

/**
 * The Services that send calls to the target, one pod or each pod of a class: those of its namespace whose selector its
 * labels match, and those of any namespace whose EndpointSlices name one of its pods (workloads.go:694-702 at 1.32.0),
 * each once, in the order the cluster lists them. An endpoint that gives only a pod's address makes its Service none of
 * these (`addressMatches`).
 */
function servicesReaching(r: ClusterResources, target: WaysTarget): ServiceInfo[] {
  const { naming } = sliceIndexOf(r);
  const named = new Set(podKeys(target).flatMap((key) => naming.get(key) ?? []));
  return r.services.filter((s) => named.has(s) || (s.namespace === target.namespace && selects(s, target.labels)));
}

/** The Services whose EndpointSlices list the address of one of these pods, `<namespace>/<name>`, without naming it, each once. */
function addressMatches(r: ClusterResources, pods: readonly string[]): AddressMatch[] {
  const { atAddress } = sliceIndexOf(r);
  const byService = new Map(pods.flatMap((key) => atAddress.get(key) ?? []).map((m) => [`${m.namespace}/${m.name}`, m] as const));
  return [...byService.values()];
}

/** A ServiceEntry whose addresses or endpoints cover a pod's address. */
interface CoveringEntry {
  readonly namespace: string;
  readonly name: string;
}

/** Why a CoveringEntry leaves a pod's ways untold, as the panel gives it after the entry it names. */
const COVERS_ADDRESS =
  'its addresses or endpoints cover the address of a pod of this workload, so a call to it may reach that pod with no identity, which netatlas does not judge';

/** The ServiceEntries that cover each pod's address, and all of them in the order the cluster lists them. */
interface CoveringIndex {
  readonly entries: readonly CoveringEntry[];
  readonly byPod: ReadonlyMap<string, ReadonlySet<CoveringEntry>>;
}

const coveringIndexes = new WeakMap<ClusterResources, CoveringIndex>();

/**
 * ztunnel looks a called address up among the addresses of Services and ServiceEntries, CIDRs included, before the
 * workloads (src/state.rs:327-335 and src/state/service.rs:487-530 at ztunnel 1.32.0), and Istio gives it an entry's
 * CIDR with its prefix (pilot/pkg/serviceregistry/ambient/helpers.go:95-107 at 1.32.0). Where the entry has no upstream
 * for the call, as with resolution NONE, ztunnel sends it on in plain text before it looks for the pod's waypoint
 * (src/proxy/outbound.rs:782-813), and an entry's endpoint at a pod's address is a workload with no HBONE, reached in
 * plain text too (workloads.go:884-990). A sidecar sends such a call in plain text as well, so every caller in the mesh
 * may take the way. The pod judges the call with no identity (src/proxy/inbound_passthrough.rs:156), which netatlas
 * does not judge. So an entry whose addresses or endpoints cover a pod's address is a way in netatlas cannot judge,
 * whatever its resolution, selector and visibility: a way counted never adds a refusal. Counted only where the ways
 * model runs (`waypointsMatter`).
 */
function coveringIndexOf(r: ClusterResources): CoveringIndex {
  const cached = coveringIndexes.get(r);
  if (cached) return cached;
  const entries: CoveringEntry[] = [], byPod = new Map<string, Set<CoveringEntry>>();
  if (waypointsMatter(r) && r.serviceEntries !== 'not-installed') {
    for (const se of r.serviceEntries) {
      const ranges = [...(se.spec.addresses ?? []), ...(se.spec.endpoints ?? []).flatMap((e) => (e.address === undefined ? [] : [e.address]))];
      const covered = r.pods.filter((p) => p.ips.some((ip) => ranges.some((range) => coversAddress(range, ip))));
      if (!covered.length) continue;
      const entry: CoveringEntry = { namespace: se.metadata.namespace, name: se.metadata.name };
      entries.push(entry);
      for (const p of covered) {
        const key = `${p.namespace}/${p.name}`;
        byPod.set(key, (byPod.get(key) ?? new Set()).add(entry));
      }
    }
  }
  const index: CoveringIndex = { entries, byPod };
  coveringIndexes.set(r, index);
  return index;
}

/** The ServiceEntries whose addresses or endpoints cover an address of one of these pods, `<namespace>/<name>`, each once, in the order the cluster lists them. */
function coveringEntries(r: ClusterResources, pods: readonly string[]): CoveringEntry[] {
  const { entries, byPod } = coveringIndexOf(r);
  const hit = new Set(pods.flatMap((key) => [...(byPod.get(key) ?? [])]));
  return entries.filter((e) => hit.has(e));
}

/** A pod by what the ways in read of it. */
type PodOf = Pick<PodInfo, 'namespace' | 'labels' | 'name'>;

/** The pods of a target, one pod or each pod of a class. */
const podsOf = (t: WaysTarget): PodOf[] => ('pods' in t ? t.pods : [t.name]).map((name) => ({ namespace: t.namespace, labels: t.labels, name }));

/**
 * Whether Services netatlas may not read may send calls to one of these pods through a waypoint it cannot tell: where
 * a waypoint may exist, any Service may name one and select any pod but a Gateway's own, which takes none, and an
 * EndpointSlice may name any pod, a Gateway's too, for a Service netatlas cannot see.
 */
function servicesUnreadReach(r: ClusterResources, g: Gateways, pods: readonly PodOf[]): boolean {
  if (!forbidden(r, 'services') || !mayHaveWaypoint(g)) return false;
  const { named } = sliceIndexOf(r);
  return pods.some((p) => !isInstance(g, p) || named.has(`${p.namespace}/${p.name}`));
}

/** One waypoint of a workload: which of its Services and ServiceEntries use it, whether its pods do, and the policies it applies to calls to it. */
export interface WorkloadWaypoint {
  readonly waypoint: string;
  /** The Services that reach its pods and use it, as `serviceText` names them for the workload, sorted. */
  readonly services: readonly string[];
  /** The ServiceEntries that select its pods and use it, by name, sorted: an entry selects pods of its own namespace only. */
  readonly serviceEntries: readonly string[];
  readonly pods: boolean;
  /** The policies attached at it for calls to this workload that count (neither AUDIT nor a dry run). */
  readonly policies: readonly AuthorizationPolicyObject[];
}

/** How calls reach one workload: the waypoints that take some of them, and why netatlas cannot tell about others. */
export interface WorkloadWays {
  readonly waypoints: readonly WorkloadWaypoint[];
  /**
   * What netatlas cannot tell, by the Service it is about, as `serviceText` names it for the workload, or by the
   * ServiceEntry, by name; neither where it is about the pods, or about a kind netatlas may not read.
   */
  readonly notKnown: readonly { readonly service?: string; readonly serviceEntry?: string; readonly reason: string }[];
}

const NO_WAYS: WorkloadWays = { waypoints: [], notKnown: [] };

/** What one target of a policy attached by targetRef or targetRefs does, with the note the policy list and the Policy map give it. */
export type TargetOutcome =
  | {
      readonly kind: 'applies';
      readonly note: string;
      /** Where: at one waypoint for every call it takes, at one waypoint for calls to one Service, or at every waypoint. */
      readonly at: { readonly gateway: string } | { readonly gateway: string; readonly service: string } | { readonly every: true };
    }
  | {
      /** Enforced nowhere, not evaluated, or not known. */
      readonly kind: 'not-applied';
      readonly note: string;
      /** The Gateway of the policy's namespace it names, where that Gateway is no waypoint: the proxies of that Gateway may apply it. */
      readonly ingress?: string;
    };

/** A policy's targets as Istio reads them: targetRefs, else targetRef (GetTargetRefs, policyattachment.go:115-121). */
export const targetsOf = (p: AuthorizationPolicyObject): readonly IstioTargetRef[] => (p.spec.targetRefs?.length ? p.spec.targetRefs : p.spec.targetRef ? [p.spec.targetRef] : []);

/**
 * Whether a waypoint may decide calls in the cluster: one takes calls only from pods in ambient mode, and applies only
 * policies attached by targetRef or targetRefs. Elsewhere the kinds that place a waypoint, and the EndpointSlices that
 * say which Services reach a pod, change nothing the maps say.
 */
export const waypointsMatter = (r: ClusterResources): boolean =>
  r.pods.some((p) => p.mesh === 'ambient') || (r.authorizationPolicies !== 'not-installed' && r.authorizationPolicies.some((p) => targetsOf(p).length > 0));

/**
 * Whether netatlas may not read the EndpointSlices where a waypoint may decide calls. Any Service, of any namespace, may
 * then send calls to any pod, straight or through a waypoint netatlas does not judge, and any endpoint may give a pod's
 * address without naming the pod, so every pod has a way straight and a way netatlas cannot judge, which an ingress
 * gateway may take too. Only "cannot tell" is never wrong there.
 */
const slicesUnread = (r: ClusterResources): boolean => forbidden(r, 'endpointslices') && waypointsMatter(r);

/**
 * Whether netatlas may not read the ServiceEntries where the ways model runs. Any entry may then select any pod and
 * send calls to it straight, or through a waypoint netatlas cannot judge, and any entry's addresses may cover a pod's
 * address, a way every caller in the mesh may take, an ingress gateway too (`coveringIndexOf`), whether or not the
 * cluster serves the Gateway API.
 */
const entriesUnread = (r: ClusterResources): boolean => forbidden(r, 'serviceentries') && waypointsMatter(r);

/**
 * Whether a policy decides anything: Istio only logs what an AUDIT policy would decide, or one in dry-run mode, whose
 * istio.io/dry-run Go's strconv.ParseBool reads as true (isDryRun in pilot/pkg/security/authz/builder/builder.go for
 * sidecars and waypoints, convertAuthorizationPolicy in pilot/pkg/serviceregistry/ambient/authorization.go for ztunnel,
 * at 1.32.0). Any other value, one ParseBool cannot read too, is enforced.
 */
export const counts = (p: AuthorizationPolicyObject): boolean => p.spec.action !== 'AUDIT' && !readsAsTrue(p.metadata.annotations?.['istio.io/dry-run']);

/** Istio compares a target's group and kind together, with an empty group read as core (matchesGroupKind, CanonicalGroup). */
const KIND_GROUPS: Readonly<Record<string, { readonly group: string; readonly text: string }>> = {
  Gateway: { group: GATEWAY_API_GROUP, text: GATEWAY_API_GROUP },
  GatewayClass: { group: GATEWAY_API_GROUP, text: GATEWAY_API_GROUP },
  Service: { group: 'core', text: 'core or an empty group' },
  ServiceEntry: { group: SERVICE_ENTRY_GROUP, text: SERVICE_ENTRY_GROUP },
};

const NO_GATEWAY_API = 'Enforced nowhere: this cluster has no Gateway API, so it has no waypoint or Gateway to apply it.';
const notEvaluated = (reason: string) => `Not evaluated: ${reason}.`;

function outcomeOf(r: ClusterResources, g: Gateways, p: AuthorizationPolicyObject, t: IstioTargetRef): TargetOutcome {
  const namespace = p.metadata.namespace;
  const nowhere = (text: string): TargetOutcome => ({ kind: 'not-applied', note: `Enforced nowhere: ${text}` });
  const notApplied = (note: string): TargetOutcome => ({ kind: 'not-applied', note });
  if (g.kind === 'none') return notApplied(NO_GATEWAY_API);
  const known = KIND_GROUPS[t.kind];
  if (known && (t.group || 'core') !== known.group) return nowhere(`Istio matches a ${t.kind} target only with group ${known.text}.`);
  switch (t.kind) {
    case 'Gateway': {
      if (g.kind === 'not-known') return notApplied(notEvaluated(g.reason));
      const gw = g.gateways.find((x) => x.namespace === namespace && x.name === t.name);
      if (!gw) return nowhere(`this namespace has no Gateway ${t.name}.`);
      if (!isWaypointGateway(g, gw)) {
        return { kind: 'not-applied', note: `Not evaluated: attached to Gateway ${t.name}, which is no waypoint. netatlas does not evaluate policies attached to ingress gateways yet.`, ingress: t.name };
      }
      const what = takes(trafficOf(gw, classOf(g, gw)), 'workload') ? 'the Services and pods that use it.' : 'the Services that use it, not calls straight to their pods.';
      return { kind: 'applies', note: `At waypoint ${waypointText(`${namespace}/${t.name}`)}: decides calls to ${what}`, at: { gateway: `${namespace}/${t.name}` } };
    }
    case 'GatewayClass': {
      const root = r.istioSettings.rootNamespace;
      if (namespace !== root) return nowhere(`a policy attached to a GatewayClass applies only from the mesh's root namespace, ${root}.`);
      // Istio's status calls a target bound for any class of its mesh controller (pilot/pkg/serviceregistry/ambient/
      // policies.go), but a waypoint applies it only for this one (ShouldAttachPolicy, pilot/pkg/model/policyattachment.go).
      if (t.name !== WAYPOINT_CLASS) return notApplied(`Not evaluated: attached to GatewayClass ${t.name}. netatlas evaluates a GatewayClass target only for ${WAYPOINT_CLASS}.`);
      if (g.kind === 'not-known') return notApplied(notEvaluated(g.reason));
      // A waypoint applies it to every call it takes, as one aimed at its Gateway, and a pod uses only a waypoint that
      // takes calls to pods, so the one sentence holds whatever traffic each waypoint takes.
      return { kind: 'applies', note: 'At every waypoint of the mesh: decides calls to the Services and pods that use them.', at: { every: true } };
    }
    case 'Service': {
      if (forbidden(r, 'services')) return notApplied(notEvaluated(mayNotReadText(['services'])));
      if (!r.services.some((s) => s.namespace === namespace && s.name === t.name)) return nowhere(`this namespace has no Service ${t.name}.`);
      const b = serviceBinding(r, namespace, t.name);
      if (b.kind === 'none') return nowhere(`Service ${t.name} uses no waypoint, and only a waypoint applies a policy attached to a Service.`);
      if (b.kind === 'not-known') return notApplied(notEvaluated(b.reason));
      return { kind: 'applies', note: `At waypoint ${waypointText(b.waypoint)}, for calls to Service ${t.name}.`, at: { gateway: b.waypoint, service: t.name } };
    }
    case 'ServiceEntry':
      return notApplied(`Not evaluated: attached to ServiceEntry ${t.name}. netatlas does not evaluate policies for ServiceEntries yet.`);
    default:
      return notApplied(`Not evaluated: attached to ${t.kind} ${t.name}, a kind netatlas does not read.`);
  }
}

/** A ServiceEntry that gives a way in to the pods it selects (`serviceEntryBinding`), as the ways in read it. */
interface EntryWay {
  readonly namespace: string;
  readonly name: string;
  /** Its workloadSelector's labels, never empty. */
  readonly selector: Labels;
  readonly binding: Binding;
  /** Whether an ingress gateway may take its way through a waypoint (`ingressUsesWaypoint`). */
  readonly ingress: boolean;
  /**
   * Why netatlas cannot judge its way, as the panel gives it after the entry: the reason its binding gives, or, where
   * it uses a waypoint, a policy that counts attached to it, which the waypoint applies to the calls to it
   * (pilot/pkg/model/policyattachment.go:175-184 at 1.32.0) and netatlas does not evaluate (`outcomeOf`).
   */
  readonly untold?: string;
}

/** The cluster's waypoints as the views read them, worked out once per resources object, as the graph is. */
interface WaypointIndex {
  readonly targets: (p: AuthorizationPolicyObject) => readonly TargetOutcome[];
  /** Every workload's id, sorted. */
  readonly ids: readonly string[];
  /** The Services of a workload: those that reach any of its pods (`servicesReaching`). */
  readonly services: (workloadId: string) => readonly ServiceInfo[];
  /** The waypoint that takes calls addressed to the Service (`serviceBinding`). */
  readonly binding: (s: ServiceInfo) => Binding;
  /** The ServiceEntries that give a way in to pods of this namespace with these labels, in the order the cluster lists them. */
  readonly entries: (pod: Pick<PodInfo, 'namespace' | 'labels'>) => readonly EntryWay[];
  /** The ServiceEntries that give a way in to any pod of the workload, each once, in the order the cluster lists them. */
  readonly entriesOf: (workloadId: string) => readonly EntryWay[];
  /** `entriesUnread` of the cluster. */
  readonly entriesUnread: boolean;
  readonly ways: (workloadId: string) => WorkloadWays;
  /** The workloads whose Services, ServiceEntries or pods use the waypoint `namespace/name`; with no name, any waypoint. */
  readonly bound: (waypoint?: string) => readonly string[];
}

/** The reason a way through `waypoint` to the ServiceEntry `name` is untold where a policy is attached to the entry. */
const attachedToEntry = (name: string, waypoint: string): string =>
  `a policy attached to its ServiceEntry ${name} applies at its waypoint ${waypointText(waypoint)}, and netatlas does not evaluate policies attached to ServiceEntries yet`;

/** The ServiceEntries that give a way in, each with its binding and whether netatlas can judge that way. */
function entryWaysOf(r: ClusterResources, policies: readonly AuthorizationPolicyObject[]): EntryWay[] {
  return (r.serviceEntries === 'not-installed' ? [] : r.serviceEntries).flatMap((se): EntryWay[] => {
    const binding = serviceEntryBinding(r, se);
    if (!binding) return [];
    const { namespace, name, labels = {} } = se.metadata;
    // Istio matches a ServiceEntry target by its group, kind and name, in the policy's namespace (policyattachment.go:175-184).
    const attached = policies.some((p) => p.metadata.namespace === namespace && targetsOf(p).some((t) => t.kind === 'ServiceEntry' && t.group === SERVICE_ENTRY_GROUP && t.name === name));
    const untold = binding.kind === 'not-known' ? binding.reason : binding.kind === 'waypoint' && attached ? attachedToEntry(name, binding.waypoint) : undefined;
    return [{ namespace, name, selector: se.spec.workloadSelector?.labels ?? {}, binding, ingress: ingressUsesWaypoint(r, { namespace, labels }), ...(untold !== undefined && { untold }) }];
  });
}

const indexes = new WeakMap<ClusterResources, WaypointIndex>();

function indexOf(r: ClusterResources): WaypointIndex {
  const cached = indexes.get(r);
  if (cached) return cached;
  const g = gatewaysOf(r);
  const outcomes = new Map<AuthorizationPolicyObject, readonly TargetOutcome[]>();
  const targets = (p: AuthorizationPolicyObject) => {
    const seen = outcomes.get(p);
    if (seen) return seen;
    const list = targetsOf(p).map((t) => outcomeOf(r, g, p, t));
    outcomes.set(p, list);
    return list;
  };
  const policies = (r.authorizationPolicies === 'not-installed' ? [] : r.authorizationPolicies).filter((p) => targetsOf(p).length && counts(p));
  const bindings = new Map(r.services.map((s) => [s, serviceBinding(r, s.namespace, s.name)] as const));
  const binding = (s: ServiceInfo): Binding => bindings.get(s) ?? NONE;
  const entryWays = entryWaysOf(r, policies);
  // An entry selects pods of its own namespace only (workloads.go:695).
  const entries = (pod: Pick<PodInfo, 'namespace' | 'labels'>) => entryWays.filter((e) => e.namespace === pod.namespace && matchesSelector({ matchLabels: e.selector }, pod.labels));
  const podsById = Map.groupBy(r.pods, workloadIdOf);
  const ids = [...podsById.keys()].sort(compareText);
  // Every Service that reaches any pod of the workload, and every ServiceEntry that selects one, each once, in the
  // order the cluster lists them.
  const servicesById = new Map(
    ids.map((id) => {
      const reaching = new Set((podsById.get(id) ?? []).flatMap((p) => servicesReaching(r, p)));
      return [id, r.services.filter((s) => reaching.has(s))] as const;
    }),
  );
  const entriesById = new Map(
    ids.map((id) => {
      const selecting = new Set((podsById.get(id) ?? []).flatMap(entries));
      return [id, entryWays.filter((e) => selecting.has(e))] as const;
    }),
  );
  const unread = entriesUnread(r);
  const waysById = new Map(
    ids.map((id) => [id, waysOf(r, g, podsById.get(id) ?? [], servicesById.get(id) ?? [], entriesById.get(id) ?? [], unread, binding, policies, targets)] as const),
  );
  const index: WaypointIndex = {
    targets,
    ids,
    services: (id) => servicesById.get(id) ?? [],
    binding,
    entries,
    entriesOf: (id) => entriesById.get(id) ?? [],
    entriesUnread: unread,
    ways: (id) => waysById.get(id) ?? NO_WAYS,
    bound: (waypoint) => ids.filter((id) => (waysById.get(id)?.waypoints ?? []).some((w) => waypoint === undefined || w.waypoint === waypoint)),
  };
  indexes.set(r, index);
  return index;
}

/**
 * Whether a call addressed to a Service or a ServiceEntry may reach the target with no waypoint between: through a
 * Service that reaches it (`mayGoStraight`), or an entry that selects it and uses no waypoint, or through any Service
 * or entry, while netatlas may not read the Services, the EndpointSlices or the ServiceEntries.
 */
function mayReachStraight(r: ClusterResources, index: WaypointIndex, reaching: readonly ServiceInfo[], entries: readonly EntryWay[]): boolean {
  return (
    forbidden(r, 'services') ||
    slicesUnread(r) ||
    index.entriesUnread ||
    reaching.some((s) => mayGoStraight(s, index.binding(s))) ||
    entries.some((e) => e.binding.kind === 'none')
  );
}

/**
 * Whether a target outcome applies at `waypoint` to calls addressed to one of `services`, or, with none, to a pod: a
 * Service target applies only to calls to its Service, which is in the policy's namespace.
 */
const appliesOn = (o: TargetOutcome, p: AuthorizationPolicyObject, waypoint: string, services: readonly ServiceInfo[]): boolean => {
  if (o.kind !== 'applies') return false;
  if ('every' in o.at) return true;
  if (o.at.gateway !== waypoint) return false;
  if (!('service' in o.at)) return true;
  const { service } = o.at;
  return services.some((s) => s.namespace === p.metadata.namespace && s.name === service);
};

function waysOf(
  r: ClusterResources,
  g: Gateways,
  pods: readonly PodInfo[],
  ofWorkload: readonly ServiceInfo[],
  entries: readonly EntryWay[],
  entriesRefused: boolean,
  binding: (s: ServiceInfo) => Binding,
  policies: readonly AuthorizationPolicyObject[],
  targets: (p: AuthorizationPolicyObject) => readonly TargetOutcome[],
): WorkloadWays {
  const [first] = pods;
  if (!first || g.kind === 'none') return NO_WAYS;
  const { namespace } = first;
  const services = ofWorkload.map((s) => ({ s, b: binding(s) }));
  const podBindings = pods.map((p) => podBinding(r, p));
  type AtWaypoint = { readonly services: ServiceInfo[]; readonly serviceEntries: string[]; pods: boolean };
  const byWaypoint = new Map<string, AtWaypoint>();
  const at = (w: string): AtWaypoint => {
    const seen = byWaypoint.get(w);
    if (seen) return seen;
    const made: AtWaypoint = { services: [], serviceEntries: [], pods: false };
    byWaypoint.set(w, made);
    return made;
  };
  for (const { s, b } of services) if (b.kind === 'waypoint') at(b.waypoint).services.push(s);
  // An entry whose way through its waypoint netatlas cannot judge still sends its calls through that waypoint.
  for (const e of entries) if (e.binding.kind === 'waypoint') at(e.binding.waypoint).serviceEntries.push(e.name);
  for (const b of podBindings) if (b.kind === 'waypoint') at(b.waypoint).pods = true;
  const waypoints = [...byWaypoint]
    .sort(([a], [b]) => compareText(a, b))
    .map(([waypoint, w]): WorkloadWaypoint => ({
      waypoint,
      services: w.services.map((s) => serviceText(s, namespace)).sort(compareText),
      serviceEntries: w.serviceEntries.toSorted(compareText),
      pods: w.pods,
      policies: policies.filter((p) => targets(p).some((o) => appliesOn(o, p, waypoint, w.services))),
    }));
  const keys = pods.map((p) => `${p.namespace}/${p.name}`);
  // The EndpointSlices and ServiceEntries netatlas cannot read may send calls to a Gateway's own pods too.
  const reasons: { readonly service?: string; readonly serviceEntry?: string; readonly reason: string }[] = [
    ...(servicesUnreadReach(r, g, pods) ? [{ reason: mayNotReadText(['services']) }] : []),
    ...(slicesUnread(r) ? [{ reason: mayNotReadText(['endpointslices']) }] : []),
    ...(entriesRefused ? [{ reason: mayNotReadText(['serviceentries']) }] : []),
    ...services.flatMap(({ s, b }) => (b.kind === 'not-known' ? [{ service: serviceText(s, namespace), reason: b.reason }] : [])),
    // Only the reason: an endpoint that names no pod makes its Service none of the workload's.
    ...addressMatches(r, keys).map((m) => ({ service: serviceText(m, namespace), reason: ADDRESS_ONLY })),
    ...entries.flatMap((e) => (e.untold === undefined ? [] : [{ serviceEntry: e.name, reason: e.untold }])),
    ...coveringEntries(r, keys).map((e) => ({ serviceEntry: serviceText(e, namespace), reason: COVERS_ADDRESS })),
    ...podBindings.flatMap((b) => (b.kind === 'not-known' ? [{ reason: b.reason }] : [])),
  ];
  // A reason about a whole kind, the Gateways netatlas cannot read, is one sentence whatever it is about, and a reason
  // about the pods alone is said already where a Service or an entry gives the same; any other is said once for each
  // Service or entry it is about.
  const wholeKind = g.kind === 'not-known' ? g.reason : undefined;
  const said = (x: (typeof reasons)[number], y: (typeof reasons)[number]) =>
    y.reason === x.reason && (x.reason === wholeKind || (x.service === undefined && x.serviceEntry === undefined) || (y.service === x.service && y.serviceEntry === x.serviceEntry));
  return { waypoints, notKnown: reasons.filter((x, i) => !reasons.slice(0, i).some((y) => said(x, y))) };
}

/** How calls reach the workload: which waypoints take some of them, and what netatlas cannot tell. */
export const workloadWays = (r: ClusterResources, workloadId: string): WorkloadWays => indexOf(r).ways(workloadId);

/** Whether the cluster runs a waypoint. It reads every pod, so a caller asks it once and passes the answer to `behindWaypoint`. */
export const runsWaypoint = (r: ClusterResources): boolean => r.pods.some(isWaypoint);

/**
 * Whether calls to a workload of mesh `mesh` may pass a waypoint, given whether the cluster runs one (`runsWaypoint`):
 * it does and the workload is in ambient mode. Istio then names the waypoint as the calls' destination, not the
 * workload, so no figure says whether the workload was called.
 */
export const behindWaypoint = (waypoints: boolean, mesh: Mesh): boolean => waypoints && mesh === 'ambient';

/** Whether netatlas knows that no waypoint takes calls to the workload: none takes any, and none of its bindings is left untold. */
export function takesNoWaypoint(r: ClusterResources, workloadId: string): boolean {
  const ways = workloadWays(r, workloadId);
  return ways.waypoints.length === 0 && ways.notKnown.length === 0;
}

/**
 * The Services with a cluster IP that reach pods of the workload and use no waypoint, as `serviceText` names them,
 * sorted: a call to one reaches those pods with no waypoint between, whatever waypoint the pods use. One whose waypoint
 * netatlas cannot tell is left out: the workload's untold reasons name it.
 */
export function servicesWithoutWaypoint(r: ClusterResources, workloadId: string): string[] {
  const index = indexOf(r);
  const [namespace] = splitName(workloadId);
  return index
    .services(workloadId)
    .filter((s) => !s.headless && index.binding(s).kind === 'none')
    .map((s) => serviceText(s, namespace))
    .sort(compareText);
}

/** The ServiceEntries that select pods of the workload and use no waypoint, by name, sorted, as `servicesWithoutWaypoint` for Services. */
export function serviceEntriesWithoutWaypoint(r: ClusterResources, workloadId: string): string[] {
  return indexOf(r)
    .entriesOf(workloadId)
    .filter((e) => e.binding.kind === 'none')
    .map((e) => e.name)
    .sort(compareText);
}

/** What each target of a policy attached by targetRef or targetRefs does; empty for a policy with a selector. */
export const targetOutcomes = (r: ClusterResources, p: AuthorizationPolicyObject): readonly TargetOutcome[] => indexOf(r).targets(p);

/** The workloads a policy attached by targetRef or targetRefs covers: those whose Services or pods use a waypoint that applies it to them. */
export function coveredWorkloads(r: ClusterResources, p: AuthorizationPolicyObject): string[] {
  const index = indexOf(r);
  const ids = targetOutcomes(r, p).flatMap((o) => {
    if (o.kind !== 'applies') return [];
    if ('every' in o.at) return index.bound();
    if ('service' in o.at) {
      const { service } = o.at;
      return index.ids.filter((id) => index.services(id).some((s) => s.namespace === p.metadata.namespace && s.name === service));
    }
    return index.bound(o.at.gateway);
  });
  return [...new Set(ids)].sort(compareText);
}

/** One way in through a waypoint to a pod of a workload: a call addressed to one of its Services or ServiceEntries, or to the pod itself. */
export interface WayThrough {
  readonly waypoint: string;
  /** The Service the call is addressed to, as `serviceText` names it for the workload; absent for a call addressed to a ServiceEntry or the pod. */
  readonly service?: string;
  /** The ServiceEntry the call is addressed to, by name; absent for a call addressed to a Service or the pod. */
  readonly serviceEntry?: string;
  /**
   * Whether the Service or ServiceEntry, or its own namespace, asks ingress gateways to pass the waypoint too
   * (istio.io/ingress-use-waypoint). Never on a call addressed to the pod: an ingress gateway addresses a Service.
   */
  readonly ingress: boolean;
  /**
   * The policies the waypoint applies to the calls that come this way: those aimed at it, at the Service, or at every
   * waypoint. A way to a ServiceEntry with a policy attached to the entry is not one of these ways: netatlas cannot
   * judge it (`EntryWay.untold`).
   */
  readonly policies: readonly AuthorizationPolicyObject[];
  /**
   * On a call addressed to the pod, where the waypoint also has policies attached to the Services that reach the pod:
   * all its policies for this pod, in its order, which it applies if it applies those of the Services to such a call
   * too. Istio 1.32.0's code does not: the waypoint builds its chains for calls addressed to a pod with no Service
   * (buildWaypointNetworkFilters(nil, ...) for direct-tcp and direct-http, listener_waypoint.go), and a policy attached to
   * a Service attaches only where the proxy serves that Service (ShouldAttachPolicy, policyattachment.go). Istio's
   * documentation does not say so, and the code may change, so the call is judged both ways, which gives the answer that
   * holds under either.
   */
  readonly wider?: readonly AuthorizationPolicyObject[];
}

/** Whether the policy applies at `waypoint` to calls addressed to `service`, or with none to a pod (`appliesOn`). */
const appliesOnWay = (r: ClusterResources, p: AuthorizationPolicyObject, waypoint: string, service?: ServiceInfo) =>
  targetOutcomes(r, p).some((o) => appliesOn(o, p, waypoint, service ? [service] : []));

/**
 * The ways in to the target that netatlas cannot judge, one per cause, each with whether an ingress gateway may take it
 * as on a way through: each Service whose EndpointSlice gives the address of one of its pods without naming the pod, or
 * naming another (`addressMatches`); each Service with a cluster IP that reaches its pods and whose waypoint netatlas
 * cannot tell, since a call to it may pass a proxy whose identity the pods see, not the caller's; each ServiceEntry
 * that selects its pods and whose way netatlas cannot judge (`EntryWay.untold`); each ServiceEntry whose addresses
 * cover a pod's address (`coveringEntries`), which an ingress gateway may take too; the pods' own waypoint where
 * netatlas cannot tell it, which no ingress gateway takes, as it addresses a Service; the Services netatlas may not
 * read (`servicesUnreadReach`); and EndpointSlices or ServiceEntries that may not be read (`slicesUnread`,
 * `entriesUnread`). A Service with no cluster IP gives no way of its own: a call to it is addressed to a pod and takes
 * the pod's own ways.
 */
function untoldWays(
  r: ClusterResources,
  index: WaypointIndex,
  target: WaysTarget,
  reaching: readonly ServiceInfo[],
  entries: readonly EntryWay[],
  bound: Binding,
): { readonly ingress: boolean }[] {
  const byCause = new Map<string, boolean>();
  const keys = podKeys(target);
  for (const m of addressMatches(r, keys)) byCause.set(`Service ${m.namespace}/${m.name}`, m.ingress);
  for (const s of reaching) if (!s.headless && index.binding(s).kind === 'not-known') byCause.set(`Service ${s.namespace}/${s.name}`, ingressUsesWaypoint(r, s));
  for (const e of entries) if (e.untold !== undefined) byCause.set(`ServiceEntry ${e.namespace}/${e.name}`, e.ingress);
  for (const e of coveringEntries(r, keys)) byCause.set(`the addresses of ServiceEntry ${e.namespace}/${e.name}`, true);
  if (bound.kind === 'not-known') byCause.set('the pods', false);
  if (servicesUnreadReach(r, gatewaysOf(r), podsOf(target))) byCause.set('Services', true);
  return [...[...byCause.values()].map((ingress) => ({ ingress })), ...(slicesUnread(r) ? [{ ingress: true }] : []), ...(index.entriesUnread ? [{ ingress: true }] : [])];
}

/**
 * Whether a way into the target that netatlas cannot judge is one a caller with a sidecar may take too, as every caller
 * in the mesh may: a ServiceEntry whose addresses cover a pod's address (`coveringIndexOf`), or ServiceEntries netatlas
 * may not read, any of which may.
 */
export function untoldForEveryCaller(r: ClusterResources, target: WaysTarget): boolean {
  return entriesUnread(r) || coveringEntries(r, podKeys(target)).length > 0;
}

/**
 * The ways in to the target, one pod or a class of pods of a workload, for a caller in ambient mode, whose ztunnel sends
 * a call through the waypoint of the Service, ServiceEntry or pod it addresses: through a waypoint for each Service that
 * reaches the target (`servicesReaching`) and each ServiceEntry that selects it (`serviceEntryBinding`) and uses one, and
 * for the pods when they use one; and straight to the pods unless they use one and no call addressed to a Service or a
 * ServiceEntry may reach them with no waypoint between (`mayReachStraight`; "Waypoint traffic types",
 * https://istio.io/latest/docs/ambient/usage/waypoint/). A class has the ways of any of its pods: a way counted never
 * adds a refusal, and a pair is refused for certain only where every way refuses it. An ingress gateway takes only the
 * ways through a waypoint marked `ingress`, and those only if istiod sends ingress calls through waypoints. A binding
 * netatlas cannot tell gives no way through: the panel says it cannot tell, the calls are judged straight to the pods
 * too, and `untold` holds a way for it. `untold` holds the ways netatlas cannot judge (`untoldWays`), which a caller
 * takes by the same rule as a way through, and every caller in the mesh where `untoldForEveryCaller` says so.
 */
export function ambientWaysIn(
  r: ClusterResources,
  workloadId: string,
  target: WaysTarget,
): { readonly through: readonly WayThrough[]; readonly straight: boolean; readonly untold: readonly { readonly ingress: boolean }[] } {
  const index = indexOf(r);
  const ways = index.ways(workloadId), bound = podBinding(r, target);
  const reaching = servicesReaching(r, target), entries = index.entries(target);
  const through = ways.waypoints.flatMap((w): WayThrough[] => {
    const on = (service?: ServiceInfo) => w.policies.filter((p) => appliesOnWay(r, p, w.waypoint, service));
    // A Service that uses this waypoint and reaches other pods of the workload only is no way in to these.
    const atWaypoint = reaching
      .filter((s) => {
        const b = index.binding(s);
        return b.kind === 'waypoint' && b.waypoint === w.waypoint;
      })
      .map((s) => ({ s, text: serviceText(s, target.namespace) }))
      .sort((a, b) => compareText(a.text, b.text));
    const toServices = atWaypoint.map(({ s, text }): WayThrough => ({ waypoint: w.waypoint, service: text, ingress: ingressUsesWaypoint(r, s), policies: on(s) }));
    // A policy attached to a Service applies only to calls to that Service, so a call to an entry meets those aimed at
    // the waypoint or at every waypoint, as a call to the pod does (policyattachment.go:164-184).
    const toEntries = entries
      .filter((e) => e.untold === undefined && e.binding.kind === 'waypoint' && e.binding.waypoint === w.waypoint)
      .toSorted((a, b) => compareText(a.name, b.name))
      .map((e): WayThrough => ({ waypoint: w.waypoint, serviceEntry: e.name, ingress: e.ingress, policies: on() }));
    if (bound.kind !== 'waypoint' || bound.waypoint !== w.waypoint) return [...toServices, ...toEntries];
    const toPod = on();
    const forThesePods = w.policies.filter((p) => appliesOnWay(r, p, w.waypoint) || atWaypoint.some(({ s }) => appliesOnWay(r, p, w.waypoint, s)));
    return [...toServices, ...toEntries, { waypoint: w.waypoint, ingress: false, policies: toPod, ...(toPod.length < forThesePods.length ? { wider: forThesePods } : {}) }];
  });
  return {
    through,
    straight: bound.kind !== 'waypoint' || mayReachStraight(r, index, reaching, entries),
    untold: untoldWays(r, index, target, reaching, entries, bound),
  };
}
