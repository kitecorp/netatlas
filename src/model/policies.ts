import { checksOf, ciliumEnforced, ciliumEntries, ciliumStates, enforcementOf, labelViewsOf, networkPoliciesEnforced, NO_AGENT_REASON, REASON, SETTINGS_REASON, subjectOf } from './cilium';
import { compareText, podClasses, refOf, uniqueRefs, workloadIdOf } from './classes';
import { holdsRecords } from './connections-note';
import { countSentence, searchedBy } from './filter-count';
import { lastData } from './findings-status';
import { cannotReadLine, count, forbidden, installedPolicyKinds, joinNames, kindName, notReadYet, POLICY_KIND_TEXT } from './format';
import { ciliumRefusedEditNote, ciliumRefusedNote, clusterGraph, HOST_POLICY_NOTE } from './graph';
import { appliesTo, attachedByTarget } from './istio';
import { observedModel, recordStateWord } from './observed';
import { suggestionHref } from './observed-common';
import { matchesSelector } from './selectors';
import { suggestionName } from './suggestion';
import type {
  AuthorizationPolicyObject,
  CiliumPolicyObject,
  CiliumRule,
  ClusterResources,
  ClusterSnapshot,
  LabelSelector,
  NetworkPolicyObject,
  PodInfo,
  PolicyRef,
  WatchedKind,
} from './types';
import { coveredWorkloads, targetOutcomes } from './waypoints';

export interface PolicyRow {
  /** `''` for a cluster-wide policy, which sorts it first. */
  readonly namespace: string;
  /** The namespace cell: the namespace, or `cluster-wide`. */
  readonly namespaceText: string;
  readonly name: string;
  readonly kind: PolicyRef['kind'];
  /** The workloads the policy selects now, as `<kind> <name>`. */
  readonly covers: readonly string[];
  readonly notes: readonly string[];
  readonly href: string;
}

export interface Coverage {
  readonly chips: readonly string[];
  readonly pods: readonly string[];
  readonly matchLine: string;
  /** How much of each workload the policy covers: `All of Deployment cart.`; empty when it covers none. */
  readonly workloadsLine: string;
  /** The names of the namespace's workloads the policy covers none of, sorted. */
  readonly notCovered: readonly string[];
  readonly alsoCoveredBy: readonly PolicyRef[];
}

/** Above this many names, the list of workloads not covered gets a filter: twelve rows show before it scrolls. */
export const FILTER_FROM = 12;

/** The pods the coverage card lists before the rest fold under a count. */
export const PODS_SHOWN = 5;

/** The summary of the fold that lists the workloads a policy does not cover; undefined when it covers them all. */
export function notCoveredSummary(n: number): string | undefined {
  return n === 0 ? undefined : `Not covered: ${count(n, 'workload', 'workloads')}`;
}

/** The names that hold what was typed, in any case and without the spaces around it; every name when nothing was typed. */
export function matchingNames(names: readonly string[], filter: string): readonly string[] {
  const typed = filter.trim().toLowerCase();
  return names.filter((name) => name.toLowerCase().includes(typed));
}

/** The pods the card lists, and how many fold under them. */
export function podsShown(pods: readonly string[]): { readonly shown: readonly string[]; readonly more: number } {
  return { shown: pods.slice(0, PODS_SHOWN), more: Math.max(0, pods.length - PODS_SHOWN) };
}

/** The summary of the fold that holds the pods past the first five. */
export function morePodsWords(n: number): string {
  return `and ${count(n, 'more pod', 'more pods')}`;
}

const NOT_ENFORCED = 'Istio not enforced';

/** What the policy list and what would change say of Cilium's policies where Cilium enforces none of them. */
export const CILIUM_NOT_ENFORCED = {
  never: "Not enforced: Cilium's policy enforcement mode is never.",
  audit: 'Not enforced: Cilium is in audit mode.',
} as const;

/**
 * Cilium's agent may run under a name netatlas does not know, as a managed dataplane names its DaemonSet, so finding
 * none is no proof that nothing enforces Cilium's policies.
 */
const NO_AGENT_NOTE = 'Cannot tell whether enforced: netatlas found no Cilium agent it knows in this cluster.';

/** On each NetworkPolicy where Cilium, the enforcer, is set to leave NetworkPolicies to no one. */
const NETWORK_POLICIES_IGNORED = 'Not enforced: Cilium does not enforce NetworkPolicies in this cluster (enable-k8s-networkpolicy is false).';

const notEvaluated = (reason: string) => `Not evaluated: ${reason}`;

type AnyPolicy = NetworkPolicyObject | AuthorizationPolicyObject | CiliumPolicyObject;

const isCilium = (p: AnyPolicy): p is CiliumPolicyObject => {
  const { kind } = refOf(p);
  return kind === 'CiliumNetworkPolicy' || kind === 'CiliumClusterwideNetworkPolicy';
};

/** Every rule a Cilium object holds, whether or not Cilium takes the object: a person reads what its selectors name. */
const ciliumRules = (p: CiliumPolicyObject): readonly CiliumRule[] => [...(p.spec ? [p.spec] : []), ...(p.specs ?? [])];

/**
 * The pods a Cilium object's rules may select, as Cilium's selectors see them. A pod netatlas cannot tell about (a label
 * filter it does not read may hide the label a selector names) is counted: the list shows what a policy is about, and
 * its notes say what netatlas could not evaluate.
 */
function ciliumPodsOf(p: CiliumPolicyObject, r: ClusterResources): PodInfo[] {
  const viewOf = labelViewsOf(r), subjects = ciliumRules(p).map((rule) => subjectOf(p, rule, viewOf));
  const selected = new Set(podClasses(r.pods).flatMap((c) => (subjects.some((holds) => holds(c) !== 'no') ? c.pods.map((name) => `${c.namespace}/${name}`) : [])));
  return r.pods.filter((pod) => selected.has(`${pod.namespace}/${pod.name}`));
}

/**
 * The pods a policy covers now: those its selector selects, or, for one attached by targetRef or targetRefs, the pods
 * of the workloads a waypoint applies it to.
 */
export function podsOf(p: AnyPolicy, r: ClusterResources): PodInfo[] {
  if (isCilium(p)) return ciliumPodsOf(p, r);
  if (refOf(p).kind === 'NetworkPolicy') {
    const np = p as NetworkPolicyObject;
    return r.pods.filter((pod) => pod.namespace === np.metadata.namespace && matchesSelector(np.spec.podSelector, pod.labels));
  }
  const ap = p as AuthorizationPolicyObject;
  if (!attachedByTarget(ap)) return r.pods.filter((pod) => appliesTo(ap, r.istioSettings.rootNamespace, pod));
  const covered = new Set(coveredWorkloads(r, ap));
  return r.pods.filter((pod) => covered.has(workloadIdOf(pod)));
}

/** Every policy of the cluster, of each kind it serves. */
const policiesOf = (r: ClusterResources): AnyPolicy[] => [
  ...r.networkPolicies,
  ...(r.ciliumPolicies === 'not-installed' ? [] : r.ciliumPolicies),
  ...(r.authorizationPolicies === 'not-installed' ? [] : r.authorizationPolicies),
];

const workloadText = (pod: PodInfo) => `${pod.workload.kind} ${pod.workload.name}`;

function selectorLabels(p: AnyPolicy): string[] {
  const selectors = isCilium(p)
    ? ciliumRules(p).flatMap((rule) => (rule.endpointSelector ? [rule.endpointSelector] : []))
    : ['podSelector' in p.spec ? (p.spec as NetworkPolicyObject['spec']).podSelector : (p.spec as AuthorizationPolicyObject['spec']).selector];
  return selectors.flatMap((sel) => Object.entries(sel?.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`));
}

/** Each policy kind as the API names its resource, which is also its segment in a policy page's address. */
const POLICY_KINDS = {
  NetworkPolicy: 'networkpolicies',
  AuthorizationPolicy: 'authorizationpolicies',
  CiliumNetworkPolicy: 'ciliumnetworkpolicies',
  CiliumClusterwideNetworkPolicy: 'ciliumclusterwidenetworkpolicies',
} as const satisfies Record<PolicyRef['kind'], WatchedKind>;

/**
 * The page of one policy: the editor for a NetworkPolicy, the view for the other kinds. A cluster-wide policy belongs
 * to no namespace, so its address has no namespace segment.
 */
export const policyHref = (cluster: string, r: PolicyRef): string =>
  `/policies/${encodeURIComponent(cluster)}/${r.kind === 'CiliumClusterwideNetworkPolicy' ? '' : `${encodeURIComponent(r.namespace)}/`}${POLICY_KINDS[r.kind]}/${encodeURIComponent(r.name)}`;

/**
 * A policy as the picker names it: `<namespace> / <name>`, a cluster-wide one by its name alone, since it has no
 * namespace. Policies of different kinds may share a namespace and name, so those that do carry their kind.
 */
export function pickerLabel(p: PolicyRef, all: readonly PolicyRef[]): string {
  const name = p.namespace ? `${p.namespace} / ${p.name}` : p.name;
  const shared = all.some((q) => q.kind !== p.kind && q.namespace === p.namespace && q.name === p.name);
  return shared ? `${name} (${POLICY_KIND_TEXT[p.kind]})` : name;
}

/** Whether Cilium's kinds hold policies and netatlas found no Cilium agent it knows, so it cannot tell whether they are enforced. */
export const ciliumAgentUnknown = (r: ClusterResources): boolean => enforcementOf(r).reason === NO_AGENT_REASON;

/** What Cilium's enforcement makes of every one of its policies; null where it enforces them. */
function ciliumNotEnforced(r: ClusterResources): string | null {
  if (ciliumAgentUnknown(r)) return NO_AGENT_NOTE;
  const enforced = ciliumEnforced(r);
  return enforced === 'never' || enforced === 'audit' ? CILIUM_NOT_ENFORCED[enforced] : null;
}

/**
 * The notes of each Cilium policy, by `kind/namespace/name`: Cilium's refusal first, since a refused policy does nothing
 * whatever else holds, or, after an edit, may still be enforced as before; then why Cilium enforces none of them, or
 * that netatlas cannot tell whether it does; then a host policy; then each reason netatlas cannot tell what a rule does,
 * once each and sorted. A reason a note above already gives is not repeated: the version before after a refused edit,
 * and the settings where no agent was found, since the settings belong to the agent.
 */
function ciliumNotesOf(r: ClusterResources): ReadonlyMap<string, readonly string[]> {
  const key = (ref: PolicyRef) => `${ref.kind}/${ref.namespace}/${ref.name}`;
  const reasons = new Map<string, Set<string>>();
  for (const entry of ciliumEntries(r, checksOf(r))) {
    if (entry.why === undefined) continue;
    const own = reasons.get(key(entry.policy)) ?? new Set<string>();
    reasons.set(key(entry.policy), own.add(entry.why));
  }
  const notEnforced = ciliumNotEnforced(r);
  const told = new Set<string>(ciliumAgentUnknown(r) ? [NO_AGENT_REASON, SETTINGS_REASON] : []);
  return new Map(
    ciliumStates(r).map((s) => {
      const own = [...new Set([...s.reasons, ...(reasons.get(key(s.ref)) ?? [])])].filter((reason) => !told.has(reason) && !(s.earlierVersion && reason === REASON.earlierVersion));
      return [
        key(s.ref),
        [
          ...(s.refused === undefined ? [] : [(s.earlierVersion ? ciliumRefusedEditNote : ciliumRefusedNote)(s.refused)]),
          ...(notEnforced === null ? [] : [notEnforced]),
          ...(s.host ? [HOST_POLICY_NOTE] : []),
          ...own.sort(compareText).map(notEvaluated),
        ],
      ];
    }),
  );
}

function rowOf(cluster: string, p: AnyPolicy, r: ClusterResources, ciliumNotes: ReadonlyMap<string, readonly string[]>): PolicyRow {
  const ref = refOf(p), pods = podsOf(p, r);
  const ap = ref.kind === 'AuthorizationPolicy' ? (p as AuthorizationPolicyObject) : undefined;
  const targeted = ap !== undefined && attachedByTarget(ap);
  const notes = [
    // Where and how each target applies, or why it does not.
    ...(ap && targeted ? new Set(targetOutcomes(r, ap).map((o) => o.note)) : []),
    // A selector policy needs a proxy beside the pod to enforce it; the waypoint enforces one attached to it.
    ...(ap && !targeted && pods.some((pod) => pod.mesh === 'none') ? [NOT_ENFORCED] : []),
    ...(ref.kind === 'NetworkPolicy' && !networkPoliciesEnforced(r) ? [NETWORK_POLICIES_IGNORED] : []),
    ...(ciliumNotes.get(`${ref.kind}/${ref.namespace}/${ref.name}`) ?? []),
  ];
  return {
    namespace: ref.namespace,
    namespaceText: ref.kind === 'CiliumClusterwideNetworkPolicy' ? 'cluster-wide' : ref.namespace,
    name: ref.name,
    kind: ref.kind,
    // A cluster-wide policy covers workloads of several namespaces, whose names may be the same: each is listed.
    covers: [...new Map(pods.map((pod) => [workloadIdOf(pod), workloadText(pod)])).values()].sort(compareText),
    notes,
    href: policyHref(cluster, ref),
  };
}

/** One cluster's part of the policy list: its rows, the policy kinds netatlas may not read, and what to say when it has no rows. */
export interface PolicyGroupRows {
  readonly cluster: string;
  readonly rows: PolicyRow[];
  readonly cannotRead: readonly string[];
  /** Said instead of the table when there are no rows; empty when the cannot-read lines say it all. */
  readonly empty: string;
}

/**
 * The policy list, grouped by cluster in the registry's order. A query matches, ignoring case, part of a
 * policy's name or namespace, a workload it covers, or a `key=value` label of its selector. A kind netatlas
 * may not read is named, never shown as "no policies".
 */
export function policyRows(clusters: readonly ClusterSnapshot[], filter: { readonly cluster?: string; readonly query?: string }): PolicyGroupRows[] {
  const query = filter.query?.trim().toLowerCase() ?? '';
  return clusters
    .filter((c) => filter.cluster === undefined || c.name === filter.cluster)
    .map((c) => {
      const r = c.resources;
      if (!r) return { cluster: c.name, rows: [], cannotRead: [], empty: notReadYet(c.name) };
      const ciliumNotes = ciliumNotesOf(r);
      // A cluster-wide policy's namespace is empty, so it sorts before every namespaced one.
      const rows = policiesOf(r)
        .filter((p) => !query || [p.metadata.name, p.metadata.namespace, ...selectorLabels(p), ...podsOf(p, r).map((pod) => pod.workload.name)].some((t) => t.toLowerCase().includes(query)))
        .map((p) => rowOf(c.name, p, r, ciliumNotes))
        .sort((a, b) => compareText(a.namespace, b.namespace) || compareText(a.name, b.name) || compareText(a.kind, b.kind));
      const refused = installedPolicyKinds(r).filter((k) => forbidden(r, k));
      const readable = installedPolicyKinds(r).filter((k) => !forbidden(r, k));
      const empty = query ? 'No policy matches the search.' : !refused.length ? 'This cluster has no policies.' : readable.length ? `No ${joinNames(readable.map(kindName), 'or')} in this cluster.` : '';
      return { cluster: c.name, rows, cannotRead: refused.map(cannotReadLine), empty };
    });
}

/**
 * Whether the count of policies the list shows may be short, over the clusters it shows: one was not read yet, its role
 * refused a policy kind the cluster serves, or a search is made and its pods were refused, since a covered workload's
 * name is read from the pods.
 */
export function policiesMayMiss(clusters: readonly ClusterSnapshot[], query: string): boolean {
  const searched = query.trim() !== '';
  return clusters.some((c) => {
    const r = c.resources;
    return !r || installedPolicyKinds(r).some((k) => forbidden(r, k)) || (searched && forbidden(r, 'pods'));
  });
}

/** One row of the Policies view's `Suggested by Kubescape`: a workload with a current record, and its suggestion's page. */
export interface SuggestedRow {
  readonly cluster: string;
  readonly namespace: string;
  readonly name: string;
  /** The record's state in a word (`recordStateWord`). */
  readonly state: string;
  /** `selected by no NetworkPolicy`, `selected by 2 NetworkPolicies`; `cannot read NetworkPolicies` where the role may not list them. */
  readonly selectedBy: string;
  readonly open: boolean;
  readonly href: string;
}

const NO_NAMESPACE_HIDDEN: ReadonlySet<string> = new Set();

/**
 * `selected by no NetworkPolicy`, `selected by 1 NetworkPolicy`, `selected by 2 NetworkPolicies`, in a workload's row
 * under `Suggested by Kubescape`. The reader gives a kind the role may not list as an empty list, so there the cell
 * says it cannot read them, never none.
 */
const selectedByText = (r: ClusterResources, n: number): string =>
  forbidden(r, 'networkpolicies') ? `cannot read ${kindName('networkpolicies')}` : `selected by ${n === 0 ? 'no NetworkPolicy' : count(n, 'NetworkPolicy', 'NetworkPolicies')}`;

/**
 * Kubescape's suggestions, one row per workload with a current record, offered or not, in the registry's order of the
 * clusters: in each, the open workloads first, and among each of the two the offered ones first, then by namespace and
 * name. A query matches, ignoring case, part of the workload's namespace or name, or the suggestion's name. The records
 * are the last read, as the map's lines keep them while Kubescape does not answer.
 */
export function suggestedRows(clusters: readonly ClusterSnapshot[], filter: { readonly cluster?: string; readonly query?: string }): readonly SuggestedRow[] {
  const query = filter.query?.trim().toLowerCase() ?? '';
  return clusters
    .filter((c) => filter.cluster === undefined || c.name === filter.cluster)
    .flatMap((c) => {
      const r = c.resources, data = c.connections ? lastData(c.connections)?.data : undefined;
      if (!r || !data) return [];
      const g = clusterGraph(r), records = observedModel(r, g, data, NO_NAMESPACE_HIDDEN).workloads;
      return g.namespaces
        .flatMap((n) => n.workloads)
        .flatMap((w) => {
          const record = records.get(w.id), state = record ? recordStateWord(record.state) : null;
          if (!record || state === null) return [];
          if (query && ![w.namespace, w.name, suggestionName(w.kind, w.name)].some((t) => t.toLowerCase().includes(query))) return [];
          const selectedBy = uniqueRefs([...w.restrictedBy.ingress, ...w.restrictedBy.egress]).length;
          return [{ row: { cluster: c.name, namespace: w.namespace, name: w.name, state, selectedBy: selectedByText(r, selectedBy), open: w.open, href: suggestionHref(c.name, w) }, offered: record.offered }];
        })
        .sort((a, b) => Number(b.row.open) - Number(a.row.open) || Number(b.offered) - Number(a.offered) || compareText(a.row.namespace, b.row.namespace) || compareText(a.row.name, b.row.name))
        .map((x) => x.row);
    });
}

/**
 * Whether the count of Kubescape's suggestions may be short, over the clusters shown. A suggestion is a record netatlas
 * holds, so a cluster hides some while its resources or connections are not read yet, its records are refused, or
 * Kubescape does not answer and no read before it held a record. A Kubescape that is not installed, or does not serve
 * the connections, has no record to hide.
 */
export function suggestionsMayMiss(clusters: readonly ClusterSnapshot[]): boolean {
  return clusters.some((c) => {
    const s = c.connections;
    if (!c.resources || !s) return true;
    switch (s.state) {
      case 'connecting':
      case 'forbidden':
        return true;
      case 'unavailable':
        return !s.last || !holdsRecords(s.last.data);
      case 'read':
      case 'not-installed':
      case 'not-served':
        return false;
    }
  });
}

/** One shown cluster's part of the Policies sentence, as the view worked it out for its own rows. */
export interface PoliciesPart {
  /** The cluster's name where the view shows every cluster, so its empty sentence says which cluster; null where one is shown. */
  readonly cluster: string | null;
  /** The policies left after the search. */
  readonly rows: number;
  /** Whether that count may be short (`policiesMayMiss` of the cluster). */
  readonly more: boolean;
  /** The group's own empty sentence; empty where the cannot-read lines say it all. */
  readonly empty: string;
}

/**
 * What a screen reader hears once the search leaves the Policies view's rows: the policies of every cluster shown, then,
 * where the search leaves any, Kubescape's suggestions. A count that may be short says `or more`, and then none left is
 * not "no match". With no row and nothing missed, each cluster's own empty sentence. It takes the counts the view
 * already has, so a render works out the rows once.
 */
export function policiesSentence(parts: readonly PoliciesPart[], suggestions: { readonly count: number; readonly more: boolean }, query: string): string {
  const more = parts.some((p) => p.more);
  const empty = parts
    .filter((p) => p.empty !== '')
    .map((p) => (p.cluster === null ? p.empty : `${p.cluster}: ${p.empty}`))
    .join(' ');
  const by = searchedBy(query);
  const rows = parts.reduce((n, p) => n + p.rows, 0);
  const policies = countSentence(rows, { one: 'policy', many: 'policies', by }, more, more ? null : empty);
  if (suggestions.count === 0) return policies;
  return `${policies} ${countSentence(suggestions.count, { one: 'suggestion of Kubescape', many: 'suggestions of Kubescape', by }, suggestions.more, null)}`;
}

/** What a policy's page says when the cluster does not hold the policy: not read yet, a kind netatlas may not read, or gone. */
export function missingPolicyText(cluster: string, r: ClusterResources | undefined, kind: PolicyRef['kind']): string {
  if (!r) return notReadYet(cluster);
  return forbidden(r, POLICY_KINDS[kind]) ? cannotReadLine(POLICY_KINDS[kind]) : 'This policy is no longer in the cluster.';
}

function chipsOf(sel: LabelSelector): string[] {
  const values = (vs: readonly string[] | undefined) => `(${(vs ?? []).join(', ')})`;
  return [
    ...Object.entries(sel.matchLabels ?? {}).map(([k, v]) => `${k} = ${v}`),
    ...(sel.matchExpressions ?? []).map((e) => {
      switch (e.operator) {
        case 'In':
          return `${e.key} in ${values(e.values)}`;
        case 'NotIn':
          return `${e.key} not in ${values(e.values)}`;
        case 'Exists':
          return `${e.key} exists`;
        case 'DoesNotExist':
          return `${e.key} does not exist`;
      }
    }),
  ];
}

/**
 * The refs by kind, in the order every page lists the kinds (installedPolicyKinds), and by name within a kind: the sort
 * is stable, and uniqueRefs gives them by name.
 */
function byKindThenName(refs: readonly PolicyRef[], r: ClusterResources): PolicyRef[] {
  const order = installedPolicyKinds(r);
  return uniqueRefs(refs).toSorted((a, b) => order.indexOf(POLICY_KINDS[a.kind]) - order.indexOf(POLICY_KINDS[b.kind]));
}

/** The middle card of the editor: what the policy's selector says, the pods it matches now, and who else covers them. */
export function coverage(p: NetworkPolicyObject, r: ClusterResources): Coverage {
  const matched = podsOf(p, r);
  const inNamespace = r.pods.filter((pod) => pod.namespace === p.metadata.namespace);
  const workloads = [...new Set(inNamespace.map(workloadIdOf))];
  const parts: string[] = [], notCovered: string[] = [];
  for (const id of workloads.sort(compareText)) {
    const all = inNamespace.filter((pod) => workloadIdOf(pod) === id), mine = matched.filter((pod) => workloadIdOf(pod) === id);
    const first = all[0];
    if (!first) continue;
    if (!mine.length) notCovered.push(first.workload.name);
    else if (mine.length === all.length) parts.push(`All of ${workloadText(first)}.`);
    else parts.push(`Part of ${workloadText(first)} (${mine.length} of ${count(all.length, 'pod', 'pods')}).`);
  }
  const self = refOf(p);
  const others = policiesOf(r).filter((q) => {
    const ref = refOf(q);
    if (ref.kind === self.kind && ref.namespace === self.namespace && ref.name === self.name) return false;
    const theirs = new Set(podsOf(q, r));
    return matched.some((pod) => theirs.has(pod));
  });
  return {
    chips: chipsOf(p.spec.podSelector),
    pods: matched.map((pod) => pod.name).sort(compareText),
    matchLine: matched.length === 1 ? '1 pod matches now' : `${matched.length} pods match now`,
    workloadsLine: parts.join(' '),
    notCovered: notCovered.sort(compareText),
    alsoCoveredBy: byKindThenName(others.map(refOf), r),
  };
}
