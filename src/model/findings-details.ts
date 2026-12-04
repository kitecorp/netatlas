// The two bodies a workload's findings page reads on demand, trimmed to what it shows, so that what is
// kept of a manifest (the largest in the trial was 2,006,501 bytes) is its matches only: an image's
// vulnerability manifest, and a full configuration scan's failed controls with their names and paths.
import { NO_COUNTS_TEXT, type Side } from './findings';
import { count } from './format';
import { field, isRecord, text } from './is-record';
import { readControl, SEVERITIES, severityOf, type ConfigSummary, type Counts, type FindingsData, type RecordRef, type Severity } from './kubescape';

export interface Match {
  readonly id: string;
  readonly severity: Severity | 'other';
  readonly package: string;
  readonly version: string;
  /** null: not fixed. */
  readonly fixedIn: readonly string[] | null;
}

export interface ControlDetail {
  readonly id: string;
  /** null when only the summary was read, which names no control. */
  readonly name: string | null;
  readonly severity: Severity | 'other';
  readonly paths: readonly string[];
  readonly href: string;
}

export type TrimmedManifest = { readonly kind: 'read'; readonly matches: readonly Match[] } | { readonly kind: 'unreadable'; readonly reason: string };
export type TrimmedScan = { readonly kind: 'read'; readonly failed: readonly ControlDetail[] } | { readonly kind: 'unreadable'; readonly reason: string };

/** Kubescape's documentation has a page per control at this address; a control without one gets the link too. */
export const controlHref = (id: string): string => `https://kubescape.io/docs/controls/${id.toLowerCase()}/`;

const rank = (s: Severity | 'other'): number => (s === 'other' ? SEVERITIES.length : SEVERITIES.indexOf(s));

/** Most severe first, then by id with the numbers in it compared as numbers (CVE-2026-97054 before CVE-2026-111943). */
const bySeverityThenId = (a: { readonly id: string; readonly severity: Severity | 'other' }, b: { readonly id: string; readonly severity: Severity | 'other' }): number =>
  rank(a.severity) - rank(b.severity) || a.id.localeCompare(b.id, 'en', { numeric: true });

/** The strings of a list, leaving out anything else; an absent list gives none. */
export const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);

export function trimManifest(body: unknown): TrimmedManifest {
  const matches = field(field(field(body, 'spec'), 'payload'), 'matches');
  // Grype writes `matches: null` for an image with no match (the pause image's manifest does), so only a
  // body without the key is not a manifest.
  if (matches === null) return { kind: 'read', matches: [] };
  if (!Array.isArray(matches)) return { kind: 'unreadable', reason: 'it has no list of matches' };
  const read: Match[] = [];
  for (const [i, m] of matches.entries()) {
    const vulnerability = field(m, 'vulnerability');
    const id = text(field(vulnerability, 'id'));
    const severity = text(field(vulnerability, 'severity'));
    const pkg = text(field(field(m, 'artifact'), 'name'));
    const version = field(field(m, 'artifact'), 'version');
    if (!id || !severity || !pkg || typeof version !== 'string') return { kind: 'unreadable', reason: `its match ${i} has no vulnerability.id, vulnerability.severity, artifact.name or artifact.version` };
    const fix = field(vulnerability, 'fix');
    // Only the state says a fix is out: Grype may list versions for a fix it does not call fixed.
    read.push({ id, severity: severityOf(severity), package: pkg, version, fixedIn: field(fix, 'state') === 'fixed' ? strings(field(fix, 'versions')) : null });
  }
  return { kind: 'read', matches: read.sort(bySeverityThenId) };
}

/** Each rule's paths, the fix path where Kubescape gives one and else the failed path, empty ones left out and each once. */
function pathsOf(rules: unknown): string[] {
  const paths = new Set<string>();
  for (const rule of Array.isArray(rules) ? rules : []) {
    const listed = field(rule, 'paths');
    for (const p of Array.isArray(listed) ? listed : []) {
      const path = text(field(p, 'fixPath')) ?? text(field(p, 'failedPath'));
      if (path) paths.add(path);
    }
  }
  return [...paths];
}

export function trimConfigScan(body: unknown): TrimmedScan {
  const controls = field(field(body, 'spec'), 'controls');
  if (!isRecord(controls)) return { kind: 'unreadable', reason: 'it has no spec.controls' };
  const failed: ControlDetail[] = [];
  for (const [key, control] of Object.entries(controls)) {
    const c = readControl(key, control);
    if ('reason' in c) return { kind: 'unreadable', reason: c.reason };
    if (c.status !== 'failed') continue;
    failed.push({ id: c.id, name: text(field(control, 'name')) ?? null, severity: c.severity, paths: pathsOf(field(control, 'rules')), href: controlHref(c.id) });
  }
  return { kind: 'read', failed: failed.sort(bySeverityThenId) };
}

/** A summary's failed controls, for a workload whose full scan is not stored: the summary names no control and holds no path. */
export function controlsFromSummary(s: ConfigSummary): readonly ControlDetail[] {
  return s.controls.map((c): ControlDetail => ({ id: c.id, name: null, severity: c.severity, paths: [], href: controlHref(c.id) })).sort(bySeverityThenId);
}

/** A control's paths as its page splits them: the lines shown, the paths held back, and the line that opens them. */
export interface PathLines {
  readonly shown: readonly string[];
  readonly held: readonly string[];
  /** `1 more path`, `8 more paths`; null when nothing is held back. */
  readonly more: string | null;
}

/** The lines a control's paths take on the page: two at most, then how many more there are, which opens the rest. */
export function pathLines(paths: readonly string[]): PathLines {
  if (paths.length === 0) return { shown: ['no path to fix given'], held: [], more: null };
  const held = paths.slice(2);
  return { shown: paths.slice(0, 2), held, more: held.length === 0 ? null : count(held.length, 'more path', 'more paths') };
}

/** The fix versions. The state alone decides that a match is fixed, so a fixed match may list no version: the page says so rather than showing nothing. */
export function fixText(m: Match): string {
  if (m.fixedIn === null) return 'not fixed';
  return m.fixedIn.length === 0 ? 'fixed, version not given' : m.fixedIn.join(', ');
}

/** Every grade a count is kept under, most severe first: the four severities, then Kubescape's grades below low. */
export const GRADES: readonly (Severity | 'other')[] = [...SEVERITIES, 'other'];

/** How many findings the counts hold, of every grade. */
export const countsTotal = (c: Counts): number => GRADES.reduce((n, g) => n + c[g], 0);

/** `9 high, 3 medium`: the grades above 0, most severe first; `none` when every one is 0. */
export function severityList(c: Counts): string {
  const named = GRADES.filter((g) => c[g] > 0).map((g) => `${c[g]} ${g}`);
  return named.length ? named.join(', ') : 'none';
}

/** `25 failed: 9 high, 10 medium, 6 low`; with none failed, nothing follows the count. */
export function failedLine(c: Counts): string {
  const n = countsTotal(c);
  return n === 0 ? '0 failed' : `${n} failed: ${severityList(c)}`;
}

/** A side's figure on a workload's page: its total and the grades above 0, standing out while any is critical or high; or why it has none. */
export function sideFigure(side: Side): { readonly value: string; readonly list: string | null; readonly severe: boolean } {
  if (side.kind !== 'counts') return { value: NO_COUNTS_TEXT[side.kind], list: null, severe: false };
  const c = side.counts;
  return { value: String(countsTotal(c)), list: severityList(c), severe: GRADES.some((g) => standsOut(g) && c[g] > 0) };
}

/** The counts of a list, by each item's grade. */
const tally = (items: readonly { readonly severity: Severity | 'other' }[]): Counts =>
  items.reduce<Counts>((c, i) => ({ ...c, [i.severity]: c[i.severity] + 1 }), { critical: 0, high: 0, medium: 0, low: 0, other: 0 });

const STAND_OUT: ReadonlySet<Severity | 'other'> = new Set(['critical', 'high']);

/** Whether findings of this grade stand out on a page: critical and high do. */
export const standsOut = (grade: Severity | 'other'): boolean => STAND_OUT.has(grade);

export interface ControlRows {
  /** The critical and high controls, shown at once. */
  readonly shown: readonly ControlDetail[];
  /** The rest, behind `more`. */
  readonly rest: readonly ControlDetail[];
  /** `Show the other 16: 10 medium, 6 low`; null when nothing is kept back. */
  readonly more: string | null;
}

/** A workload's failed controls split as its page shows them: the critical and high first, the rest kept back. */
export function controlRows(failed: readonly ControlDetail[]): ControlRows {
  const shown = failed.filter((c) => standsOut(c.severity));
  const rest = failed.filter((c) => !standsOut(c.severity));
  return { shown, rest, more: rest.length ? `Show the other ${rest.length}: ${severityList(tally(rest))}` : null };
}

/**
 * An image's matches as its table lists them, all or only those with a fix, with the line that says how many.
 * `loadedOnly`: the matches are the image's list of loaded packages, which Kubescape keeps as a manifest of its own, so
 * only the line changes.
 */
export function matchRows(matches: readonly Match[], fixedOnly: boolean, loadedOnly: boolean): { readonly rows: readonly Match[]; readonly line: string } {
  const rows = fixedOnly ? matches.filter((m) => m.fixedIn !== null) : matches;
  return { rows, line: `${rows.length} of ${matches.length}${loadedOnly ? ' in loaded packages' : ''}, most severe first` };
}

/**
 * What an image's list says in place of its table when it shows no row; null when it shows one. Whether it shows one is
 * `matchRows`'s answer, so the table and this sentence never disagree. A list of loaded packages names those packages,
 * since the image may hold vulnerabilities in packages the container did not load.
 */
export function emptyListText(matches: readonly Match[], fixedOnly: boolean, loadedOnly: boolean): string | null {
  if (matchRows(matches, fixedOnly, loadedOnly).rows.length) return null;
  if (!matches.length) return loadedOnly ? 'Kubescape found no vulnerability in the packages this container loaded.' : 'No vulnerabilities found in this image.';
  return `No vulnerability in ${loadedOnly ? 'the packages this container loaded' : 'this image'} has a fix.`;
}

/**
 * What a container's card says in place of a list that Kubescape no longer holds, under its title `Details not
 * available.`: the list that was asked for, since the list of loaded packages may be gone while the full list is not.
 */
export const goneListText = (loadedOnly: boolean): string =>
  `Kubescape's ${loadedOnly ? 'list of the packages this container loaded' : 'full list for this image'} is no longer in the cluster. The counts above come from its summary.`;

/** The address of a workload's image lists with these switches on: `fixed=1`, then `loaded=1`; with neither, `base`. */
export function imageListHref(base: string, show: { readonly fixed: boolean; readonly loaded: boolean }): string {
  const params = new URLSearchParams([...(show.fixed ? [['fixed', '1']] : []), ...(show.loaded ? [['loaded', '1']] : [])]);
  const search = params.toString();
  return search ? `${base}?${search}` : base;
}

/** The configuration summary read under `ref`, whose controls a page lists when the full scan is not stored. */
export const configurationSummary = (data: FindingsData, ref: RecordRef): ConfigSummary | undefined =>
  data.configurations.find((c) => c.record.namespace === ref.namespace && c.record.name === ref.name);
