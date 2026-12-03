import { compareText, refOf, uniqueRefs, workloadIdOf } from './classes';
import { lastData } from './findings-status';
import { cannotReadLine, count, forbidden, installedPolicyKinds, joinNames, kindName, notReadYet } from './format';
import { clusterGraph } from './graph';
import { appliesTo, attachedByTarget } from './istio';
import { observedModel, recordStateWord } from './observed';
import { suggestionHref } from './observed-common';
import { matchesSelector } from './selectors';
import { suggestionName } from './suggestion';
import type { AuthorizationPolicyObject, ClusterResources, ClusterSnapshot, LabelSelector, NetworkPolicyObject, PodInfo, PolicyRef } from './types';
import { coveredWorkloads, targetOutcomes } from './waypoints';

export interface PolicyRow {
  readonly namespace: string;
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

type AnyPolicy = NetworkPolicyObject | AuthorizationPolicyObject;

/**
 * The pods a policy covers now: those its selector selects, or, for one attached by targetRef or targetRefs, the pods
 * of the workloads a waypoint applies it to.
 */
export function podsOf(p: AnyPolicy, r: ClusterResources): PodInfo[] {
  if (refOf(p).kind === 'NetworkPolicy') {
    const np = p as NetworkPolicyObject;
    return r.pods.filter((pod) => pod.namespace === np.metadata.namespace && matchesSelector(np.spec.podSelector, pod.labels));
  }
  const ap = p as AuthorizationPolicyObject;
  if (!attachedByTarget(ap)) return r.pods.filter((pod) => appliesTo(ap, r.istioSettings.rootNamespace, pod));
  const covered = new Set(coveredWorkloads(r, ap));
  return r.pods.filter((pod) => covered.has(workloadIdOf(pod)));
}

const policiesOf = (r: ClusterResources): AnyPolicy[] => [...r.networkPolicies, ...(r.authorizationPolicies === 'not-installed' ? [] : r.authorizationPolicies)];

const workloadText = (pod: PodInfo) => `${pod.workload.kind} ${pod.workload.name}`;

const selectorLabels = (p: AnyPolicy) => {
  const labels = 'podSelector' in p.spec ? (p.spec as NetworkPolicyObject['spec']).podSelector.matchLabels : (p.spec as AuthorizationPolicyObject['spec']).selector?.matchLabels;
  return Object.entries(labels ?? {}).map(([k, v]) => `${k}=${v}`);
};

const PLURAL: Readonly<Record<PolicyRef['kind'], string>> = { NetworkPolicy: 'networkpolicies', AuthorizationPolicy: 'authorizationpolicies' };

/** The page of one policy: the editor for a NetworkPolicy, the view for an AuthorizationPolicy. */
export const policyHref = (cluster: string, r: PolicyRef): string =>
  `/policies/${encodeURIComponent(cluster)}/${encodeURIComponent(r.namespace)}/${PLURAL[r.kind]}/${encodeURIComponent(r.name)}`;

function rowOf(cluster: string, p: AnyPolicy, r: ClusterResources): PolicyRow {
  const ref = refOf(p), pods = podsOf(p, r);
  const ap = ref.kind === 'AuthorizationPolicy' ? (p as AuthorizationPolicyObject) : undefined;
  const targeted = ap !== undefined && attachedByTarget(ap);
  const notes = [
    // Where and how each target applies, or why it does not.
    ...(ap && targeted ? new Set(targetOutcomes(r, ap).map((o) => o.note)) : []),
    // A selector policy needs a proxy beside the pod to enforce it; the waypoint enforces one attached to it.
    ...(ap && !targeted && pods.some((pod) => pod.mesh === 'none') ? [NOT_ENFORCED] : []),
  ];
  return {
    namespace: ref.namespace,
    name: ref.name,
    kind: ref.kind,
    covers: [...new Set(pods.map(workloadText))].sort(compareText),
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

const POLICY_KINDS = { NetworkPolicy: 'networkpolicies', AuthorizationPolicy: 'authorizationpolicies' } as const;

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
      const rows = policiesOf(r)
        .filter((p) => !query || [p.metadata.name, p.metadata.namespace, ...selectorLabels(p), ...podsOf(p, r).map((pod) => pod.workload.name)].some((t) => t.toLowerCase().includes(query)))
        .map((p) => rowOf(c.name, p, r))
        .sort((a, b) => compareText(a.namespace, b.namespace) || compareText(a.name, b.name) || compareText(a.kind, b.kind));
      const refused = installedPolicyKinds(r).filter((k) => forbidden(r, k));
      const readable = installedPolicyKinds(r).filter((k) => !forbidden(r, k));
      const empty = query ? 'No policy matches the search.' : !refused.length ? 'This cluster has no policies.' : readable.length ? `No ${joinNames(readable.map(kindName))} in this cluster.` : '';
      return { cluster: c.name, rows, cannotRead: refused.map(cannotReadLine), empty };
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
    alsoCoveredBy: uniqueRefs(others.map(refOf)),
  };
}
