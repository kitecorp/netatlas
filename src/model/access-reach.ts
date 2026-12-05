// What a namespace, a subject or a role reaches in one to three steps, read from the grants of roles that exist: from a
// subject, its roles, what they grant, then where; from a role, its subjects, what it grants, then where; from a
// namespace, the subjects granted something there or in every namespace, their roles, then what those grant. Beside
// it, the roles and the accounts nothing binds.
import type { AccessResult } from './access-evaluate';
import { accountOf, type Grant, roleText, subjectKey, subjectText } from './access-grants';
import { type DefinedGrant, definedGrants, eachRoleLine } from './access-tree';
import { compareText } from './classes';
import { count, forbidden, joinNames, numberText, workloadText } from './format';
import type { ClusterResources, RoleInfo, SubjectInfo } from './types';

export type ReachStart =
  | { readonly kind: 'Namespace' | 'User' | 'Group' | 'ClusterRole'; readonly name: string }
  | { readonly kind: 'ServiceAccount' | 'Role'; readonly namespace: string; readonly name: string };

const BY_NAME: ReadonlySet<string> = new Set(['Namespace', 'User', 'Group', 'ClusterRole']);
const IN_NAMESPACE: ReadonlySet<string> = new Set(['ServiceAccount', 'Role']);

/**
 * The start the address names: `Namespace:shop`, `ServiceAccount:legacy/client`, `Role:shop/deployer`. Only the first
 * colon ends the kind, since a Group's or a ClusterRole's name may hold more; a namespace holds no slash, so the first
 * slash ends it.
 */
export function reachStart(param: string | undefined): ReachStart | null {
  if (param === undefined) return null;
  const colon = param.indexOf(':');
  if (colon < 0) return null;
  const kind = param.slice(0, colon);
  const rest = param.slice(colon + 1);
  if (rest === '') return null;
  if (BY_NAME.has(kind)) return { kind: kind as 'Namespace' | 'User' | 'Group' | 'ClusterRole', name: rest };
  if (!IN_NAMESPACE.has(kind)) return null;
  const slash = rest.indexOf('/');
  if (slash <= 0 || slash === rest.length - 1) return null;
  return { kind: kind as 'ServiceAccount' | 'Role', namespace: rest.slice(0, slash), name: rest.slice(slash + 1) };
}

export const reachParam = (start: ReachStart): string => ('namespace' in start ? `${start.kind}:${start.namespace}/${start.name}` : `${start.kind}:${start.name}`);

/** Three steps unless the address asks for one to three. */
export const stepsOf = (param: string | undefined): 1 | 2 | 3 => (param === '1' ? 1 : param === '2' ? 2 : 3);

export interface ReachNode {
  readonly text: string;
  /** The address that makes this node the start: a namespace's, a subject's or a role's; null for what a role grants. */
  readonly start: string | null;
}

export interface ReachView {
  readonly start: string;
  readonly columns: readonly { readonly nodes: readonly ReachNode[]; readonly more: string | null }[];
}

export const REACH_MOST = { perColumn: 50, options: 5000 } as const;

const subjectParam = (s: SubjectInfo): string => (s.kind === 'ServiceAccount' ? `${s.kind}:${s.namespace}/${s.name}` : `${s.kind}:${s.name}`);

const roleParam = (g: Grant): string => (g.role.namespace === '' ? `${g.role.kind}:${g.role.name}` : `${g.role.kind}:${g.role.namespace}/${g.role.name}`);

const subjectNode = (g: Grant): ReachNode => ({ text: subjectText(g.subject), start: subjectParam(g.subject) });
const roleNode = (g: Grant): ReachNode => ({ text: roleText(g.role), start: roleParam(g) });
// A box of where reads as the choices of a start write it. Every namespace is not one namespace, so it starts nothing.
const scopeNode = (g: Grant): ReachNode => (g.scope === null ? { text: 'every namespace', start: null } : { text: `Namespace ${g.scope}`, start: `Namespace:${g.scope}` });

/** The nodes of one column, and whether making them stopped before the last. */
interface Made {
  readonly nodes: readonly ReachNode[];
  readonly stopped: boolean;
}

const allMade = (nodes: readonly ReachNode[]): Made => ({ nodes, stopped: false });

/** The lines one view makes at most: one role of a thousand rules of a thousand resources grants a million. */
const LINES_MADE = 5000;

/**
 * What the grants' roles grant where each grant is, made role by role in the page's order of roles, then each role's
 * rules, and stopped at 5,000 lines. Many grants share one role, so each role is read once: in every namespace if any
 * of its grants is there, since that adds its URLs to what it grants in one namespace.
 */
function grantedNodes(grants: readonly DefinedGrant[]): Made {
  const inNamespace = new Map<RoleInfo, boolean>();
  for (const g of grants) inNamespace.set(g.defined, (inNamespace.get(g.defined) ?? true) && g.scope !== null);
  const roles = [...inNamespace].map(([role, only]) => ({ role, only, text: roleText(role) })).sort((a, b) => compareText(a.text, b.text));
  const nodes: ReachNode[] = [];
  let stopped = false;
  for (const { role, only } of roles) {
    const more = eachRoleLine(role, only, (text) => {
      stopped = nodes.length >= LINES_MADE;
      if (!stopped) nodes.push({ text, start: null });
      return !stopped;
    });
    if (!more) break;
  }
  return { nodes, stopped };
}

/** One node per text, by text. */
function uniqueSorted(nodes: readonly ReachNode[]): ReachNode[] {
  const byText = new Map<string, ReachNode>();
  for (const n of nodes) if (!byText.has(n.text)) byText.set(n.text, n);
  return [...byText.values()].sort((a, b) => compareText(a.text, b.text));
}

/**
 * A column's nodes; those past the bound are counted, never drawn. When making them stopped, the count is of what was
 * made, so it says at least; with fewer than the bound made, the line not made may only repeat one drawn.
 */
function columnOf({ nodes, stopped }: Made): ReachView['columns'][number] {
  const sorted = uniqueSorted(nodes);
  const rest = sorted.length - REACH_MOST.perColumn;
  const more = stopped ? (rest > 0 ? `and at least ${numberText(rest)} more` : 'and maybe more') : rest > 0 ? `and ${numberText(rest)} more` : null;
  return { nodes: sorted.slice(0, REACH_MOST.perColumn), more };
}

const startText = (start: ReachStart): string => ('namespace' in start ? `${start.kind} ${workloadText(start.namespace, start.name)}` : `${start.kind} ${start.name}`);

/** What the start reaches in `steps` columns; null when no grant of a role that exists names it. */
export function reachOf(result: AccessResult, start: ReachStart, steps: 1 | 2 | 3): ReachView | null {
  const grants = definedGrants(result);
  const param = reachParam(start);
  let columns: readonly Made[];
  if (start.kind === 'Namespace') {
    // A grant in every namespace is a grant here too, but only a grant of this namespace makes it one of the cluster's.
    if (!grants.some((g) => g.scope === start.name)) return null;
    const here = grants.filter((g) => g.scope === null || g.scope === start.name);
    columns = [allMade(here.map(subjectNode)), allMade(here.map(roleNode)), grantedNodes(here)];
  } else if (start.kind === 'Role' || start.kind === 'ClusterRole') {
    const held = grants.filter((g) => roleParam(g) === param);
    if (held.length === 0) return null;
    columns = [allMade(held.map(subjectNode)), grantedNodes(held), allMade(held.map(scopeNode))];
  } else {
    // An account's bindings include those that name it by the User name it signs in as.
    const named = start.kind === 'ServiceAccount' ? accountOf : (s: SubjectInfo): SubjectInfo => s;
    const held = grants.filter((g) => {
      const subject = named(g.subject);
      return subject !== null && subjectParam(subject) === param;
    });
    if (held.length === 0) return null;
    columns = [allMade(held.map(roleNode)), grantedNodes(held), allMade(held.map(scopeNode))];
  }
  return { start: startText(start), columns: columns.slice(0, steps).map(columnOf) };
}

/** How many boxes each step of the drawing shows: a choice redraws the page in place, so the page announces this. */
export const reachDrawnText = (view: ReachView | null): string | null =>
  view === null ? null : `The drawing shows ${joinNames(view.columns.map((c, i) => `${count(c.nodes.length, 'box', 'boxes')}${c.more === null ? '' : ` ${c.more}`} in step ${i + 1}`))}.`;

/**
 * What the page says when `reachOf` gives nothing for a start that was chosen. Reach holds what bindings grant, so a
 * role that exists and that nothing binds is not said to be missing from the cluster. The start is written as the choices
 * write it, never as its address.
 */
export const reachMissing = (start: ReachStart, cluster: string): string => `No binding of ${cluster} involves ${startText(start)}.`;

/** The starts the form offers: the namespaces a grant is in, then the subjects, then the roles, each by text. */
export function reachOptions(result: AccessResult): { readonly options: readonly { readonly value: string; readonly text: string }[]; readonly cut: string | null } {
  const grants = definedGrants(result);
  const all = [
    ...uniqueSorted(grants.flatMap((g) => (g.scope === null ? [] : [{ text: `Namespace ${g.scope}`, start: `Namespace:${g.scope}` }]))),
    ...uniqueSorted(grants.map(subjectNode)),
    ...uniqueSorted(grants.map(roleNode)),
  ];
  const options = all.slice(0, REACH_MOST.options).map((n) => ({ value: n.start ?? '', text: n.text }));
  const cut = all.length > REACH_MOST.options ? `The list holds the first ${numberText(REACH_MOST.options)} of ${numberText(all.length)} choices.` : null;
  return { options, cut };
}

/** The items "nothing binds" shows: one namespace's admin can make thousands of Roles that nothing binds. */
const NOTHING_BINDS_MOST = 200;

export interface NothingBinds {
  readonly items: readonly { readonly kind: string; readonly name: string }[];
  readonly empty: string | null;
  /** How many items there are, when there are more than the list shows. */
  readonly cut: string | null;
  /** Said while the pods are refused: the accounts pods run as were not read, so the list holds roles alone. */
  readonly unread: string | null;
}

/**
 * The Roles and ClusterRoles no binding names, leaving out those Kubernetes or a cloud provider made, then the accounts
 * the cluster's pods run as that no binding names as a subject. A group a binding names does not name the account: its
 * members are not the account's own binding. A User named as the account's user name does.
 */
export function nothingBinds(r: ClusterResources, result: AccessResult, cluster: string): NothingBinds {
  const { rbac } = r;
  // A binding with no subject still names its role.
  const named = new Set(
    [...rbac.roleBindings, ...rbac.clusterRoleBindings].map((b) => (b.roleRef.kind === 'Role' ? `Role:${b.namespace}/${b.roleRef.name}` : `${b.roleRef.kind}:${b.roleRef.name}`)),
  );
  const roles = [...rbac.roles, ...rbac.clusterRoles]
    .filter((role) => !role.platform && !named.has(role.kind === 'Role' ? `Role:${role.namespace}/${role.name}` : `ClusterRole:${role.name}`))
    .map((role) => ({ kind: role.kind, name: role.kind === 'Role' ? workloadText(role.namespace, role.name) : role.name }));
  const accountsNamed = new Set(
    result.grants.flatMap((g) => {
      const account = accountOf(g.subject);
      return account === null ? [] : [subjectKey(account)];
    }),
  );
  const accounts = [...new Map(r.pods.map((p) => [subjectKey({ kind: 'ServiceAccount', namespace: p.namespace, name: p.serviceAccount }), p] as const))]
    .filter(([key]) => !accountsNamed.has(key))
    .map(([, p]) => ({ kind: 'ServiceAccount', name: workloadText(p.namespace, p.serviceAccount) }));
  const byText = (a: { readonly kind: string; readonly name: string }, b: { readonly kind: string; readonly name: string }) => compareText(`${a.kind} ${a.name}`, `${b.kind} ${b.name}`);
  const all = [...roles.sort(byText), ...accounts.sort(byText)];
  // Without the pods netatlas cannot say every account a pod runs as is named, so the list then says so instead.
  const podsRefused = forbidden(r, 'pods');
  return {
    items: all.slice(0, NOTHING_BINDS_MOST),
    empty: all.length > 0 || podsRefused ? null : 'Every role is bound, and every service account a pod runs as is named by a binding.',
    cut: all.length > NOTHING_BINDS_MOST ? `The list holds the first ${numberText(NOTHING_BINDS_MOST)} of ${numberText(all.length)}.` : null,
    unread: podsRefused ? `netatlas may not read the pods of ${cluster}, so this list leaves out the service accounts no binding names.` : null,
  };
}
