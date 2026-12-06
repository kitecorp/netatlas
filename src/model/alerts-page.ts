// The Alerts pages: what Kubescape's node agents detected, read from their logs, on a page of its own, in a column and a
// card of the Workloads list and in a tab of a workload's page. netatlas cannot see whether runtime detection is on, so
// a state other than the table replaces it only while nothing is kept, and a count it did not compute is never 0.
import { setUpAgain, setUpAgainLink } from './add-cluster';
import { AHEAD_MS, type Alert } from './alerts';
import {
  ALERTS_KEPT,
  type AgentRead,
  type AlertsRead,
  type ClusterAlerts,
  DAY_MS,
  type Gap,
  type GapCause,
  type NodeMisses,
  missesWithinDay,
  moreWithinDay,
} from './alerts-status';
import { compareText, workloadIdOf } from './classes';
import { count, workloadText } from './format';
import { clusterGraph, type WorkloadNode } from './graph';
import { type RuleRow, ruleRows, rulesSentence, rulesSentenceOf } from './runtime-rules';
import { LOG_LIMIT_BYTES } from './node-agent-log';
import { firstValue } from './span';
import type { ClusterResources, ClusterSnapshot } from './types';
import { workloadHref } from './workload-href';

export interface AlertsFilter {
  readonly namespaces: readonly string[] | null;
  readonly rule: string | null;
  readonly severity: number | null;
  readonly open: boolean;
  readonly query: string;
}

/** From the URL: `ns` (repeated), `rule`, `severity` (an integer from 1), `open=1`, `q`; an unknown value gives the default. */
export function alertsFilter(params: Readonly<Record<string, string | string[] | undefined>>): AlertsFilter {
  const ns = params.ns === undefined ? [] : ([] as string[]).concat(params.ns);
  const rule = firstValue(params.rule)?.trim() ?? '';
  const severity = firstValue(params.severity) ?? '';
  return {
    namespaces: ns.length ? ns : null,
    rule: rule === '' ? null : rule,
    severity: /^[1-9]\d*$/.test(severity) ? Number(severity) : null,
    open: firstValue(params.open) === '1',
    query: firstValue(params.q)?.trim() ?? '',
  };
}

export interface AlertRow {
  readonly key: string;
  readonly cluster: string;
  readonly at: string;
  /** `<namespace> / <name>` with the workload's Alerts tab, or `pod <name>` with no link. */
  readonly workload: { readonly text: string; readonly href: string | null };
  readonly container: string;
  readonly rule: string;
  readonly severity: string;
  readonly message: string;
  readonly process: string | null;
  readonly node: string;
}

export type AlertsState =
  | { readonly kind: 'table' }
  | { readonly kind: 'not-read' }
  | { readonly kind: 'agents-failed' }
  | { readonly kind: 'not-installed' }
  | { readonly kind: 'no-agent' }
  | { readonly kind: 'refused' }
  | { readonly kind: 'no-binding' };

type StateKind = AlertsState['kind'];

/** The line above the table: before the time, the time, after it. */
export interface ReadLine {
  readonly before: string;
  readonly at: string;
  readonly after: string;
}

/**
 * What a table with no row says: no alert read since a time (`read` on the page, `read-workload` on a workload's tab),
 * no node agent's log read at all (`unread`), or no alert matching the filters (`filtered`).
 */
export type EmptyText =
  | { readonly kind: 'read'; readonly since: string }
  | { readonly kind: 'read-workload'; readonly since: string }
  | { readonly kind: 'unread' }
  | { readonly kind: 'filtered' };

export interface AlertsView {
  readonly state: AlertsState;
  readonly line: ReadLine | null;
  /**
   * Each banner's words, whether it is a warning (it says netatlas could not or may not read something), and what it is
   * about: its kind, its cluster, then its node, field or reason where one cluster has several. A count in the words can
   * change while the id stays, so the page does not speak the note again.
   */
  readonly banners: readonly { readonly text: string; readonly warn: boolean; readonly id: string }[];
  readonly rows: readonly AlertRow[];
  readonly empty: EmptyText | null;
  readonly options: { readonly namespaces: readonly string[]; readonly rules: readonly string[]; readonly severities: readonly number[] };
  readonly fold: { readonly count: number; readonly rows: readonly (RuleRow & { readonly cluster: string })[] } | null;
  /** Whether rows and the fold carry a Cluster column: with All clusters. */
  readonly clusters: boolean;
  /**
   * Whether the page draws the commands that grant the node agent's log again under the notes: on a page of one
   * cluster whose node agents all refused their log while it keeps alerts, so the refused state is a note above the
   * table and not the state box that carries them. Never with All clusters, where each note names its cluster and the
   * commands are one cluster's.
   */
  readonly refused: boolean;
  /**
   * Whether the count of alerts listed may be short: a cluster shown is not read yet, or something there may hide an
   * alert of the 24 hours counted. A cluster without Kubescape, a node agent or a rule binding holds none that could be
   * missing, so its note leaves the count as it is.
   */
  readonly more: boolean;
}

const leadOf = (where: string): string => `What Kubescape's node agent detected in ${where}, newest first, read from its log.`;

export const alertsLead = (cluster: string | null): string => leadOf(cluster ?? 'each cluster');

export const alertsTabLead = (namespace: string, name: string): string => leadOf(workloadText(namespace, name));

export const EMPTY_READ_BEFORE = "No alert in the node agents' logs read since ";
export const EMPTY_WORKLOAD_BEFORE = "No alert of this workload in the node agents' logs read since ";
export const EMPTY_UNREAD = "netatlas has read no node agent's log.";
export const EMPTY_READ_AFTER = '. Kubescape raises alerts only while runtime detection is on, which netatlas cannot see, and only after it ends learning a container.';
export const NO_MATCH = 'No alert matches these filters.';

export const STATE_WORDS: Readonly<Record<Exclude<StateKind, 'table' | 'agents-failed' | 'not-read'>, string>> = {
  'not-installed': 'Kubescape is not installed in this cluster',
  'no-agent': "Kubescape's node agent does not run in this cluster, so nothing detects threats here.",
  refused: "netatlas may not read the node agent's log here.",
  'no-binding':
    'Kubescape has no rule binding in this cluster, so its node agent raises no alert. Runtime detection needs its chart values capabilities.runtimeDetection: enable and alertCRD.installDefault: true.',
};

export const notReadText = (cluster: string): string => `netatlas has not read the node agents' logs in ${cluster} yet.`;

/**
 * What the refused state offers for a cluster added on the page: no command of the chart grants the log there, setting
 * the cluster up again does. Null for any other cluster, whose hints are the chart's commands. The link is for a person
 * who may write, as on the overview.
 */
export function refusedOffer(
  cluster: string,
  added: boolean,
  writes: boolean,
): { readonly sentence: string; readonly link: { readonly text: string; readonly href: string; readonly label: string } | null } | null {
  if (!added) return null;
  return { sentence: setUpAgain(cluster), link: writes ? setUpAgainLink(cluster) : null };
}

/** A role that refuses the log is counted among the agents not read under this reason. */
const REFUSED_REASON = "netatlas's role may not read its log";

/** The state of one cluster from what it keeps, before alerts kept turn any state into the table. */
function ownState(a: ClusterAlerts | undefined): StateKind {
  if (!a || (a.read === null && a.failed === null)) return 'not-read';
  if (a.read === null) return 'agents-failed';
  const { agents, rules } = a.read;
  // Kubescape's rules are a kind its chart installs, so a cluster that does not serve them has no Kubescape.
  if (agents.length === 0) return rules.kind === 'read' && !rules.served ? 'not-installed' : 'no-agent';
  if (agents.every((x) => x.read.state === 'refused')) return 'refused';
  if (rules.kind === 'read' && rules.bindings.length === 0) return 'no-binding';
  return 'table';
}

/**
 * A banner's words, whether they name their cluster already, and whether it is a warning. With every cluster shown, a
 * banner that does not name its cluster is prefixed with the cluster's name; one that does would name it twice. A
 * warning says netatlas could not or may not read something; a cluster's own state and what netatlas chose to keep do not.
 */
interface Banner {
  readonly text: string;
  readonly namesCluster: boolean;
  readonly warn: boolean;
  readonly id: string;
}

/** A banner that says netatlas could not or may not read something, without naming its cluster. */
const warning = (id: string, text: string): Banner => ({ text, namesCluster: false, warn: true, id });

/** A banner of what netatlas chose to leave or reads later, without naming its cluster: no warning. */
const note = (id: string, text: string): Banner => ({ text, namesCluster: false, warn: false, id });

/** A state's words as a sentence of their own, ending with a period; a role that refuses the log is a warning. */
function stateSentence(kind: StateKind, cluster: string): Banner | null {
  if (kind === 'not-read') return { text: notReadText(cluster), namesCluster: true, warn: false, id: `${kind}:${cluster}` };
  if (kind === 'table' || kind === 'agents-failed') return null;
  const words = STATE_WORDS[kind];
  return { text: words.endsWith('.') ? words : `${words}.`, namesCluster: false, warn: kind === 'refused', id: `${kind}:${cluster}` };
}

/** What a cluster whose alerts were cut at the limit says: netatlas chose to keep these, so it is no failure to read. */
const cutBanner = (cluster: string): Banner => ({
  text: `netatlas keeps the newest ${ALERTS_KEPT.toLocaleString('en-US')} alerts of ${cluster}, so older ones are not listed.`,
  namesCluster: true,
  warn: false,
  id: `cut:${cluster}`,
});

const reasonOf = (x: AgentRead): string | null => (x.read.state === 'read' ? null : x.read.state === 'refused' ? REFUSED_REASON : x.read.reason);

/** The banners of what one cluster could not read, in their order: the listing, each reason, each field, each line too long. */
function readBanners(cluster: string, a: ClusterAlerts | undefined, own: StateKind): Banner[] {
  const banners: Banner[] = [];
  if (a?.failed) banners.push({ text: `netatlas could not list the node agents in ${cluster}: ${a.failed.reason}.`, namesCluster: true, warn: true, id: `agents-failed:${cluster}` });
  const agents = a?.read?.agents ?? [];
  // A state that replaces the table says why already: every log refused, say, needs no line per agent besides.
  if (own === 'table' || agents.some((x) => x.read.state === 'read')) {
    const reasons = new Map<string, number>();
    for (const x of agents) {
      const reason = reasonOf(x);
      if (reason !== null) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    }
    for (const [reason, n] of reasons) banners.push(warning(`log-not-read:${cluster}:${reason}`, `netatlas could not read the log of ${n} of ${agents.length} node agents: ${reason}.`));
  }
  // What a node's log could not give is the node's: the nodes whose pod is gone follow the node agents, kind by kind.
  const nodes: readonly (NodeMisses & { readonly node: string })[] = [...agents, ...(a?.read?.gone ?? [])];
  for (const x of nodes) for (const u of x.unread) banners.push(warning(`unread-lines:${cluster}:${x.node}:${u.field}`, `netatlas could not read ${count(u.count, 'alert line', 'alert lines')} of ${x.node}: ${u.field}.`));
  for (const x of nodes) {
    if (x.skipped === 0) continue;
    const times = x.skipped === 1 ? 'once' : `${x.skipped} times`;
    banners.push(warning(`skipped:${cluster}:${x.node}`, `netatlas may have skipped part of the log of ${x.node} ${times}: one second of it filled the ${READ_AT_ONCE} netatlas reads at once.`));
  }
  for (const cause of MISSED_CAUSES) {
    for (const x of nodes) {
      const gap = x.gaps.find((g): g is MissedGap => g.cause === cause);
      if (gap) banners.push(warning(`missed-${cause}:${cluster}:${x.node}`, missedText(x.node, gap)));
    }
  }
  // netatlas read these lines and left them out by its own rule, and the lines not read yet are read at the next polls:
  // neither is a failure to read.
  for (const x of nodes) if (x.ahead) banners.push(note(`ahead:${cluster}:${x.node}`, `netatlas left out ${count(x.ahead.count, 'alert line', 'alert lines')} of ${x.node} dated more than ${AHEAD_MS / 60_000} minutes ahead of its own clock.`));
  for (const x of agents) if (x.waiting) banners.push(note(`waiting:${cluster}:${x.node}`, `netatlas may not have read all of the log of ${x.node}: the last read of that log reached the ${READ_AT_ONCE} netatlas reads at once.`));
  return banners;
}

/** The most one read of a node agent's log takes, as the notes say it. */
const READ_AT_ONCE = `${LOG_LIMIT_BYTES / (1024 * 1024)} MiB`;

/** The causes of a part netatlas may have missed that have a note of their own; a skip's note is its count's. */
type NotedCause = Exclude<GapCause, 'skip'>;

/** The noted causes, in the order the notes come. */
const MISSED_CAUSES: readonly NotedCause[] = ['restarts', 'restart-during-read', 'pod-get-failed', 'previous-failed', 'previous-cut', 'clock-back'];

/** A part netatlas may have missed whose note is its own. */
type MissedGap = Gap & { readonly cause: NotedCause };

/** The note of a part of `node`'s log netatlas may have missed. */
function missedText(node: string, gap: MissedGap): string {
  const restarted = `netatlas may have missed lines of ${node} written before its container restarted`;
  switch (gap.cause) {
    case 'restarts':
      return `${restarted}: netatlas reads the log of only the container that ended last.`;
    case 'restart-during-read':
      return `${restarted}: it restarted again while netatlas read the lines before the restart.`;
    case 'pod-get-failed':
      return `${restarted}: when netatlas asked which container runs now, ${gap.reason}.`;
    case 'previous-failed':
      return `${restarted}: ${gap.reason}.`;
    case 'previous-cut':
      return `${restarted}: the read of the container before the restart reached the ${READ_AT_ONCE} netatlas reads at once.`;
    case 'clock-back':
      return `netatlas may have missed lines of ${node}: after its clock went back, the newest lines netatlas read did not reach back to the line it read last.`;
  }
}

/** The end of the line above the table, after its time, for one cluster's rules. */
function rulesAfter(rules: AlertsRead['rules']): string {
  if (rules.kind === 'read') return `.${rulesSentence(rules.rules, rules.bindings)}`;
  return `.${rulesNotRead(rules) ?? ''}`;
}

/** Why the rules were not listed, with its leading space; null when they were. */
function rulesNotRead(rules: AlertsRead['rules']): string | null {
  if (rules.kind === 'forbidden') return " netatlas's role may not list Kubescape's rules and rule bindings.";
  if (rules.kind === 'failed') return ` netatlas could not list Kubescape's rules and rule bindings: ${rules.reason}.`;
  return null;
}

const agentsRead = (agents: readonly AgentRead[]): number => agents.filter((x) => x.read.state === 'read').length;

/** One kept alert with what the page needs of it: its row, and its workload in the graph when the cluster holds it. */
interface Kept {
  readonly row: AlertRow;
  readonly alert: Alert;
  readonly workload: WorkloadNode | null;
}

/**
 * The workload an alert belongs to: the graph's workload the alert names, else the workload of a pod the cluster holds
 * under the alert's pod name, else none. The pod a workload ran may be gone while the workload stays.
 */
function workloadFinder(s: ClusterSnapshot): (a: Alert) => WorkloadNode | null {
  const r = s.resources;
  if (!r) return () => null;
  const g = clusterGraph(r);
  const byId = new Map(g.namespaces.flatMap((n) => n.workloads).map((w) => [w.id, w]));
  const podWorkload = new Map(r.pods.map((p) => [`${p.namespace}/${p.name}`, workloadIdOf(p)]));
  return (a) => {
    const named = a.workload === null ? undefined : byId.get(`${a.workload.namespace}/${a.workload.kind}/${a.workload.name}`);
    if (named) return named;
    const id = podWorkload.get(`${a.namespace}/${a.pod}`);
    return (id === undefined ? undefined : byId.get(id)) ?? null;
  };
}

function keptOf(s: ClusterSnapshot): Kept[] {
  const find = workloadFinder(s);
  return (s.alerts?.alerts ?? []).map((alert, i) => {
    const workload = find(alert);
    const row: AlertRow = {
      key: `${s.name}:${i}`,
      cluster: s.name,
      at: alert.at,
      workload: workload
        ? { text: workloadText(workload.namespace, workload.name), href: workloadHref(s.name, workload, 'alerts') }
        : { text: `pod ${alert.pod}`, href: null },
      container: alert.container,
      rule: `${alert.ruleId} ${alert.ruleName}`,
      severity: `severity ${alert.severity}`,
      message: alert.message,
      process: alert.process,
      node: alert.node,
    };
    return { row, alert, workload };
  });
}

function matches(k: Kept, f: AlertsFilter): boolean {
  if (f.namespaces !== null && !f.namespaces.includes(k.alert.namespace)) return false;
  if (f.rule !== null && k.alert.ruleId !== f.rule) return false;
  if (f.severity !== null && k.alert.severity < f.severity) return false;
  // A pod the cluster does not hold has no workload that could be open.
  if (f.open && !k.workload?.open) return false;
  if (f.query === '') return true;
  const q = f.query.toLowerCase();
  return [k.row.workload.text, k.row.rule, k.row.process ?? ''].some((t) => t.toLowerCase().includes(q));
}

// ISO times of one form sort as text: newest first, then by cluster and node. The sort is stable, so the order kept decides the rest.
const byRow = (a: Kept, b: Kept): number => compareText(b.row.at, a.row.at) || compareText(a.row.cluster, b.row.cluster) || compareText(a.row.node, b.row.node);

const sortedUnique = <T extends string | number>(values: readonly T[]): T[] => [...new Set(values)].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));

const oldest = (times: readonly string[]): string | null => times.reduce<string | null>((o, t) => (o === null || t < o ? t : o), null);

/** The line above the table: one cluster's read, or with All clusters the sums of those with a read. */
function lineOf(reads: readonly { readonly cluster: string; readonly read: AlertsRead }[], all: boolean): ReadLine | null {
  const at = oldest(reads.map((x) => x.read.at));
  if (at === null) return null;
  const agents = reads.flatMap((x) => x.read.agents);
  const before = `Read from ${agentsRead(agents)} of ${agents.length} node agents, last at `;
  const [only] = reads;
  if (!all && only) return { before, at, after: rulesAfter(only.read.rules) };
  // With every cluster the sentence sums the rules of the clusters whose rules were read; the others get a banner.
  const listed = reads.flatMap((x) => (x.read.rules.kind === 'read' ? [x.read.rules] : []));
  if (listed.length === 0) return { before, at, after: '.' };
  const rules = listed.flatMap((r) => r.rules);
  return { before, at, after: `.${rulesSentenceOf(rules.filter((r) => r.enabled).length, rules.length, listed.reduce((n, r) => n + r.bindings.length, 0))}` };
}

/** The page's view, kept to the alerts of one workload when `only` names it. */
function viewOf(clusters: readonly ClusterSnapshot[], filter: AlertsFilter, all: boolean, only: string | null): AlertsView {
  const banners: AlertsView['banners'][number][] = [];
  const kept: Kept[] = [];
  let state: StateKind = 'table';
  let refused = false;
  for (const s of clusters) {
    const own = ownState(s.alerts);
    const mine = keptOf(s).filter((k) => only === null || k.workload?.id === only);
    kept.push(...mine);
    const shown = (b: Banner) => ({ text: all && !b.namesCluster ? `${s.name}: ${b.text}` : b.text, warn: b.warn, id: b.id });
    // With every cluster, or with alerts kept, a state other than the table is a banner above what was read.
    const sentence = stateSentence(own, s.name);
    if (all || mine.length > 0) {
      if (sentence !== null) banners.push(shown(sentence));
      if (!all && own === 'refused') refused = true;
    } else {
      state = own;
    }
    const rules = s.alerts?.read?.rules;
    const notListed = all && rules ? rulesNotRead(rules) : null;
    if (notListed !== null) banners.push(shown(warning(`rules-not-listed:${s.name}`, notListed.trimStart())));
    banners.push(...readBanners(s.name, s.alerts, own).map(shown));
    if (s.alerts?.cut) banners.push(shown(cutBanner(s.name)));
  }

  const rows = kept.filter((k) => matches(k, filter)).toSorted(byRow);
  const reads = clusters.flatMap((s) => (s.alerts?.read ? [{ cluster: s.name, read: s.alerts.read }] : []));
  const since = oldest(clusters.flatMap(coveredFrom));
  const empty: EmptyText | null =
    state !== 'table' || rows.length > 0
      ? null
      : kept.length > 0
        ? { kind: 'filtered' }
        : since === null
          ? { kind: 'unread' }
          : { kind: only === null ? 'read' : 'read-workload', since };
  const ruleSeverities = reads.flatMap((x) => (x.read.rules.kind === 'read' ? x.read.rules.rules.flatMap((r) => (r.severity === null ? [] : [r.severity])) : []));
  const foldRows = only !== null ? [] : reads.flatMap((x) => (x.read.rules.kind === 'read' ? ruleRows(x.read.rules.rules, x.read.rules.bindings).map((row) => ({ cluster: x.cluster, ...row })) : []));

  return {
    state: { kind: state },
    line: lineOf(reads, all),
    banners,
    rows: rows.map((k) => k.row),
    empty,
    options: {
      namespaces: sortedUnique(kept.map((k) => k.alert.namespace)),
      rules: sortedUnique(kept.map((k) => k.alert.ruleId)),
      severities: sortedUnique([...kept.map((k) => k.alert.severity), ...ruleSeverities]),
    },
    fold: foldRows.length === 0 ? null : { count: foldRows.filter((r) => r.on === 'on').length, rows: foldRows },
    clusters: all,
    refused,
    // alertsDay says, once per poll, whether a cluster's counts of the 24 hours may be short; it has no answer for a
    // cluster whose node agents were never listed, whose count is short too.
    more: clusters.some((s) => alertsDay(s)?.more ?? true),
  };
}

/**
 * From when a cluster's kept alerts cover its node agents' logs, for the sentence of an empty table: its first listing,
 * or with its alerts cut at the limit the oldest alert kept, since older ones were dropped. None where no node agent's
 * log was read, since then nothing was.
 */
function coveredFrom(s: ClusterSnapshot): string[] {
  const a = s.alerts;
  if (!a?.since || !a.read?.agents.some((x) => x.read.state === 'read')) return [];
  const oldestKept = a.cut ? oldest(a.alerts.map((x) => x.at)) : null;
  return [oldestKept ?? a.since];
}

export function alertsView(clusters: readonly ClusterSnapshot[], filter: AlertsFilter, all: boolean): AlertsView {
  return viewOf(clusters, filter, all, null);
}

/** A workload's Alerts tab: the page's view of its alerts alone, with no Cluster column, no filters and no fold. */
export function alertsTab(s: ClusterSnapshot, workloadId: string): AlertsView {
  return viewOf([s], alertsFilter({}), false, workloadId);
}

/** The Workloads cell's words for a state whose count netatlas did not compute. */
const CELL_WORDS: Readonly<Record<Exclude<StateKind, 'table' | 'no-binding'>, string>> = {
  'not-read': 'reading the node agents',
  'agents-failed': 'cannot list the node agents',
  'not-installed': 'Kubescape is not installed',
  'no-agent': 'no node agent runs',
  refused: "may not read the node agent's log",
};

/** A cluster's counts of the 24 hours before its last read, by workload id, and whether they may be short. */
export interface AlertsDay {
  readonly counts: ReadonlyMap<string, number>;
  readonly more: boolean;
}

// The Workloads list asks for the cell of every workload of a cluster, so the counts of one poll are worked out once.
const days = new WeakMap<ClusterAlerts, { readonly resources: ClusterResources | undefined; readonly day: AlertsDay }>();

/**
 * Whether alerts dropped at the limit may fall within the 24 hours from `start`. They are never newer than the oldest
 * alert kept, and one can share its time, so 24 hours that start at that time or before it may miss some.
 */
function cutWithinDay(a: ClusterAlerts, start: number): boolean {
  const oldestKept = oldest(a.alerts.map((x) => x.at));
  return a.cut && oldestKept !== null && Date.parse(oldestKept) >= start;
}

/**
 * The cluster's counts of the 24 hours before its last read and whether they may be short, worked out once per poll:
 * a poll that could not list the node agents, a node agent or a node whose pod is gone that may hide alerts of those
 * hours, or alerts dropped at the limit within them may each hide more. Null for a cluster whose node agents were never
 * listed.
 */
export function alertsDay(s: ClusterSnapshot): AlertsDay | null {
  const a = s.alerts;
  const read = a?.read;
  if (!a || !read) return null;
  const seen = days.get(a);
  if (seen && seen.resources === s.resources) return seen.day;
  const find = workloadFinder(s);
  const start = Date.parse(read.at) - DAY_MS;
  const counts = new Map<string, number>();
  for (const alert of a.alerts) {
    const id = Date.parse(alert.at) >= start ? find(alert)?.id : undefined;
    if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const goneMore = (read.gone ?? []).some((g) => missesWithinDay(g, read.at));
  const more = a.failed !== null || read.agents.some((x) => moreWithinDay(x, read.at)) || goneMore || cutWithinDay(a, start);
  const day = { counts, more };
  days.set(a, { resources: s.resources, day });
  return day;
}

const NO_BINDING_CELL = 'no rule binding';

/**
 * The words every Workloads cell of a cluster shows when netatlas counted no alert there, by its state; null where it
 * counts. With no rule binding, a cluster that keeps an alert counts.
 */
export function alertsNotCounted(s: ClusterSnapshot): string | null {
  const own = ownState(s.alerts);
  if (own === 'table') return null;
  if (own === 'no-binding') return s.alerts?.alerts.length ? null : NO_BINDING_CELL;
  return CELL_WORDS[own];
}

/** The Workloads cell of one workload: its alerts of the 24 hours before the last read, or the state's words. */
export function alertsCell(s: ClusterSnapshot, workloadId: string): string {
  const own = ownState(s.alerts);
  if (own !== 'table' && own !== 'no-binding') return CELL_WORDS[own];
  const day = alertsDay(s);
  if (day === null) return CELL_WORDS['not-read'];
  const n = day.counts.get(workloadId) ?? 0;
  if (own === 'no-binding' && n === 0) return NO_BINDING_CELL;
  return day.more ? `${n} or more` : String(n);
}
