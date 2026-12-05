// The tree of who may do what, as Krane draws it: each namespace, each subject granted something there, each role that
// grants it, then a line per resource or URL the role grants. A line chosen is read back as one sentence. The tree reads
// every grant of a role that exists, the roles Kubernetes made among them, as Krane's tree does; a role that does not
// exist grants nothing, so it has no line.
import type { AccessResult } from './access-evaluate';
import { compareScopes, type Grant, roleText, scopeText, subjectKey, subjectText } from './access-grants';
import { compareText } from './classes';
import { firstNames, numberText, workloadText } from './format';
import type { RbacRule, RoleInfo, SubjectInfo } from './types';

export interface TreeLeaf {
  /** What the page's address names to choose this line: short, whatever the names it is made of. */
  readonly key: string;
  readonly text: string;
}

/** The line chosen, with the sentence that reads it back: made for this line alone. */
export interface TreeChosen extends TreeLeaf {
  readonly readback: string;
}

export interface TreeNamespace {
  /** `every namespace` or the namespace's name. */
  readonly namespace: string;
  readonly subjects: readonly { readonly kind: string; readonly name: string; readonly roles: readonly { readonly role: string; readonly leaves: readonly TreeLeaf[] }[] }[];
  readonly cut: string | null;
}

export interface TreeView {
  readonly namespaces: readonly TreeNamespace[];
  readonly chosen: TreeChosen | null;
  readonly cut: string | null;
  readonly empty: string | null;
  /** What the Namespaces filter offers: the namespaces that hold a line before the filter, by name. */
  readonly choices: readonly string[];
}

/**
 * Not 100 a namespace: the cluster-wide bindings of Kubernetes's own controller roles alone come to several hundred
 * lines under every namespace on any cluster, and the tree would be cut there every time.
 */
export const TREE_MOST = { perNamespace: 1000, total: 5000 } as const;

/** A rule may narrow to a thousand names of 253 characters: a line, a row or a box names this many of them. */
const NAMES_SHOWN = 5;

/** The names a rule narrows to, as a line, a row or a box shows them. */
export const resourceNamesText = (names: readonly string[]): string => firstNames(names, NAMES_SHOWN);

/** How long the verbs, or the API groups, of a line may grow: a rule may hold a thousand of each, of 253 characters. */
const ENTRIES_FIT = 200;

/**
 * A rule's verbs, or its API groups, as a line writes them: in order while the text with each fits in 200 characters,
 * always the first, then how many more. A rule of ordinary size is written whole.
 */
function entriesText(entries: readonly string[]): string {
  let text = entries[0] ?? '';
  let written = Math.min(entries.length, 1);
  for (; written < entries.length; written++) {
    const longer = `${text}, ${entries[written]}`;
    if (longer.length > ENTRIES_FIT) break;
    text = longer;
  }
  return written < entries.length ? `${text} and ${numberText(entries.length - written)} more` : text;
}

/** The API groups of a rule, `core` for the group Kubernetes writes as empty. */
const groupsText = (apiGroups: readonly string[]): string => entriesText(apiGroups.map((g) => (g === '' ? 'core' : g)));

/**
 * What one rule of a role grants where a binding grants it, a line per resource or URL, each handed to `visit` until it
 * returns false: its verbs, the resource with its API groups, and the names it narrows to; a URL with its verbs, since it
 * has no group. A request for a URL has no namespace, so Kubernetes reads only ClusterRoleBindings for it: in one
 * namespace a rule's URLs grant nothing. A resource that is not namespaced stays, since netatlas cannot tell every kind.
 * Returns whether `visit` asked for more.
 */
function eachRuleLine(rule: RbacRule, inNamespace: boolean, visit: (text: string) => boolean): boolean {
  const verbs = entriesText(rule.verbs);
  if (rule.resources.length > 0) {
    const groups = groupsText(rule.apiGroups);
    const named = rule.resourceNames.length > 0 ? ` named ${resourceNamesText(rule.resourceNames)}` : '';
    for (const resource of rule.resources) if (!visit(`${verbs} ${resource} (${groups})${named}`)) return false;
  }
  if (!inNamespace) for (const url of rule.nonResourceURLs) if (!visit(`${verbs} ${url}`)) return false;
  return true;
}

/**
 * Each line a role grants where a grant is, one namespace or every namespace, in the order of its rules, until `visit`
 * returns false: one role may hold a thousand rules of a thousand resources each, so a reader makes only what it needs.
 */
export function eachRoleLine(role: RoleInfo, inNamespace: boolean, visit: (text: string) => boolean): boolean {
  return role.rules.every((rule) => eachRuleLine(rule, inNamespace, visit));
}

/** The first `most` lines a role grants. */
function firstRoleLines(role: RoleInfo, inNamespace: boolean, most: number): readonly string[] {
  const lines: string[] = [];
  if (most > 0) {
    eachRoleLine(role, inNamespace, (text) => {
      lines.push(text);
      return lines.length < most;
    });
  }
  return lines;
}

/** How many lines a role grants in one namespace or in every namespace, counted without making them. */
const lineCount = (role: RoleInfo, inNamespace: boolean): number =>
  role.rules.reduce((sum, rule) => sum + rule.resources.length + (inNamespace ? 0 : rule.nonResourceURLs.length), 0);

/** `make` of a role in one kind of scope, made once for each role and kind, however many grants name it. */
function onceEach<T>(make: (role: RoleInfo, inNamespace: boolean) => T): (role: RoleInfo, inNamespace: boolean) => T {
  const everywhere = new Map<RoleInfo, T>();
  const inOne = new Map<RoleInfo, T>();
  return (role, inNamespace) => {
    const known = inNamespace ? inOne : everywhere;
    if (known.has(role)) return known.get(role) as T;
    const made = make(role, inNamespace);
    known.set(role, made);
    return made;
  };
}

/** A subject's name as the page writes it: an account with its namespace, a User or Group by its name. */
export const subjectName = (s: SubjectInfo): string => (s.kind === 'ServiceAccount' ? workloadText(s.namespace, s.name) : s.name);

/** A grant of a role that exists: a role the cluster does not hold grants nothing, so it has no line and reaches nothing. */
export type DefinedGrant = Grant & { readonly defined: RoleInfo };

export const definedGrants = (result: AccessResult): readonly DefinedGrant[] => result.grants.filter((g): g is DefinedGrant => g.defined !== null);

/** A subject granted something in one scope, and the roles that grant it there, by their text. */
interface Held {
  readonly subject: SubjectInfo;
  readonly roles: Map<string, RoleInfo>;
}

/** One scope's subjects and how many lines they hold there in all. */
interface ScopeHeld {
  readonly scope: string | null;
  readonly held: readonly Held[];
  readonly count: number;
}

/**
 * Each scope's subjects with their roles, and its number of lines, every namespace first. Anyone who may bind a role in
 * one namespace can make it hold millions of lines, so they are counted here and made only for the part shown.
 */
function heldByScope(result: AccessResult): readonly ScopeHeld[] {
  const byScope = new Map<string | null, Map<string, Held>>();
  for (const g of definedGrants(result)) {
    let subjects = byScope.get(g.scope);
    if (subjects === undefined) byScope.set(g.scope, (subjects = new Map()));
    const key = subjectKey(g.subject);
    let held = subjects.get(key);
    if (held === undefined) subjects.set(key, (held = { subject: g.subject, roles: new Map() }));
    held.roles.set(roleText(g.role), g.defined);
  }
  const countOf = onceEach(lineCount);
  return [...byScope]
    .map(([scope, subjects]) => {
      const held = [...subjects.values()];
      const count = held.reduce((sum, h) => sum + [...h.roles.values()].reduce((n, role) => n + countOf(role, scope !== null), 0), 0);
      return { scope, held, count };
    })
    .filter((s) => s.count > 0)
    .sort((a, b) => compareScopes(a.scope, b.scope));
}

interface Line {
  readonly scope: string | null;
  readonly subject: SubjectInfo;
  readonly role: string;
  readonly leaf: TreeLeaf;
}

/**
 * A short text that stands for a longer one, a 53-bit hash in base 36. A line's key is made of names of up to 253
 * characters each, and an address carries it; two lines shown with the same key would only make a press choose the
 * first of them.
 */
function digest(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * The first `most` lines of one scope, in the tree's order: subjects by kind then name, their roles by text, each
 * role's lines in its order. A role's lines are made once for each kind of scope, and no more of them than one
 * namespace shows.
 */
function firstLines({ scope, held }: ScopeHeld, most: number, made: (role: RoleInfo, inNamespace: boolean) => readonly string[]): Line[] {
  const named = held.map((h) => ({ h, kind: h.subject.kind, name: subjectName(h.subject) }));
  named.sort((a, b) => compareText(a.kind, b.kind) || compareText(a.name, b.name));
  const lines: Line[] = [];
  for (const { h } of named) {
    const subject = subjectKey(h.subject);
    for (const [role, defined] of [...h.roles].sort(([a], [b]) => compareText(a, b))) {
      const texts = made(defined, scope !== null);
      for (let i = 0; i < texts.length; i++) {
        if (lines.length >= most) return lines;
        lines.push({ scope, subject: h.subject, role, leaf: { key: digest(JSON.stringify([scope, subject, role, i])), text: texts[i] ?? '' } });
      }
    }
  }
  return lines;
}

function namespaceOf(scope: string | null, lines: readonly Line[], cut: string | null): TreeNamespace {
  const subjects: { kind: string; name: string; roles: { role: string; leaves: TreeLeaf[] }[] }[] = [];
  for (const line of lines) {
    let subject = subjects.at(-1);
    const name = subjectName(line.subject);
    if (subject === undefined || subject.kind !== line.subject.kind || subject.name !== name) subjects.push((subject = { kind: line.subject.kind, name, roles: [] }));
    let role = subject.roles.at(-1);
    if (role === undefined || role.role !== line.role) subject.roles.push((role = { role: line.role, leaves: [] }));
    role.leaves.push(line.leaf);
  }
  return { namespace: scopeText(scope), subjects, cut };
}

const readbackOf = ({ scope, subject, role, leaf }: Line): TreeChosen => ({
  ...leaf,
  readback: `${scope === null ? 'Every namespace' : `Namespace ${scope}`} lets ${subjectText(subject)} ${leaf.text}, through ${role}.`,
});

/**
 * The tree, with the line `line` names chosen, else the first. With namespaces chosen, the lines of every namespace
 * stay beside theirs: what is granted in every namespace is granted in each chosen one, and leaving it out would read
 * as nothing else being granted there. The bound of one namespace stays with the filter on; the bound in all is what
 * the filter lets a person pass.
 */
export function treeOf(result: AccessResult, cluster: string, line: string | null, namespaces?: readonly string[] | null): TreeView {
  const scopes = heldByScope(result);
  const choices = scopes.flatMap((s) => (s.scope === null ? [] : [s.scope])).sort(compareText);
  if (scopes.length === 0) return { namespaces: [], chosen: null, cut: null, empty: `No binding in ${cluster} grants a role that exists.`, choices };
  const chosenScopes = namespaces && namespaces.length > 0 ? new Set(namespaces) : null;
  // No namespace shows more lines than its own bound, so no role's lines past it are made.
  const made = onceEach((role, inNamespace) => firstRoleLines(role, inNamespace, TREE_MOST.perNamespace));
  const shown: TreeNamespace[] = [];
  const lines: Line[] = [];
  let total = 0;
  let wanted = 0;
  for (const s of scopes) {
    if (chosenScopes !== null && s.scope !== null && !chosenScopes.has(s.scope)) continue;
    total += s.count;
    const kept = Math.min(s.count, TREE_MOST.perNamespace);
    const taken = Math.max(0, Math.min(kept, TREE_MOST.total - wanted));
    wanted += kept;
    if (taken === 0) continue;
    // The bound in all can leave a namespace fewer lines than its own bound: the sentence states the number shown.
    const cut = taken < s.count ? `netatlas shows ${numberText(taken)} of the ${numberText(s.count)} lines of ${scopeText(s.scope)}.` : null;
    const here = firstLines(s, taken, made);
    lines.push(...here);
    shown.push(namespaceOf(s.scope, here, cut));
  }
  const chosen = lines.find((l) => l.leaf.key === line) ?? lines[0];
  return {
    namespaces: shown,
    chosen: chosen === undefined ? null : readbackOf(chosen),
    // A namespace past its own bound says so itself; this says the bound in all, which the filter lets a person pass.
    cut: wanted > TREE_MOST.total ? `netatlas shows the first ${numberText(TREE_MOST.total)} of ${numberText(total)} lines. Choose fewer namespaces to see the others.` : null,
    // Only a filter can leave no line once the cluster holds one: the sentence says where the tree looked.
    empty: shown.length > 0 ? null : 'No binding grants a role that exists in the chosen namespaces or in every namespace.',
    choices,
  };
}
