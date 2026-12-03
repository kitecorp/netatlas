import { compareText, workloadIdOf } from './classes';
import { cannotReadDepends, forbidden, mayNotReadText, workloadText } from './format';
import { GATEWAY_NAME } from './istio-proxies';
import { matchesSelector } from './selectors';
import type { AuthorizationPolicyObject, ClusterResources, GatewayClassInfo, GatewayInfo, IstioTargetRef, Labels, PodInfo, ServiceInfo } from './types';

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
/** The class a root-namespace policy aims at to apply at every waypoint (policyattachment.go, ShouldAttachPolicy). */
const WAYPOINT_CLASS = 'istio-waypoint';
const GATEWAY_API_GROUP = 'gateway.networking.k8s.io';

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

function gatewaysOf(r: ClusterResources): Gateways {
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
const isWaypointGateway = (g: Extract<Gateways, { kind: 'read' }>, gw: GatewayInfo): boolean => classOf(g, gw)?.controllerName === MESH_CONTROLLER;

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
  if (!gw || !gw.addressed) return NONE;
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
  return g.kind === 'not-known' || (g.kind === 'read' && g.gateways.some((gw) => gw.addressed));
}

/**
 * What an edge between two workloads in ambient mode depends on where netatlas cannot read what could place a waypoint
 * between them: why it cannot read the Gateways (the Gateway API served without v1, or the first refused of Gateways
 * and GatewayClasses), else refused Services; undefined where it reads them all, or where the cluster serves no Gateway
 * API and so has no waypoint. A refused kind reads as `cannotReadDepends` writes it, the reason being `mayNotReadText`.
 */
export function waypointDepends(r: ClusterResources): string | undefined {
  const g = gatewaysOf(r);
  if (g.kind === 'not-known') return `depends: ${g.reason}`;
  return g.kind === 'read' && forbidden(r, 'services') ? cannotReadDepends(['services']) : undefined;
}

/**
 * The second waypoint a Service sends a share of its calls to, as `<namespace>/<name>`: its own
 * istio.io/use-waypoint-canary, else its namespace's while the Service names no waypoint of its own
 * (ResolveUseWaypointCanary); `none` names none.
 */
function canaryOf(s: ServiceInfo, namespaceLabels: Labels): string | undefined {
  const carrier = s.labels[CANARY] === undefined && s.labels[USE_WAYPOINT] === undefined ? namespaceLabels : s.labels;
  const name = carrier[CANARY];
  return !name || name === 'none' ? undefined : `${carrier[CANARY_NAMESPACE] ?? s.namespace}/${name}`;
}

/**
 * Whether the pod is one of a Gateway's own: Istio treats a pod whose gateway-name label names a Gateway of its
 * namespace with an address as that Gateway, which takes no waypoint (computeWaypoint, workloads.go). While the
 * Gateways cannot be read, the label alone says so.
 */
function isInstance(g: Gateways, pod: Pick<PodInfo, 'namespace' | 'labels'>): boolean {
  const name = pod.labels[GATEWAY_NAME];
  return name !== undefined && (g.kind !== 'read' || g.gateways.some((gw) => gw.namespace === pod.namespace && gw.name === name && gw.addressed));
}

/** The waypoint that takes calls addressed to the Service `namespace/name`. */
export function serviceBinding(r: ClusterResources, namespace: string, name: string): Binding {
  const g = gatewaysOf(r);
  if (g.kind === 'none') return NONE;
  if (forbidden(r, 'services')) return mayHaveWaypoint(g) ? notKnown(mayNotReadText(['services'])) : NONE;
  const s = r.services.find((x) => x.namespace === namespace && x.name === name);
  if (!s || NO_WAYPOINT_FOR.has(s.labels[MANAGED] ?? '')) return NONE;
  const namespaceLabels = labelsOfNamespace(r, namespace);
  const named = namedWaypoint(s.labels, namespace, namespaceLabels);
  if (!named) return NONE;
  const bound = bindTo(g, named, namespace, namespaceLabels, 'service');
  if (bound.kind === 'wrong-traffic') {
    // The documentation says the namespace's waypoint then takes the calls; the code gives none (waypoints.go:152-177).
    const fromNamespace = named.own ? namedWaypoint({}, namespace, namespaceLabels) : undefined;
    const theirs = fromNamespace ? bindTo(g, fromNamespace, namespace, namespaceLabels, 'service') : NONE;
    if (theirs.kind === 'not-known') return theirs;
    return theirs.kind === 'waypoint'
      ? notKnown(
          `its Service ${name} names the waypoint ${workloadText(named.namespace, named.name)}, which does not handle service traffic, and Istio's documentation and code differ on whether the namespace's waypoint then takes the calls`,
        )
      : NONE;
  }
  if (bound.kind !== 'waypoint') return bound;
  if (s.headless) return notKnown(`its Service ${name} has no cluster IP, so calls to it go to pod addresses, and Istio's documentation does not say which waypoint they pass`);
  // A canary of the same name is no second waypoint (buildWeightedWaypoints).
  const canary = canaryOf(s, namespaceLabels);
  if (canary && canary !== bound.waypoint) return notKnown(`its Service ${name} sends a share of its calls to a second waypoint, ${waypointText(canary)} (istio.io/use-waypoint-canary)`);
  return bound;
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
const selects = (s: ServiceInfo, labels: Labels): boolean => Object.keys(s.selector).length > 0 && matchesSelector({ matchLabels: s.selector }, labels);

/**
 * The Services that send calls to a pod: those of its namespace whose selector its labels match, whatever other pods
 * they select or leave out. A Service with no selector reaches endpoints netatlas does not read (the index's `untold`).
 */
const servicesSelecting = (r: ClusterResources, pod: Pick<PodInfo, 'namespace' | 'labels'>): ServiceInfo[] =>
  r.services.filter((s) => s.namespace === pod.namespace && selects(s, pod.labels));

/**
 * Whether a call addressed to the Service may reach its pods with no waypoint between: it has a cluster IP, and uses no
 * waypoint or one netatlas cannot tell. ztunnel sends a call addressed to a Service through that Service's waypoint only,
 * and skips the pod's own (src/proxy/outbound.rs at ztunnel 1.32.0). A call to a Service with no cluster IP is addressed
 * to a pod, and passes the pod's waypoint, or, for an ExternalName Service, to another host.
 */
const mayGoStraight = (s: ServiceInfo, b: Binding): boolean => !s.headless && b.kind !== 'waypoint';

/** The API server's own Service, which every cluster has: it has no selector, and sends calls to the API server, never to a pod. */
const isApiServerService = (s: ServiceInfo): boolean => s.namespace === 'default' && s.name === 'kubernetes';

/** Why a Service with a cluster IP, no selector and no waypoint leaves the ways straight to a workload's pods untold. */
const noSelectorReason = (name: string): string =>
  `the Service ${name} of its namespace has no selector, so netatlas does not read which pods it sends calls to, and calls to it pass no waypoint`;

/** Why a Service with a cluster IP and no selector that uses a waypoint leaves untold what decides the calls to a workload of its namespace. */
const noSelectorThroughReason = (name: string, waypoint: string): string =>
  `the Service ${name} of its namespace has no selector, so netatlas does not read which pods it sends calls to, and calls to it pass its waypoint ${waypointText(waypoint)}`;

/** Whether istio.io/ingress-use-waypoint on the Service, else its namespace, is true (ingressUseWaypointFromLabels, services.go). */
const ingressUsesWaypoint = (s: ServiceInfo, namespaceLabels: Labels): boolean => readsAsTrue(s.labels[INGRESS_USE_WAYPOINT] ?? namespaceLabels[INGRESS_USE_WAYPOINT]);

/** One waypoint of a workload: which of its Services use it, whether its pods do, and the policies it applies to calls to it. */
export interface WorkloadWaypoint {
  readonly waypoint: string;
  readonly services: readonly string[];
  readonly pods: boolean;
  /** The policies attached at it for calls to this workload that count (neither AUDIT nor a dry run). */
  readonly policies: readonly AuthorizationPolicyObject[];
}

/** How calls reach one workload: the waypoints that take some of them, and why netatlas cannot tell about others. */
export interface WorkloadWays {
  readonly waypoints: readonly WorkloadWaypoint[];
  /**
   * Each binding netatlas cannot tell, by the Service it is about; no Service where it is about the pods, the Services
   * cannot be read, or a Service of the namespace with no selector may reach the pods, straight or through its waypoint.
   */
  readonly notKnown: readonly { readonly service?: string; readonly reason: string }[];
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
  ServiceEntry: { group: 'networking.istio.io', text: 'networking.istio.io' },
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

/** A Service of the index's `untoldThrough`, with the reason each workload of its namespace gives for it. */
interface UntoldThrough {
  readonly service: ServiceInfo;
  readonly reason: { readonly service?: string; readonly reason: string };
}

/** The cluster's waypoints as the views read them, worked out once per resources object, as the graph is. */
interface WaypointIndex {
  readonly targets: (p: AuthorizationPolicyObject) => readonly TargetOutcome[];
  /** Every workload's id, sorted. */
  readonly ids: readonly string[];
  /** The Services of a workload: those that select any of its pods (`servicesSelecting`). */
  readonly services: (workloadId: string) => readonly ServiceInfo[];
  /** The waypoint that takes calls addressed to the Service (`serviceBinding`). */
  readonly binding: (s: ServiceInfo) => Binding;
  /**
   * The Services of the namespace with a cluster IP and no selector that may reach its pods with no waypoint between,
   * the API server's own left out: netatlas does not read which pods they send calls to.
   */
  readonly untold: (namespace: string) => readonly ServiceInfo[];
  /**
   * The Services of the namespace with a cluster IP and no selector that use a waypoint, or one netatlas cannot tell,
   * the API server's own left out, each with the reason a workload of the namespace gives: a call to one may pass a
   * waypoint netatlas does not judge on that way and then reach pods it does not read, so netatlas cannot judge that way
   * into any workload of the namespace.
   */
  readonly untoldThrough: (namespace: string) => readonly UntoldThrough[];
  readonly ways: (workloadId: string) => WorkloadWays;
  /** The workloads whose Services or pods use the waypoint `namespace/name`; with no name, any waypoint. */
  readonly bound: (waypoint?: string) => readonly string[];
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
  // A Service with no cluster IP is never addressed, so only one with a cluster IP may send calls to pods netatlas does not read.
  const noSelector = r.services.filter((s) => !Object.keys(s.selector).length && !s.headless && !isApiServerService(s));
  const untoldByNamespace = Map.groupBy(
    noSelector.filter((s) => mayGoStraight(s, binding(s))),
    (s) => s.namespace,
  );
  const untold = (namespace: string): readonly ServiceInfo[] => untoldByNamespace.get(namespace) ?? [];
  // One whose waypoint netatlas cannot tell (a canary, a Gateway of another class) may still send its calls through a
  // proxy whose policies netatlas does not judge on that way, so it leaves the same thing untold as one with a waypoint.
  const throughByNamespace = Map.groupBy(
    noSelector.flatMap((s): UntoldThrough[] => {
      const b = binding(s);
      if (b.kind === 'waypoint') return [{ service: s, reason: { reason: noSelectorThroughReason(s.name, b.waypoint) } }];
      return b.kind === 'not-known' ? [{ service: s, reason: { service: s.name, reason: b.reason } }] : [];
    }),
    (x) => x.service.namespace,
  );
  const untoldThrough = (namespace: string): readonly UntoldThrough[] => throughByNamespace.get(namespace) ?? [];
  const podsById = Map.groupBy(r.pods, workloadIdOf);
  const ids = [...podsById.keys()].sort(compareText);
  // Every Service that selects any pod of the workload, each once, in the order the cluster lists them.
  const servicesById = new Map(ids.map((id) => [id, r.services.filter((s) => (podsById.get(id) ?? []).some((p) => p.namespace === s.namespace && selects(s, p.labels)))] as const));
  const waysById = new Map(ids.map((id) => [id, waysOf(r, g, podsById.get(id) ?? [], servicesById.get(id) ?? [], { binding, untold, untoldThrough }, policies, targets)] as const));
  const index: WaypointIndex = {
    targets,
    ids,
    services: (id) => servicesById.get(id) ?? [],
    binding,
    untold,
    untoldThrough,
    ways: (id) => waysById.get(id) ?? NO_WAYS,
    bound: (waypoint) => ids.filter((id) => (waysById.get(id)?.waypoints ?? []).some((w) => waypoint === undefined || w.waypoint === waypoint)),
  };
  indexes.set(r, index);
  return index;
}

/**
 * Whether a call addressed to a Service may reach the pod with no waypoint between: through a Service that selects it
 * (`mayGoStraight`), through a Service of its namespace with no selector, which may send calls to any of its pods, or
 * through a Service netatlas may not read.
 */
function mayReachStraight(r: ClusterResources, index: Pick<WaypointIndex, 'binding' | 'untold'>, pod: Pick<PodInfo, 'namespace' | 'labels'>): boolean {
  return forbidden(r, 'services') || index.untold(pod.namespace).length > 0 || servicesSelecting(r, pod).some((s) => mayGoStraight(s, index.binding(s)));
}

function waysOf(
  r: ClusterResources,
  g: Gateways,
  pods: readonly PodInfo[],
  ofWorkload: readonly ServiceInfo[],
  index: Pick<WaypointIndex, 'binding' | 'untold' | 'untoldThrough'>,
  policies: readonly AuthorizationPolicyObject[],
  targets: (p: AuthorizationPolicyObject) => readonly TargetOutcome[],
): WorkloadWays {
  const [first] = pods;
  if (!first || g.kind === 'none') return NO_WAYS;
  const services = ofWorkload.map((s) => ({ s, b: index.binding(s) }));
  const podBindings = pods.map((p) => podBinding(r, p));
  type Entry = { readonly services: string[]; pods: boolean };
  const byWaypoint = new Map<string, Entry>();
  const entry = (w: string): Entry => {
    const seen = byWaypoint.get(w);
    if (seen) return seen;
    const made: Entry = { services: [], pods: false };
    byWaypoint.set(w, made);
    return made;
  };
  for (const { s, b } of services) if (b.kind === 'waypoint') entry(b.waypoint).services.push(s.name);
  for (const b of podBindings) if (b.kind === 'waypoint') entry(b.waypoint).pods = true;
  // A Service target applies at its waypoint only to calls to that Service, which is in the policy's namespace.
  const appliesAt = (o: TargetOutcome, p: AuthorizationPolicyObject, waypoint: string, names: readonly string[]) =>
    o.kind === 'applies' && ('every' in o.at || (o.at.gateway === waypoint && (!('service' in o.at) || (p.metadata.namespace === first.namespace && names.includes(o.at.service)))));
  const waypoints = [...byWaypoint]
    .sort(([a], [b]) => compareText(a, b))
    .map(([waypoint, w]): WorkloadWaypoint => ({
      waypoint,
      services: w.services.toSorted(compareText),
      pods: w.pods,
      policies: policies.filter((p) => targets(p).some((o) => appliesAt(o, p, waypoint, w.services))),
    }));
  // A Gateway's own pods take no waypoint, nor does a waypoint's Service, so the Services netatlas cannot read change nothing for them.
  const servicesUnread = forbidden(r, 'services') && mayHaveWaypoint(g) && !pods.every((p) => isInstance(g, p));
  // A Service with no selector and no waypoint changes what netatlas can tell only for a pod that every call passes a
  // waypoint to, by what it reads: one that uses a waypoint, and that no Service which selects it reaches straight.
  const passedOnly = pods.some((p, i) => podBindings[i]?.kind === 'waypoint' && !services.some(({ s, b }) => mayGoStraight(s, b) && selects(s, p.labels)));
  const reasons = [
    ...(servicesUnread ? [{ reason: mayNotReadText(['services']) }] : []),
    ...services.flatMap(({ s, b }) => (b.kind === 'not-known' ? [{ service: s.name, reason: b.reason }] : [])),
    ...(passedOnly ? index.untold(first.namespace).flatMap((s) => (index.binding(s).kind === 'none' ? [{ reason: noSelectorReason(s.name) }] : [])) : []),
    // Whatever the workload's own pods and Services use: what a waypoint, or a proxy netatlas cannot tell, lets in may
    // reach any pod of the namespace.
    ...index.untoldThrough(first.namespace).map((x) => x.reason),
    ...podBindings.flatMap((b) => (b.kind === 'not-known' ? [{ reason: b.reason }] : [])),
  ];
  return {
    waypoints,
    // One sentence per reason: a reason one of its Services gives already says it for its pods.
    notKnown: reasons.filter((x, i) => reasons.findIndex((y) => y.reason === x.reason) === i),
  };
}

/** How calls reach the workload: which waypoints take some of them, and what netatlas cannot tell. */
export const workloadWays = (r: ClusterResources, workloadId: string): WorkloadWays => indexOf(r).ways(workloadId);

/** Whether netatlas knows that no waypoint takes calls to the workload: none takes any, and none of its bindings is left untold. */
export function takesNoWaypoint(r: ClusterResources, workloadId: string): boolean {
  const ways = workloadWays(r, workloadId);
  return ways.waypoints.length === 0 && ways.notKnown.length === 0;
}

/**
 * The Services with a cluster IP that select pods of the workload and use no waypoint, by name, sorted: a call to one
 * reaches those pods with no waypoint between, whatever waypoint the pods use. One whose waypoint netatlas cannot tell
 * is left out: the workload's untold reasons name it.
 */
export function servicesWithoutWaypoint(r: ClusterResources, workloadId: string): string[] {
  const index = indexOf(r);
  return index
    .services(workloadId)
    .filter((s) => !s.headless && index.binding(s).kind === 'none')
    .map((s) => s.name)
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

/** One way in through a waypoint to a pod of a workload: a call addressed to one of its Services, or to the pod itself. */
export interface WayThrough {
  readonly waypoint: string;
  /** The Service the call is addressed to; absent for a call addressed to the pod. */
  readonly service?: string;
  /**
   * Whether the Service, or its namespace, asks ingress gateways to pass the waypoint too (istio.io/ingress-use-waypoint).
   * Never on a call addressed to the pod: an ingress gateway addresses a Service.
   */
  readonly ingress: boolean;
  /** The policies the waypoint applies to the calls that come this way: those aimed at it, at the Service, or at every waypoint. */
  readonly policies: readonly AuthorizationPolicyObject[];
  /**
   * On a call addressed to the pod, where the waypoint also has policies attached to the Services that select the pod:
   * all its policies for this pod, in its order, which it applies if it applies those of the Services to such a call
   * too. Istio 1.32.0's code does not: the waypoint builds its chains for calls addressed to a pod with no Service
   * (buildWaypointNetworkFilters(nil, ...) for direct-tcp and direct-http, listener_waypoint.go), and a policy attached to
   * a Service attaches only where the proxy serves that Service (ShouldAttachPolicy, policyattachment.go). Istio's
   * documentation does not say so, and the code may change, so the call is judged both ways, which gives the answer that
   * holds under either.
   */
  readonly wider?: readonly AuthorizationPolicyObject[];
}

/** Whether the policy applies at `waypoint` to calls addressed to `service`, or with none to a pod: a Service target applies to calls to its Service only. */
const appliesOnWay = (r: ClusterResources, p: AuthorizationPolicyObject, waypoint: string, service: string | undefined) =>
  targetOutcomes(r, p).some((o) => o.kind === 'applies' && ('every' in o.at || (o.at.gateway === waypoint && (!('service' in o.at) || o.at.service === service))));

/**
 * The ways in to the pods `pod` of a workload, which share its labels, for a caller in ambient mode, whose ztunnel sends a
 * call through the waypoint of the Service or pod it addresses: through a waypoint for each Service that selects them and
 * uses one, and for the pods when they use one; and straight to the pods unless they use one and no call addressed to a
 * Service may reach them with no waypoint between (`mayReachStraight`; "Waypoint traffic types",
 * https://istio.io/latest/docs/ambient/usage/waypoint/). A pair is then refused for certain only where every way refuses
 * it. An ingress gateway takes only the ways through a waypoint marked `ingress`, and those only if istiod sends ingress
 * calls through waypoints. A binding netatlas cannot tell gives no way through: the panel says it cannot tell, and the
 * calls are judged by the selector policies. `untold` holds each Service of the namespace with no selector that may
 * send calls through a waypoint, its own or one netatlas cannot tell, to pods netatlas does not read: a way in that
 * netatlas cannot judge may reach these pods, for a caller that may pass that waypoint, which `ingress` says as on a
 * way through.
 */
export function ambientWaysIn(
  r: ClusterResources,
  workloadId: string,
  pod: Pick<PodInfo, 'namespace' | 'labels'>,
): { readonly through: readonly WayThrough[]; readonly straight: boolean; readonly untold: readonly { readonly ingress: boolean }[] } {
  const index = indexOf(r);
  const ways = index.ways(workloadId), bound = podBinding(r, pod);
  const namespaceLabels = labelsOfNamespace(r, pod.namespace), selecting = servicesSelecting(r, pod);
  const through = ways.waypoints.flatMap((w): WayThrough[] => {
    const on = (service?: string) => w.policies.filter((p) => appliesOnWay(r, p, w.waypoint, service));
    // A Service that uses this waypoint and selects other pods of the workload only is no way in to these.
    const toServices = w.services.flatMap((service): WayThrough[] => {
      const s = selecting.find((x) => x.name === service);
      return s ? [{ waypoint: w.waypoint, service, ingress: ingressUsesWaypoint(s, namespaceLabels), policies: on(service) }] : [];
    });
    if (bound.kind !== 'waypoint' || bound.waypoint !== w.waypoint) return toServices;
    const toPod = on();
    const forThesePods = w.policies.filter((p) => appliesOnWay(r, p, w.waypoint, undefined) || toServices.some((x) => appliesOnWay(r, p, w.waypoint, x.service)));
    return [...toServices, { waypoint: w.waypoint, ingress: false, policies: toPod, ...(toPod.length < forThesePods.length ? { wider: forThesePods } : {}) }];
  });
  return {
    through,
    straight: bound.kind !== 'waypoint' || mayReachStraight(r, index, pod),
    untold: index.untoldThrough(pod.namespace).map(({ service }) => ({ ingress: ingressUsesWaypoint(service, namespaceLabels) })),
  };
}
