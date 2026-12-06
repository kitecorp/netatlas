import { ciliumAgent, ciliumEnforced, networkPoliciesEnforced, nodeNetworkOpen } from './cilium';
import { cannotReadLine, count, forbidden, installedPolicyKinds, joinNames, kindName } from './format';
import { freshness } from './freshness';
import { findingsCells, findingsReadAt, openAndVulnerable, type FindingsCells } from './findings';
import { clusterGraph } from './graph';
import { isPolicyKind, LINE_KINDS, listedKinds } from './line-kinds';
import { meshEgressSentence } from './mesh-egress';
import { ciliumAgentUnknown } from './policies';
import type { ClusterResources, ClusterSnapshot, IstioMode, WatchedKind } from './types';

/** What a cluster's policies count: the policies read (null when no policy kind could be read), and the kinds refused. */
export interface PolicyCount {
  readonly read: number | null;
  readonly cannotRead: readonly WatchedKind[];
}

export type OverviewRow =
  | { readonly kind: 'connecting'; readonly name: string }
  | {
      readonly kind: 'reachable';
      readonly name: string;
      readonly kubernetes: string;
      readonly workloads: number | null;
      readonly policies: PolicyCount;
      readonly networkPolicies: number | null;
      readonly open: number | null;
      /** How many of the open workloads are open except through their waypoint; absent when none is. */
      readonly openExceptWaypoint?: number;
      readonly enforcer: string;
      /** What the Overview asks someone to look at in how Cilium enforces the cluster's policies; absent where there is nothing. */
      readonly ciliumAttention?: readonly Attention[];
      /** The cluster serves Cilium's kinds; absent where it does not, so that nothing of such a cluster names Cilium. */
      readonly ciliumServed?: true;
      readonly istio: IstioMode | typeof CANNOT_READ;
      /** The cluster answers, but its reader is starting again, so the data is as old as `dataAt`. */
      readonly reading: boolean;
      readonly dataAt: Date;
      readonly cannotRead: readonly string[];
      /** One line for each pod the mesh needs that a workload's egress policies keep it from. */
      readonly meshEgress: readonly string[];
      readonly findings: FindingsCells;
      /** The open workloads with a critical or high vulnerability; null while no findings were read. */
      readonly openAndVulnerable: number | null;
      /** The ISO time `openAndVulnerable` was read, while Kubescape is not answering (`findingsReadAt`); null otherwise. */
      readonly findingsReadAt: string | null;
    }
  | {
      readonly kind: 'unreachable';
      readonly name: string;
      readonly since: Date;
      readonly reason: string;
      readonly dataAt: Date | null;
      readonly workloads: number | null;
      readonly policies: PolicyCount | null;
    };

/** A total over the reachable clusters, and the clusters whose part of it netatlas could not read. */
export interface Total {
  readonly value: number;
  readonly missing: readonly string[];
}

export interface OverviewTotals {
  readonly clusters: number;
  readonly unreachable: number;
  readonly workloads: Total;
  readonly policies: Total;
  readonly open: Total;
}

export interface Attention {
  readonly title: string;
  readonly text: string;
  /** The page that shows what the item is about. */
  readonly href?: string;
  /** The ISO time the item's findings were read, on an Open and vulnerable item while Kubescape is not answering. */
  readonly readAt?: string;
}

export const NO_ENFORCER = 'none found: policies may not be enforced';
export const CANNOT_READ = 'cannot read';

/** What netatlas says where Cilium is the enforcer and none of its settings could be read. */
export const CILIUM_SETTINGS_UNREAD = "netatlas cannot read Cilium's settings (ConfigMap cilium-config), so it cannot tell what Cilium lets through.";

/** Whether Cilium enforces the cluster's policies and netatlas knows none of its settings. */
const ciliumSettingsUnread = (r: ClusterResources): boolean => ciliumAgent(r) === 'runs' && ciliumEnforced(r) === 'unknown';

/**
 * The cluster's NetworkPolicy enforcer as the Overview names it: without the DaemonSets it cannot be seen, which is never
 * none found. Where Cilium enforces and the cluster serves its kinds, its settings say how much it enforces.
 */
export function enforcerText(r: ClusterResources): string {
  if (forbidden(r, 'daemonsets')) return CANNOT_READ;
  if (r.enforcer === null) return NO_ENFORCER;
  if (ciliumAgent(r) !== 'runs') return r.enforcer;
  switch (ciliumEnforced(r)) {
    case 'never':
      return 'Cilium, enforcing nothing';
    case 'audit':
      return 'Cilium, audit mode';
    case 'unknown':
      return 'Cilium, cannot read its settings';
    default:
      if (r.ciliumSettings.state !== 'found' || r.ciliumSettings.mode !== 'always') return 'Cilium';
      // A pod on its node's network has the node's identity, which mode always leaves open while the host firewall is off;
      // the line above the map reads the same condition.
      return nodeNetworkOpen(r) ? "Cilium, every pod restricted but those on the node's network" : 'Cilium, every pod restricted';
  }
}

/** Cilium's policies, which a cluster that does not serve their kinds has none of. */
const ciliumPolicies = (r: ClusterResources) => (r.ciliumPolicies === 'not-installed' ? [] : r.ciliumPolicies);

/**
 * `<cluster> runs Cilium with policy enforcement mode never, so its 8 policies do nothing.`, where Cilium enforces none of
 * the policies it enforces otherwise: its own and the NetworkPolicies, not Istio's; undefined where it enforces them, or
 * where there are none.
 */
function ciliumNotEnforcedText(cluster: string, r: ClusterResources): string | undefined {
  const enforced = ciliumEnforced(r);
  if (enforced !== 'never' && enforced !== 'audit') return undefined;
  const n = r.networkPolicies.length + ciliumPolicies(r).length;
  if (n === 0) return undefined;
  const policies = count(n, 'policy', 'policies');
  return enforced === 'never'
    ? `${cluster} runs Cilium with policy enforcement mode never, so its ${policies} ${n === 1 ? 'does' : 'do'} nothing.`
    : `${cluster} runs Cilium in audit mode, so its ${policies} ${n === 1 ? 'refuses' : 'refuse'} nothing.`;
}

/**
 * `<cluster> runs Cilium with enable-k8s-networkpolicy false, so its 5 NetworkPolicies do nothing.`: Cilium's own policies
 * still hold there, so only the NetworkPolicies are named. Undefined where Cilium enforces them, where there are none, or
 * where Cilium enforces no policy at all, which the sentence above already says.
 */
function networkPoliciesIgnoredText(cluster: string, r: ClusterResources): string | undefined {
  const n = r.networkPolicies.length;
  if (networkPoliciesEnforced(r) || n === 0 || ciliumNotEnforcedText(cluster, r) !== undefined) return undefined;
  return `${cluster} runs Cilium with enable-k8s-networkpolicy false, so its ${count(n, 'NetworkPolicy', 'NetworkPolicies')} ${n === 1 ? 'does' : 'do'} nothing.`;
}

/**
 * `<cluster> has 3 Cilium policies, but netatlas found no Cilium agent it knows, …`: the agent may run under a name
 * netatlas does not know, so it cannot tell whether they are enforced. Undefined where the agent runs, where netatlas could
 * not look for it (its Cannot read item says so), or where Cilium's kinds hold no policy.
 */
function ciliumEnforcementUnknownText(cluster: string, r: ClusterResources): string | undefined {
  const n = ciliumPolicies(r).length;
  if (!ciliumAgentUnknown(r) || n === 0) return undefined;
  return `${cluster} has ${count(n, 'Cilium policy', 'Cilium policies')}, but netatlas found no Cilium agent it knows, so it cannot tell whether ${n === 1 ? 'it is' : 'they are'} enforced.`;
}

/** What the Overview asks someone to look at in how Cilium enforces a cluster's policies, each sentence under its title. */
function ciliumAttentionOf(cluster: string, r: ClusterResources): Attention[] {
  const items: [string, string | undefined][] = [
    ['Policies not enforced', ciliumNotEnforcedText(cluster, r)],
    ['Policies not enforced', networkPoliciesIgnoredText(cluster, r)],
    ['Enforcement unknown', ciliumEnforcementUnknownText(cluster, r)],
  ];
  return items.flatMap(([title, text]) => (text === undefined ? [] : [{ title, text }]));
}

/** `v1.37.0` and `v1.37.2-eks-a737599` both give `1.37`; anything else is shown as it came. */
const majorMinor = (version: string) => /^v?(\d+)\.(\d+)/.exec(version)?.slice(1, 3).join('.') ?? version;

/** The policies read and the policy kinds refused; a refused kind is never counted as none. */
function policyCount(r: ClusterResources): PolicyCount {
  const installed = installedPolicyKinds(r);
  const cannotRead = installed.filter((k) => forbidden(r, k));
  const read = r.networkPolicies.length + ciliumPolicies(r).length + (r.authorizationPolicies === 'not-installed' ? 0 : r.authorizationPolicies.length);
  return { read: cannotRead.length === installed.length ? null : read, cannotRead };
}

/** The Policies cell (`7`, `2 · cannot read AuthorizationPolicies`) or the same count in a sentence (`2 policies, cannot read …`). */
export function policyCountText(c: PolicyCount, style: 'cell' | 'sentence'): string {
  const refused = c.cannotRead.length ? `cannot read ${joinNames(c.cannotRead.map(kindName))}` : '';
  if (c.read === null) return refused;
  const read = style === 'cell' ? String(c.read) : count(c.read, 'policy', 'policies');
  return refused ? `${read}${style === 'cell' ? ' ·' : ','} ${refused}` : read;
}

/**
 * The policy kinds the Policies card counts, as the kinds of line name them: `NetworkPolicy and Istio`, with Cilium
 * between them where a reachable cluster serves Cilium's kinds.
 */
export function policyKindsText(rows: readonly OverviewRow[]): string {
  const kinds = listedKinds(rows.some((r) => r.kind === 'reachable' && r.ciliumServed));
  return joinNames(LINE_KINDS.filter((k) => isPolicyKind(k.kind) && kinds.includes(k.kind)).map((k) => k.label));
}

/** The note under a total card, which names the clusters it leaves out. */
export const totalNote = (t: Total, note: string): string => (t.missing.length ? `${note}, not counting what netatlas cannot read in ${joinNames(t.missing)}` : note);

/** The counts read from a cluster's resources; null where netatlas could not read what the count needs. */
function counts(r: ClusterResources) {
  const nodes = clusterGraph(r).namespaces.flatMap((n) => n.workloads);
  const podsRead = !forbidden(r, 'pods');
  const policies = policyCount(r);
  const known = podsRead && !policies.cannotRead.length;
  const exceptWaypoint = known ? nodes.filter((n) => n.exceptWaypoint).length : 0;
  return {
    workloads: podsRead ? nodes.length : null,
    policies,
    networkPolicies: forbidden(r, 'networkpolicies') ? null : r.networkPolicies.length,
    // A kind netatlas may not read is "cannot read", never open.
    open: known ? nodes.filter((n) => n.open).length : null,
    ...(exceptWaypoint ? { openExceptWaypoint: exceptWaypoint } : {}),
  };
}

/** `<namespace> / <name> cannot reach …`: one line for each gap of each workload, in the map's order. */
function meshEgressLines(r: ClusterResources): string[] {
  const nodes = clusterGraph(r).namespaces.flatMap((n) => n.workloads);
  return nodes.flatMap((n) => n.meshEgress.map((g) => meshEgressSentence(n.namespace, n.name, g)));
}

/** One row per cluster, in the registry's order. The data's age counts from when the reader last held the cluster's state. */
export function overviewRows(clusters: readonly ClusterSnapshot[]): OverviewRow[] {
  return clusters.map((c): OverviewRow => {
    const s = c.status, f = freshness(c);
    if (s.state === 'unreachable') {
      // The last data stays on screen, marked with its age.
      const known = c.resources ? counts(c.resources) : null;
      return { kind: 'unreachable', name: c.name, since: s.since, reason: s.reason, dataAt: f.kind === 'none' ? null : f.at, workloads: known?.workloads ?? null, policies: known?.policies ?? null };
    }
    // A cluster that answers but has not been read yet has nothing to show either.
    if (s.state === 'connecting' || !c.resources || f.kind === 'none') return { kind: 'connecting', name: c.name };
    const r = c.resources;
    const ciliumAttention = ciliumAttentionOf(c.name, r);
    return {
      kind: 'reachable',
      name: c.name,
      kubernetes: majorMinor(s.kubernetesVersion),
      ...counts(r),
      enforcer: enforcerText(r),
      ...(ciliumAttention.length ? { ciliumAttention } : {}),
      ...(r.ciliumPolicies === 'not-installed' ? {} : { ciliumServed: true as const }),
      // Without the DaemonSets ambient mode's ztunnel cannot be seen either.
      istio: !forbidden(r, 'daemonsets') && !forbidden(r, 'pods') ? r.istio : CANNOT_READ,
      reading: f.kind === 'reading',
      dataAt: f.at,
      cannotRead: [...r.readErrors.map((e) => cannotReadLine(e.kind)), ...(ciliumSettingsUnread(r) ? [CILIUM_SETTINGS_UNREAD] : [])],
      meshEgress: meshEgressLines(r),
      findings: findingsCells(c),
      openAndVulnerable: openAndVulnerable(c),
      findingsReadAt: findingsReadAt(c),
    };
  });
}

/** The cards above the table: workloads, policies and open workloads count the reachable clusters only. */
export function overviewTotals(rows: readonly OverviewRow[]): OverviewTotals {
  const reachable = rows.flatMap((r) => (r.kind === 'reachable' ? [r] : []));
  const total = (f: (r: (typeof reachable)[number]) => { value: number | null; whole: boolean }): Total => ({
    value: reachable.reduce((n, r) => n + (f(r).value ?? 0), 0),
    missing: reachable.filter((r) => !f(r).whole).map((r) => r.name),
  });
  return {
    clusters: rows.length,
    unreachable: rows.filter((r) => r.kind === 'unreachable').length,
    workloads: total((r) => ({ value: r.workloads, whole: r.workloads !== null })),
    policies: total((r) => ({ value: r.policies.read, whole: !r.policies.cannotRead.length })),
    open: total((r) => ({ value: r.open, whole: r.open !== null })),
  };
}

/**
 * What the overview asks someone to look at, across the reachable clusters: the open workloads with critical
 * or high vulnerabilities first, the kinds netatlas may not read last.
 */
export function needsAttention(rows: readonly OverviewRow[]): Attention[] {
  const reachable = rows.flatMap((r) => (r.kind === 'reachable' ? [r] : []));
  const vulnerable = reachable
    .filter((r) => (r.openAndVulnerable ?? 0) > 0)
    .map((r): Attention => ({
      title: 'Open and vulnerable',
      text: `${r.name}: ${count(r.openAndVulnerable ?? 0, 'open workload', 'open workloads')} with critical or high vulnerabilities`,
      href: `/findings/${encodeURIComponent(r.name)}?open=1&severity=high&side=vulnerabilities`,
      ...(r.findingsReadAt ? { readAt: r.findingsReadAt } : {}),
    }));
  const unenforced = reachable
    .filter((r) => r.enforcer === NO_ENFORCER && (r.networkPolicies ?? 0) > 0)
    .map((r): Attention => {
      const n = r.networkPolicies ?? 0;
      return { title: 'Policies not enforced', text: `${r.name} has ${count(n, 'NetworkPolicy', 'NetworkPolicies')}, but no enforcer was found, so ${n === 1 ? 'it' : 'they'} may do nothing.` };
    });
  const ciliumAttention = reachable.flatMap((r) => r.ciliumAttention ?? []);
  const open = reachable.filter((r) => (r.open ?? 0) > 0);
  const total = open.reduce((n, r) => n + (r.open ?? 0), 0);
  // Such a workload still counts as open: a call that skips its waypoint meets no policy, whatever the waypoint applies.
  // Which calls pass a waypoint depends on the traffic it takes, which the workload's panel names, so the sentence says
  // only what holds for every waypoint.
  const exceptWaypoint = open.reduce((n, r) => n + (r.openExceptWaypoint ?? 0), 0);
  const waypointSentence =
    exceptWaypoint === 1
      ? ' 1 of them is open except through its waypoint: a policy at its waypoint decides the calls that pass the waypoint, and every other call skips it.'
      : ` ${exceptWaypoint} of them are open except through their waypoints: a policy at each one's waypoint decides the calls that pass it, and every other call skips it.`;
  const most = open.reduce<(typeof open)[number] | undefined>((m, r) => (!m || (r.open ?? 0) > (m.open ?? 0) ? r : m), undefined);
  const openItems: Attention[] = most
    ? [
        {
          title: 'Open workloads',
          text:
            `${count(total, 'workload', 'workloads')} in ${count(open.length, 'cluster', 'clusters')} ${total === 1 ? 'is' : 'are'} open: nothing restricts who may call ${total === 1 ? 'it' : 'them'}.` +
            (open.length > 1 ? ` Most are in ${most.name} (${most.open}).` : '') +
            (exceptWaypoint ? waypointSentence : ''),
        },
      ]
    : [];
  const meshEgress = reachable.flatMap((r) => r.meshEgress.map((line): Attention => ({ title: 'Egress the mesh needs', text: `${r.name}: ${line}` })));
  const cannotRead = reachable.flatMap((r) => r.cannotRead.map((line): Attention => ({ title: 'Cannot read', text: `${r.name}: ${line}` })));
  const items = [...vulnerable, ...unenforced, ...ciliumAttention, ...openItems, ...meshEgress, ...cannotRead];
  return items.length ? items : [{ title: '', text: 'Nothing needs attention.' }];
}

/**
 * Whether the overview's search keeps a cluster: the query matches, ignoring case, part of its name,
 * of a workload's name or of a policy's name. An empty query keeps every cluster.
 */
export function matchesSearch(c: ClusterSnapshot, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const r = c.resources;
  const policies = r ? [...r.networkPolicies, ...ciliumPolicies(r), ...(r.authorizationPolicies === 'not-installed' ? [] : r.authorizationPolicies)] : [];
  const names = [c.name, ...(r?.pods.map((p) => p.workload.name) ?? []), ...policies.map((p) => p.metadata.name)];
  return names.some((n) => n.toLowerCase().includes(q));
}

/** The kinds `matchesSearch` reads names from: a cluster where one of them was refused may hold a name it did not see. */
const SEARCHED_KINDS: readonly WatchedKind[] = ['pods', 'networkpolicies', 'ciliumnetworkpolicies', 'ciliumclusterwidenetworkpolicies', 'authorizationpolicies'];

/**
 * Whether the count of clusters a search keeps may be short: a cluster it leaves out was not read yet, or its role
 * refused a kind the search reads names from. A cluster the search keeps is counted whatever it could not read.
 */
export function overviewSearchMayMiss(clusters: readonly ClusterSnapshot[], query: string): boolean {
  if (!query.trim()) return false;
  return clusters.some((c) => {
    const r = c.resources;
    return !matchesSearch(c, query) && (!r || SEARCHED_KINDS.some((kind) => forbidden(r, kind)));
  });
}

/**
 * What the cluster table says when it lists no cluster. A query of only spaces keeps every cluster (matchesSearch), so
 * an empty table with no search made means netatlas reads none, as an install that lists no cluster does on its first
 * screen; only a search made can match no cluster.
 */
export function emptyTableText(query: string): string {
  return query.trim() ? 'No cluster matches the search.' : 'netatlas reads no cluster yet.';
}

/**
 * The actions on the overview's row of a cluster added on the page, or of a values entry waiting to be added there. Set
 * it up again needs a record to set up again, and is offered where its setup note or its renewal note says why: every
 * renewal note ends by asking for it. Add it is offered only while there is no record; Remove needs a record to remove,
 * whether netatlas reads it or only keeps it. A person not in the writers, whom the server refuses all three, is offered
 * none: this is the one place that rule is applied to the row.
 */
export function addedActions(
  hasRecord: boolean,
  notes: { readonly setupNote?: string; readonly renewalNote?: string },
  writes: boolean,
): { setUpAgain: boolean; addOnPage: boolean; remove: boolean } {
  const asked = notes.setupNote !== undefined || notes.renewalNote !== undefined;
  return { setUpAgain: writes && hasRecord && asked, addOnPage: writes && !hasRecord, remove: writes && hasRecord };
}
