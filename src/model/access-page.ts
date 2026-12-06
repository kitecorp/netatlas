// The Access page: its tabs, its states, the Findings tab's filters and blocks, the Rules tab, and a workload's Access
// tab. Every sentence says what the Roles and bindings grant, never what a subject can do: RBAC only adds rights and is
// not the only authorizer, and a group's members are kept outside the cluster. A rule netatlas did not evaluate is never
// passed and never counted, a count it did not make is never 0, and a name is given to the page as written, as text.
import { accessOf, type AccessResult, findingsOrder, type Grade, type RuleResult } from './access-evaluate';
import { allowListNames } from './access-allow-list';
import { accountOf, roleText, scopeText, serviceAccountGroups, subjectKey, subjectText } from './access-grants';
import type { FindingRow, RuleOutcome } from './access-templates';
import { resourceNamesText, subjectName } from './access-tree';
import { compareText } from './classes';
import { waysInCount } from './exposure';
import type { WaysIn } from './exposure-types';
import { lastData } from './findings-status';
import { cannotReadLine, count, firstNames, forbidden, joinNames, workloadText } from './format';
import type { AccessRule, AccessRuleSet, Severity } from './krane-rules';
import { viewHref } from './menu';
import { runsAs, workloadsInGroup, workloadsRunningAs } from './runs-as';
import { firstValue } from './span';
import type { ClusterResources, ClusterSnapshot, SubjectInfo, WatchedKind } from './types';
import { workloadHref } from './workload-href';
import { type WorkloadRow, workloadRowsById } from './workloads-page';

export type AccessTab = 'overview' | 'findings' | 'tree' | 'reach' | 'rules';

export const ACCESS_TABS: readonly { readonly tab: AccessTab; readonly label: string }[] = [
  { tab: 'overview', label: 'Overview' },
  { tab: 'findings', label: 'Findings' },
  { tab: 'tree', label: 'Tree' },
  { tab: 'reach', label: 'Reach' },
  { tab: 'rules', label: 'Rules' },
];

/** The accessible name of the tab list. */
export const ACCESS_TABS_LABEL = 'What Access shows';

/** The Overview is the page of the cluster itself; each other tab is a path segment under it. */
export const accessTabHref = (cluster: string, tab: AccessTab): string => (tab === 'overview' ? viewHref('access', cluster) : `${viewHref('access', cluster)}/${tab}`);

export const accessLead = (cluster: string): string => `Who may do what in ${cluster}: its Roles and bindings, checked against Krane's risk rules.`;

export const ACCESS_CHOOSE = 'Choose a cluster to see its Roles and bindings.';

export const CREDIT = { text: 'Rules from Krane, Apache License 2.0.', href: 'https://github.com/appvia/krane' } as const;

/** Above the grant hints of the refused state: a role set up before this release lacks the four kinds. */
export const ACCESS_RULES_LINE = 'netatlas 0.13.0 reads Roles, ClusterRoles, RoleBindings and ClusterRoleBindings. A role set up by an earlier release does not grant them:';

export const AUTHORIZER_LINE =
  "These are what the Roles and bindings grant. RBAC only adds rights, and it is not the only authorizer: what another authorizer, an admission webhook or a cloud's own access system allows or refuses is not read here.";

export type AccessState =
  | { readonly kind: 'read'; readonly result: AccessResult }
  | { readonly kind: 'refused'; readonly lines: readonly string[] }
  | { readonly kind: 'not-read' };

/** The four kinds, in the order the direct source watches them. */
const RBAC_KINDS: readonly WatchedKind[] = ['clusterrolebindings', 'clusterroles', 'rolebindings', 'roles'];

/**
 * Without all four kinds a rule could pass only because netatlas did not see what matches it, so a refused kind lists
 * nothing. Another kind refused (the pods, say) leaves the rules whole.
 */
export function accessState(s: ClusterSnapshot, set: AccessRuleSet): AccessState {
  const r = s.resources;
  if (!r) return { kind: 'not-read' };
  const refused = RBAC_KINDS.filter((k) => forbidden(r, k));
  if (refused.length > 0) return { kind: 'refused', lines: refused.map((k) => `${cannotReadLine(k)} Access lists nothing without all four.`) };
  return { kind: 'read', result: accessOf(r, set, s.name) };
}

type Matched = RuleResult & { readonly outcome: Extract<RuleOutcome, { kind: 'matched' }> };

const isMatched = (r: RuleResult): r is Matched => r.outcome.kind === 'matched';

export interface Overview {
  readonly cards: readonly { readonly grade: 'danger' | 'warning' | 'info' | 'passed'; readonly count: number }[];
  /** Not evaluated, cannot tell, kept in part, what the allow list hides: each only when there is something to say. */
  readonly lines: readonly string[];
  readonly most: readonly { readonly kind: string; readonly name: string; readonly count: string }[];
  readonly mostEmpty: string | null;
}

const MOST_SUBJECTS = 10;

/** One namespace's admin can make thousands of objects netatlas keeps only in part: a sentence names this many. */
const CUT_NAMED = 20;

/** The objects kept only in part, as every sentence of them names them. */
const keptInPartText = (cut: readonly string[]): string => firstNames(cut, CUT_NAMED, joinNames);

/**
 * What every Access page but the Overview says when netatlas kept an object only in part: what a page shows comes from
 * the part kept. null when nothing was cut.
 */
export const keptInPartLine = (result: AccessResult): string | null =>
  result.cut.length > 0 ? `netatlas kept only part of ${keptInPartText(result.cut)}: this page may show less than there is.` : null;

export function overviewOf(result: AccessResult): Overview {
  const { results, cut } = result;
  // A rule not evaluated or turned off has no grade, so no card counts it: a card never reads as a check that passed.
  const graded = (grade: Grade) => results.filter((r) => r.grade === grade).length;
  const notEvaluated = results.filter((r) => r.grade === null).length;
  const unsure = graded('cannot tell');
  // The passed card counts a rule whose every row the allow list hid, so the Overview says how many those are.
  const hiddenPassed = results.filter((r) => r.grade === 'passed' && r.outcome.kind === 'none' && r.outcome.hidden > 0).length;
  const objects = keptInPartText(cut);
  const lines = [
    ...(notEvaluated > 0 ? [`${count(notEvaluated, 'rule was', 'rules were')} not evaluated: the Rules tab says why.`] : []),
    ...(unsure > 0 ? [`${count(unsure, 'rule', 'rules')} that matched nothing cannot tell: netatlas kept only part of ${objects}.`] : []),
    // A rule that matched says nothing of the part not kept, so its list may be short.
    ...(cut.length > 0 ? [`netatlas kept only part of ${objects}: a rule that matched may list less than there is.`] : []),
    ...(hiddenPassed > 0 ? [`The allow list hides every row of ${count(hiddenPassed, 'rule', 'rules')} counted as passed: the Rules tab says which.`] : []),
  ];
  const named = new Map<string, { readonly subject: SubjectInfo; readonly text: string; rules: number }>();
  for (const r of results) {
    if (r.grade !== 'danger' || !isMatched(r)) continue;
    // A subject named by several rows of one rule counts once for that rule.
    const subjects = new Map(r.outcome.rows.flatMap((row) => (row.subject === null ? [] : [[subjectKey(row.subject), row.subject] as const])));
    for (const [key, subject] of subjects) {
      const held = named.get(key);
      if (held === undefined) named.set(key, { subject, text: subjectText(subject), rules: 1 });
      else held.rules += 1;
    }
  }
  const most = [...named.values()]
    .sort((a, b) => b.rules - a.rules || compareText(a.text, b.text))
    .slice(0, MOST_SUBJECTS)
    .map((m) => ({ kind: m.subject.kind, name: subjectName(m.subject), count: `${m.rules} danger` }));
  return {
    cards: (['danger', 'warning', 'info', 'passed'] as const).map((grade) => ({ grade, count: graded(grade) })),
    lines,
    most,
    mostEmpty: most.length > 0 ? null : 'No subject is named by a danger rule.',
  };
}

export interface AccessFilter {
  readonly grade: Severity | null;
  readonly namespaces: readonly string[] | null;
  readonly kind: SubjectInfo['kind'] | null;
  readonly query: string;
}

const SEVERITIES: readonly string[] = ['danger', 'warning', 'info'] satisfies readonly Severity[];
const SUBJECT_KINDS: readonly string[] = ['User', 'Group', 'ServiceAccount'] satisfies readonly SubjectInfo['kind'][];

/** From the URL: `grade`, `ns` (repeated), `kind`, `q`. A grade that lists no rows here (passed) or another kind gives the default. */
export function accessFilter(params: Readonly<Record<string, string | string[] | undefined>>): AccessFilter {
  const ns = params.ns === undefined ? [] : ([] as string[]).concat(params.ns);
  const grade = firstValue(params.grade) ?? '';
  const kind = firstValue(params.kind) ?? '';
  return {
    grade: SEVERITIES.includes(grade) ? (grade as Severity) : null,
    namespaces: ns.length ? ns : null,
    kind: SUBJECT_KINDS.includes(kind) ? (kind as SubjectInfo['kind']) : null,
    query: firstValue(params.q)?.trim() ?? '',
  };
}

export interface SubjectCell {
  readonly kind: string;
  readonly name: string;
  readonly notes: readonly string[];
}

export interface BlockRow {
  /** null: a role nothing binds. */
  readonly subject: SubjectCell | null;
  readonly roles: string;
  readonly namespaces: string;
  readonly names: string | null;
  /** The workloads that run as an account; null for a User, a Group or a role nothing binds, and while the pods were not read. */
  readonly workloads: { readonly items: readonly { readonly text: string; readonly href: string; readonly marks: readonly ('open' | 'exposed' | 'vulnerable')[] }[]; readonly none: string | null } | null;
  readonly kubescape: string | null;
}

export interface RuleBlock {
  readonly id: string;
  readonly grade: Grade;
  readonly title: string;
  readonly info: string;
  /** The accessible name of the block's table. */
  readonly label: string;
  readonly counts: readonly string[];
  readonly rows: readonly BlockRow[];
  readonly empty: string | null;
  readonly more: string | null;
  readonly hidden: string | null;
}

/** The rows a block shows; more are named by `more`, and Search or the filters reach them. */
const BLOCK_MOST = 200;

const SERVICE_ACCOUNTS = 'system:serviceaccounts';
const OF_NAMESPACE = `${SERVICE_ACCOUNTS}:`;

/**
 * Who a group's members are. Kubernetes puts every service account and every request in its own groups, so their
 * members are known and counted as workloads, never listed; every other group's members are kept by the identity
 * provider. `system:masters` is granted every right before any binding is read.
 */
function groupNotes(name: string, r: ClusterResources | undefined): readonly string[] {
  const workloads = r === undefined ? null : workloadsInGroup(r, name);
  const ran = (members: string, after: (n: number) => string) => [workloads === null ? `${members}.` : `${members}: ${after(workloads)}.`];
  if (name === SERVICE_ACCOUNTS) return ran('Every service account is a member', (n) => `${count(n, 'workload runs', 'workloads run')} as one`);
  if (name.startsWith(OF_NAMESPACE) && name.length > OF_NAMESPACE.length) {
    return ran(`Every service account of ${name.slice(OF_NAMESPACE.length)} is a member`, (n) => `${count(n, 'workload runs', 'workloads run')} as one`);
  }
  if (name === 'system:authenticated') return ran('Every signed-in user and every service account is a member', (n) => `${count(n, 'workload runs', 'workloads run')} as a service account`);
  if (name === 'system:unauthenticated') return ['Every request that carries no credentials is a member.'];
  if (name === 'system:masters') return ['Kubernetes grants this group every right, whatever its bindings say.'];
  return ["A group's members are kept by your identity provider, which netatlas does not read."];
}

/** Kubescape's RBAC records of one account: the failed controls of every record that names it, or null with none read. */
function kubescapeLine(s: ClusterSnapshot, namespace: string, name: string): string | null {
  const last = s.findings ? lastData(s.findings) : null;
  if (!last) return null;
  const records = last.data.configurations.filter((c) => c.rbac !== null && c.subject.kind === 'serviceaccount' && c.subject.namespace === namespace && c.subject.name === name);
  if (records.length === 0) return null;
  const failed = [...new Set(records.flatMap((c) => c.controls.map((x) => x.id)))].sort(compareText);
  const what = failed.length > 0 ? `failed ${failed.join(', ')}` : 'no failed control';
  return `Kubescape's RBAC record of ${workloadText(namespace, name)}: ${what}.`;
}

/** What every row of one page reads from the snapshot, worked out at most once for the page. */
interface Sources {
  readonly s: ClusterSnapshot;
  readonly workloadRow: (id: string) => WorkloadRow | undefined;
  readonly ways: WaysIn;
}

function sourcesOf(s: ClusterSnapshot, ways: WaysIn): Sources {
  let rows: ReadonlyMap<string, WorkloadRow> | null = null;
  return { s, ways, workloadRow: (id) => (rows ??= workloadRowsById(s, ways)).get(id) };
}

/** A workload's id is its namespace, kind and name, none of which holds a slash. */
function addressOf(id: string): { readonly namespace: string; readonly kind: string; readonly name: string } {
  const [namespace = '', kind = '', ...name] = id.split('/');
  return { namespace, kind, name: name.join('/') };
}

function workloadsOf(src: Sources, account: SubjectInfo): BlockRow['workloads'] {
  const r = src.s.resources;
  // Without the pods netatlas cannot tell which workloads run as it, so the row says nothing rather than none.
  if (!r || forbidden(r, 'pods')) return null;
  const items = workloadsRunningAs(r, account.namespace, account.name).map((id) => {
    const at = addressOf(id);
    const row = src.workloadRow(id);
    // Exposed only on a sure way in: a count netatlas cannot tell gives no mark.
    const marks = row ? [...(row.open ? (['open'] as const) : []), ...(waysInCount(src.ways, id).sure > 0 ? (['exposed'] as const) : []), ...(row.severe.vulnerabilities ? (['vulnerable'] as const) : [])] : [];
    return { text: workloadText(at.namespace, at.name), href: workloadHref(src.s.name, at, 'access'), marks };
  });
  return { items, none: items.length > 0 ? null : 'No workload runs as it now.' };
}

function cellOf(src: Sources, row: FindingRow): BlockRow {
  const { subject } = row;
  // A User named as an account's user name is that account; the row still names the subject as the binding writes it.
  const account = subject === null ? null : accountOf(subject);
  return {
    subject: subject === null ? null : { kind: subject.kind, name: subjectName(subject), notes: subject.kind === 'Group' ? groupNotes(subject.name, src.s.resources) : [] },
    roles: row.roles.map(roleText).join(', '),
    namespaces: row.scopes.length > 0 ? row.scopes.map(scopeText).join(', ') : 'none',
    names: row.resourceNames.length > 0 ? `only ${resourceNamesText(row.resourceNames)}` : null,
    workloads: account === null ? null : workloadsOf(src, account),
    kubescape: account === null ? null : kubescapeLine(src.s, account.namespace, account.name),
  };
}

/** One rule's block with these of its rows. Whether no subject matches is read from all the rule's rows, never the shown. */
function blockOf(src: Sources, r: Matched, shown: readonly FindingRow[]): RuleBlock {
  const { rule, outcome } = r;
  const rest = shown.length - BLOCK_MOST;
  return {
    id: rule.id,
    grade: rule.severity,
    title: rule.title,
    info: rule.info,
    label: `Subjects of ${rule.id}`,
    counts: outcome.counts.map((c) => `${c.scope === null ? 'Every namespace' : `Namespace ${c.scope}`}: ${count(c.subjects, 'subject', 'subjects')}.`),
    rows: shown.slice(0, BLOCK_MOST).map((row) => cellOf(src, row)),
    empty: outcome.rows.every((row) => row.subject === null) ? 'No subject matches this rule.' : null,
    more: rest > 0 ? `and ${count(rest, 'more row', 'more rows')}. Search or the filters narrow them.` : null,
    hidden: outcome.hidden > 0 ? `The allow list hides ${count(outcome.hidden, 'row', 'rows')} of this rule.` : null,
  };
}

/** Whether a row stays under the filters; the Grade filter is the block's. */
function keeps(f: AccessFilter, rule: AccessRule, row: FindingRow): boolean {
  // A grant in every namespace is a grant in each chosen one; a role nothing binds grants in none.
  if (f.namespaces !== null && !row.scopes.some((scope) => scope === null || (f.namespaces?.includes(scope) ?? false))) return false;
  if (f.kind !== null && row.subject?.kind !== f.kind) return false;
  if (f.query === '') return true;
  const q = f.query.toLowerCase();
  const texts = [row.subject === null ? '' : subjectName(row.subject), row.roles.map(roleText).join(', '), rule.id, rule.title];
  return texts.some((t) => t.toLowerCase().includes(q));
}

export function findingsView(
  s: ClusterSnapshot,
  result: AccessResult,
  filter: AccessFilter,
  ways: WaysIn,
): {
  readonly blocks: readonly RuleBlock[];
  readonly empty: string | null;
  readonly namespaces: readonly string[];
  /**
   * How many rows the filters leave, counted before each block's cut: a block lists its first rows and names the rest,
   * and netatlas knows the whole count, so it is never short.
   */
  readonly matched: number;
} {
  const src = sourcesOf(s, ways);
  const matched = findingsOrder(result.results).filter(isMatched);
  let rows = 0;
  const blocks = matched.flatMap((r) => {
    if (filter.grade !== null && r.rule.severity !== filter.grade) return [];
    const shown = r.outcome.rows.filter((row) => keeps(filter, r.rule, row));
    rows += shown.length;
    return shown.length > 0 ? [blockOf(src, r, shown)] : [];
  });
  const empty = blocks.length > 0 ? null : matched.length > 0 ? 'No finding matches these filters.' : `No rule of Krane's matches a Role or binding of ${s.name}.`;
  // Read before any filter, so a namespace chosen does not take the others out of the choice.
  const namespaces = [...new Set(matched.flatMap((r) => r.outcome.rows.flatMap((row) => row.scopes.flatMap((scope) => (scope === null ? [] : [scope])))))].sort(compareText);
  return { blocks, empty, namespaces, matched: rows };
}

export interface RulesRow {
  readonly id: string;
  readonly grade: string;
  readonly on: 'on' | 'off';
  readonly from: string;
  /** Why it was not evaluated; empty for a rule evaluated. */
  readonly why: string;
}

const FROM: Readonly<Record<AccessRule['from'], string>> = {
  krane: "Krane's file",
  custom: "this install's custom rules",
  'krane-changed': "Krane's file, changed by this install's custom rules",
};

function whyNot(r: RuleResult): string {
  if (r.outcome.kind !== 'not-evaluated') return '';
  switch (r.outcome.reason) {
    case 'psp':
      return 'PodSecurityPolicy was removed in Kubernetes 1.25.';
    case 'query':
      return `netatlas does not run graph queries or Ruby, so it did not evaluate ${r.rule.id}.`;
    case 'off':
      return r.rule.offBy === 'custom' ? "This install's custom rules turn it off." : "Krane's file turns it off.";
  }
}

/** A rule not evaluated shows Krane's severity, never passed; a passed rule says how many rows the allow list hid. */
function gradeText(r: RuleResult): string {
  if (r.grade === null) return r.rule.severity;
  if (r.grade === 'passed' && r.outcome.kind === 'none' && r.outcome.hidden > 0) return `passed, ${r.outcome.hidden} hidden by the allow list`;
  return r.grade;
}

/** Every rule, in the rule set's order: Krane's file, then the custom rules. */
export function rulesRows(result: AccessResult): readonly RulesRow[] {
  return result.results.map((r) => ({ id: r.rule.id, grade: gradeText(r), on: r.rule.on ? 'on' : 'off', from: FROM[r.rule.from], why: whyNot(r) }));
}

/**
 * A workload's Access tab: of each rule that matched, the rows that name an account its pods run as, or a group such an
 * account belongs to. The accounts come from the pods, so the lead names them while the Roles and bindings are refused.
 */
export function accessTab(
  s: ClusterSnapshot,
  set: AccessRuleSet,
  workloadId: string,
  ways: WaysIn,
): { readonly state: AccessState; readonly lead: string; readonly blocks: readonly RuleBlock[]; readonly empty: string | null } {
  const state = accessState(s, set);
  const { namespace } = addressOf(workloadId);
  const accounts = s.resources ? runsAs(s.resources, workloadId) : [];
  const accountTexts = accounts.map((name) => `ServiceAccount ${workloadText(namespace, name)}`);
  const lead = accountTexts.length > 0 ? `Runs as ${accountTexts.join(' and ')}` : '';
  // No rule was read while a kind is refused, so no line may say none names the account.
  if (state.kind !== 'read') return { state, lead, blocks: [], empty: null };
  const keys = new Set(accounts.map((name) => subjectKey({ kind: 'ServiceAccount', namespace, name })));
  const groups = new Set(serviceAccountGroups(namespace).map((name) => subjectKey({ kind: 'Group', namespace: '', name })));
  const namesAccount = (subject: SubjectInfo): boolean => {
    const account = accountOf(subject);
    return (account !== null && keys.has(subjectKey(account))) || groups.has(subjectKey(subject));
  };
  const src = sourcesOf(s, ways);
  const blocks = findingsOrder(state.result.results)
    .filter(isMatched)
    .flatMap((r) => {
      const shown = r.outcome.rows.filter((row) => row.subject !== null && namesAccount(row.subject));
      return shown.length > 0 ? [blockOf(src, r, shown)] : [];
    });
  const orGroup = accountTexts.length === 1 ? ' or a group it belongs to' : ', or a group one of them belongs to';
  // A row the allow list hid may have named the account, so while the list holds a name the sentence says so.
  const hides = allowListNames(set.allow) > 0 ? ", apart from what this install's allow list hides" : '';
  const empty = blocks.length > 0 || accountTexts.length === 0 ? null : `No rule of Krane's names ${joinNames(accountTexts, 'or')}${orGroup}${hides}.`;
  return { state, lead, blocks, empty };
}
