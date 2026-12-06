// The Workloads pages: every workload of a cluster in one table, with what restricts it, its ways in from outside, what
// Kubescape found and the calls it saw, and a page per workload with its tabs. A cell whose source netatlas has not read says that source's
// state, never 0, and the table shows only the columns whose data netatlas reads.
import { alertsCell, alertsNotCounted } from './alerts-page';
import { holdsRecords } from './connections-note';
import { firstReachText, linesTo, waysInCount, waysInText } from './exposure';
import type { WayInLine, WaysIn } from './exposure-types';
import { clusterFindings, countsCell, findingsGroups, findingsMore, findingsReadAt, lastFindings, noWorkloadText, NO_COUNTS_TEXT, STATE_TEXTS, vulnerableIds, type ClusterFindings, type FindingsFilter, type FindingsRow, type Side } from './findings';
import { imageListHref, sideFigure } from './findings-details';
import { lastData } from './findings-status';
import { VULNERABLE_MARK, policiesText, spokenMark, workloadMarks } from './flow';
import { count, notReadYet } from './format';
import type { ClusterGraph, WorkloadNode } from './graph';
import { clusterGraph } from './graph';
import { findingsData } from './kubescape';
import { loadedFigure, loadedSides, SO_FAR_REASON, type LoadedSide } from './loaded';
import { learningContainers, observedModel, type ObservedWorkload } from './observed';
import type { ConnectionsData } from './profiles';
import { runsAs } from './runs-as';
import { firstValue } from './span';
import type { ClusterResources, ClusterSnapshot } from './types';
import { workloadHref, type WorkloadAddress, type WorkloadTab } from './workload-href';

export { workloadHref, type WorkloadAddress, type WorkloadTab } from './workload-href';

export const WORKLOAD_TABS: readonly { readonly tab: WorkloadTab; readonly label: string }[] = [
  { tab: 'summary', label: 'Summary' },
  { tab: 'findings', label: 'Findings' },
  { tab: 'behaviour', label: 'Behaviour' },
  { tab: 'alerts', label: 'Alerts' },
  { tab: 'ways-in', label: 'Ways in' },
  { tab: 'access', label: 'Access' },
];

/** The accessible name of a workload's tab bar. */
export const workloadTabsLabel = (name: string): string => `What ${name} shows`;

/** A workload's Findings tab, with Only in loaded packages kept on when `loadedOnly`, as its own switch writes it. */
export const findingsTabHref = (cluster: string, w: WorkloadAddress, loadedOnly: boolean): string =>
  imageListHref(workloadHref(cluster, w, 'findings'), { fixed: false, loaded: loadedOnly });

/**
 * Where the old address of a workload's findings now points: its Findings tab, with the request's own search as given
 * (empty, or starting `?`), so a kept link opens with the filters it held.
 */
export const oldFindingsLocation = (cluster: string, namespace: string, kind: string, name: string, search: string): string =>
  `${workloadHref(cluster, { namespace, kind, name }, 'findings')}${search}`;

/** The workload an address names, by its kind as Kubernetes writes it; null when the cluster holds none. */
export const findWorkload = (g: ClusterGraph, namespace: string, kind: string, name: string): WorkloadNode | null =>
  g.namespaces.flatMap((n) => n.workloads).find((w) => w.namespace === namespace && w.kind === kind && w.name === name) ?? null;

export interface WorkloadsFilter {
  readonly namespaces: readonly string[] | null;
  readonly open: boolean;
  /** Critical or high only: a row with a critical or high count on either side. */
  readonly severe: boolean;
  /** Exposed only: a row whose Ways in cell is not a certain 0. */
  readonly exposed: boolean;
  /** With alerts: a row whose Alerts cell counts 1 or more, sure or not. */
  readonly alerts: boolean;
  readonly query: string;
}

/** The Workloads page's filters from its URL: `ns` (repeated), `open=1`, `severe=1`, `exposed=1`, `alerts=1`, `q`. */
export function workloadsFilter(params: Readonly<Record<string, string | string[] | undefined>>): WorkloadsFilter {
  const ns = params.ns === undefined ? [] : ([] as string[]).concat(params.ns);
  return {
    namespaces: ns.length ? ns : null,
    open: firstValue(params.open) === '1',
    severe: firstValue(params.severe) === '1',
    exposed: firstValue(params.exposed) === '1',
    alerts: firstValue(params.alerts) === '1',
    query: firstValue(params.q)?.trim() ?? '',
  };
}

export interface WorkloadRow {
  readonly id: string;
  readonly namespace: string;
  readonly kind: string;
  readonly name: string;
  readonly pods: number;
  /** The Runs as cell: the accounts its pods run as, read from the pods, so it holds while the Roles and bindings are refused. */
  readonly runsAs: string;
  readonly open: boolean;
  /** The lines of the Policies cell. */
  readonly policies: readonly string[];
  readonly vulnerabilities: string;
  readonly controls: string;
  /** Whether each side's critical or high count is above 0, as the Findings table marks its cells; false for a side without counts. */
  readonly severe: { readonly vulnerabilities: boolean; readonly controls: boolean };
  readonly calls: string;
  /** The Ways in cell: how many ways in from outside lead to it, `2 or more` or `cannot tell` where more may. */
  readonly waysIn: string;
  /** The lines under that count (`waysInLinesOf`): none, one or two. */
  readonly waysInLines: readonly string[];
  /** The line of `policies` that says the workload is open, `open` or the mark `open and vulnerable`; null when it is not open. */
  readonly openLine: string | null;
  /** The Alerts cell: its alerts of the last 24 hours, with `or more` where more may be, or the state's words. */
  readonly alerts: string;
}

export interface WorkloadGroup {
  readonly namespace: string;
  /** `2 workloads`. */
  readonly count: string;
  readonly rows: readonly WorkloadRow[];
}

export interface WorkloadsView {
  readonly groups: readonly WorkloadGroup[];
  /** What the table says when it lists no row. */
  readonly empty: string;
  /** The namespaces the Namespaces filter offers: those that run a workload. */
  readonly namespaces: readonly string[];
  /**
   * Whether the count of rows the filters leave may be short: Critical or high only while some of Kubescape's results
   * were not read or the rows are not of a current read, or With alerts while a workload it left out has a count that may
   * hide an alert (`0 or more`, or a state's words).
   */
  readonly more: boolean;
}

/** The Calls cell's words while no record is shown, by the connections' state. */
export const CALLS_STATE_TEXT: Readonly<Record<'connecting' | 'not-installed' | 'forbidden' | 'not-served' | 'unavailable', string>> = {
  connecting: 'reading Kubescape',
  'not-installed': 'Kubescape is not installed',
  forbidden: "may not read Kubescape's records",
  'not-served': 'not served by this Kubescape',
  unavailable: 'Kubescape is not answering',
};

/**
 * The connections a page shows: the records read, or while Kubescape does not answer the last ones read when they hold
 * a record, as the connections note decides; else the words of the connections' state. A read that holds no record is
 * still a read, so every row then says it has no record.
 */
function connectionsOf(s: ClusterSnapshot): ConnectionsData | string {
  const c = s.connections ?? ({ state: 'connecting' } as const);
  if (c.state === 'read') return c.data;
  return shownLastRecords(s)?.data ?? CALLS_STATE_TEXT[c.state];
}

/** The last records read, while Kubescape does not answer and they hold a record, which a page then shows. */
function shownLastRecords(s: ClusterSnapshot): { readonly at: Date; readonly data: ConnectionsData } | null {
  const c = s.connections;
  const last = c && c.state !== 'read' ? lastData(c) : null;
  return last && holdsRecords(last.data) ? last : null;
}

/**
 * When what a page shows of each source was read, as ISO times, while Kubescape does not answer and that last read is
 * what the page shows; null for a source read now, or whose last read is not shown. A value read some time ago is never
 * said as now, so the Workloads list and the Summary tab give these above their table and cards.
 */
export function kubescapeReadAt(s: ClusterSnapshot): { readonly findings: string | null; readonly connections: string | null } {
  return { findings: findingsReadAt(s), connections: shownLastRecords(s)?.at.toISOString() ?? null };
}

/**
 * The Calls cell: the state of the workload's record, with the number of its calls either way once it has one. A record
 * Kubescape wrote that netatlas could not read is not one Kubescape did not write, so it says netatlas cannot read it.
 */
function callsCell(w: ObservedWorkload | undefined): string {
  const n = String(w?.calls.length ?? 0);
  const state = w?.state ?? { kind: 'no-record' };
  switch (state.kind) {
    case 'no-record':
      return 'no record';
    case 'not-recorded':
      return state.containers.some((c) => c.unreadable !== undefined) ? NO_COUNTS_TEXT['cannot-read'] : 'not recorded';
    case 'still-learning':
      return `${n}, still learning`;
    case 'started-late':
      return `${n}, started late`;
    case 'complete':
      return n;
  }
}

/**
 * The Policies cell, as the map's box says it, each mark in the words a screen reader hears. An open workload says
 * open once: the mark open and vulnerable says it already, so such a workload shows its marks as they are, and any
 * other open workload shows open before its marks. A workload with no mark names its policies.
 */
function policiesCell(w: WorkloadNode, marks: readonly string[]): { readonly lines: readonly string[]; readonly openLine: string | null } {
  const spoken = marks.map(spokenMark);
  if (!w.open) return { lines: spoken.length ? spoken : [policiesText(w)], openLine: null };
  return marks.includes(VULNERABLE_MARK) ? { lines: spoken, openLine: VULNERABLE_MARK } : { lines: ['open', ...spoken], openLine: 'open' };
}

/** What a snapshot gives every row: the findings shown, the connections shown, and the graph they join. */
interface Sources {
  readonly r: ClusterResources;
  readonly g: ClusterGraph;
  /** The last findings read, or, never read, the cluster's workloads with no result. */
  readonly f: ClusterFindings;
  /** The words of a side while no findings were ever read; null once some were. */
  readonly findingsState: string | null;
  readonly connections: ConnectionsData | string;
  readonly observed: ReadonlyMap<string, ObservedWorkload> | null;
  readonly vulnerable: ReadonlySet<string>;
  /** A workload's Alerts cell by its id. */
  readonly alerts: (id: string) => string;
}

/** The findings of a cluster never read: its workloads, each with no result, which the cells then name by the source's state. */
const NO_FINDINGS = findingsData([], []);

function sourcesOf(s: ClusterSnapshot & { readonly resources: NonNullable<ClusterSnapshot['resources']> }): Sources {
  const r = s.resources;
  const g = clusterGraph(r);
  const last = lastFindings(s);
  // While Kubescape does not answer, the last findings read stay, as the map's panel shows them.
  const findingsState = last ? null : STATE_TEXTS[s.findings && s.findings.state !== 'read' ? s.findings.state : 'connecting'];
  const connections = connectionsOf(s);
  const observed = typeof connections === 'string' ? null : observedModel(r, g, connections, new Set()).workloads;
  const f = last ?? clusterFindings(r, NO_FINDINGS);
  return { r, g, f, findingsState, connections, observed, vulnerable: vulnerableIds(f), alerts: (id) => alertsCell(s, id) };
}

const sideCell = (src: Sources, side: Side): string => src.findingsState ?? (side.kind === 'counts' ? countsCell(side.counts) : NO_COUNTS_TEXT[side.kind]);

function rowOf(src: Sources, w: WorkloadNode, row: FindingsRow, ways: WaysIn): WorkloadRow {
  const policies = policiesCell(w, workloadMarks(w, src.vulnerable.has(w.id), src.g.unreadable));
  return {
    id: w.id,
    namespace: w.namespace,
    kind: w.kind,
    name: w.name,
    pods: w.pods,
    runsAs: runsAs(src.r, w.id).join(', '),
    open: w.open,
    policies: policies.lines,
    vulnerabilities: sideCell(src, row.vulnerabilities),
    controls: sideCell(src, row.controls),
    // Findings never read join no result, so no side has counts to mark.
    severe: { vulnerabilities: sideFigure(row.vulnerabilities).severe, controls: sideFigure(row.controls).severe },
    openLine: policies.openLine,
    calls: typeof src.connections === 'string' ? src.connections : callsCell(src.observed?.get(w.id)),
    waysIn: waysInText(waysInCount(ways, w.id)),
    waysInLines: waysInLinesOf(linesTo(ways, w.id)),
    alerts: src.alerts(w.id),
  };
}

/**
 * The lines under a workload's Ways in count, from its lines in their order: where a way in first reaches it and how
 * many more surely do, then how many lines netatlas cannot tell about. An unsure line is counted, never named, since
 * its reason is in its way's notes on the Ways in tab; a count with no line to it has nothing under it.
 */
export function waysInLinesOf(lines: readonly WayInLine[]): readonly string[] {
  const first = firstReachText(lines);
  const unsure = lines.filter((l) => !l.sure).length;
  return [...(first === null ? [] : [first]), ...(unsure ? [`${unsure} cannot tell`] : [])];
}

const nodesOf = (src: Sources): ReadonlyMap<string, WorkloadNode> => new Map(src.g.namespaces.flatMap((n) => n.workloads).map((w) => [w.id, w]));

/** Each workload's row of the Workloads list by its id, unfiltered, so another page can show what the list shows of it. */
export function workloadRowsById(s: ClusterSnapshot, ways: WaysIn): ReadonlyMap<string, WorkloadRow> {
  const r = s.resources;
  if (!r) return new Map();
  const src = sourcesOf({ ...s, resources: r });
  const nodes = nodesOf(src);
  return new Map(
    src.f.rows.flatMap((row) => {
      const w = nodes.get(row.id);
      return w ? [[row.id, rowOf(src, w, row, ways)] as const] : [];
    }),
  );
}

const WITH_ALERTS = /^[1-9]\d*( or more)?$/;

/**
 * One cluster's workloads as the Workloads table lists them, in the Findings page's order: grouped by namespace, the
 * groups and the rows most severe first by both sides added, those without results last, by name. Its filters are the
 * Findings page's with Critical or high only as the severity high on either side, so the two pages keep the same rows.
 */
export function workloadsView(s: ClusterSnapshot, filter: WorkloadsFilter, ways: WaysIn): WorkloadsView {
  const r = s.resources;
  if (!r) return { groups: [], empty: notReadYet(s.name), namespaces: [], more: false };
  const src = sourcesOf({ ...s, resources: r });
  const nodes = nodesOf(src);
  // A workload netatlas cannot tell about may be exposed, so Exposed only leaves out a certain 0 alone. The rows are
  // left out before grouping, so each namespace counts only the workloads it shows.
  // With alerts keeps a count of 1 or more, sure or not: `0 or more` and a state's words count none.
  const exposedKeeps = (id: string) => !filter.exposed || waysInText(waysInCount(ways, id)) !== '0';
  const alertsKeep = (id: string) => !filter.alerts || WITH_ALERTS.test(src.alerts(id));
  const shown = filter.exposed || filter.alerts ? { ...src.f, rows: src.f.rows.filter((row) => exposedKeeps(row.id) && alertsKeep(row.id)) } : src.f;
  const rowFilter: FindingsFilter = {
    namespaces: filter.namespaces,
    severity: filter.severe ? 'high' : null,
    side: 'both',
    open: filter.open,
    scanned: false,
    query: filter.query,
    tab: 'workloads',
    loaded: false,
  };
  const groups = findingsGroups(shown, rowFilter).map(
    (g): WorkloadGroup => ({
      namespace: g.namespace,
      count: count(g.workloads, 'workload', 'workloads'),
      rows: g.rows.flatMap((row) => {
        const w = nodes.get(row.id);
        return w ? [rowOf(src, w, row, ways)] : [];
      }),
    }),
  );
  // Critical or high only leaves out every row whose findings were never read, which must not read as none having one.
  // With alerts likewise leaves out every row where alerts were not counted, which must not read as none having one.
  const uncounted = filter.alerts ? alertsNotCounted(s) : null;
  const empty =
    filter.severe && src.findingsState !== null
      ? `netatlas cannot tell which workloads have a critical or high finding: ${src.findingsState}.`
      : uncounted !== null
        ? `netatlas cannot tell which workloads have an alert: ${uncounted}.`
        : noWorkloadText(r, src.f.rows.length);
  // The rows With alerts left out of those every other filter keeps. Their cells already say whether a count may hide an
  // alert of the 24 hours counted, so a cell that is not a certain 0 may be a row the count lacks. Exposed only leaves
  // out a certain 0 alone, so it leaves out no row it cannot tell about.
  const alertsLeftOut = filter.alerts
    ? findingsGroups({ ...src.f, rows: src.f.rows.filter((row) => exposedKeeps(row.id) && !alertsKeep(row.id)) }, rowFilter).flatMap((g) => g.rows)
    : [];
  // Critical or high only leaves out a workload whose result netatlas could not read, or whose newer result it has not
  // read while Kubescape does not answer, and either may have such a finding: the Findings page's rule for the same rows.
  const severeMore = filter.severe && (!s.findings || findingsMore(s.findings, src.f));
  const more = severeMore || alertsLeftOut.some((row) => src.alerts(row.id) !== '0');
  // The graph lists a namespace only for the workloads it holds, so each one offered has a workload to choose.
  return { groups, empty, namespaces: src.g.namespaces.map((n) => n.name), more };
}

/** The lead line of one cluster's Workloads page. */
export const workloadsLead = (cluster: string): string => `Every workload of ${cluster}, with what restricts it, its ways in from outside, the calls Kubescape saw and what Kubescape found.`;

export interface SummaryCard {
  readonly label: string;
  readonly value: string;
  readonly note: string | null;
}

const CRITICAL_HIGH = 'critical · high';

/**
 * The Loaded card: Loaded is a part of Vulnerabilities, so its counts read as that card's do, with why they are so far
 * when they can still grow, and a state without counts says what the Findings tab's figure says.
 */
function loadedCard(src: Sources, side: LoadedSide | undefined): SummaryCard {
  const label = 'Loaded';
  if (src.findingsState !== null || !side) return { label, value: src.findingsState ?? STATE_TEXTS.connecting, note: null };
  if (side.kind === 'counts') return { label, value: countsCell(side.counts), note: side.soFar ? `${CRITICAL_HIGH}, ${SO_FAR_REASON}` : CRITICAL_HIGH };
  return { label, ...loadedFigure(side) };
}

/** The Summary tab's cards of one workload, in their order; none for a workload the cluster does not hold. */
export function summaryCards(s: ClusterSnapshot, id: string, ways: WaysIn): readonly SummaryCard[] {
  const r = s.resources;
  if (!r) return [];
  const src = sourcesOf({ ...s, resources: r });
  const w = src.g.namespaces.flatMap((n) => n.workloads).find((x) => x.id === id);
  const row = src.f.rows.find((x) => x.id === id);
  if (!w || !row) return [];
  const cells = rowOf(src, w, row, ways);
  const data = typeof src.connections === 'string' ? undefined : src.connections;
  const loaded = loadedSides(src.f, learningContainers(r, src.g, data)).get(id);
  const sideNote = (side: Side) => (src.findingsState === null && side.kind === 'counts' ? CRITICAL_HIGH : null);
  const [policy = '', ...more] = cells.policies;
  return [
    { label: 'Pods', value: String(cells.pods), note: null },
    { label: 'Runs as', value: cells.runsAs, note: null },
    { label: 'Policies', value: policy, note: more.length ? more.join(', ') : null },
    { label: 'Ways in', value: cells.waysIn, note: null },
    { label: 'Vulnerabilities', value: cells.vulnerabilities, note: sideNote(row.vulnerabilities) },
    loadedCard(src, loaded),
    { label: 'Failed controls', value: cells.controls, note: sideNote(row.controls) },
    { label: 'Alerts', value: cells.alerts, note: 'last 24 h' },
    { label: 'Calls Kubescape saw', value: cells.calls, note: null },
  ];
}
