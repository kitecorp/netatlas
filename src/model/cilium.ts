import { blockAdmits, rangeOf } from './cidr';
import { classText, compareText, podClasses, refOf, type PodClass } from './classes';
import { allHold, ANY_ADDRESS, anyHolds, AS_WRITTEN, cidrText, NAMESPACE_NAME, type Enforcement, type Entry, type Holds, type OutsidePeer, type Peer as CallPeer, type Side } from './network-entry';
import { ALL, EACH_DESTINATION, isProtocol, NONE, portsOfRule, type PortSet } from './ports';
import { isEmptySelector, matchesSelector } from './selectors';
import type {
  CiliumCIDRRule,
  CiliumEgressRule,
  CiliumFQDNSelector,
  CiliumGroups,
  CiliumIngressRule,
  CiliumPolicyObject,
  CiliumPortProtocol,
  CiliumPortRule,
  CiliumRule,
  CiliumService,
  ClusterResources,
  IPBlock,
  LabelSelector,
  LabelSelectorRequirement,
  Labels,
  PolicyPort,
  PolicyRef,
  Protocol,
} from './types';

/** The settings Cilium's checks of a rule read: a rule that needs one of them off is refused, and its whole object with it. */
export interface CiliumChecks {
  readonly l7Proxy: boolean;
  readonly nodeSelectorLabels: boolean;
}

/** Cilium's own defaults: the L7 proxy on (`enable-l7-proxy`), nodes not selected by their labels (`enable-node-selector-labels`). */
export const CILIUM_DEFAULTS: CiliumChecks = { l7Proxy: true, nodeSelectorLabels: false };

/** The settings Cilium's checks read, as netatlas read them; Cilium's defaults where it read none. */
export function checksOf(r: ClusterResources): CiliumChecks {
  const s = r.ciliumSettings;
  return s.state === 'found' ? { l7Proxy: s.l7Proxy, nodeSelectorLabels: s.nodeSelectorLabels } : CILIUM_DEFAULTS;
}

export const SETTINGS_REASON = "netatlas cannot read Cilium's settings";

/** Why netatlas cannot tell what a Cilium rule lets through. */
export const REASON = {
  /** A field, or a source of labels, that is not Cilium's. */
  unknown: (field: string) => `it uses ${field}, which netatlas does not know`,
  filter: "Cilium's settings change which labels its selectors see, and netatlas does not read that list",
  apiServer: 'it names the API server, whose addresses netatlas does not know',
  /** An entity that holds the API server among every endpoint of the cluster. */
  holdsApiServer: (entity: string) => `it names the entity ${entity}, which holds the API server, whose addresses netatlas does not know`,
  /** host holds the node of the pod it applies to, remote-node every other node (Cilium's layer 3 page). */
  holdsNodes: (entity: string) =>
    `it names the entity ${entity}, which holds ${entity === 'host' ? 'its own node' : 'the other nodes'}, whose addresses netatlas does not know`,
  reservedBeside: (label: string) => `it names ${label} beside other labels, which netatlas does not evaluate`,
  hostNetwork: (workload: string) => `${workload} uses the node's network, and netatlas does not know which node it runs on`,
  hostAlways: (workload: string) =>
    `${workload} uses the node's network, which Cilium's host firewall restricts in policy enforcement mode always, and netatlas does not evaluate host policies`,
  hostPolicy: 'a host policy applies to its node, and netatlas does not evaluate host policies',
  cidrGroup: 'it names a CiliumCIDRGroup, which netatlas does not read',
  names: (names: string) => `it allows the addresses of ${names}, which netatlas does not resolve`,
  serviceNamespace: 'it names a Service without its namespace, and netatlas cannot tell which namespace Cilium reads',
  /** The Service by `<namespace>/<name>` where the rule names one Service by its name, the rule's Services otherwise. */
  servicesUnread: (service?: string) => `netatlas cannot read Services, so it cannot tell which pods ${service === undefined ? "the rule's Services stand" : `${service} stands`} for`,
  awsGroups: 'it names AWS security groups, which netatlas does not read',
  requires: (field: string) => `it uses ${field}, which Cilium 1.19 and later no longer read`,
  authentication: 'it requires mutual authentication, which netatlas does not evaluate',
  earlierVersion: 'Cilium refused this version of it, and may still enforce the version before',
  /** `what` names the fields whose checks netatlas does not repeat, as `DNS names`. */
  notJudged: (what: string) => `Cilium has not said whether it takes it, and netatlas does not check its ${what} as Cilium does`,
  portNumbers: (names: string) => `pods with the same labels give the port ${names} different numbers`,
} as const;

export const NO_AGENT_REASON = "netatlas found no Cilium agent it knows, so it cannot tell whether Cilium's policies are enforced";

const daemonSetsUnread = (r: ClusterResources) => r.enforcer === null && r.readErrors.some((e) => e.kind === 'daemonsets');

/**
 * Whether Cilium's agent runs, as far as it changes what the cluster's policies do. A cluster that does not serve
 * Cilium's kinds is read as one without Cilium, whatever runs there, so that it shows nothing of Cilium. Where the role
 * may not read DaemonSets, netatlas cannot see the agent, so it cannot tell. netatlas knows the agent by the DaemonSet
 * name Cilium's chart gives it, and a managed dataplane may run it under another name: where the kinds hold a policy and
 * no agent was found, that policy may still be enforced. With no policy there is nothing an agent could enforce.
 */
export function ciliumAgent(r: ClusterResources): 'runs' | 'none' | 'unknown' {
  if (r.ciliumPolicies === 'not-installed') return 'none';
  if (r.enforcer === 'Cilium') return 'runs';
  return daemonSetsUnread(r) || r.ciliumPolicies.length > 0 ? 'unknown' : 'none';
}

/** What Cilium's settings make of every side: as written, always restricted, not enforced, or unknown where unread. */
export function enforcementOf(r: ClusterResources): Enforcement {
  const agent = ciliumAgent(r), s = r.ciliumSettings;
  if (agent === 'none') return AS_WRITTEN;
  // Where netatlas could not look for the agent, the settings it would read are what it is missing; where it looked and
  // found none, the agent is.
  if (agent === 'unknown') return { mode: 'unknown', reason: daemonSetsUnread(r) ? SETTINGS_REASON : NO_AGENT_REASON };
  if (s.state !== 'found') return { mode: 'unknown', reason: SETTINGS_REASON };
  // In audit mode Cilium logs what a policy would refuse and lets it through, so nothing is enforced either way.
  if (s.mode === 'never' || s.audit) return { mode: 'off' };
  return s.mode === 'always' ? { mode: 'always' } : AS_WRITTEN;
}

export type CiliumEnforced = 'yes' | 'never' | 'audit' | 'no-agent' | 'unknown';

/** Whether Cilium enforces its policies, as the policy list says it. */
export function ciliumEnforced(r: ClusterResources): CiliumEnforced {
  const agent = ciliumAgent(r), s = r.ciliumSettings;
  if (agent === 'none') return 'no-agent';
  if (agent === 'unknown' || s.state !== 'found') return 'unknown';
  // Nothing is enforced either way, and never is the stronger statement.
  if (s.mode === 'never') return 'never';
  return s.audit ? 'audit' : 'yes';
}

/** Whether NetworkPolicies take part in the verdicts: Cilium can be set to ignore them. */
export function networkPoliciesEnforced(r: ClusterResources): boolean {
  return !(ciliumAgent(r) === 'runs' && r.ciliumSettings.state === 'found' && !r.ciliumSettings.k8sNetworkPolicy);
}

/** Whether every rule asks for default deny on the sides it holds, whatever its `enableDefaultDeny` says: the opt-out is off. */
const optOutOff = (r: ClusterResources) => r.ciliumSettings.state === 'found' && !r.ciliumSettings.nonDefaultDeny;

// Cilium's own words for a rule it refuses: its agent's from pkg/policy/api/rule_validation.go, and its operator's for a
// namespaced policy with a nodeSelector from operator/pkg/networkpolicy/validator.go, both at v1.20.5. The operator
// writes them, unchanged, as the message of the object's Valid condition, so netatlas says what Cilium says.
const NO_DIRECTION = 'rule must have at least one of Ingress, IngressDeny, Egress, EgressDeny';
const NO_SELECTOR = 'rule must have one of EndpointSelector or NodeSelector';
const BOTH_SELECTORS = 'rule cannot have both EndpointSelector and NodeSelector';
const combining = (a: string, b: string) => `combining ${a} and ${b} is not supported yet`;
const NODES_NEED_THEIR_SETTING = 'FromNodes/ToNodes rules can only be applied when the "enable-node-selector-labels" flag is set';
const NO_L7_PROXY = 'L7 policy is not supported since L7 proxy is not enabled';
const ICMPS_BESIDE_PORTS = 'the ICMPs block may only be present without ToPorts. Define a separate rule to use ToPorts';
const NODE_SELECTOR_IN_NAMESPACE = 'CiliumNetworkPolicy rule cannot have NodeSelector, use CiliumClusterwideNetworkPolicy instead';
/** Cilium refused the object and wrote no message, which leaves netatlas no better words. */
const NOT_VALID_NO_REASON = 'Cilium marked it as not valid and gave no reason';

export type CiliumOutcome =
  | { readonly kind: 'rules'; readonly rules: readonly CiliumRule[]; readonly host: boolean }
  | { readonly kind: 'refused'; readonly why: string };

/** One Cilium object as a policy list shows it: why Cilium refuses it, and whether it is a host policy, for nodes. */
export interface CiliumPolicyState {
  readonly ref: PolicyRef;
  readonly refused?: string;
  /** Cilium refused it after an edit, so it may still enforce the version before (`editedBefore`). Absent otherwise. */
  readonly earlierVersion?: true;
  readonly host: boolean;
  readonly reasons: readonly string[];
}

type CiliumEntry = CiliumIngressRule | CiliumEgressRule;

/** One direction of a Cilium rule, with the names of its fields. */
interface Direction {
  readonly side: Side;
  readonly allow: 'ingress' | 'egress';
  readonly deny: 'ingressDeny' | 'egressDeny';
  /** How the names of its peer fields start. */
  readonly prefix: 'from' | 'to';
  readonly endpoints: 'fromEndpoints' | 'toEndpoints';
  readonly entities: 'fromEntities' | 'toEntities';
  readonly nodes: 'fromNodes' | 'toNodes';
  /** The field Cilium 1.19 removed, which may hold no item. */
  readonly requires: 'fromRequires' | 'toRequires';
  /** The peer fields of which one entry may name only one, in the order Cilium's rule type declares them. */
  readonly peers: readonly string[];
  /** The peer fields only an allow may name, counted with `peers`. */
  readonly allowPeers: readonly string[];
}

/** In the order Cilium checks a rule's lists: ingress, ingressDeny, egress, egressDeny. */
const DIRECTIONS: readonly Direction[] = [
  {
    side: 'ingress',
    allow: 'ingress',
    deny: 'ingressDeny',
    prefix: 'from',
    endpoints: 'fromEndpoints',
    entities: 'fromEntities',
    nodes: 'fromNodes',
    requires: 'fromRequires',
    peers: ['fromEndpoints', 'fromCIDR', 'fromCIDRSet', 'fromEntities', 'fromGroups', 'fromNodes'],
    allowPeers: [],
  },
  {
    side: 'egress',
    allow: 'egress',
    deny: 'egressDeny',
    prefix: 'to',
    endpoints: 'toEndpoints',
    entities: 'toEntities',
    nodes: 'toNodes',
    requires: 'toRequires',
    peers: ['toEndpoints', 'toCIDR', 'toCIDRSet', 'toEntities', 'toServices', 'toGroups', 'toNodes'],
    allowPeers: ['toFQDNs'],
  },
];

/** Cilium's entities (pkg/policy/api/entity.go at v1.20.5); it refuses a rule that names another. */
const ENTITIES: ReadonlySet<string> = new Set(['all', 'world', 'world-ipv4', 'world-ipv6', 'cluster', 'cluster-mesh', 'host', 'init', 'ingress', 'unmanaged', 'remote-node', 'health', 'none', 'kube-apiserver']);

const ACTIONS = ['allow', 'deny'] as const;

const entriesOf = (rule: CiliumRule, d: Direction, action: 'allow' | 'deny'): readonly CiliumEntry[] => rule[action === 'allow' ? d.allow : d.deny] ?? [];

/** Cilium counts a field by its length, so an empty list counts as absent. */
const lengthOf = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

/** A field as Cilium names it in its words: `toEndpoints` is `ToEndpoints`. */
const goName = (field: string) => field.charAt(0).toUpperCase() + field.slice(1);

const isClusterwide = (p: CiliumPolicyObject) => p.kind === 'CiliumClusterwideNetworkPolicy';

/** Cilium's words for one entry of a rule's direction that fails a check, in the order Cilium checks them. */
function entryFault(e: CiliumEntry, d: Direction, action: 'allow' | 'deny', checks: CiliumChecks): string | undefined {
  const [first, second] = [...d.peers, ...(action === 'allow' ? d.allowPeers : [])].filter((field) => lengthOf(e[field]) > 0);
  if (first !== undefined && second !== undefined) return combining(goName(first), goName(second));
  if (lengthOf(e[d.nodes]) > 0 && !checks.nodeSelectorLabels) return NODES_NEED_THEIR_SETTING;
  const entity = ((e[d.entities] as readonly string[] | undefined) ?? []).find((x) => !ENTITIES.has(x));
  if (entity !== undefined) return `unsupported entity: ${entity}`;
  // A deny holds no rules on requests, so only an allow needs the proxy.
  if (action === 'allow' && !checks.l7Proxy && (e.toPorts ?? []).some((pr) => lengthOf(pr.rules?.http) + lengthOf(pr.rules?.dns) > 0)) return NO_L7_PROXY;
  if (lengthOf(e.icmps) > 0 && lengthOf(e.toPorts) > 0) return ICMPS_BESIDE_PORTS;
  return undefined;
}

/** Cilium's words for a rule it refuses, at the first check it fails, or undefined when it passes them all. */
function ruleFault(p: CiliumPolicyObject, rule: CiliumRule, checks: CiliumChecks): string | undefined {
  if (!DIRECTIONS.some((d) => lengthOf(rule[d.allow]) + lengthOf(rule[d.deny]) > 0)) return NO_DIRECTION;
  if (!rule.endpointSelector && !rule.nodeSelector) return NO_SELECTOR;
  if (rule.endpointSelector && rule.nodeSelector) return BOTH_SELECTORS;
  for (const d of DIRECTIONS) {
    for (const action of ACTIONS) {
      for (const e of entriesOf(rule, d, action)) {
        const fault = entryFault(e, d, action, checks);
        if (fault !== undefined) return fault;
      }
    }
  }
  // Only a cluster-wide policy may select nodes; the agent refuses a namespaced one that does.
  if (rule.nodeSelector && !isClusterwide(p)) return NODE_SELECTOR_IN_NAMESPACE;
  return undefined;
}

/**
 * The rules of a Cilium object, or why Cilium refuses it. Cilium takes an object whole or not at all, and its agent reads
 * `spec` first, then `specs` in order, stopping at the first rule that fails a check. The operator writes its own finding
 * in the Valid condition and checks what netatlas does not, so a False condition refuses the object in the condition's
 * words; the agent checks again with its own settings, so a True condition does not save a rule that fails a check.
 */
export function ciliumOutcome(p: CiliumPolicyObject, checks: CiliumChecks): CiliumOutcome {
  const rules = [...(p.spec ? [p.spec] : []), ...(p.specs ?? [])];
  const fault = rules.map((rule) => ruleFault(p, rule, checks)).find((f) => f !== undefined);
  const valid = p.status?.conditions?.find((c) => c.type === 'Valid');
  if (valid?.status === 'False') return { kind: 'refused', why: valid.message || fault || NOT_VALID_NO_REASON };
  if (fault !== undefined) return { kind: 'refused', why: fault };
  return { kind: 'rules', rules, host: rules.some((rule) => !!rule.nodeSelector) };
}

// The labels Cilium adds to each pod's own, which its label filter always keeps (pkg/k8s/apis/cilium.io/const.go).
const NAMESPACE_KEY = 'io.kubernetes.pod.namespace';
const NAMESPACE_LABELS = 'io.cilium.k8s.namespace.labels';
const SERVICE_ACCOUNT_KEY = 'io.cilium.k8s.policy.serviceaccount';
const CLUSTER_KEY = 'io.cilium.k8s.policy.cluster';
/** The namespace key as Cilium writes it into a namespaced policy's endpointSelector. */
const K8S_NAMESPACE_KEY = `k8s:${NAMESPACE_KEY}`;

const alwaysKept = (key: string) => key === NAMESPACE_KEY || key.startsWith(`${NAMESPACE_LABELS}.`) || key === SERVICE_ACCOUNT_KEY || key === CLUSTER_KEY;

/**
 * Cilium's default label filter (pkg/labelsfilter/filter.go at v1.20.5). Each pattern matches from the start of a key;
 * a key is left out when a leave-out pattern matches it, unless a keep pattern matches a longer part of it.
 */
const DEFAULT_FILTER: readonly { readonly pattern: RegExp; readonly keep: boolean }[] = [
  ...[/io\.kubernetes\.pod\.namespace/, /io\.cilium\.k8s\.namespace\.labels/, /app\.kubernetes\.io/, /io\.cilium\.k8s\.policy\.cluster/, /io\.cilium\.k8s\.policy\.serviceaccount/].map(
    (pattern) => ({ pattern, keep: true }),
  ),
  ...[
    /io\.kubernetes/,
    /kubernetes\.io/,
    /statefulset\.kubernetes\.io\/pod-name/,
    /apps\.kubernetes\.io\/pod-index/,
    /batch\.kubernetes\.io\/job-completion-index/,
    /batch\.kubernetes\.io\/controller-uid/,
    /.*beta\.kubernetes\.io/,
    /k8s\.io/,
    /pod-template-generation/,
    /pod-template-hash/,
    /controller-revision-hash/,
    /controller-uid/,
    /annotation.*/,
    /etcd_node/,
    /topology\.kubernetes\.io/,
  ].map((pattern) => ({ pattern, keep: false })),
];

/** How much of the key's start the pattern matches; 0 where it does not match there. */
const matchedLength = (pattern: RegExp, key: string) => {
  const m = pattern.exec(key);
  return m?.index === 0 ? m[0].length : 0;
};

function keptByDefault(key: string): boolean {
  let kept = 0, left = 0;
  for (const { pattern, keep } of DEFAULT_FILTER) {
    const n = matchedLength(pattern, key);
    if (n === 0) continue;
    if (keep) kept = Math.max(kept, n);
    else left = left === 0 ? n : Math.min(left, n);
  }
  return left === 0 || kept > left;
}

/**
 * What Cilium's selectors see of a pod: the labels its filter keeps, then its namespace, its namespace's labels, its
 * service account and the cluster's name. `unsure`: why a label outside the set Cilium always keeps may be left out,
 * because the filter is one netatlas does not read; `labels` then holds the pod's own labels unfiltered.
 * `clusterUnknown`: netatlas does not know the cluster's name.
 */
export interface LabelView {
  readonly labels: Labels;
  readonly unsure?: string;
  readonly clusterUnknown?: true;
}

/** What a cluster tells of every view: its namespaces' labels, the filter, and the cluster's name. */
interface ViewSettings {
  readonly namespaceLabels: ReadonlyMap<string, Labels>;
  readonly unsure?: string;
  readonly clusterName?: string;
}

/** Why a label outside the set Cilium always keeps may be left out of what its selectors see; undefined where netatlas knows the filter. */
export function labelViewReason(r: ClusterResources): string | undefined {
  const s = r.ciliumSettings;
  if (s.state === 'found') return s.customLabels ? REASON.filter : undefined;
  return s.state === 'not-installed' ? undefined : SETTINGS_REASON;
}

function viewSettingsOf(r: ClusterResources): ViewSettings {
  const unsure = labelViewReason(r);
  return {
    namespaceLabels: new Map(r.namespaces.map((n) => [n.name, n.labels])),
    ...(unsure !== undefined && { unsure }),
    ...(r.ciliumSettings.state === 'found' && { clusterName: r.ciliumSettings.clusterName }),
  };
}

/** What a class alone tells: no namespace labels beyond the name, the default filter, and no cluster name. */
const ALONE: ViewSettings = { namespaceLabels: new Map() };

function viewIn(c: PodClass, s: ViewSettings): LabelView {
  const own = s.unsure === undefined ? Object.fromEntries(Object.entries(c.labels).filter(([k]) => keptByDefault(k))) : c.labels;
  // Kubernetes gives every namespace its name as a label, which a role that may not read Namespaces still knows.
  const namespaceLabels = { ...s.namespaceLabels.get(c.namespace), [NAMESPACE_NAME]: c.namespace };
  return {
    labels: {
      ...own,
      [NAMESPACE_KEY]: c.namespace,
      ...Object.fromEntries(Object.entries(namespaceLabels).map(([k, v]) => [`${NAMESPACE_LABELS}.${k}`, v])),
      [SERVICE_ACCOUNT_KEY]: c.serviceAccount,
      ...(s.clusterName !== undefined && { [CLUSTER_KEY]: s.clusterName }),
    },
    ...(s.unsure !== undefined && { unsure: s.unsure }),
    ...(s.clusterName === undefined && { clusterUnknown: true as const }),
  };
}

export const labelView = (c: PodClass, r: ClusterResources): LabelView => viewIn(c, viewSettingsOf(r));

/** The view of each class of `r`, each worked out once. */
export function labelViewsOf(r: ClusterResources): (c: PodClass) => LabelView {
  const s = viewSettingsOf(r), views = new WeakMap<PodClass, LabelView>();
  return (c) => {
    let v = views.get(c);
    if (!v) views.set(c, (v = viewIn(c, s)));
    return v;
  };
}

/** The sources whose labels Cilium matches as the same key: `k8s:`, `any:`, and no source, which Cilium reads as `any:`. */
const SAME_KEY_SOURCES: ReadonlySet<string> = new Set(['k8s', 'any']);

/** A selector key's source and its key; a key with no source is `any:`. */
function sourceOf(written: string): { readonly source: string; readonly key: string } {
  const i = written.indexOf(':');
  return i < 0 ? { source: 'any', key: written } : { source: written.slice(0, i), key: written.slice(i + 1) };
}

const requirementsOf = (sel: LabelSelector): LabelSelectorRequirement[] => [
  ...Object.entries(sel.matchLabels ?? {}).map(([key, value]): LabelSelectorRequirement => ({ key, operator: 'In', values: [value] })),
  ...(sel.matchExpressions ?? []),
];

/** The first source of labels a selector names that netatlas does not know, as `container:`. */
function unknownSourceOf(selectors: readonly (LabelSelector | undefined)[]): string | undefined {
  for (const sel of selectors) {
    for (const req of sel ? requirementsOf(sel) : []) {
      const { source } = sourceOf(req.key);
      if (!SAME_KEY_SOURCES.has(source) && source !== 'reserved') return `${source}:`;
    }
  }
  return undefined;
}

const yes = (b: boolean): Holds => (b ? 'yes' : 'no');

/** Whether the requirements on one key hold, under every filter netatlas cannot rule out. */
function keyHolds(key: string, requirements: readonly LabelSelectorRequirement[], view: LabelView): Holds {
  if (key === CLUSTER_KEY && view.clusterUnknown) return 'cannot-tell';
  const sel: LabelSelector = { matchExpressions: requirements };
  const asSeen = matchesSelector(sel, view.labels);
  // A filter only leaves labels out, so a label the pod lacks, or one Cilium always keeps, reads the same under any filter.
  if (view.unsure === undefined || alwaysKept(key) || !Object.hasOwn(view.labels, key)) return yes(asSeen);
  const leftOut = Object.fromEntries(Object.entries(view.labels).filter(([k]) => k !== key));
  return asSeen === matchesSelector(sel, leftOut) ? yes(asSeen) : 'cannot-tell';
}

/**
 * Whether a selector, as Cilium reads it, selects a pod with this view. A `reserved:` key names an identity of Cilium's
 * own, which no pod off a node's network has, and the callers keep pods on a node's network away from this check (a peer
 * selector's `reserved:` labels are read as entities instead); a source netatlas does not know may name anything.
 */
export function matchesCilium(sel: LabelSelector, view: LabelView): Holds {
  const byKey = new Map<string, LabelSelectorRequirement[]>();
  let unknownSource = false;
  for (const req of requirementsOf(sel)) {
    const { source, key } = sourceOf(req.key);
    if (!SAME_KEY_SOURCES.has(source) && source !== 'reserved') {
      unknownSource = true;
      continue;
    }
    const k = source === 'reserved' ? req.key : key;
    byKey.set(k, [...(byKey.get(k) ?? []), { ...req, key: k }]);
  }
  return allHold([...[...byKey].map(([key, reqs]) => keyHolds(key, reqs, view)), ...(unknownSource ? ['cannot-tell' as const] : [])]);
}

/** Whether a selector names the namespace or its labels, which lifts a namespaced policy's peer out of its own namespace. */
const namesNamespace = (sel: LabelSelector) =>
  requirementsOf(sel).some((req) => {
    const { source, key } = sourceOf(req.key);
    return SAME_KEY_SOURCES.has(source) && (key === NAMESPACE_KEY || key.startsWith(`${NAMESPACE_LABELS}.`));
  });

/**
 * The pods one rule of a Cilium object applies to. A rule with a nodeSelector applies to nodes, which no pod class stands
 * for, and Cilium sees a pod on the host network as its node. A cluster-wide policy selects pods of every namespace. A
 * namespaced one only pods of its own: Cilium sets the namespace key of its endpointSelector to the policy's namespace,
 * over any namespace written there.
 */
export function subjectOf(p: CiliumPolicyObject, rule: CiliumRule, viewOf: (c: PodClass) => LabelView = (c) => viewIn(c, ALONE)): (c: PodClass) => Holds {
  const sel = rule.endpointSelector;
  if (rule.nodeSelector || !sel) return () => 'no';
  if (isClusterwide(p)) return (c) => (c.hostNetwork ? 'no' : matchesCilium(sel, viewOf(c)));
  const ns = p.metadata.namespace;
  const own: LabelSelector = { ...sel, matchLabels: Object.fromEntries(Object.entries(sel.matchLabels ?? {}).filter(([k]) => k !== K8S_NAMESPACE_KEY)) };
  return (c) => (c.hostNetwork || c.namespace !== ns ? 'no' : matchesCilium(own, viewOf(c)));
}

/** Every Cilium object with why Cilium refuses it and whether it is a host policy, in the order the cluster lists them. */
export function ciliumStates(r: ClusterResources): readonly CiliumPolicyState[] {
  if (r.ciliumPolicies === 'not-installed') return [];
  const checks = checksOf(r);
  return r.ciliumPolicies.map((p) => {
    const o = ciliumOutcome(p, checks);
    return {
      ref: refOf(p),
      ...(o.kind === 'refused' && { refused: o.why, ...(editedBefore(p) && { earlierVersion: true as const }) }),
      host: o.kind === 'rules' && o.host,
      reasons: [],
    };
  });
}

/**
 * The fields Cilium's rule types declare, as far down as netatlas reads them: each field maps to the fields of its value,
 * or of each item of a list, or to `ANY` where netatlas does not look inside it. A field Cilium adds later is unknown to
 * netatlas wherever it sits, and may change whom an entry lets through.
 */
interface Shape {
  readonly [field: string]: Shape | typeof ANY;
}
const ANY = 'any';

const SELECTOR: Shape = { matchLabels: ANY, matchExpressions: { key: ANY, operator: ANY, values: ANY } };
const NAME: Shape = { matchName: ANY, matchPattern: ANY };
const PORT: Shape = { port: ANY, endPort: ANY, protocol: ANY };
const REQUEST_RULES: Shape = {
  http: { path: ANY, method: ANY, host: ANY, headers: ANY, headerMatches: ANY },
  kafka: { role: ANY, apiKey: ANY, apiVersion: ANY, clientID: ANY, topic: ANY },
  dns: NAME,
  l7proto: ANY,
  l7: ANY,
};
/** The fields of a `toPorts` entry of an allow; a deny's holds only its ports. */
const PORT_RULE: Shape = { ports: PORT, rules: REQUEST_RULES, serverNames: ANY, terminatingTLS: ANY, originatingTLS: ANY, listener: ANY };
const PORT_DENY_RULE: Shape = { ports: PORT };
/** The shapes of the peer fields by the name after their `from` or `to`. */
const PEER_SHAPES: Readonly<Record<string, Shape | typeof ANY>> = {
  Endpoints: SELECTOR,
  Nodes: SELECTOR,
  Requires: SELECTOR,
  CIDR: ANY,
  CIDRSet: { cidr: ANY, except: ANY, cidrGroupRef: ANY, cidrGroupSelector: SELECTOR },
  Entities: ANY,
  Groups: ANY,
  Services: { k8sService: { serviceName: ANY, namespace: ANY }, k8sServiceSelector: { selector: SELECTOR, namespace: ANY } },
  FQDNs: NAME,
};
/** The fields of a rule; its lists of entries are read entry by entry. The labels, a description and Cilium's flow log change no verdict. */
const RULE: Shape = {
  endpointSelector: SELECTOR,
  nodeSelector: SELECTOR,
  ingress: ANY,
  ingressDeny: ANY,
  egress: ANY,
  egressDeny: ANY,
  enableDefaultDeny: { ingress: ANY, egress: ANY },
  labels: ANY,
  description: ANY,
  log: ANY,
};

/** The fields one entry of a direction may hold, as Cilium's rule types declare them. */
function entryShape(d: Direction, action: 'allow' | 'deny'): Shape {
  const peers = [...d.peers, ...(action === 'allow' ? d.allowPeers : []), d.requires];
  return {
    ...Object.fromEntries(peers.map((field) => [field, PEER_SHAPES[field.slice(d.prefix.length)] ?? ANY])),
    toPorts: action === 'allow' ? PORT_RULE : PORT_DENY_RULE,
    icmps: { fields: { type: ANY, family: ANY } },
    ...(action === 'allow' && { authentication: { mode: ANY } }),
  };
}

/** The first field inside `value` that `shape` does not declare. */
function firstUnknown(value: unknown, shape: Shape): string | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = firstUnknown(item, shape);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [field, inner] of Object.entries(value)) {
    if (inner === undefined) continue;
    const known = shape[field];
    if (known === undefined) return field;
    const found = known === ANY ? undefined : firstUnknown(inner, known);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The first field of an entry or its rule, at any depth, that Cilium does not have. */
const unknownField = (rule: CiliumRule, e: CiliumEntry, d: Direction, action: 'allow' | 'deny'): string | undefined =>
  firstUnknown(rule, RULE) ?? firstUnknown(e, entryShape(d, action));

/** The first of the fields Cilium 1.19 removed that an object's rules still fill, as `fromRequires`. */
function requiresOf(rules: readonly CiliumRule[]): string | undefined {
  for (const rule of rules) {
    for (const d of DIRECTIONS) for (const action of ACTIONS) for (const e of entriesOf(rule, d, action)) if (lengthOf(e[d.requires]) > 0) return d.requires;
  }
  return undefined;
}

/** An empty protocol and `ANY` both mean every protocol with ports; another protocol has no ports. */
function protocolsOf(protocol: string | undefined): readonly Protocol[] {
  const p = (protocol ?? '').toUpperCase();
  if (p === '' || p === 'ANY') return ['TCP', 'UDP', 'SCTP'];
  return isProtocol(p) ? [p] : [];
}

/**
 * One Cilium port as NetworkPolicy ports, one per protocol. Port `0` is every port of the protocol; `endPort` above the
 * port makes a range; a name, which Cilium compares in lower case, resolves on the destination pod.
 */
function policyPortsOf(pp: CiliumPortProtocol): PolicyPort[] {
  const port = pp.port ?? '';
  if (port === '') return [];
  const n = /^\d+$/.test(port) ? Number(port) : undefined;
  return protocolsOf(pp.protocol).map((protocol): PolicyPort => {
    if (n === undefined) return { protocol, port: port.toLowerCase() };
    if (n === 0) return { protocol };
    return { protocol, port: n, ...(pp.endPort !== undefined && pp.endPort > n && { endPort: pp.endPort }) };
  });
}

/**
 * Whether a `toPorts` entry acts on each request: rules on requests, server names, TLS or a listener of Cilium's Envoy.
 * A DNS rule that matches every name lets every query through, so it alone does not.
 */
function actsPerRequest(pr: CiliumPortRule): boolean {
  const rules = pr.rules;
  const everyName = (rules?.dns ?? []).every((rule) => typeof rule === 'object' && rule !== null && (rule as { matchPattern?: unknown }).matchPattern === '*');
  return (
    lengthOf(rules?.http) + lengthOf(rules?.kafka) + lengthOf(rules?.l7) > 0 ||
    !!rules?.l7proto ||
    !everyName ||
    lengthOf(pr.serverNames) > 0 ||
    pr.terminatingTLS !== undefined ||
    pr.originatingTLS !== undefined ||
    pr.listener !== undefined
  );
}

/** What an entry lets through that has no port to draw: ICMP types, and IP protocols without ports such as GRE. */
function protocolTexts(e: CiliumEntry): string[] {
  const icmp = (e.icmps ?? []).flatMap((rule) => (rule.fields ?? []).map((f) => `${f.family === 'IPv6' ? 'ICMPv6' : 'ICMP'} type ${f.type}`));
  const others = (e.toPorts ?? []).flatMap((pr) =>
    (pr.ports ?? []).flatMap((pp) => {
      const p = (pp.protocol ?? '').toUpperCase();
      return p === '' || p === 'ANY' || isProtocol(p) ? [] : [p];
    }),
  );
  return [...new Set([...icmp, ...others])];
}

/** The classes whose pods Cilium cannot tell apart, which share one identity and so one number for each port name. */
interface Identities {
  /** The numbers a port name of a protocol has among the classes of `c`'s identity. */
  readonly numbers: (c: PodClass, name: string, protocol: Protocol) => ReadonlySet<number>;
  /** Whether the classes of some identity give the port name different numbers. */
  readonly twoNumbersSomewhere: (name: string, protocol: Protocol) => boolean;
}

function identitiesOf(r: ClusterResources, viewOf: (c: PodClass) => LabelView): Identities {
  const keyOf = (c: PodClass) => JSON.stringify(Object.entries(viewOf(c).labels).sort(([a], [b]) => compareText(a, b)));
  const groups = Map.groupBy(podClasses(r.pods), keyOf);
  const numbersIn = (classes: readonly PodClass[], name: string, protocol: Protocol) =>
    new Set(classes.flatMap((x) => x.ports.filter((p) => p.name === name && p.protocol === protocol).map((p) => p.port)));
  return {
    numbers: (c, name, protocol) => numbersIn(groups.get(keyOf(c)) ?? [c], name, protocol),
    twoNumbersSomewhere: (name, protocol) => [...groups.values()].some((classes) => numbersIn(classes, name, protocol).size > 1),
  };
}

/** The port names of these ports, each with every protocol it stands for. */
function namedOf(toPorts: readonly CiliumPortRule[] | undefined): { readonly name: string; readonly protocol: Protocol }[] {
  return (toPorts ?? []).flatMap((pr) =>
    (pr.ports ?? []).flatMap((pp) => {
      const port = pp.port ?? '';
      return port === '' || /^\d+$/.test(port) ? [] : protocolsOf(pp.protocol).map((protocol) => ({ name: port.toLowerCase(), protocol }));
    }),
  );
}

/** Whether a port name of these ports has different numbers among the classes of `c`'s identity. */
const hasTwoNumbers = (toPorts: readonly CiliumPortRule[] | undefined, c: PodClass, identities: Identities): boolean =>
  namedOf(toPorts).some(({ name, protocol }) => identities.numbers(c, name, protocol).size > 1);

type Destination = PodClass | 'address' | typeof EACH_DESTINATION;

/**
 * The ports of an entry on `dst`, split into those it opens for certain and the numbers of port names whose number
 * netatlas cannot tell. No toPorts is every port, unless the entry allows ICMP types, which have no port. A toPorts
 * entry with no ports adds none, as Cilium adds a port filter only for each port it lists.
 */
function portsOn(toPorts: readonly CiliumPortRule[] | undefined, icmps: boolean, dst: Destination, identities: Identities): { readonly sure: PortSet; readonly unsure: PortSet } {
  if (!toPorts?.length) return { sure: icmps ? NONE : ALL, unsure: NONE };
  const ports = toPorts.flatMap((pr) => (pr.ports ?? []).flatMap(policyPortsOf));
  if (!ports.length) return { sure: NONE, unsure: NONE };
  // An address has no container ports, so a port name stays unresolved there and opens nothing.
  if (dst === 'address' || dst === EACH_DESTINATION) return { sure: portsOfRule(ports, dst === 'address' ? undefined : dst), unsure: NONE };
  const twoNumbers = (p: PolicyPort) => typeof p.port === 'string' && identities.numbers(dst, p.port, p.protocol ?? 'TCP').size > 1;
  const unsure = ports.filter(twoNumbers).flatMap((p) => [...identities.numbers(dst, p.port as string, p.protocol ?? 'TCP')].map((n): PolicyPort => ({ protocol: p.protocol ?? 'TCP', port: n })));
  const sure = ports.filter((p) => !twoNumbers(p));
  return { sure: sure.length ? portsOfRule(sure, dst) : NONE, unsure: unsure.length ? portsOfRule(unsure, dst) : NONE };
}

/** The entities that match every pod of the cluster, which a pod on the host network is one of too. */
const EVERY_POD = new Set(['all', 'cluster', 'cluster-mesh']);
/** The entities that match a node, whose identity a pod on the host network has. */
const NODE_ENTITIES = new Set(['host', 'remote-node', 'kube-apiserver']);
const WORLD_BLOCKS: Readonly<Record<string, readonly string[]>> = { world: ['0.0.0.0/0', '::/0'], 'world-ipv4': ['0.0.0.0/0'], 'world-ipv6': ['::/0'] };

/** One peer field of an entry: whether it holds for a peer, why where it cannot tell, and what it shows outside the cluster. */
interface PeerPart {
  readonly holds: (x: CallPeer) => Holds;
  readonly whyOf?: (x: CallPeer) => string | undefined;
  /** Why it cannot tell, where that does not depend on the peer. */
  readonly why?: string;
  readonly outside: readonly OutsidePeer[];
  readonly everyPod?: true;
}

/** What the cluster tells every peer of every entry. */
interface PeerContext {
  readonly r: ClusterResources;
  readonly viewOf: (c: PodClass) => LabelView;
  /** Whether an address range holds for a class, which it may only where it is a pod on a node's network. */
  readonly rangeOn: (c: PodClass) => Holds;
}

const hostNetworkWhy = (x: CallPeer) => ('class' in x && x.class.hostNetwork ? REASON.hostNetwork(classText(x.class)) : undefined);

/** A peer that is a pod on the host network may be the node a rule names, but netatlas does not know which node it runs on. */
const nodeOrNot = (x: CallPeer): Holds => ('class' in x && x.class.hostNetwork ? 'cannot-tell' : 'no');

function endpointsPart(p: CiliumPolicyObject, endpoints: readonly LabelSelector[], ctx: PeerContext): PeerPart {
  // A namespaced policy's peer selector that names no namespace selects in the policy's namespace only.
  const ns = isClusterwide(p) ? undefined : p.metadata.namespace;
  const selects = (c: PodClass): Holds =>
    c.hostNetwork ? 'no' : anyHolds(endpoints.map((sel) => (ns === undefined || c.namespace === ns || namesNamespace(sel) ? matchesCilium(sel, ctx.viewOf(c)) : 'no')));
  return {
    // Endpoints are pods only, never an address or a node.
    holds: (x) => ('class' in x ? selects(x.class) : 'no'),
    outside: [],
    ...(ns === undefined && endpoints.some(isEmptySelector) && { everyPod: true as const }),
  };
}

function entitiesPart(entities: readonly string[]): PeerPart {
  const has = (e: string) => entities.includes(e);
  const everyPod = entities.some((e) => EVERY_POD.has(e));
  // A pod on the host network has its node's identity: host on the node of the pod it calls, remote-node on any other.
  const onHost: Holds = everyPod || (has('host') && has('remote-node')) ? 'yes' : entities.some((e) => NODE_ENTITIES.has(e)) ? 'cannot-tell' : 'no';
  // cluster holds every endpoint of the cluster, the API server among them, and cluster-mesh holds cluster: on a managed
  // control plane the API server's address is outside the pods', so any address may be one of them. host and
  // remote-node hold nodes, whose addresses netatlas does not know either. Each is named in the order written.
  const unsureOf = (e: string): string | undefined =>
    e === 'kube-apiserver' ? REASON.apiServer : e === 'cluster' || e === 'cluster-mesh' ? REASON.holdsApiServer(e) : e === 'host' || e === 'remote-node' ? REASON.holdsNodes(e) : undefined;
  const holdingUnknown = has('all') ? [] : entities.filter((e) => unsureOf(e) !== undefined);
  // The API server named itself is the plainest reason.
  const [first] = holdingUnknown.includes('kube-apiserver') ? ['kube-apiserver'] : holdingUnknown;
  const apiWhy = first === undefined ? undefined : unsureOf(first);
  const addressHolds = (address: string): Holds => {
    const bits = rangeOf(address)?.bits;
    if (has('all') || has('world') || (has('world-ipv4') && bits === 32) || (has('world-ipv6') && bits === 128)) return 'yes';
    return apiWhy !== undefined ? 'cannot-tell' : 'no';
  };
  const world = entities.flatMap((e) => (WORLD_BLOCKS[e] ?? []).map((cidr): OutsidePeer => ({ block: { cidr }, text: e })));
  return {
    holds: (x) => {
      if ('class' in x) return x.class.hostNetwork ? onHost : everyPod ? 'yes' : 'no';
      if ('address' in x) return addressHolds(x.address);
      return has('all') || world.length ? 'yes' : apiWhy !== undefined ? 'cannot-tell' : 'no';
    },
    whyOf: (x) => hostNetworkWhy(x) ?? ('class' in x ? undefined : apiWhy),
    ...(apiWhy !== undefined && { why: apiWhy }),
    outside: [
      ...(has('all') ? [ANY_ADDRESS] : []),
      ...world,
      ...holdingUnknown.map((e): OutsidePeer => ({ block: null, text: e, cannotTell: unsureOf(e) ?? '' })),
    ],
    // all is every peer, which the map marks; cluster and cluster-mesh are every pod.
    ...(!has('all') && everyPod && { everyPod: true as const }),
  };
}

/** Address blocks and CiliumCIDRGroups: never a pod, unless Cilium's address rules match nodes and the pod is on the host network. */
function addressesPart(blocks: readonly IPBlock[], groups: readonly string[], ctx: PeerContext): PeerPart {
  return {
    holds: (x) => {
      if ('class' in x) return ctx.rangeOn(x.class);
      if ('address' in x) return anyHolds([...blocks.map((b): Holds => (blockAdmits(b, x.address) ? 'yes' : 'no')), ...(groups.length ? ['cannot-tell' as const] : [])]);
      return blocks.length ? 'yes' : groups.length ? 'cannot-tell' : 'no';
    },
    whyOf: (x) => hostNetworkWhy(x) ?? ('class' in x ? undefined : REASON.cidrGroup),
    ...(groups.length > 0 && { why: REASON.cidrGroup }),
    outside: [...blocks.map((block): OutsidePeer => ({ block, text: cidrText(block) })), ...groups.map((text): OutsidePeer => ({ block: null, text, cannotTell: REASON.cidrGroup }))],
  };
}

function cidrBlocks(e: CiliumEntry, d: Direction): { readonly blocks: IPBlock[]; readonly groups: string[] } {
  const cidrs = (e[`${d.prefix}CIDR`] as readonly string[] | undefined) ?? [];
  const sets = (e[`${d.prefix}CIDRSet`] as readonly CiliumCIDRRule[] | undefined) ?? [];
  return {
    blocks: [...cidrs.map((cidr) => ({ cidr })), ...sets.flatMap((s) => (s.cidr === undefined ? [] : [{ cidr: s.cidr, ...(s.except?.length && { except: s.except }) }]))],
    groups: sets.flatMap((s) => (s.cidrGroupRef !== undefined ? [s.cidrGroupRef] : s.cidrGroupSelector !== undefined ? ['CiliumCIDRGroup'] : [])),
  };
}

/**
 * The Services an egress rule names. One with a selector stands for its pods, by that selector in its namespace; one
 * without stands for the addresses its EndpointSlices list. With no namespace written netatlas cannot tell which
 * Service Cilium reads.
 */
function servicesPart(services: readonly CiliumService[], ctx: PeerContext): PeerPart {
  const { r } = ctx;
  if (services.some((s) => (s.k8sService ?? s.k8sServiceSelector)?.namespace === undefined)) {
    return { holds: () => 'cannot-tell', why: REASON.serviceNamespace, outside: [] };
  }
  // Without Services, or the EndpointSlices that list their endpoints, any pod or address may be one a Service stands
  // for. Netatlas draws no line for addresses it cannot name.
  if (r.readErrors.some((e) => e.kind === 'services' || e.kind === 'endpointslices')) {
    const [only] = services;
    const why = services.length === 1 && only?.k8sService ? REASON.servicesUnread(`${only.k8sService.namespace}/${only.k8sService.serviceName ?? ''}`) : REASON.servicesUnread();
    return { holds: () => 'cannot-tell', whyOf: () => why, why, outside: [{ block: null, text: 'Services', cannotTell: why }] };
  }
  const named = services.flatMap((s) => {
    const ns = (s.k8sService ?? s.k8sServiceSelector)?.namespace;
    return r.services.filter(
      (svc) => svc.namespace === ns && (s.k8sService ? svc.name === s.k8sService.serviceName : !!s.k8sServiceSelector && matchesSelector(s.k8sServiceSelector.selector, svc.labels)),
    );
  });
  const bySelector = named.filter((svc) => Object.keys(svc.selector).length > 0);
  const blocks = named
    .filter((svc) => Object.keys(svc.selector).length === 0)
    .flatMap((svc) => r.endpointSlices.filter((s) => s.namespace === svc.namespace && s.service === svc.name).flatMap((s) => s.addresses))
    .map((cidr): IPBlock => ({ cidr }));
  const selects = (c: PodClass): Holds =>
    c.hostNetwork ? 'no' : anyHolds(bySelector.map((svc) => (c.namespace === svc.namespace ? matchesCilium({ matchLabels: svc.selector }, ctx.viewOf(c)) : 'no')));
  return {
    holds: (x) => ('class' in x ? selects(x.class) : 'address' in x ? anyHolds(blocks.map((b) => (blockAdmits(b, x.address) ? 'yes' : 'no'))) : blocks.length ? 'yes' : 'no'),
    outside: blocks.map((block) => ({ block, text: cidrText(block) })),
  };
}

function namesPart(fqdns: readonly CiliumFQDNSelector[]): PeerPart {
  const names = fqdns.flatMap((f) => f.matchName ?? f.matchPattern ?? []);
  const text = names.join(', '), why = REASON.names(text);
  return {
    // Names stand for addresses outside the cluster, which netatlas does not resolve, and never for a pod.
    holds: (x) => ('class' in x ? 'no' : 'address' in x ? 'cannot-tell' : 'yes'),
    whyOf: (x) => ('address' in x ? why : undefined),
    why,
    outside: [{ block: null, names, text, cannotTell: why }],
  };
}

const NODES_PART: PeerPart = { holds: nodeOrNot, whyOf: hostNetworkWhy, outside: [] };

const GROUPS_PART: PeerPart = {
  // AWS security groups hold addresses outside the cluster, which netatlas does not read.
  holds: (x) => ('class' in x ? 'no' : 'cannot-tell'),
  whyOf: (x) => ('class' in x ? undefined : REASON.awsGroups),
  why: REASON.awsGroups,
  outside: [{ block: null, text: 'AWS security groups', cannotTell: REASON.awsGroups }],
};

/** A rule with no peer but with ports or ICMP types matches every peer, in the cluster or outside it, pods on the host network too. */
const EVERY_PEER: PeerPart = { holds: () => 'yes', outside: [ANY_ADDRESS] };
const NO_PEER: PeerPart = { holds: () => 'no', outside: [] };

/** The Cilium identities a `reserved:` label names, each the entity of the same name (pkg/policy/api/entity.go at v1.20.5). */
const RESERVED_ENTITIES: ReadonlySet<string> = new Set(['host', 'remote-node', 'world', 'world-ipv4', 'world-ipv6', 'init', 'ingress', 'health', 'unmanaged', 'none', 'kube-apiserver']);

/**
 * The endpoint selectors of an entry as Cilium reads them. A selector whose one requirement is a `reserved:` label selects
 * the identity of that name, which is an entity; a `reserved:` label beside other labels is not one netatlas evaluates.
 */
function endpointParts(p: CiliumPolicyObject, endpoints: readonly LabelSelector[], ctx: PeerContext): PeerPart[] {
  const entities: string[] = [], plain: LabelSelector[] = [], unsure: string[] = [];
  for (const sel of endpoints) {
    const reqs = requirementsOf(sel), reserved = reqs.find((req) => sourceOf(req.key).source === 'reserved');
    const [only] = reqs;
    if (!reserved) plain.push(sel);
    else if (reqs.length > 1) unsure.push(REASON.reservedBeside(reserved.key));
    else if (only && RESERVED_ENTITIES.has(sourceOf(only.key).key) && (only.operator === 'Exists' || (only.operator === 'In' && only.values?.length === 1 && only.values[0] === ''))) {
      entities.push(sourceOf(only.key).key);
    } else unsure.push(REASON.unknown(reserved.key));
  }
  const [why] = unsure;
  return [
    endpointsPart(p, plain, ctx),
    ...(entities.length ? [entitiesPart(entities)] : []),
    ...(why === undefined ? [] : [{ holds: (): Holds => 'cannot-tell', whyOf: () => why, why, outside: [] }]),
  ];
}

/** The parts of an entry's peer, one per peer field it fills; Cilium lets every part add up. */
function peerParts(p: CiliumPolicyObject, e: CiliumEntry, d: Direction, ctx: PeerContext): PeerPart[] {
  const list = <T>(field: string) => e[`${d.prefix}${field}`] as readonly T[] | undefined;
  const endpoints = list<LabelSelector>('Endpoints'), entities = list<string>('Entities'), nodes = list<LabelSelector>('Nodes'), groups = list<CiliumGroups>('Groups');
  const { blocks, groups: cidrGroups } = cidrBlocks(e, d);
  const egress = d.side === 'egress' ? (e as CiliumEgressRule) : undefined;
  // An empty list of endpoints, entities, nodes or addresses selects nothing; an empty list of names, Services or groups
  // adds no peer, as if it were not written (pkg/policy/utils/parserules.go:95-100 and 156-165 at v1.20.5).
  const filled = [endpoints, entities, nodes, list('CIDR'), list('CIDRSet')].some((v) => v !== undefined) || [groups, egress?.toServices, egress?.toFQDNs].some((v) => lengthOf(v) > 0);
  // With no peer field, ports or ICMP types make the entry match every peer, since Cilium joins ICMP types into its
  // ports (pkg/policy/l4.go:1027-1033); with neither, it matches nothing, though its rule still restricts the side.
  if (!filled) return [lengthOf(e.toPorts) + lengthOf(e.icmps) > 0 ? EVERY_PEER : NO_PEER];
  return [
    ...(endpoints ? endpointParts(p, endpoints, ctx) : []),
    ...(entities ? [entitiesPart(entities)] : []),
    ...(blocks.length || cidrGroups.length ? [addressesPart(blocks, cidrGroups, ctx)] : []),
    ...(egress?.toServices?.length ? [servicesPart(egress.toServices, ctx)] : []),
    ...(egress?.toFQDNs?.length ? [namesPart(egress.toFQDNs)] : []),
    ...(lengthOf(nodes) > 0 ? [NODES_PART] : []),
    ...(lengthOf(groups) > 0 ? [GROUPS_PART] : []),
  ];
}

/** The peer of one entry: whether it holds, why where it cannot tell, and what it shows of the peers outside the cluster. */
interface PeerOf {
  readonly peer: (x: CallPeer) => Holds;
  readonly whyOf?: (x: CallPeer) => string | undefined;
  /** Why the peer cannot tell, where it does not depend on the peer. */
  readonly why?: string;
  readonly outside: readonly OutsidePeer[];
  readonly everyPod?: true;
}

function peerOf(p: CiliumPolicyObject, e: CiliumEntry, d: Direction, action: 'allow' | 'deny', ctx: PeerContext): PeerOf {
  const parts = peerParts(p, e, d, ctx);
  const holds = (x: CallPeer) => anyHolds(parts.map((part) => part.holds(x)));
  const partWhy = (x: CallPeer) => parts.find((part) => part.holds(x) === 'cannot-tell')?.whyOf?.(x);
  const base: PeerOf = {
    peer: holds,
    whyOf: partWhy,
    ...(parts.find((part) => part.why !== undefined)?.why !== undefined && { why: parts.find((part) => part.why !== undefined)?.why }),
    outside: parts.flatMap((part) => part.outside),
    ...(parts.some((part) => part.everyPod) && { everyPod: true as const }),
  };
  // Mutual authentication decides whether an allow holds, and netatlas does not evaluate it.
  const mode = action === 'allow' ? (e as CiliumIngressRule | CiliumEgressRule).authentication?.mode : undefined;
  if (mode === undefined || mode === 'disabled') return base;
  return {
    ...base,
    peer: (x) => (holds(x) === 'no' ? 'no' : 'cannot-tell'),
    whyOf: () => REASON.authentication,
    why: REASON.authentication,
  };
}

/** One entry of the network layer for each group of a Cilium entry's ports: those that act per request, and the rest. */
function portGroups(e: CiliumEntry): readonly { readonly toPorts: readonly CiliumPortRule[] | undefined; readonly someRequests: boolean }[] {
  const toPorts = e.toPorts ?? [];
  const perRequest = toPorts.filter(actsPerRequest), whole = toPorts.filter((pr) => !actsPerRequest(pr));
  if (!perRequest.length) return [{ toPorts: e.toPorts, someRequests: false }];
  return [...(whole.length ? [{ toPorts: whole, someRequests: false }] : []), { toPorts: perRequest, someRequests: true }];
}

/**
 * Whether some pod runs on its node's network where the host firewall is read as off, so that mode always leaves it
 * unrestricted: it has its node's identity, which Cilium restricts only through the host firewall.
 */
export const nodeNetworkOpen = (r: ClusterResources): boolean => !hostFirewallMayBeOn(r) && r.pods.some((p) => p.hostNetwork);

/** Whether the host firewall may be on, so that a host policy, or mode always, may restrict the pods on its node's network. */
export const hostFirewallMayBeOn = (r: ClusterResources) => (r.ciliumSettings.state === 'found' ? r.ciliumSettings.hostFirewall : r.ciliumSettings.state !== 'not-installed');

/**
 * How an address range of a NetworkPolicy or a Cilium policy holds for a class, both of which Cilium matches alike. A
 * range never stands for a pod. Where Cilium's address rules may match nodes (`policy-cidr-match-mode` nodes, which
 * netatlas cannot rule out where it read no settings), a pod on a node's network has its node's address, and netatlas
 * does not know which node it runs on.
 */
export function rangeOn(r: ClusterResources): (c: PodClass) => Holds {
  const s = r.ciliumSettings;
  const nodesMatch = ciliumAgent(r) !== 'none' && (s.state === 'found' ? s.cidrMatchNodes : s.state !== 'not-installed');
  return (c) => (nodesMatch && c.hostNetwork ? 'cannot-tell' : 'no');
}

/**
 * Whether Cilium lets each node into the pods on it whatever policy says (`allow-localhost`, unless set to policy).
 * Where netatlas read no settings, the unknown enforcement already leaves every such call unsure.
 */
export const nodeReachesItsPods = (r: ClusterResources): boolean => ciliumAgent(r) === 'runs' && r.ciliumSettings.state === 'found' && r.ciliumSettings.allowLocalhost === 'always';

/**
 * Entries for rules netatlas cannot evaluate on these sides of the pods `subject` may select: each side may then let
 * through anything or nothing, for `why`.
 */
function unsureEntries(policy: PolicyRef, sides: readonly Side[], subject: (c: PodClass) => Holds, why: string): Entry[] {
  return sides.map((side) => ({ policy, side, action: 'allow', defaultDeny: true, order: 0, subject, peer: () => 'yes', ports: () => ALL, someRequests: false, why, outside: [] }));
}

/**
 * Entries for a host policy where the host firewall may enforce it: it applies to a node, and so to the pods on its
 * network, which netatlas does not evaluate.
 */
const hostPolicyEntries = (policy: PolicyRef): Entry[] => unsureEntries(policy, SIDES, (c) => (c.hostNetwork ? 'cannot-tell' : 'no'), REASON.hostPolicy);

/** A subject that holds nowhere `selects` says no and cannot tell elsewhere, since the object itself may not be taken. */
const maySelect = (selects: (c: PodClass) => Holds) => (c: PodClass): Holds => (selects(c) === 'no' ? 'no' : 'cannot-tell');

/** Whether Kubernetes counts an edit of the object: its generation, which starts at 1, is above 1. */
const editedBefore = (p: CiliumPolicyObject): boolean => typeof p.metadata.generation === 'number' && p.metadata.generation > 1;

/**
 * Entries for an object Cilium refused after an edit. Each agent keeps the rules of the last version it took and
 * refuses a new one before taking it (pkg/policy/k8s/cilium_network_policy.go:140-146 at v1.20.5), so where the object
 * was edited (its generation is above 1) the version before may still restrict the pods this version's selectors may
 * select, on the sides this version's rules name. A first version that was refused was never taken.
 */
function earlierVersionEntries(p: CiliumPolicyObject, viewOf: (c: PodClass) => LabelView): Entry[] {
  if (!editedBefore(p)) return [];
  const policy = refOf(p);
  return [...(p.spec ? [p.spec] : []), ...(p.specs ?? [])]
    .filter((rule) => !rule.nodeSelector)
    .flatMap((rule) => {
      const sides = DIRECTIONS.filter((d) => lengthOf(rule[d.allow]) + lengthOf(rule[d.deny]) > 0).map((d) => d.side);
      return unsureEntries(policy, sides, maySelect(subjectOf(p, rule, viewOf)), REASON.earlierVersion);
    });
}

/**
 * The first kind of field an object fills whose checks Cilium's agent makes and netatlas does not repeat, where Cilium's
 * operator has not marked the object valid: until it does, every agent may refuse the object. ICMP rules also need a
 * setting netatlas does not read (pkg/policy/api/rule_validation.go at v1.20.5).
 */
function unjudgedOf(p: CiliumPolicyObject, rules: readonly CiliumRule[]): string | undefined {
  if (p.status?.conditions?.some((c) => c.type === 'Valid' && c.status === 'True')) return undefined;
  for (const rule of rules) {
    for (const d of DIRECTIONS) {
      for (const action of ACTIONS) {
        for (const e of entriesOf(rule, d, action)) {
          if (lengthOf(e.icmps) > 0) return 'ICMP rules';
          if ((e.toPorts ?? []).some((pr) => (pr as CiliumPortRule).rules !== undefined)) return 'rules on requests';
          if (lengthOf((e as CiliumEgressRule).toFQDNs) > 0) return 'DNS names';
          if (lengthOf(e[`${d.prefix}CIDR`]) + lengthOf(e[`${d.prefix}CIDRSet`]) > 0) return 'address ranges';
        }
      }
    }
  }
  return undefined;
}

const SIDES: readonly Side[] = ['ingress', 'egress'];

/**
 * Each rule of each Cilium object Cilium takes, as entries of the network layer: one per entry of each list (two where
 * some of its ports act per request), in the order of the objects, their rules and Cilium's lists. A rule restricts a
 * side through its allow list or its deny list, unless its `enableDefaultDeny` turns that side off, which Cilium's
 * settings can forbid. Host policies select nodes, so they give entries only for the pods on a node's network, and only
 * where the host firewall may enforce them. Where no Cilium agent can enforce them, Cilium's policies do nothing. A
 * refused object gives entries only where Cilium may still enforce its version before.
 */
export function ciliumEntries(r: ClusterResources, checks: CiliumChecks): Entry[] {
  if (r.ciliumPolicies === 'not-installed' || ciliumAgent(r) === 'none') return [];
  const viewOf = labelViewsOf(r), viewReason = labelViewReason(r), noOptOut = optOutOff(r), identities = identitiesOf(r, viewOf);
  const ctx: PeerContext = { r, viewOf, rangeOn: rangeOn(r) };
  const firewall = hostFirewallMayBeOn(r);
  return r.ciliumPolicies.flatMap((p) => {
    const o = ciliumOutcome(p, checks);
    if (o.kind === 'refused') return earlierVersionEntries(p, viewOf);
    const policy = refOf(p);
    // An object that still fills a field Cilium 1.19 removed, or one whose checks netatlas does not all repeat and that
    // Cilium has not marked valid, may not be taken by the agent at all.
    const requires = requiresOf(o.rules), unjudged = unjudgedOf(p, o.rules);
    const doubt = requires !== undefined ? REASON.requires(requires) : unjudged !== undefined ? REASON.notJudged(unjudged) : undefined;
    return [
      ...(o.host && firewall ? hostPolicyEntries(policy) : []),
      ...o.rules
        .filter((rule) => !rule.nodeSelector)
        .flatMap((rule) => {
          const selects = subjectOf(p, rule, viewOf);
          const subject = doubt === undefined ? selects : maySelect(selects);
          return DIRECTIONS.flatMap((d) => {
            const defaultDeny = lengthOf(rule[d.allow]) + lengthOf(rule[d.deny]) > 0 && (noOptOut || rule.enableDefaultDeny?.[d.side] !== false);
            return ACTIONS.flatMap((action) =>
              entriesOf(rule, d, action).flatMap((e): Entry[] => {
                const unknown = unknownField(rule, e, d, action);
                const peer: PeerOf = unknown === undefined ? peerOf(p, e, d, action, ctx) : { peer: () => 'cannot-tell', outside: [], why: REASON.unknown(unknown) };
                const endpoints = (e[d.endpoints] as readonly LabelSelector[] | undefined) ?? [];
                const source = unknownSourceOf([rule.endpointSelector, ...endpoints]);
                // The subject's reasons come first, since they hold for every peer.
                const why = (unknown !== undefined ? REASON.unknown(unknown) : undefined) ??
                  doubt ??
                  (source !== undefined ? REASON.unknown(source) : undefined) ??
                  viewReason ??
                  peer.why;
                const protocols = protocolTexts(e), icmps = lengthOf(e.icmps) > 0;
                const common = {
                  policy,
                  side: d.side,
                  action,
                  order: 0,
                  subject,
                  peer: peer.peer,
                  ...(why !== undefined && { why }),
                  outside: peer.outside,
                  ...(peer.everyPod && { everyPod: true as const }),
                } as const;
                return portGroups(e).flatMap(({ toPorts, someRequests }, i): Entry[] => {
                  const main: Entry = {
                    ...common,
                    ...(peer.whyOf && { whyOf: peer.whyOf }),
                    defaultDeny,
                    ports: (dst) => portsOn(toPorts, icmps, dst, identities).sure,
                    someRequests,
                    ...(i === 0 && protocols.length > 0 && { protocols }),
                  };
                  const named = namedOf(toPorts);
                  if (!named.some(({ name, protocol }) => identities.twoNumbersSomewhere(name, protocol))) return [main];
                  // Pods Cilium cannot tell apart give a port name different numbers, and each of them may be the one the
                  // rule opens. This entry restricts nothing: it lets those numbers through as maybe, on the destination,
                  // which is self on ingress and the peer on egress.
                  const twoNumbers: Entry = {
                    ...common,
                    defaultDeny: false,
                    subject: (c) => (subject(c) === 'no' || (d.side === 'ingress' && !hasTwoNumbers(toPorts, c, identities)) ? 'no' : 'cannot-tell'),
                    peer: (x) => {
                      const onPeer = peer.peer(x);
                      if (onPeer === 'no' || d.side === 'ingress') return onPeer;
                      return 'class' in x && hasTwoNumbers(toPorts, x.class, identities) ? 'cannot-tell' : 'no';
                    },
                    why: REASON.portNumbers([...new Set(named.map((n) => n.name))].join(', ')),
                    ports: (dst) => portsOn(toPorts, icmps, dst, identities).unsure,
                    someRequests,
                    outside: [],
                  };
                  return [main, twoNumbers];
                });
              }),
            );
          });
        }),
    ];
  });
}
