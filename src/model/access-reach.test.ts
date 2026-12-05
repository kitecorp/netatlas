import { describe, expect, it } from 'vitest';
import { NO_ALLOW_LIST } from './access-allow-list';
import { type AccessResult, evaluateAccess } from './access-evaluate';
import { nothingBinds, reachDrawnText, reachMissing, type ReachNode, reachOf, reachOptions, reachParam, type ReachStart, reachStart, type ReachView, stepsOf } from './access-reach';
import { workload } from './fixtures/access';
import { refused } from './fixtures/exposure';
import { clusterRole, clusterRoleBinding, group, nonResourceRule, rbacOf, role, roleBinding, sa, user } from './fixtures/rbac';
import { SHOP } from './fixtures/shop';
import type { AccessRuleSet } from './krane-rules';
import type { BindingInfo, ClusterResources, RoleInfo } from './types';

// What a namespace, a subject or a role reaches in one to three steps: from a subject, its roles, what they grant and
// where; from a role, its subjects, what it grants and where; from a namespace, the subjects granted something there,
// their roles and what those grant. Beside it, the roles and the accounts nothing binds.

const NO_RULES: AccessRuleSet = { rules: [], allow: NO_ALLOW_LIST };
const resultOf = (...objects: readonly (RoleInfo | BindingInfo)[]): AccessResult => evaluateAccess(rbacOf(...objects), NO_RULES, 'atlas-b');

/** The start's words and each column's node texts, as the drawing writes them. */
const textsOf = (v: ReachView | null) => v && [v.start, v.columns.map((c) => c.nodes.map((n: ReachNode) => n.text))];

const WIDE_ADMIN = clusterRole('wide-admin', [[['*'], ['*'], ['*']]]);
const DEPLOYER_ROLE = role('shop', 'deployer', [[[''], ['pods'], ['get']]]);
const CLIENT = sa('legacy', 'client');
const DEPLOYER = sa('shop', 'deployer');

describe('the start of Reach, from the address', () => {
  // A Group's or a ClusterRole's name may hold a colon, so only the first colon ends the kind.
  it.each<[string, string | undefined, ReachStart | null]>([
    ['a service account', 'ServiceAccount:legacy/client', { kind: 'ServiceAccount', namespace: 'legacy', name: 'client' }],
    ['a group whose name holds colons', 'Group:system:masters', { kind: 'Group', name: 'system:masters' }],
    ['a namespace', 'Namespace:shop', { kind: 'Namespace', name: 'shop' }],
    ['a Role', 'Role:shop/deployer', { kind: 'Role', namespace: 'shop', name: 'deployer' }],
    ['a ClusterRole whose name holds a colon', 'ClusterRole:system:node-bootstrapper', { kind: 'ClusterRole', name: 'system:node-bootstrapper' }],
    ['a user', 'User:alice', { kind: 'User', name: 'alice' }],
    ['a kind Reach does not start from', 'Pod:x', null],
    ['nothing chosen', undefined, null],
  ])('%s', (_case, param, expected) => {
    expect(reachStart(param)).toStrictEqual(expected);
  });

  it.each<[ReachStart, string]>([
    [{ kind: 'ServiceAccount', namespace: 'legacy', name: 'client' }, 'ServiceAccount:legacy/client'],
    [{ kind: 'Group', name: 'system:masters' }, 'Group:system:masters'],
    [{ kind: 'Namespace', name: 'shop' }, 'Namespace:shop'],
    [{ kind: 'Role', namespace: 'shop', name: 'deployer' }, 'Role:shop/deployer'],
    [{ kind: 'ClusterRole', name: 'wide-admin' }, 'ClusterRole:wide-admin'],
  ])('writes the address of %o', (start, param) => {
    expect(reachParam(start)).toBe(param);
  });

  it('reads the steps, three unless one to three is asked', () => {
    expect(['1', '2', '3', '9', '0', 'x', undefined].map(stepsOf)).toStrictEqual([1, 2, 3, 3, 3, 3, 3]);
  });
});

describe('what a start reaches', () => {
  const CLUSTER_WIDE = [WIDE_ADMIN, clusterRoleBinding('wide', WIDE_ADMIN, [CLIENT])];

  it.each<[1 | 2 | 3, unknown]>([
    [3, ['ServiceAccount legacy / client', [['ClusterRole wide-admin'], ['* * (*)'], ['every namespace']]]],
    [2, ['ServiceAccount legacy / client', [['ClusterRole wide-admin'], ['* * (*)']]]],
    [1, ['ServiceAccount legacy / client', [['ClusterRole wide-admin']]]],
  ])('from an account bound cluster-wide to every verb on every resource, in %i steps: its role, what it grants, where', (steps, expected) => {
    expect(textsOf(reachOf(resultOf(...CLUSTER_WIDE), { kind: 'ServiceAccount', namespace: 'legacy', name: 'client' }, steps))).toStrictEqual(expected);
  });

  // A grant to every namespace is a grant in shop too.
  it('from a namespace: the subjects granted something there or in every namespace, their roles, what those grant', () => {
    const result = resultOf(...CLUSTER_WIDE, DEPLOYER_ROLE, roleBinding('shop', 'deployer', DEPLOYER_ROLE, [DEPLOYER]));

    expect(textsOf(reachOf(result, { kind: 'Namespace', name: 'shop' }, 3))).toStrictEqual([
      'Namespace shop',
      [
        ['ServiceAccount legacy / client', 'ServiceAccount shop / deployer'],
        ['ClusterRole wide-admin', 'Role shop / deployer'],
        ['* * (*)', 'get pods (core)'],
      ],
    ]);
  });

  // A RoleBinding grants a ClusterRole in its own namespace alone. A box of where reads as the choices of a start
  // write it: Namespace shop, or every namespace.
  it('from a ClusterRole bound in shop alone: its subjects, what it grants, and shop', () => {
    const result = resultOf(WIDE_ADMIN, roleBinding('shop', 'wide', WIDE_ADMIN, [DEPLOYER]));

    expect(textsOf(reachOf(result, { kind: 'ClusterRole', name: 'wide-admin' }, 3))).toStrictEqual(['ClusterRole wide-admin', [['ServiceAccount shop / deployer'], ['* * (*)'], ['Namespace shop']]]);
  });

  // Kubernetes signs an account in as system:serviceaccount:<namespace>:<name>, so a binding to the User of that name
  // grants the account: Reach from the account holds it beside the bindings that name the account itself.
  it.each<[string, readonly (RoleInfo | BindingInfo)[], unknown]>([
    [
      'a binding to its User name alone',
      [WIDE_ADMIN, clusterRoleBinding('ci-admin', WIDE_ADMIN, [user('system:serviceaccount:shop:ci')])],
      ['ServiceAccount shop / ci', [['ClusterRole wide-admin'], ['* * (*)'], ['every namespace']]],
    ],
    [
      'a binding to its User name and one to the account',
      [WIDE_ADMIN, clusterRoleBinding('ci-admin', WIDE_ADMIN, [user('system:serviceaccount:shop:ci')]), DEPLOYER_ROLE, roleBinding('shop', 'ci', DEPLOYER_ROLE, [sa('shop', 'ci')])],
      ['ServiceAccount shop / ci', [['ClusterRole wide-admin', 'Role shop / deployer'], ['* * (*)', 'get pods (core)'], ['Namespace shop', 'every namespace']]],
    ],
  ])('from an account named by %s: its roles, what they grant, where', (_case, objects, expected) => {
    expect(textsOf(reachOf(resultOf(...objects), { kind: 'ServiceAccount', namespace: 'shop', name: 'ci' }, 3))).toStrictEqual(expected);
  });

  // A request for a URL has no namespace, so a RoleBinding grants none of a role's URLs.
  it.each<[string, ReachStart, unknown]>([
    ['a user', { kind: 'User', name: 'bob' }, ['User bob', [['ClusterRole cluster-admin'], ['* * (*)'], ['Namespace team']]]],
    ['the role', { kind: 'ClusterRole', name: 'cluster-admin' }, ['ClusterRole cluster-admin', [['User bob'], ['* * (*)'], ['Namespace team']]]],
  ])('from %s a RoleBinding names, without the URLs of the role', (_case, start, expected) => {
    const admin = clusterRole('cluster-admin', [[['*'], ['*'], ['*']], nonResourceRule(['*'], ['*'])]);

    expect(textsOf(reachOf(resultOf(admin, roleBinding('team', 'bob-admin', admin, [user('bob')])), start, 3))).toStrictEqual(expected);
  });

  // A box writes a rule's verbs and API groups while they fit in 200 characters, as a line of the Tree does.
  it('from a role of a rule of 1,000 verbs and 1,000 groups: the verbs and groups that fit in its box', () => {
    const long = (letter: string, count: number): string[] => Array.from({ length: count }, (_, i) => `${letter.repeat(250)}${String(i).padStart(3, '0')}`);
    const reader = role('shop', 'reader', [[['', 'apps', ...long('g', 998)], ['secrets'], ['get', 'list', 'watch', ...long('v', 997)]]]);

    expect(textsOf(reachOf(resultOf(reader, roleBinding('shop', 'reader', reader, [user('alice')])), { kind: 'Role', namespace: 'shop', name: 'reader' }, 3))).toStrictEqual([
      'Role shop / reader',
      [['User alice'], ['get, list, watch and 997 more secrets (core, apps and 998 more)'], ['Namespace shop']],
    ]);
  });

  // A box carries five names of a rule at most, so one rule of a thousand long names cannot make a box of megabytes.
  it('from a role of a rule narrowed to 1,000 names: the first five names in its box', () => {
    const reader = role('shop', 'reader', [[[''], ['secrets'], ['get'], Array.from({ length: 1000 }, (_, i) => `secret-${String(i).padStart(3, '0')}`)]]);

    expect(textsOf(reachOf(resultOf(reader, roleBinding('shop', 'reader', reader, [user('alice')])), { kind: 'Role', namespace: 'shop', name: 'reader' }, 3))).toStrictEqual([
      'Role shop / reader',
      [['User alice'], ['get secrets (core) named secret-000, secret-001, secret-002, secret-003, secret-004 and 995 more'], ['Namespace shop']],
    ]);
  });

  // A namespace, a subject or a role in the drawing is a link that makes it the start; what a role grants is not.
  it('gives each namespace, subject and role node the address that starts from it', () => {
    const result = resultOf(DEPLOYER_ROLE, roleBinding('shop', 'deployer', DEPLOYER_ROLE, [DEPLOYER]), ...CLUSTER_WIDE);

    expect([
      reachOf(result, { kind: 'Role', namespace: 'shop', name: 'deployer' }, 3)?.columns.map((c) => c.nodes),
      reachOf(result, { kind: 'ServiceAccount', namespace: 'legacy', name: 'client' }, 1)?.columns.map((c) => c.nodes),
    ]).toStrictEqual<(readonly (readonly ReachNode[])[] | undefined)[]>([
      [[{ text: 'ServiceAccount shop / deployer', start: 'ServiceAccount:shop/deployer' }], [{ text: 'get pods (core)', start: null }], [{ text: 'Namespace shop', start: 'Namespace:shop' }]],
      [[{ text: 'ClusterRole wide-admin', start: 'ClusterRole:wide-admin' }]],
    ]);
  });

  // The nodes kept are the first by text: user-50, the last, is left out.
  it('shows the first 50 nodes of a column and says how many more it holds', () => {
    const users = Array.from({ length: 51 }, (_, i) => user(`user-${String(i).padStart(2, '0')}`));
    const [first] = reachOf(resultOf(WIDE_ADMIN, clusterRoleBinding('wide', WIDE_ADMIN, users)), { kind: 'ClusterRole', name: 'wide-admin' }, 1)?.columns ?? [];

    expect([first?.nodes.length, first?.nodes[0]?.text, first?.nodes.at(-1)?.text, first?.more]).toStrictEqual([50, 'User user-00', 'User user-49', 'and 1 more']);
  });

  it('says nothing of a column that holds 50 nodes or fewer', () => {
    expect(reachOf(resultOf(...CLUSTER_WIDE), { kind: 'ServiceAccount', namespace: 'legacy', name: 'client' }, 3)?.columns.map((c) => c.more)).toStrictEqual([null, null, null]);
  });

  it.each<[string, ReachStart]>([
    ['a subject no binding names', { kind: 'User', name: 'nobody' }],
    ['a namespace no grant is in', { kind: 'Namespace', name: 'nowhere' }],
    ['a role the cluster does not hold', { kind: 'Role', namespace: 'shop', name: 'gone' }],
  ])('is nothing from %s', (_case, start) => {
    expect(reachOf(resultOf(...CLUSTER_WIDE), start, 3)).toBe(null);
  });
});

// A choice redraws Reach in place, so the page announces the new drawing in one sentence: how many boxes each step
// shows, with a cut column's words as its own last box says them.
describe('the sentence that says what the drawing shows', () => {
  const CLUSTER_WIDE = [WIDE_ADMIN, clusterRoleBinding('wide', WIDE_ADMIN, [CLIENT])];
  const FROM_CLIENT: ReachStart = { kind: 'ServiceAccount', namespace: 'legacy', name: 'client' };
  /** A view of a role whose first step draws one box and whose second draws 50 and says `more`. */
  const cutView = (more: string): ReachView => ({
    start: 'Role shop / wide',
    columns: [
      { nodes: [{ text: 'User alice', start: 'User:alice' }], more: null },
      { nodes: Array.from({ length: 50 }, (_, i) => ({ text: `get r000-${String(i).padStart(3, '0')} (core)`, start: null })), more },
    ],
  });

  it.each<[string, ReachView | null, string | null]>([
    ['three steps of one box each', reachOf(resultOf(...CLUSTER_WIDE), FROM_CLIENT, 3), 'The drawing shows 1 box in step 1, 1 box in step 2 and 1 box in step 3.'],
    [
      'three steps of two boxes each',
      reachOf(resultOf(...CLUSTER_WIDE, DEPLOYER_ROLE, roleBinding('shop', 'deployer', DEPLOYER_ROLE, [DEPLOYER])), { kind: 'Namespace', name: 'shop' }, 3),
      'The drawing shows 2 boxes in step 1, 2 boxes in step 2 and 2 boxes in step 3.',
    ],
    ['two steps', reachOf(resultOf(...CLUSTER_WIDE), FROM_CLIENT, 2), 'The drawing shows 1 box in step 1 and 1 box in step 2.'],
    ['one step', reachOf(resultOf(...CLUSTER_WIDE), FROM_CLIENT, 1), 'The drawing shows 1 box in step 1.'],
    [
      'a step of 51 subjects, cut at 50',
      reachOf(resultOf(WIDE_ADMIN, clusterRoleBinding('wide', WIDE_ADMIN, Array.from({ length: 51 }, (_, i) => user(`user-${String(i).padStart(2, '0')}`)))), { kind: 'ClusterRole', name: 'wide-admin' }, 1),
      'The drawing shows 50 boxes and 1 more in step 1.',
    ],
    ['a second step cut with a count', cutView('and 1,234 more'), 'The drawing shows 1 box in step 1 and 50 boxes and 1,234 more in step 2.'],
    ['a second step cut where Reach stopped making lines', cutView('and at least 4,950 more'), 'The drawing shows 1 box in step 1 and 50 boxes and at least 4,950 more in step 2.'],
    ['a second step cut where the lines made repeat the ones drawn', cutView('and maybe more'), 'The drawing shows 1 box in step 1 and 50 boxes and maybe more in step 2.'],
    // Nothing chosen, or a start nothing leads to: no drawing, so nothing to announce.
    ['no drawing', null, null],
  ])('of %s', (_case, view, sentence) => {
    expect(reachDrawnText(view)).toBe(sentence);
  });
});

// A role nothing binds exists, so the page never says it is not among the cluster's roles: no binding involves it.
// The start is written in the words of the choices of a start, never in the form of its address (`Role:shop/old-reader`).
// The starts are literals of the parsed type, which the address rows above prove `reachStart` returns for these addresses.
describe('what the page says when no binding of the cluster involves a start that nothing leads to', () => {
  it.each<[string, ReachStart, string]>([
    ['a Role in a namespace', { kind: 'Role', namespace: 'shop', name: 'old-reader' }, 'No binding of atlas-b involves Role shop / old-reader.'],
    ['a ClusterRole, which has no namespace', { kind: 'ClusterRole', name: 'wide-admin' }, 'No binding of atlas-b involves ClusterRole wide-admin.'],
    ['a service account in a namespace', { kind: 'ServiceAccount', namespace: 'shop', name: 'deployer' }, 'No binding of atlas-b involves ServiceAccount shop / deployer.'],
  ])('names %s in words', (_case, start, sentence) => {
    expect(reachMissing(start, 'atlas-b')).toBe(sentence);
  });
});

describe('the choices of a start', () => {
  it('are the namespaces, then the subjects, then the roles, each sorted', () => {
    const result = resultOf(WIDE_ADMIN, clusterRoleBinding('wide', WIDE_ADMIN, [user('alice')]), DEPLOYER_ROLE, roleBinding('shop', 'deployer', DEPLOYER_ROLE, [DEPLOYER]));

    expect(reachOptions(result)).toStrictEqual({
      options: [
        { value: 'Namespace:shop', text: 'Namespace shop' },
        { value: 'ServiceAccount:shop/deployer', text: 'ServiceAccount shop / deployer' },
        { value: 'User:alice', text: 'User alice' },
        { value: 'ClusterRole:wide-admin', text: 'ClusterRole wide-admin' },
        { value: 'Role:shop/deployer', text: 'Role shop / deployer' },
      ],
      cut: null,
    });
  });

  // Subjects come before roles, so the 5,000 users are kept and the one role, last, is left out.
  it('hold the first 5,000 and say how many there are', () => {
    const users = Array.from({ length: 5000 }, (_, i) => user(`user-${String(i).padStart(4, '0')}`));
    const choices = reachOptions(resultOf(WIDE_ADMIN, clusterRoleBinding('wide', WIDE_ADMIN, users)));

    expect([choices.options.length, choices.options[0], choices.options.at(-1), choices.cut]).toStrictEqual([
      5000,
      { value: 'User:user-0000', text: 'User user-0000' },
      { value: 'User:user-4999', text: 'User user-4999' },
      'The list holds the first 5,000 of 5,001 choices.',
    ]);
  });
});

describe('the subjects and roles nothing binds', () => {
  const OLD_READER = role('shop', 'old-reader', [[[''], ['secrets'], ['get']]]);
  const VIEWER = clusterRole('viewer', [[[''], ['pods'], ['get']]]);
  /** Pods of billing's migrate and shop's deployer; only deployer's account is named by a binding. */
  const cluster = (...objects: readonly (RoleInfo | BindingInfo)[]): ClusterResources => ({ ...SHOP, pods: [...workload('billing', 'migrate'), ...workload('shop', 'deployer')], rbac: rbacOf(...objects) });
  const nothingBindsIn = (r: ClusterResources) => nothingBinds(r, evaluateAccess(r.rbac, NO_RULES, 'atlas-b'), 'atlas-b');

  // A group binding names no account: the group's members are not the account's own binding.
  it('are the roles no binding names and the accounts pods run as that no binding names, leaving out the roles Kubernetes made', () => {
    const r = cluster(
      OLD_READER,
      clusterRole('system:aggregate-to-view', [[[''], ['pods'], ['get']]], { platform: true }),
      DEPLOYER_ROLE,
      roleBinding('shop', 'deployer', DEPLOYER_ROLE, [DEPLOYER]),
      VIEWER,
      roleBinding('billing', 'every-account', VIEWER, [group('system:serviceaccounts:billing')]),
    );

    expect(nothingBindsIn(r)).toStrictEqual({
      items: [
        { kind: 'Role', name: 'shop / old-reader' },
        { kind: 'ServiceAccount', name: 'billing / migrate' },
      ],
      empty: null,
      cut: null,
      unread: null,
    });
  });

  it('are none when every role is bound and every account a pod runs as is named', () => {
    const r = cluster(DEPLOYER_ROLE, roleBinding('shop', 'deployer', DEPLOYER_ROLE, [DEPLOYER]), VIEWER, roleBinding('billing', 'migrate', VIEWER, [sa('billing', 'migrate')]));

    expect(nothingBindsIn(r)).toStrictEqual({ items: [], empty: 'Every role is bound, and every service account a pod runs as is named by a binding.', cut: null, unread: null });
  });

  // Kubernetes signs an account in as system:serviceaccount:<namespace>:<name>: a binding to that User names it.
  it('leave out an account a binding names by its User name', () => {
    const r: ClusterResources = { ...SHOP, pods: workload('shop', 'ci-runner', 'ci'), rbac: rbacOf(VIEWER, clusterRoleBinding('ci-viewer', VIEWER, [user('system:serviceaccount:shop:ci')])) };

    expect(nothingBindsIn(r)).toStrictEqual({ items: [], empty: 'Every role is bound, and every service account a pod runs as is named by a binding.', cut: null, unread: null });
  });

  // Without the pods netatlas cannot tell which accounts run: the list holds the roles alone and says so, and never
  // says every account is named.
  it.each<[string, readonly (RoleInfo | BindingInfo)[], readonly { readonly kind: string; readonly name: string }[]]>([
    ['every role bound', [VIEWER, roleBinding('billing', 'migrate', VIEWER, [sa('billing', 'migrate')])], []],
    ['a role nothing binds', [OLD_READER, VIEWER, roleBinding('billing', 'migrate', VIEWER, [sa('billing', 'migrate')])], [{ kind: 'Role', name: 'shop / old-reader' }]],
  ])('say the accounts were not read while the pods are refused, with %s', (_case, objects, items) => {
    const r: ClusterResources = { ...cluster(...objects), pods: [], readErrors: refused('pods') };

    expect(nothingBindsIn(r)).toStrictEqual({
      items,
      empty: null,
      cut: null,
      unread: 'netatlas may not read the pods of atlas-b, so this list leaves out the service accounts no binding names.',
    });
  });

  // 150 roles nothing binds and 51 accounts: the roles come first, so the last account, job-50, is left out.
  it('hold the first 200 and say how many there are', () => {
    const roles = Array.from({ length: 150 }, (_, i) => role('shop', `role-${String(i).padStart(3, '0')}`));
    const jobs = Array.from({ length: 51 }, (_, i) => workload('billing', `job-${String(i).padStart(2, '0')}`)).flat();
    const list = nothingBindsIn({ ...SHOP, pods: jobs, rbac: rbacOf(...roles) });

    expect([list.items.length, list.items[0], list.items[149], list.items[150], list.items.at(-1), list.empty, list.cut]).toStrictEqual([
      200,
      { kind: 'Role', name: 'shop / role-000' },
      { kind: 'Role', name: 'shop / role-149' },
      { kind: 'ServiceAccount', name: 'billing / job-00' },
      { kind: 'ServiceAccount', name: 'billing / job-49' },
      null,
      'The list holds the first 200 of 201.',
    ]);
  });
});
