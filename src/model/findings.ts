// Kubescape's results joined to the workloads netatlas draws, with their sums, the results about things
// that are not workloads, the findings page's filters and the Overview's two cells. Every findings page
// draws what these functions return.
import { compareText, workloadIdOf } from './classes';
import { firstValue } from './flow';
import { lastData, type FindingsSnapshot } from './findings-status';
import { cannotReadLine, count, forbidden, joinNames } from './format';
import { clusterGraph } from './graph';
import { byRecord, isAbout, ISTIO_CONTAINERS, SEVERITIES, type ConfigSummary, type Counts, type FindingsData, type Loaded, type RecordRef, type Severity, type VulnSummary } from './kubescape';
import type { LoadedSide } from './loaded';
import type { ClusterResources, ClusterSnapshot } from './types';

type Counted = { readonly kind: 'counts'; readonly counts: Counts; readonly scannedAt: string };

/** One side of a workload's findings, or one container's: its counts, no result to show, or a result netatlas could not read. */
export type Side = Counted | { readonly kind: 'not-scanned' } | { readonly kind: 'cannot-read' };

/**
 * A workload's vulnerabilities. Its counts add up the own containers that have a result, so they also name
 * the own containers that have none (in the order the pods list them): without them, a sum of some
 * containers would read as the workload's whole.
 */
export type VulnerabilitySide = (Counted & { readonly unscanned: readonly string[] }) | { readonly kind: 'not-scanned' } | { readonly kind: 'cannot-read' };

export interface ContainerFindings {
  readonly container: string;
  readonly image: string | null;
  /** The container's own result: its counts and scan time, none, or one netatlas could not read. */
  readonly state: Side;
  readonly manifest: RecordRef | null;
  /** Its summary's loaded side; null while the container's own result has no counts. */
  readonly loaded: Loaded | null;
}

export interface FindingsRow {
  readonly id: string;
  readonly namespace: string;
  readonly kind: string;
  readonly name: string;
  readonly open: boolean;
  readonly vulnerabilities: VulnerabilitySide;
  readonly controls: Side;
  readonly containers: readonly ContainerFindings[];
  readonly istio: readonly ContainerFindings[];
  readonly configuration: RecordRef | null;
}

export interface OtherRow {
  readonly record: RecordRef;
  readonly kind: string;
  /**
   * The namespace of what the result is about, which the page lists and filters it under: for an RBAC record,
   * its ServiceAccount's. The namespace the record is kept in (Kubescape's, for an RBAC record) only
   * identifies the record, so it stays in `record`. null: a cluster-wide thing, such as a Namespace.
   */
  readonly namespace: string | null;
  readonly name: string;
  readonly rbac: { readonly role: string; readonly binding: string } | null;
  readonly failed: Counts;
  readonly scannedAt: string;
}

/** A record of Kubescape's that netatlas could not read, as the Findings page lists it. */
export interface UnreadRecord {
  readonly side: FindingsSide;
  /** null: the item has no metadata.namespace or no metadata.name. */
  readonly record: RecordRef | null;
  readonly reason: string;
}

/**
 * A side no workload has a counted result on: `none` when Kubescape holds no result for it yet, `cannot-read`
 * when it holds one netatlas could not read, or netatlas cannot read the cluster's pods to join results to.
 */
export interface SideWithoutResults {
  readonly side: FindingsSide;
  readonly state: 'none' | 'cannot-read';
}

export interface ClusterFindings {
  readonly rows: readonly FindingsRow[];
  /** Most severe first, by their failed controls, then by name. */
  readonly other: readonly OtherRow[];
  readonly totals: { readonly vulnerabilities: Counts; readonly controls: Counts };
  /** The newest scan among the results joined to a workload; null when none is. */
  readonly newestScan: string | null;
  readonly openAndVulnerable: number;
  /** The records emptied by the API or missing a field netatlas needs, on both sides, by record. */
  readonly unread: readonly UnreadRecord[];
  /** The sides no workload has a counted result on, and why. */
  readonly withoutResults: readonly SideWithoutResults[];
  /** The namespaces of the workloads and of the other resources, by name: those the Namespaces filter offers. */
  readonly namespaces: readonly string[];
}

export interface FindingsFilter {
  readonly namespaces: readonly string[] | null;
  readonly severity: Severity | null;
  readonly side: 'both' | 'vulnerabilities' | 'controls';
  readonly open: boolean;
  readonly scanned: boolean;
  readonly query: string;
  readonly tab: 'workloads' | 'other';
  /** Only in loaded packages: the vulnerabilities each row is kept, ordered and summed by are its Loaded side's. */
  readonly loaded: boolean;
}

export interface NamespaceGroup {
  readonly namespace: string;
  readonly workloads: number;
  readonly open: number;
  /** null: no row of the group has counts on this side. */
  readonly vulnerabilities: Counts | null;
  readonly controls: Counts | null;
  /**
   * The sum of the rows' loaded counts, so far when a row's are; null unless every row the vulnerabilities sum counts
   * has loaded counts, since a sum of some would read as the namespace's whole.
   */
  readonly loaded: { readonly counts: Counts; readonly soFar: boolean } | null;
  readonly rows: readonly FindingsRow[];
}

/** A workload's two sides, as the findings pages name them. */
export type FindingsSide = 'vulnerabilities' | 'controls';

export type FindingsCells = { readonly kind: 'state'; readonly text: string } | { readonly kind: 'sides'; readonly vulnerabilities: string; readonly controls: string };

/** What a side without counts says where its figure would be. */
export const NO_COUNTS_TEXT: Readonly<Record<Exclude<Side['kind'], 'counts'>, string>> = { 'not-scanned': 'not scanned', 'cannot-read': 'cannot read' };

/** Why an emptied record cannot be read, as the Findings page lists it. */
export const EMPTIED_REASON = "Kubescape's API answered it without its results";

const ZERO: Counts = { critical: 0, high: 0, medium: 0, low: 0, other: 0 };
const NOT_SCANNED = { kind: 'not-scanned' } as const;
const CANNOT_READ = { kind: 'cannot-read' } as const;

/** Kubescape's name for a side, the page's name for it. */
const SIDE_OF = { vulnerabilities: 'vulnerabilities', configuration: 'controls' } as const;

/** The kinds a row of the map stands for; a configuration result about any other kind is an Other resource. */
const WORKLOAD_KINDS: ReadonlySet<string> = new Set(['deployment', 'statefulset', 'daemonset', 'replicaset', 'job', 'cronjob', 'pod']);

const add = (a: Counts, b: Counts): Counts => ({ critical: a.critical + b.critical, high: a.high + b.high, medium: a.medium + b.medium, low: a.low + b.low, other: a.other + b.other });
export const sumCounts = (counts: readonly Counts[]): Counts => counts.reduce(add, ZERO);
/** ISO times of one format compare as text. */
const newest = (times: readonly string[]): string | null => times.reduce<string | null>((n, t) => (n === null || t > n ? t : n), null);

const countsOf = (s: Side | LoadedSide): Counts | null => (s.kind === 'counts' ? s.counts : null);

/** A cell of counts as the tables and the Overview write it: `critical · high`. */
export const countsCell = (c: Counts): string => `${c.critical} · ${c.high}`;

/** The findings at `severity` or above. */
const atOrAbove = (c: Counts, severity: Severity): number => SEVERITIES.slice(0, SEVERITIES.indexOf(severity) + 1).reduce((n, s) => n + c[s], 0);

/** Most severe first: by critical, then high, medium and low, never by their sum. */
const bySeverity = (a: Counts, b: Counts): number => SEVERITIES.reduce((d, s) => d || b[s] - a[s], 0);

const caches = new WeakMap<ClusterResources, WeakMap<FindingsData, ClusterFindings>>();

/** Kubescape's results joined to the workloads of `r`, worked out once per `(r, data)` as `clusterGraph` is. */
export function clusterFindings(r: ClusterResources, data: FindingsData): ClusterFindings {
  let byData = caches.get(r);
  if (!byData) caches.set(r, (byData = new WeakMap()));
  const cached = byData.get(data);
  if (cached) return cached;
  const found = joinFindings(r, data);
  byData.set(data, found);
  return found;
}

function joinFindings(r: ClusterResources, data: FindingsData): ClusterFindings {
  // A record emptied by the API and one missing a field are alike for the rows: Kubescape holds a result
  // netatlas cannot show, so the row it is about says cannot read, never not scanned or a zero.
  const unreadOf = [...data.emptied, ...data.unreadable];
  const containersOf = new Map<string, Set<string>>();
  for (const p of r.pods) {
    const id = workloadIdOf(p);
    const set = containersOf.get(id) ?? new Set<string>();
    for (const c of p.containers) set.add(c);
    containersOf.set(id, set);
  }
  const workloads = clusterGraph(r).namespaces.flatMap((n) => n.workloads);
  const scans: string[] = [];
  const rows = workloads.map((w): FindingsRow => {
    const containers = [...(containersOf.get(w.id) ?? [])];
    // A result joins only while its container is one of the pods': a renamed container's old result stays
    // in Kubescape's storage until its cleanup, and would otherwise be added to the new one.
    const latest = new Map<string, VulnSummary>();
    for (const v of data.vulnerabilities) {
      if (v.status !== 'ready' || v.record.namespace !== v.subject.namespace || !isAbout(v.subject, w) || !containers.includes(v.container)) continue;
      const seen = latest.get(v.container);
      if (!seen || v.scannedAt > seen.scannedAt) latest.set(v.container, v);
    }
    // The vulnerability records about this workload netatlas could not read, joined as a result is.
    const unreadVulns = unreadOf.filter((e) => e.side === 'vulnerabilities' && e.subject !== null && e.record?.namespace === e.subject.namespace && isAbout(e.subject, w));
    const stateOf = (container: string): Side => {
      if (unreadVulns.some((e) => e.container === container)) return CANNOT_READ;
      const v = latest.get(container);
      return v ? { kind: 'counts', counts: v.counts, scannedAt: v.scannedAt } : NOT_SCANNED;
    };
    const findingsOf = (container: string): ContainerFindings => {
      const v = latest.get(container);
      const state = stateOf(container);
      return { container, image: v?.image ?? null, state, manifest: v?.manifest ?? null, loaded: v && state.kind === 'counts' ? v.loaded : null };
    };
    // Istio's containers are kept out of the workload's own counts and of every total: Kubescape's cleanup
    // deletes their results every 6 hours until the next scan (they are not in the Deployment's template),
    // so totals with them would fall and rise daily, and the sidecar image is the mesh's to upgrade.
    const own = containers.filter((c) => !ISTIO_CONTAINERS.has(c));
    const istio = containers.filter((c) => ISTIO_CONTAINERS.has(c));
    const ownStates = own.map(stateOf);
    // A record whose container label is missing may be about any of the workload's containers, its own
    // among them, so its sum cannot be trusted either.
    const cannotReadOwn = ownStates.some((s) => s.kind === 'cannot-read') || unreadVulns.some((e) => e.container === null);
    const scanned = ownStates.flatMap((s) => (s.kind === 'counts' ? [s] : []));
    // null exactly when no own container has a result.
    const ownScan = newest(scanned.map((s) => s.scannedAt));
    const vulnerabilities: VulnerabilitySide = cannotReadOwn
      ? CANNOT_READ
      : ownScan === null
        ? NOT_SCANNED
        : { kind: 'counts', counts: sumCounts(scanned.map((s) => s.counts)), scannedAt: ownScan, unscanned: own.filter((_c, i) => ownStates[i]?.kind === 'not-scanned') };
    const configuration = newestConfig(data.configurations.filter((c) => c.rbac === null && isAbout(c.subject, w)));
    const unreadConfig = unreadOf.some((e) => e.side === 'configuration' && e.subject !== null && isAbout(e.subject, w));
    const controls: Side = unreadConfig ? CANNOT_READ : configuration ? { kind: 'counts', counts: configuration.failed, scannedAt: configuration.scannedAt } : NOT_SCANNED;
    scans.push(...[...latest.values()].map((v) => v.scannedAt), ...(configuration ? [configuration.scannedAt] : []));
    return {
      id: w.id,
      namespace: w.namespace,
      kind: w.kind,
      name: w.name,
      open: w.open,
      vulnerabilities,
      controls,
      containers: own.map(findingsOf),
      istio: istio.map(findingsOf),
      configuration: configuration?.record ?? null,
    };
  });
  // An RBAC record carries its ServiceAccount's three labels, so it is told apart by its rbac labels, not its
  // subject. A result about a workload kind with no row is about a workload with no pod netatlas sees (one
  // scaled to zero, a CronJob between runs), so it is neither.
  const other = data.configurations
    .filter((c) => c.rbac !== null || !WORKLOAD_KINDS.has(c.subject.kind))
    .map((c): OtherRow => ({ record: c.record, kind: c.kindAsWritten, namespace: c.subject.namespace, name: c.subject.name, rbac: c.rbac, failed: c.failed, scannedAt: c.scannedAt }))
    .sort(mostSevereFirst((o) => o.failed, (o) => o.name));
  const unread = [
    ...data.emptied.map((e): UnreadRecord => ({ side: SIDE_OF[e.side], record: e.record, reason: EMPTIED_REASON })),
    ...data.unreadable.map((e): UnreadRecord => ({ side: SIDE_OF[e.side], record: e.record, reason: e.reason })),
  ].sort((a, b) => byRecord(a.record, b.record) || compareText(a.side, b.side) || compareText(a.reason, b.reason));
  const podsUnread = forbidden(r, 'pods');
  const withoutResults = (['vulnerabilities', 'controls'] as const)
    .filter((side) => !rows.some((row) => row[side].kind === 'counts'))
    .map((side): SideWithoutResults => ({ side, state: podsUnread || unread.some((u) => u.side === side) ? 'cannot-read' : 'none' }));
  const namespaces = [...new Set([...workloads.map((w) => w.namespace), ...other.flatMap((o) => o.namespace ?? [])])].sort(compareText);
  return {
    rows,
    other,
    totals: { vulnerabilities: sumCounts(rows.flatMap((row) => countsOf(row.vulnerabilities) ?? [])), controls: sumCounts(rows.flatMap((row) => countsOf(row.controls) ?? [])) },
    newestScan: newest(scans),
    openAndVulnerable: openAndVulnerableOf(rows).size,
    unread,
    withoutResults,
    namespaces,
  };
}

/** The workloads with a critical or high vulnerability in their own containers, open or not. */
const vulnerableRows = (rows: readonly FindingsRow[]): readonly FindingsRow[] =>
  rows.filter((row) => row.vulnerabilities.kind === 'counts' && atOrAbove(row.vulnerabilities.counts, 'high') > 0);

/** The ids of the open workloads with a critical or high vulnerability in their own containers. */
const openAndVulnerableOf = (rows: readonly FindingsRow[]): ReadonlySet<string> => new Set(vulnerableRows(rows).filter((row) => row.open).map((row) => row.id));

/** The open workloads with a critical or high vulnerability in their own containers, by id: the maps mark them. */
export const openAndVulnerableIds = (f: ClusterFindings): ReadonlySet<string> => openAndVulnerableOf(f.rows);

/**
 * Every workload with a critical or high vulnerability in its own containers, by id, open or not: the Policy map marks
 * the open ones, and draws none of them as restricted both ways, whatever its policies.
 */
export const vulnerableIds = (f: ClusterFindings): ReadonlySet<string> => new Set(vulnerableRows(f.rows).map((row) => row.id));

/** Of a workload's configuration results, the newest. */
const newestConfig = (configs: readonly ConfigSummary[]): ConfigSummary | undefined => configs.reduce<ConfigSummary | undefined>((n, c) => (!n || c.scannedAt > n.scannedAt ? c : n), undefined);

const isSeverity = (v: string | undefined): v is Severity => (SEVERITIES as readonly (string | undefined)[]).includes(v);

/** The findings page's filters from its URL: `ns` (repeated), `severity`, `side`, `open=1`, `scanned=1`, `q`, `tab=other`; an unknown value gives the default. */
export function findingsFilter(params: Readonly<Record<string, string | string[] | undefined>>): FindingsFilter {
  const ns = params.ns === undefined ? [] : ([] as string[]).concat(params.ns);
  const severity = firstValue(params.severity), side = firstValue(params.side);
  return {
    namespaces: ns.length ? ns : null,
    severity: isSeverity(severity) ? severity : null,
    side: side === 'vulnerabilities' || side === 'controls' ? side : 'both',
    open: firstValue(params.open) === '1',
    scanned: firstValue(params.scanned) === '1',
    query: firstValue(params.q)?.trim() ?? '',
    tab: firstValue(params.tab) === 'other' ? 'other' : 'workloads',
    loaded: firstValue(params.loaded) === '1',
  };
}

/**
 * A row's vulnerability counts as the filters read them: with Only in loaded packages, its Loaded side's, so a row
 * whose loaded counts are not known counts as a side without counts, as a row not scanned does.
 */
const vulnerabilityCounts = (row: FindingsRow, f: FindingsFilter, loaded: ReadonlyMap<string, LoadedSide>): Counts | null => {
  if (!f.loaded) return countsOf(row.vulnerabilities);
  const side = loaded.get(row.id);
  return side ? countsOf(side) : null;
};

/** The counts of the sides a filter looks at. */
const chosenCounts = (row: FindingsRow, f: FindingsFilter, loaded: ReadonlyMap<string, LoadedSide>): readonly (Counts | null)[] =>
  f.side === 'vulnerabilities'
    ? [vulnerabilityCounts(row, f, loaded)]
    : f.side === 'controls'
      ? [countsOf(row.controls)]
      : [vulnerabilityCounts(row, f, loaded), countsOf(row.controls)];

const matches = (name: string, query: string): boolean => name.toLowerCase().includes(query.toLowerCase());

function keeps(row: FindingsRow, f: FindingsFilter, loaded: ReadonlyMap<string, LoadedSide>): boolean {
  const sides = chosenCounts(row, f, loaded).flatMap((c) => c ?? []);
  const severity = f.severity;
  return (
    (f.namespaces === null || f.namespaces.includes(row.namespace)) &&
    (severity === null || sides.some((c) => atOrAbove(c, severity) > 0)) &&
    (!f.open || row.open) &&
    (!f.scanned || sides.length > 0) &&
    matches(row.name, f.query)
  );
}

/** A row's or a group's two sides added, or null when neither has counts. */
const bothSides = (sides: readonly (Counts | null)[]): Counts | null => {
  const counted = sides.flatMap((c) => c ?? []);
  return counted.length ? sumCounts(counted) : null;
};

/** Those with counts first, most severe first, then by name; those without counts last, by name. */
const mostSevereFirst =
  <T>(countsOf: (t: T) => Counts | null, nameOf: (t: T) => string) =>
  (a: T, b: T): number => {
    const ca = countsOf(a), cb = countsOf(b);
    if (ca && cb) return bySeverity(ca, cb) || compareText(nameOf(a), nameOf(b));
    if (ca || cb) return ca ? -1 : 1;
    return compareText(nameOf(a), nameOf(b));
  };

/**
 * The rows every filter keeps, grouped by namespace. A group's counts sum the rows shown, and a namespace
 * the filters leave no row in is not listed. `loaded` holds each row's Loaded side by id (`loadedSides`); a row
 * it does not hold has no loaded counts. Only in loaded packages orders the rows and the groups by the loaded
 * counts, while a group's `vulnerabilities` stay the sum of every package, as its column says.
 */
export function findingsGroups(f: ClusterFindings, filter: FindingsFilter, loaded: ReadonlyMap<string, LoadedSide> = new Map()): readonly NamespaceGroup[] {
  const ordered = (row: FindingsRow) => bothSides([vulnerabilityCounts(row, filter, loaded), countsOf(row.controls)]);
  const shown = f.rows.filter((row) => keeps(row, filter, loaded)).sort(mostSevereFirst(ordered, (row) => row.name));
  const namespaces = [...new Set(shown.map((row) => row.namespace))];
  const groups = namespaces.map((namespace) => {
    const rows = shown.filter((row) => row.namespace === namespace);
    const group: NamespaceGroup = {
      namespace,
      workloads: rows.length,
      open: rows.filter((row) => row.open).length,
      vulnerabilities: bothSides(rows.map((row) => countsOf(row.vulnerabilities))),
      controls: bothSides(rows.map((row) => countsOf(row.controls))),
      loaded: groupLoaded(rows, loaded),
      rows,
    };
    // A group is ordered by its rows as the filters read them, so with Only in loaded packages by the loaded counts they have.
    return { group, order: bothSides(rows.map(ordered)) };
  });
  return groups.sort(mostSevereFirst((g) => g.order, (g) => g.group.namespace)).map((g) => g.group);
}

/** A namespace's loaded sum: only when every row its vulnerabilities sum counts has loaded counts. */
function groupLoaded(rows: readonly FindingsRow[], loaded: ReadonlyMap<string, LoadedSide>): NamespaceGroup['loaded'] {
  const sides = rows.filter((row) => row.vulnerabilities.kind === 'counts').map((row) => loaded.get(row.id));
  const counted = sides.flatMap((s) => (s?.kind === 'counts' ? [s] : []));
  if (!counted.length || counted.length < sides.length) return null;
  return { counts: sumCounts(counted.map((s) => s.counts)), soFar: counted.some((s) => s.soFar) };
}

/** The Other resources the namespace, severity (of the failed controls) and search filters keep. */
export function otherRows(f: ClusterFindings, filter: FindingsFilter): readonly OtherRow[] {
  return f.other.filter(
    (o) =>
      // A cluster-wide thing is in no namespace, so it is listed only while no namespace is chosen.
      (filter.namespaces === null || (o.namespace !== null && filter.namespaces.includes(o.namespace))) &&
      (filter.severity === null || atOrAbove(o.failed, filter.severity) > 0) &&
      matches(o.name, filter.query),
  );
}

/** A cell's words while Kubescape's findings were never read, for a state other than read. */
export const STATE_TEXTS: Readonly<Record<Exclude<FindingsSnapshot['state'], 'read'>, string>> = {
  connecting: 'reading Kubescape',
  'not-installed': 'Kubescape is not installed',
  forbidden: "may not read Kubescape's results",
  unavailable: 'Kubescape is not answering',
};

/**
 * What the Overview's cell of a side no workload has a counted result on says. A zero reads as "none found",
 * so such a side never shows one: records that join no workload (an unsupported-schema result, an RBAC
 * record) count for nothing, and a side whose results netatlas cannot read says so, because waiting for a
 * scan would not change it.
 */
export const WITHOUT_RESULTS_TEXT: Readonly<Record<SideWithoutResults['state'], string>> = { none: 'no results yet', 'cannot-read': 'cannot read' };

/** The Overview's two findings cells: `critical · high` of each side's totals, or the state of Kubescape. */
export function findingsCells(s: ClusterSnapshot): FindingsCells {
  const k = s.findings;
  // Without the cluster's workloads there is nothing to join the results to yet.
  if (!k || !s.resources) return { kind: 'state', text: STATE_TEXTS.connecting };
  if (k.state !== 'read') return { kind: 'state', text: STATE_TEXTS[k.state] };
  const f = clusterFindings(s.resources, k.data);
  const cell = (side: FindingsSide) => {
    const without = f.withoutResults.find((w) => w.side === side);
    return without ? WITHOUT_RESULTS_TEXT[without.state] : countsCell(f.totals[side]);
  };
  return { kind: 'sides', vulnerabilities: cell('vulnerabilities'), controls: cell('controls') };
}

/**
 * The cluster's findings from the last read, kept while Kubescape stops answering as its pages keep them;
 * null when none were read, or the cluster's workloads were not.
 */
export function lastFindings(s: ClusterSnapshot): ClusterFindings | null {
  const last = s.findings && lastData(s.findings);
  return last && s.resources ? clusterFindings(s.resources, last.data) : null;
}

/** A note the Workloads tab shows above its table for a side no workload has a counted result on. */
export interface WithoutResultsNote {
  readonly side: FindingsSide;
  readonly state: SideWithoutResults['state'];
  readonly text: string;
}

/** What Kubescape calls the results of each side. */
const RESULTS_OF: Readonly<Record<FindingsSide, string>> = { vulnerabilities: 'vulnerability', controls: 'configuration' };

/**
 * The notes above the Workloads table, one per side no workload has a counted result on: that Kubescape has
 * none yet, or holds some netatlas cannot read, which waiting for a scan would not change. Without the pods no
 * result can join a workload, which the table itself says (`noWorkloadText`), so then no side has a note.
 */
export function withoutResultsNotes(r: ClusterResources, f: ClusterFindings): readonly WithoutResultsNote[] {
  if (forbidden(r, 'pods')) return [];
  return f.withoutResults.map(({ side, state }) => ({
    side,
    state,
    text: state === 'none' ? `Kubescape has no ${RESULTS_OF[side]} results yet.` : `Kubescape has ${RESULTS_OF[side]} results that netatlas cannot read.`,
  }));
}

/**
 * What a table of workloads says when it lists no row, the Findings page's and the Workloads page's alike, from the
 * number of workloads `listed` before the filters. A cluster with workloads lists none only when the filters leave
 * them all out; without its pods netatlas has no workload to list, which no filter would change.
 */
export function noWorkloadText(r: ClusterResources, listed: number): string {
  if (forbidden(r, 'pods')) return `${cannotReadLine('pods')} Without them, no workload can be listed.`;
  return listed ? 'No workload matches these filters.' : 'No pod runs in this cluster, so it has no workload to list.';
}

/** What the Other resources table says when it lists no row: the filters left them all out, or there are none to show. */
export function noOtherText(f: ClusterFindings): string {
  if (f.other.length) return 'No resource matches these filters.';
  // A configuration record netatlas could not read may be about another resource, so "none" is said of those it read.
  return f.unread.some((u) => u.side === 'controls')
    ? 'Kubescape has no configuration results about other resources that netatlas can read.'
    : 'Kubescape has no configuration results about other resources yet.';
}

/** The banner over a cluster's findings when netatlas could not read some of Kubescape's records: a sentence, and one line per record. */
export interface UnreadBanner {
  readonly text: string;
  readonly lines: readonly string[];
}

const UNREAD_SIDE: Readonly<Record<FindingsSide, string>> = { vulnerabilities: 'vulnerabilities', controls: 'configuration' };

/**
 * The banner over the records netatlas could not read, with each record's name, side and reason; null when it
 * read them all. Its sentence says only what holds for every record: a record about a workload makes that
 * side of its row say cannot read, but one about Istio's container, an RBAC binding or a record with no labels
 * joins no row, so the banner does not promise a row for each.
 */
export function unreadBanner(f: ClusterFindings): UnreadBanner | null {
  const n = f.unread.length;
  if (n === 0) return null;
  return {
    text: `netatlas could not read ${n} of Kubescape's results, so ${n === 1 ? 'it is not' : 'none of them is'} counted.`,
    lines: f.unread.map((u) => `${u.record ? `${u.record.namespace}/${u.record.name}` : 'A result with no name'} (${UNREAD_SIDE[u.side]}): ${u.reason}`),
  };
}

/**
 * Whether the count of rows a filter leaves on the Findings page may be short: some of Kubescape's results were not
 * read, or Kubescape is not answering and the rows are the findings read last, which newer results may change.
 */
export const findingsMore = (snapshot: FindingsSnapshot, f: ClusterFindings): boolean => unreadBanner(f) !== null || snapshot.state !== 'read';

/**
 * `1 of 2 containers scanned`, beside a workload's vulnerability counts while some of its own containers have no
 * result, so a sum of some containers never reads as the workload's whole; null while every own container has one,
 * or the side has no counts.
 */
export function containersScanned(row: Pick<FindingsRow, 'vulnerabilities' | 'containers'>): string | null {
  const v = row.vulnerabilities;
  if (v.kind !== 'counts' || v.unscanned.length === 0) return null;
  return `${row.containers.length - v.unscanned.length} of ${count(row.containers.length, 'container', 'containers')} scanned`;
}

/** `containersScanned` with the own containers that have no result named, as the workload's page says it: `1 of 2 containers scanned, not worker`. */
export function containersScannedNote(row: Pick<FindingsRow, 'vulnerabilities' | 'containers'>): string | null {
  const line = containersScanned(row);
  return line && row.vulnerabilities.kind === 'counts' ? `${line}, not ${joinNames(row.vulnerabilities.unscanned)}` : line;
}

/** The open workloads with a critical or high vulnerability in their own containers, from the last findings read; null when none were read. */
export function openAndVulnerable(s: ClusterSnapshot): number | null {
  return lastFindings(s)?.openAndVulnerable ?? null;
}

/**
 * When the findings shown were read, as an ISO time, while Kubescape is not answering and they may be old;
 * null while Kubescape is read, or no findings are shown.
 */
export function findingsReadAt(s: ClusterSnapshot): string | null {
  return s.findings?.state === 'unavailable' && s.findings.last ? s.findings.last.at.toISOString() : null;
}

/** The Findings block of the map's workload panel: the state of Kubescape while it is not read, then a line per side from the last findings read. */
export interface PanelFindings {
  /** null once Kubescape is read. */
  readonly state: string | null;
  /** The ISO time the lines were read, while Kubescape is not answering (`findingsReadAt`); null otherwise. */
  readonly readAt: string | null;
  /** Empty while no findings were read. */
  readonly lines: readonly string[];
}

const SIDE_NAMES: Readonly<Record<FindingsSide, string>> = { vulnerabilities: 'Vulnerabilities', controls: 'Failed controls' };

/**
 * A workload's findings as the map's panel shows them: its critical and high on each side, or why a side has
 * none. While Kubescape does not answer, the map still marks the open and vulnerable from the last findings
 * read, so the panel shows those findings under the state that says they may be old.
 */
export function panelFindings(s: ClusterSnapshot, id: string): PanelFindings {
  const k = s.findings;
  const state = !k || !s.resources ? STATE_TEXTS.connecting : k.state === 'read' ? null : STATE_TEXTS[k.state];
  const row = lastFindings(s)?.rows.find((r) => r.id === id);
  if (!row) return { state, readAt: null, lines: [] };
  const line = (side: FindingsSide) => {
    const v = row[side];
    return `${SIDE_NAMES[side]}: ${v.kind === 'counts' ? `${v.counts.critical} critical, ${v.counts.high} high` : NO_COUNTS_TEXT[v.kind]}`;
  };
  return { state, readAt: findingsReadAt(s), lines: [line('vulnerabilities'), line('controls')] };
}

/**
 * What both maps' legends say about the open and vulnerable mark: what it means while Kubescape is read
 * (`marks`); while it does not answer, that the marks are from the findings read at `readAt` (`old`, its text
 * followed by that time); otherwise why no workload carries it (`none`), since a legend line for a mark no
 * workload can carry would read as "none is vulnerable".
 */
export type LegendFindings =
  | { readonly kind: 'marks' }
  | { readonly kind: 'old'; readonly text: string; readonly readAt: string }
  | { readonly kind: 'none'; readonly text: string };

const NO_MARKS: Readonly<Record<Exclude<FindingsSnapshot['state'], 'read'>, string>> = {
  connecting: 'No workload is marked open and vulnerable yet: netatlas is reading Kubescape.',
  'not-installed': 'No workload is marked open and vulnerable: Kubescape is not installed in this cluster.',
  forbidden: "No workload is marked open and vulnerable: netatlas may not read Kubescape's results here.",
  unavailable: 'No workload is marked open and vulnerable: Kubescape is not answering.',
};

export function legendFindings(s: ClusterSnapshot): LegendFindings {
  const k = s.findings;
  // Without the cluster's workloads there is nothing to mark yet, as `findingsCells` says.
  if (!k || !s.resources) return { kind: 'none', text: NO_MARKS.connecting };
  if (k.state === 'read') return { kind: 'marks' };
  // The maps mark from the last findings read (`lastFindings`), so while Kubescape does not answer the marks stay.
  const readAt = findingsReadAt(s);
  return readAt ? { kind: 'old', text: 'Kubescape is not answering; the marks are from the findings read at', readAt } : { kind: 'none', text: NO_MARKS[k.state] };
}
