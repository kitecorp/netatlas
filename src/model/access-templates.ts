// Krane's named templates and its one graph-query rule, each written as code from its query. Krane's graph links a
// subject to its roles and to its namespaces apart, so its queries pair any role of a subject with any namespace of
// it; netatlas reads each binding as given, its role where it grants. A grant of a role that does not exist is matched
// by the rule on such roles alone. Allowed names compare exactly, a ServiceAccount by its name alone, as Krane's
// queries compare a subject's name.
import { compareScopes, type Grant, type RoleRef, roleText, subjectKey } from './access-grants';
import type { RoleMatcher } from './access-match';
import { compareText } from './classes';
import type { AccessRule, MatchRule } from './krane-rules';
import type { RbacObjects, RbacRule, RoleInfo, SubjectInfo } from './types';

export interface FindingRow {
  /** null: a matched role nothing binds. */
  readonly subject: SubjectInfo | null;
  readonly roles: readonly RoleRef[];
  /** null for every namespace, first. */
  readonly scopes: readonly (string | null)[];
  readonly resourceNames: readonly string[];
}

export type RuleOutcome =
  | {
      readonly kind: 'matched';
      readonly rows: readonly FindingRow[];
      /** The rows the allow list left out. */
      readonly hidden: number;
      /** The rule on namespaces with many subjects alone: each namespace it names, and how many subjects there. */
      readonly counts: readonly { readonly scope: string | null; readonly subjects: number }[];
    }
  | { readonly kind: 'none'; readonly hidden: number };

/** The names the allow list holds for one rule in one cluster, as `allowedFor` joins them. */
export interface Allowed {
  readonly roles: ReadonlySet<string>;
  readonly subjects: ReadonlySet<string>;
  readonly namespaces: ReadonlySet<string>;
}

/** Krane names the scope of every namespace `*`, and its allow list's namespace names compare with that name. */
const ALL_NAMESPACES = '*';

const refOf = (role: RoleInfo): RoleRef => ({ kind: role.kind, namespace: role.namespace, name: role.name });

function outcomeOf(rows: readonly FindingRow[], hidden: number, counts: Extract<RuleOutcome, { kind: 'matched' }>['counts'] = []): RuleOutcome {
  return rows.length > 0 ? { kind: 'matched', rows, hidden, counts } : { kind: 'none', hidden };
}

/** Subjects by key, a row with no subject after them; then by role. Keys are made once, not at each comparison. */
function sortedRows(rows: readonly FindingRow[]): readonly FindingRow[] {
  const keyed = rows.map((row) => ({ row, subject: row.subject === null ? null : subjectKey(row.subject), roles: row.roles.map(roleText).join('\n') }));
  keyed.sort((a, b) => (a.subject === b.subject ? 0 : a.subject === null ? 1 : b.subject === null ? -1 : compareText(a.subject, b.subject)) || compareText(a.roles, b.roles));
  return keyed.map((k) => k.row);
}

const sortedScopes = (scopes: Iterable<string | null>): readonly (string | null)[] => [...scopes].sort(compareScopes);

/** One row per subject and role, with every namespace its grants of that role reach. */
function rowsOfGrants(grants: readonly Grant[], resourceNames: readonly string[] = []): FindingRow[] {
  const byKey = new Map<string, { readonly grant: Grant; readonly scopes: Set<string | null> }>();
  for (const g of grants) {
    const key = `${subjectKey(g.subject)}\n${roleText(g.role)}`;
    const row = byKey.get(key);
    if (row === undefined) byKey.set(key, { grant: g, scopes: new Set([g.scope]) });
    else row.scopes.add(g.scope);
  }
  return [...byKey.values()].map(({ grant, scopes }) => ({ subject: grant.subject, roles: [grant.role], scopes: sortedScopes(scopes), resourceNames }));
}

/** The rows of the grants a template picks, and how many rows the allow list left out whole. */
function grantOutcome(picked: readonly Grant[], isHidden: (g: Grant) => boolean, counts?: Extract<RuleOutcome, { kind: 'matched' }>['counts']): RuleOutcome {
  const kept = picked.filter((g) => !isHidden(g));
  const rows = rowsOfGrants(kept);
  return outcomeOf(sortedRows(rows), rowsOfGrants(picked).length - rows.length, counts);
}

/** A role's rules read once per role, however many grants name it. */
function perRole(test: (rule: RbacRule) => boolean): (role: RoleInfo) => boolean {
  const seen = new Map<RoleInfo, boolean>();
  return (role) => {
    let found = seen.get(role);
    if (found === undefined) seen.set(role, (found = role.rules.some(test)));
    return found;
  };
}

/** A role the rules that leave default roles out may read: one that exists and that nobody's platform made. */
const chosenRole = (g: Grant): g is Grant & { readonly defined: RoleInfo } => g.defined !== null && !g.defined.platform;

// The query asks a rule's API group, which a rule of URLs has none of, so such a rule never opens every resource.
const opensEverything = (rule: RbacRule): boolean => rule.apiGroups.some((a) => a === '*' || a === '') && rule.resources.includes('*') && rule.verbs.includes('*');

function unrestricted(grants: readonly Grant[], allowed: Allowed, everyNamespace: boolean): RuleOutcome {
  const open = perRole(opensEverything);
  const picked = grants.filter((g) => chosenRole(g) && (g.scope === null) === everyNamespace && open(g.defined));
  return grantOutcome(picked, (g) => allowed.subjects.has(g.subject.name));
}

export function unrestrictedClusterWide(grants: readonly Grant[], allowed: Allowed): RuleOutcome {
  return unrestricted(grants, allowed, true);
}

export function unrestrictedNamespaceLevel(grants: readonly Grant[], allowed: Allowed): RuleOutcome {
  return unrestricted(grants, allowed, false);
}

const managesRbac = (rule: RbacRule): boolean =>
  rule.verbs.some((v) => v === 'create' || v === '*') &&
  rule.apiGroups.some((a) => a === 'rbac.authorization.k8s.io' || a === '*') &&
  rule.resources.some((r) => r === 'roles' || r === 'rolebindings' || r === '*');

export function rbacManaging(grants: readonly Grant[], allowed: Allowed): RuleOutcome {
  const manages = perRole(managesRbac);
  return grantOutcome(
    grants.filter((g) => chosenRole(g) && manages(g.defined)),
    (g) => allowed.subjects.has(g.subject.name),
  );
}

/** Krane's query for this rule reads no allow list. */
export function undefinedRoleSubjects(grants: readonly Grant[]): RuleOutcome {
  return grantOutcome(
    grants.filter((g) => g.defined === null),
    () => false,
  );
}

/** Counted per account, a namespace and a name, where Krane's query groups subjects by name. */
export function multipleRoleSubjects(grants: readonly Grant[], allowed: Allowed, threshold: number): RuleOutcome {
  const bySubject = new Map<string, { readonly subject: SubjectInfo; readonly roles: Map<string, RoleRef>; readonly scopes: Set<string | null> }>();
  for (const g of grants) {
    if (!chosenRole(g)) continue;
    const key = subjectKey(g.subject);
    let held = bySubject.get(key);
    if (held === undefined) bySubject.set(key, (held = { subject: g.subject, roles: new Map(), scopes: new Set() }));
    held.roles.set(roleText(g.role), g.role);
    held.scopes.add(g.scope);
  }
  const rows: FindingRow[] = [];
  let hidden = 0;
  for (const { subject, roles, scopes } of bySubject.values()) {
    if (roles.size < threshold) continue;
    if (allowed.subjects.has(subject.name)) hidden += 1;
    else rows.push({ subject, roles: [...roles].sort(([a], [b]) => compareText(a, b)).map(([, ref]) => ref), scopes: sortedScopes(scopes), resourceNames: [] });
  }
  return outcomeOf(sortedRows(rows), hidden);
}

/** Krane's query leaves no role out here, a default one included; a role that does not exist grants nothing to count. */
export function multipleSubjectNamespaces(grants: readonly Grant[], allowed: Allowed, threshold: number): RuleOutcome {
  const defined = grants.filter((g) => g.defined !== null);
  const subjectsIn = new Map<string | null, Set<string>>();
  for (const g of defined) {
    let subjects = subjectsIn.get(g.scope);
    if (subjects === undefined) subjectsIn.set(g.scope, (subjects = new Set()));
    subjects.add(subjectKey(g.subject));
  }
  const isAllowed = (scope: string | null): boolean => allowed.namespaces.has(scope ?? ALL_NAMESPACES);
  const many = new Set([...subjectsIn].filter(([, subjects]) => subjects.size >= threshold).map(([scope]) => scope));
  const counts = sortedScopes([...many].filter((scope) => !isAllowed(scope))).map((scope) => ({ scope, subjects: subjectsIn.get(scope)?.size ?? 0 }));
  return grantOutcome(
    defined.filter((g) => many.has(g.scope)),
    (g) => isAllowed(g.scope),
    counts,
  );
}

/** Unlike the other rules, this one leaves no default role out: a default role is the likeliest one bound to them. */
export function unauthenticatedSubjectAccess(grants: readonly Grant[], allowed: Allowed, params: AccessRule['params']): RuleOutcome {
  const names = new Set(params.unauthenticated_subject_names ?? []);
  const baseline = new Set(params.baseline_role_names ?? []);
  return grantOutcome(
    grants.filter((g) => g.defined !== null && names.has(g.subject.name) && !baseline.has(g.role.name)),
    (g) => allowed.roles.has(g.role.name),
  );
}

const byRoles = new WeakMap<readonly Grant[], ReadonlyMap<RoleInfo, readonly Grant[]>>();

/** The grants of each role that exists, grouped once per list of grants, which every risky-role rule then reads. */
function grantsByRole(grants: readonly Grant[]): ReadonlyMap<RoleInfo, readonly Grant[]> {
  const found = byRoles.get(grants);
  if (found !== undefined) return found;
  const grouped = new Map<RoleInfo, Grant[]>();
  for (const g of grants) {
    if (g.defined === null) continue;
    const held = grouped.get(g.defined);
    if (held === undefined) grouped.set(g.defined, [g]);
    else held.push(g);
  }
  byRoles.set(grants, grouped);
  return grouped;
}

/**
 * Krane's query returns roles, not subjects: a matched role nothing binds is a row of its own. Each role is matched
 * once, whatever the number of its bindings. The allow list's subject and namespace names hide nothing here, since
 * Krane's query reads only its role names.
 */
export function riskyRole(rbac: RbacObjects, grants: readonly Grant[], matchRules: readonly MatchRule[], allowed: Allowed, matcher: RoleMatcher): RuleOutcome {
  const byRole = grantsByRole(grants);
  const rows: FindingRow[] = [];
  let hidden = 0;
  for (const role of [...rbac.roles, ...rbac.clusterRoles]) {
    if (role.platform) continue;
    const granted = matcher(role, matchRules);
    if (granted === null) continue;
    const held = byRole.get(role) ?? [];
    const found = held.length > 0 ? rowsOfGrants(held, granted.resourceNames) : [{ subject: null, roles: [refOf(role)], scopes: [], resourceNames: granted.resourceNames }];
    if (allowed.roles.has(role.name)) hidden += found.length;
    else for (const row of found) rows.push(row);
  }
  return outcomeOf(sortedRows(rows), hidden);
}
