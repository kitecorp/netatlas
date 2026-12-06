import { describe, expect, it } from 'vitest';
import { NO_ALLOW_LIST } from './access-allow-list';
import { accessOf, type AccessResult } from './access-evaluate';
import {
  ACCESS_CHOOSE,
  ACCESS_RULES_LINE,
  ACCESS_TABS,
  ACCESS_TABS_LABEL,
  type AccessFilter,
  accessFilter,
  accessLead,
  accessState,
  accessTab,
  accessTabHref,
  AUTHORIZER_LINE,
  type BlockRow,
  CREDIT,
  findingsView,
  keptInPartLine,
  type Overview,
  overviewOf,
  type RuleBlock,
  type RulesRow,
  rulesRows,
  type SubjectCell,
} from './access-page';
import {
  ACCESS_EXAMPLE_SNAPSHOT,
  accessResult,
  accessRule,
  atlasB,
  AUDITORS,
  clusterRoleRef,
  EXAMPLE_SET,
  findingRow,
  MANY_SUBJECTS,
  MARKUP_USER,
  matched,
  NON_EXISTING_ROLES,
  notEvaluated,
  OPEN_CLUSTER_WIDE,
  rbacRecordOf,
  REVERSED_USER,
  RISKY_ATTACH_PODS,
  RISKY_GET_SECRETS,
  roleRef,
  unmatched,
  withPods,
  workload,
} from './fixtures/access';
import { countSentence } from './filter-count';
import { NOW } from './fixtures/clusters';
import { behindOf, refused, wayIn, waysIn } from './fixtures/exposure';
import { NO_WAYS } from './fixtures/exposure-pages';
import { clusterRole, clusterRoleBinding, group, rbacOf, roleBinding, sa, user } from './fixtures/rbac';
import { SHOP } from './fixtures/shop';
import type { AccessRuleSet } from './krane-rules';
import { findingsData } from './kubescape';
import type { ClusterResources, ClusterSnapshot, SubjectInfo, WatchedKind } from './types';

// The Access page's tabs, its states and its words. Every sentence says what the Roles and bindings grant, never what a
// subject can do: RBAC is not the only authorizer, and a group's members are kept outside the cluster. A rule netatlas
// did not evaluate is never passed and never counted, and an empty list says what was read.

const CLIENT = sa('legacy', 'client');
const ALICE = user('alice');
const WIDE_ADMIN = clusterRoleRef('wide-admin');

/** The Findings tab of a result, read with the filters of these parameters. */
const findings = (result: AccessResult, params: Readonly<Record<string, string | string[]>> = {}, s: ClusterSnapshot = atlasB(SHOP), ways = NO_WAYS) =>
  findingsView(s, result, accessFilter(params), ways);

/** Each block's rule and its rows as the table's three first columns read them: the subject's name, the roles, the namespaces. */
const tableOf = (view: ReturnType<typeof findings>) =>
  view.blocks.map((b: RuleBlock) => [b.id, b.rows.map((r: BlockRow) => [r.subject?.name ?? null, r.roles, r.namespaces])]);

/** The first row of the one block a result of one matched rule gives. */
const onlyRow = (result: AccessResult, s?: ClusterSnapshot, ways?: typeof NO_WAYS): BlockRow | undefined => findings(result, {}, s, ways).blocks[0]?.rows[0];

describe('the Access page', () => {
  it('names its tabs, the list of them, its lead, the line with no cluster chosen and the credit to Krane', () => {
    expect([ACCESS_TABS, ACCESS_TABS_LABEL, accessLead('atlas-b'), ACCESS_CHOOSE, CREDIT]).toStrictEqual([
      [
        { tab: 'overview', label: 'Overview' },
        { tab: 'findings', label: 'Findings' },
        { tab: 'tree', label: 'Tree' },
        { tab: 'reach', label: 'Reach' },
        { tab: 'rules', label: 'Rules' },
      ],
      'What Access shows',
      "Who may do what in atlas-b: its Roles and bindings, checked against Krane's risk rules.",
      'Choose a cluster to see its Roles and bindings.',
      { text: 'Rules from Krane, Apache License 2.0.', href: 'https://github.com/appvia/krane' },
    ]);
  });

  // RBAC only adds rights, so the page never says a right is all a subject has: other authorizers are not read.
  it('says above the grant hints which kinds this release reads, and under the cards that RBAC is not the only authorizer', () => {
    expect([ACCESS_RULES_LINE, AUTHORIZER_LINE]).toStrictEqual([
      'netatlas 0.13.0 reads Roles, ClusterRoles, RoleBindings and ClusterRoleBindings. A role set up by an earlier release does not grant them:',
      "These are what the Roles and bindings grant. RBAC only adds rights, and it is not the only authorizer: what another authorizer, an admission webhook or a cloud's own access system allows or refuses is not read here.",
    ]);
  });

  // The cluster's name is one path segment, encoded, so a name with a slash still opens its own page.
  it.each<[string, string, Parameters<typeof accessTabHref>[1], string]>([
    ['the Overview', 'atlas-b', 'overview', '/access/atlas-b'],
    ['the Findings tab', 'atlas-b', 'findings', '/access/atlas-b/findings'],
    ['the Tree tab', 'atlas-b', 'tree', '/access/atlas-b/tree'],
    ['the Reach tab', 'atlas-b', 'reach', '/access/atlas-b/reach'],
    ['the Rules tab of a cluster whose name holds a slash', 'a/b', 'rules', '/access/a%2Fb/rules'],
  ])('the address of %s', (_case, cluster, tab, expected) => {
    expect(accessTabHref(cluster, tab)).toBe(expected);
  });
});

describe('what the page can read', () => {
  const SET: AccessRuleSet = { rules: [OPEN_CLUSTER_WIDE], allow: NO_ALLOW_LIST };
  const refusing = (...kinds: WatchedKind[]): ClusterSnapshot => atlasB({ ...SHOP, readErrors: refused(...kinds) });

  // Without all four kinds a rule could pass only because netatlas did not see what matches it, so nothing is listed.
  it.each<[string, ClusterSnapshot, readonly string[]]>([
    [
      'ClusterRoleBindings refused',
      refusing('clusterrolebindings'),
      ["Cannot read ClusterRoleBindings: netatlas's role does not allow it. Access lists nothing without all four."],
    ],
    [
      'Roles and ClusterRoleBindings refused, ClusterRoleBindings first',
      refusing('roles', 'clusterrolebindings'),
      [
        "Cannot read ClusterRoleBindings: netatlas's role does not allow it. Access lists nothing without all four.",
        "Cannot read Roles: netatlas's role does not allow it. Access lists nothing without all four.",
      ],
    ],
    [
      'all four refused',
      refusing('roles', 'rolebindings', 'clusterroles', 'clusterrolebindings'),
      [
        "Cannot read ClusterRoleBindings: netatlas's role does not allow it. Access lists nothing without all four.",
        "Cannot read ClusterRoles: netatlas's role does not allow it. Access lists nothing without all four.",
        "Cannot read RoleBindings: netatlas's role does not allow it. Access lists nothing without all four.",
        "Cannot read Roles: netatlas's role does not allow it. Access lists nothing without all four.",
      ],
    ],
  ])('lists nothing and names each kind with %s', (_case, s, lines) => {
    expect(accessState(s, SET)).toStrictEqual({ kind: 'refused', lines });
  });

  it('says the cluster is not read yet while it has no resources', () => {
    const { resources: _none, ...notRead } = atlasB(SHOP);

    expect(accessState(notRead, SET)).toStrictEqual({ kind: 'not-read' });
  });

  // Pods are not one of the four kinds: the rules still read every Role and binding.
  it('reads the Roles and bindings while another kind is refused', () => {
    const s = refusing('pods');
    const state = accessState(s, SET);

    expect([state.kind, state.kind === 'read' && s.resources !== undefined && state.result === accessOf(s.resources, SET, 'atlas-b')]).toStrictEqual(['read', true]);
  });
});

describe('the Overview', () => {
  const rule = (id: string, severity: 'danger' | 'warning' | 'info') => accessRule(id, `Rule ${id}`, severity, { kind: 'template', template: 'undefined-role-subjects' });
  const PLATFORM_TEAM = group('platform-team');

  // Each card counts the rules evaluated, on and graded so. A rule not evaluated or turned off keeps its severity in
  // Krane's file, yet is never counted, so the cards never read as a check that passed.
  it('counts the rules of each grade, and says how many rules were not evaluated', () => {
    const result = accessResult([
      matched(rule('exec-pods', 'danger'), [findingRow(CLIENT, [WIDE_ADMIN], [null])]),
      matched(rule('any-verb-pods', 'danger'), [findingRow(CLIENT, [WIDE_ADMIN], [null]), findingRow(PLATFORM_TEAM, [WIDE_ADMIN], [null])]),
      matched(rule('get-secrets', 'warning'), [findingRow(ALICE, [roleRef('shop', 'reader')], ['shop'])]),
      unmatched(rule('passed-1', 'danger')),
      unmatched(rule('passed-2', 'warning')),
      unmatched(rule('passed-3', 'info')),
      notEvaluated(rule('privileged-psp', 'danger'), 'psp'),
      notEvaluated(rule('a-query', 'warning'), 'query'),
      notEvaluated(rule('turned-off', 'danger'), 'off'),
    ]);

    expect(overviewOf(result)).toStrictEqual<Overview>({
      cards: [
        { grade: 'danger', count: 2 },
        { grade: 'warning', count: 1 },
        { grade: 'info', count: 0 },
        { grade: 'passed', count: 3 },
      ],
      lines: ['3 rules were not evaluated: the Rules tab says why.'],
      // A subject is counted once per danger rule that names it; a warning rule counts for none.
      most: [
        { kind: 'ServiceAccount', name: 'legacy / client', count: '2 danger' },
        { kind: 'Group', name: 'platform-team', count: '1 danger' },
      ],
      mostEmpty: null,
    });
  });

  // A rule that matched nothing while netatlas kept a Role only in part may match in the part not kept: it is not
  // passed, and the Overview names the object.
  it('counts a rule that cannot tell on no card, and names what netatlas kept only in part', () => {
    const result = accessResult([unmatched(rule('passed', 'info')), unmatched(rule('unsure', 'danger'), 'cannot tell'), notEvaluated(rule('privileged-psp', 'danger'), 'psp')], ['Role shop / huge']);

    expect(overviewOf(result)).toStrictEqual<Overview>({
      cards: [
        { grade: 'danger', count: 0 },
        { grade: 'warning', count: 0 },
        { grade: 'info', count: 0 },
        { grade: 'passed', count: 1 },
      ],
      lines: [
        '1 rule was not evaluated: the Rules tab says why.',
        '1 rule that matched nothing cannot tell: netatlas kept only part of Role shop / huge.',
        'netatlas kept only part of Role shop / huge: a rule that matched may list less than there is.',
      ],
      most: [],
      mostEmpty: 'No subject is named by a danger rule.',
    });
  });

  // The part not kept may hold more subjects of a rule that matched, so its list may be short.
  it('says what netatlas kept only in part when every rule evaluated matched', () => {
    const result = accessResult([matched(rule('exec-pods', 'danger'), [findingRow(CLIENT, [WIDE_ADMIN], [null])])], ['Role shop / huge']);

    expect(overviewOf(result).lines).toStrictEqual(['netatlas kept only part of Role shop / huge: a rule that matched may list less than there is.']);
  });

  it('names each object kept only in part, in both lines', () => {
    const result = accessResult([unmatched(rule('unsure', 'danger'), 'cannot tell')], ['Role shop / huge', 'RoleBinding shop / many']);

    expect(overviewOf(result).lines).toStrictEqual([
      '1 rule that matched nothing cannot tell: netatlas kept only part of Role shop / huge and RoleBinding shop / many.',
      'netatlas kept only part of Role shop / huge and RoleBinding shop / many: a rule that matched may list less than there is.',
    ]);
  });

  /** Roles of shop kept only in part, r-01 and on, in the order the evaluation names them. */
  const cutRoles = (count: number): readonly string[] => Array.from({ length: count }, (_, i) => `Role shop / r-${String(i + 1).padStart(2, '0')}`);

  // A namespace's admin can make thousands of Roles kept only in part: the lines name the first 20 and count the rest.
  it.each<[number, string]>([
    [20, 'Role shop / r-01, Role shop / r-02, Role shop / r-03, Role shop / r-04, Role shop / r-05, Role shop / r-06, Role shop / r-07, Role shop / r-08, Role shop / r-09, Role shop / r-10, Role shop / r-11, Role shop / r-12, Role shop / r-13, Role shop / r-14, Role shop / r-15, Role shop / r-16, Role shop / r-17, Role shop / r-18, Role shop / r-19 and Role shop / r-20'],
    [21, 'Role shop / r-01, Role shop / r-02, Role shop / r-03, Role shop / r-04, Role shop / r-05, Role shop / r-06, Role shop / r-07, Role shop / r-08, Role shop / r-09, Role shop / r-10, Role shop / r-11, Role shop / r-12, Role shop / r-13, Role shop / r-14, Role shop / r-15, Role shop / r-16, Role shop / r-17, Role shop / r-18, Role shop / r-19, Role shop / r-20 and 1 more'],
  ])('names %i objects kept only in part by the first 20 at most, in both lines', (count, objects) => {
    const result = accessResult([unmatched(rule('unsure', 'danger'), 'cannot tell')], cutRoles(count));

    expect(overviewOf(result).lines).toStrictEqual([
      `1 rule that matched nothing cannot tell: netatlas kept only part of ${objects}.`,
      `netatlas kept only part of ${objects}: a rule that matched may list less than there is.`,
    ]);
  });

  // A rule passed only because the allow list hid every row it matched: the passed card counts it, so the Overview says
  // so. A rule that matched, or cannot tell, is not counted as passed, whatever the list hid of it.
  it.each<[string, readonly ReturnType<typeof unmatched>[], readonly string[]]>([
    ['one rule', [unmatched(rule('secrets', 'warning'), 'passed', 2)], ['The allow list hides every row of 1 rule counted as passed: the Rules tab says which.']],
    [
      'two rules',
      [unmatched(rule('secrets', 'warning'), 'passed', 2), unmatched(rule('pods', 'danger'), 'passed', 1)],
      ['The allow list hides every row of 2 rules counted as passed: the Rules tab says which.'],
    ],
    ['no rule, when a passed rule hid nothing', [unmatched(rule('secrets', 'warning'))], []],
  ])('says the allow list hides every row of %s counted as passed', (_case, results, lines) => {
    expect(overviewOf(accessResult(results)).lines).toStrictEqual(lines);
  });

  // The allow list's line comes after the line of the rules not evaluated. A rule that matched, or that cannot tell, is
  // not counted, whatever the allow list hid of it.
  it.each<[string, AccessResult, readonly string[]]>([
    [
      'a rule not evaluated and a rule that matched beside it',
      accessResult([
        notEvaluated(rule('privileged-psp', 'danger'), 'psp'),
        unmatched(rule('secrets', 'warning'), 'passed', 2),
        matched(rule('exec-pods', 'danger'), [findingRow(CLIENT, [WIDE_ADMIN], [null])], { hidden: 1 }),
      ]),
      ['1 rule was not evaluated: the Rules tab says why.', 'The allow list hides every row of 1 rule counted as passed: the Rules tab says which.'],
    ],
    [
      'a rule that cannot tell',
      accessResult([unmatched(rule('unsure', 'danger'), 'cannot tell', 3)], ['Role shop / huge']),
      [
        '1 rule that matched nothing cannot tell: netatlas kept only part of Role shop / huge.',
        'netatlas kept only part of Role shop / huge: a rule that matched may list less than there is.',
      ],
    ],
  ])("counts only the rules graded passed in the allow list's line, with %s", (_case, result, lines) => {
    expect(overviewOf(result).lines).toStrictEqual(lines);
  });

  // Eleven subjects named by danger rules, met from u-10 down to u-00: u-10 by two rules, every other by one, u-03 twice
  // by one rule, which counts once. The list holds ten: the most rules first, then by text, never by the order met, so
  // u-09, the last of the ties by text, is left out.
  it('names the ten subjects most danger rules name, the most first, then by text', () => {
    const users = Array.from({ length: 11 }, (_, i) => user(`u-${String(i).padStart(2, '0')}`));
    const result = accessResult([
      matched(rule('exec-pods', 'danger'), [...users.toReversed().map((u) => findingRow(u, [WIDE_ADMIN], [null])), findingRow(users[3] ?? null, [roleRef('shop', 'exec')], ['shop'])]),
      matched(rule('any-verb-pods', 'danger'), [findingRow(users[10] ?? null, [WIDE_ADMIN], [null])]),
    ]);

    expect(overviewOf(result).most).toStrictEqual([
      { kind: 'User', name: 'u-10', count: '2 danger' },
      { kind: 'User', name: 'u-00', count: '1 danger' },
      { kind: 'User', name: 'u-01', count: '1 danger' },
      { kind: 'User', name: 'u-02', count: '1 danger' },
      { kind: 'User', name: 'u-03', count: '1 danger' },
      { kind: 'User', name: 'u-04', count: '1 danger' },
      { kind: 'User', name: 'u-05', count: '1 danger' },
      { kind: 'User', name: 'u-06', count: '1 danger' },
      { kind: 'User', name: 'u-07', count: '1 danger' },
      { kind: 'User', name: 'u-08', count: '1 danger' },
    ]);
  });
});

// Findings, the Tree, Reach, Rules and a workload's Access tab each show what the evaluation kept only in part, named as
// the Overview names it: the part not kept may hold more than the page shows.
describe('the line every Access page shows of what netatlas kept only in part', () => {
  it.each<[string, readonly string[], string | null]>([
    ['nothing kept in part', [], null],
    ['one object', ['Role shop / huge'], 'netatlas kept only part of Role shop / huge: this page may show less than there is.'],
    ['two objects', ['Role shop / huge', 'RoleBinding shop / many'], 'netatlas kept only part of Role shop / huge and RoleBinding shop / many: this page may show less than there is.'],
    [
      '21 objects, by the first 20',
      Array.from({ length: 21 }, (_, i) => `Role shop / r-${String(i + 1).padStart(2, '0')}`),
      'netatlas kept only part of Role shop / r-01, Role shop / r-02, Role shop / r-03, Role shop / r-04, Role shop / r-05, Role shop / r-06, Role shop / r-07, Role shop / r-08, Role shop / r-09, Role shop / r-10, Role shop / r-11, Role shop / r-12, Role shop / r-13, Role shop / r-14, Role shop / r-15, Role shop / r-16, Role shop / r-17, Role shop / r-18, Role shop / r-19, Role shop / r-20 and 1 more: this page may show less than there is.',
    ],
  ])('with %s', (_case, cut, line) => {
    expect(keptInPartLine(accessResult([], cut))).toBe(line);
  });
});

describe('the Findings filters', () => {
  it.each<[string, Readonly<Record<string, string | string[] | undefined>>, AccessFilter]>([
    [
      'every filter, the search trimmed',
      { grade: 'danger', ns: ['shop', 'billing'], kind: 'Group', q: ' deploy ' },
      { grade: 'danger', namespaces: ['shop', 'billing'], kind: 'Group', query: 'deploy' },
    ],
    ['none', {}, { grade: null, namespaces: null, kind: null, query: '' }],
    // passed is a grade of the Rules tab: a rule that matched nothing has no rows to list here.
    ['a grade of a rule that matched nothing', { grade: 'passed' }, { grade: null, namespaces: null, kind: null, query: '' }],
    ['a kind no binding names as a subject', { kind: 'Pod' }, { grade: null, namespaces: null, kind: null, query: '' }],
    ['one namespace', { ns: 'shop' }, { grade: null, namespaces: ['shop'], kind: null, query: '' }],
  ])('read from the address: %s', (_case, params, expected) => {
    expect(accessFilter(params)).toStrictEqual(expected);
  });
});

describe('the Findings tab', () => {
  const OLD_READER = roleRef('shop', 'old-reader');
  /** Two rules matched, the second by an account cluster-wide, a group in billing, a user in shop and a role nothing binds. */
  const RESULT = accessResult([
    matched(RISKY_GET_SECRETS, [
      findingRow(CLIENT, [WIDE_ADMIN], [null]),
      findingRow(group('auditors'), [roleRef('billing', 'secret-reader')], ['billing']),
      findingRow(ALICE, [roleRef('shop', 'secret-reader')], ['shop'], ['db-password']),
      findingRow(null, [OLD_READER], []),
    ]),
    matched(OPEN_CLUSTER_WIDE, [findingRow(CLIENT, [WIDE_ADMIN], [null])]),
    unmatched(NON_EXISTING_ROLES),
  ]);
  const SECRETS_ROWS = [
    ['legacy / client', 'ClusterRole wide-admin', 'every namespace'],
    ['auditors', 'Role billing / secret-reader', 'billing'],
    ['alice', 'Role shop / secret-reader', 'shop'],
    [null, 'Role shop / old-reader', 'none'],
  ];
  const OPEN_ROWS = [['legacy / client', 'ClusterRole wide-admin', 'every namespace']];

  it('lists the rules that matched, danger first, each row in the order of its rule', () => {
    expect(tableOf(findings(RESULT))).toStrictEqual([
      ['subjects-with-open-cluster-wide-access', OPEN_ROWS],
      ['risky-get-secrets', SECRETS_ROWS],
    ]);
  });

  it("shows a rule's block with its words, each subject's notes, the names a role is narrowed to and a role nothing binds", () => {
    expect(findings(RESULT).blocks[1]).toStrictEqual<RuleBlock>({
      id: 'risky-get-secrets',
      grade: 'warning',
      title: 'Risky Roles/ClusterRoles allowing viewing specific secrets',
      info: 'Risky Roles/ClusterRoles allowing viewing specific secrets: review them.',
      label: 'Subjects of risky-get-secrets',
      counts: [],
      rows: [
        {
          subject: { kind: 'ServiceAccount', name: 'legacy / client', notes: [] },
          roles: 'ClusterRole wide-admin',
          namespaces: 'every namespace',
          names: null,
          workloads: { items: [], none: 'No workload runs as it now.' },
          // Kubescape's results were not read.
          kubescape: null,
        },
        {
          subject: { kind: 'Group', name: 'auditors', notes: ["A group's members are kept by your identity provider, which netatlas does not read."] },
          roles: 'Role billing / secret-reader',
          namespaces: 'billing',
          names: null,
          workloads: null,
          kubescape: null,
        },
        { subject: { kind: 'User', name: 'alice', notes: [] }, roles: 'Role shop / secret-reader', namespaces: 'shop', names: 'only db-password', workloads: null, kubescape: null },
        { subject: null, roles: 'Role shop / old-reader', namespaces: 'none', names: null, workloads: null, kubescape: null },
      ],
      // The rule also matched roles something binds.
      empty: null,
      more: null,
      hidden: null,
    });
  });

  it("joins a row's roles and its namespaces, every namespace first", () => {
    const result = accessResult([matched(RISKY_GET_SECRETS, [findingRow(sa('shop', 'deployer'), [roleRef('shop', 'deployer'), clusterRoleRef('view')], [null, 'billing', 'shop'])])]);

    expect([onlyRow(result)?.roles, onlyRow(result)?.namespaces]).toStrictEqual(['Role shop / deployer, ClusterRole view', 'every namespace, billing, shop']);
  });

  it.each<[string, Readonly<Record<string, string | string[]>>, unknown]>([
    ['Grade: danger keeps the rules graded danger', { grade: 'danger' }, [['subjects-with-open-cluster-wide-access', OPEN_ROWS]]],
    // A row granted in every namespace is granted in shop too; a role nothing binds grants in no namespace.
    [
      'Namespaces: shop keeps the rows granted in shop or in every namespace',
      { ns: 'shop' },
      [
        ['subjects-with-open-cluster-wide-access', OPEN_ROWS],
        [
          'risky-get-secrets',
          [
            ['legacy / client', 'ClusterRole wide-admin', 'every namespace'],
            ['alice', 'Role shop / secret-reader', 'shop'],
          ],
        ],
      ],
    ],
    ['Namespaces: billing and shop keeps the rows of either', { ns: ['billing', 'shop'] }, [['subjects-with-open-cluster-wide-access', OPEN_ROWS], ['risky-get-secrets', SECRETS_ROWS.slice(0, 3)]]],
    // A block with no row left is not shown.
    ['Subject kind: Group keeps the group rows, and a role nothing binds has no subject kind', { kind: 'Group' }, [['risky-get-secrets', [SECRETS_ROWS[1]]]]],
    [
      'Subject kind: ServiceAccount keeps the account rows',
      { kind: 'ServiceAccount' },
      [
        ['subjects-with-open-cluster-wide-access', OPEN_ROWS],
        ['risky-get-secrets', [SECRETS_ROWS[0]]],
      ],
    ],
    // The open rule's id says cluster-wide, so its every row stays; the secrets rule keeps the row whose role says it.
    [
      'Search for WIDE keeps the rows whose roles name it, in any case, and every row of a rule whose id holds it',
      { q: 'WIDE' },
      [
        ['subjects-with-open-cluster-wide-access', OPEN_ROWS],
        ['risky-get-secrets', [SECRETS_ROWS[0]]],
      ],
    ],
    ['Search for a part of a rule id keeps every row of that rule', { q: 'risky-get' }, [['risky-get-secrets', SECRETS_ROWS]]],
    ['Search for a part of a rule title keeps every row of that rule', { q: 'viewing specific' }, [['risky-get-secrets', SECRETS_ROWS]]],
    ["Search for a subject's name keeps its rows", { q: 'Alice' }, [['risky-get-secrets', [SECRETS_ROWS[2]]]]],
    ['Search for a role nothing binds keeps its row', { q: 'old-reader' }, [['risky-get-secrets', [SECRETS_ROWS[3]]]]],
  ])('%s', (_case, params, expected) => {
    expect(tableOf(findings(RESULT, params))).toStrictEqual(expected);
  });

  it('says no finding matches when the filters leave no row', () => {
    const view = findings(RESULT, { q: 'nothing-matches' });

    expect([view.blocks, view.empty]).toStrictEqual([[], 'No finding matches these filters.']);
  });

  it('says no rule matched a Role or binding of the cluster when none did', () => {
    const view = findings(accessResult([unmatched(RISKY_GET_SECRETS), notEvaluated(NON_EXISTING_ROLES, 'off')]));

    expect([view.blocks, view.empty]).toStrictEqual([[], "No rule of Krane's matches a Role or binding of atlas-b."]);
  });

  // A row of every namespace is kept whatever is chosen, so every namespace is no choice of its own.
  it('offers the namespaces the rows name, by name', () => {
    expect(findings(RESULT).namespaces).toStrictEqual(['billing', 'shop']);
  });

  it('offers every namespace the rows name while one is chosen', () => {
    expect(findings(RESULT, { ns: 'shop' }).namespaces).toStrictEqual(['billing', 'shop']);
  });

  it('says nothing above the blocks while a block is shown', () => {
    expect(findings(RESULT).empty).toBe(null);
  });

  // The page shows a name as text; netatlas's reader has already put U+FFFD in place of a direction control.
  it("gives a subject's name as written, markup and a replaced direction control alike", () => {
    const result = accessResult([matched(RISKY_GET_SECRETS, [findingRow(MARKUP_USER, [roleRef('access-example', 'secret-reader')], ['access-example']), findingRow(REVERSED_USER, [roleRef('access-example', 'secret-reader')], ['access-example'])])]);

    expect(findings(result).blocks[0]?.rows.map((r: BlockRow) => r.subject)).toStrictEqual<(SubjectCell | null)[]>([
      { kind: 'User', name: '<b>access-example-user</b>', notes: [] },
      { kind: 'User', name: 'access-example-�resu', notes: [] },
    ]);
  });

  it("gives a role's name as written", () => {
    const result = accessResult([matched(RISKY_GET_SECRETS, [findingRow(null, [clusterRoleRef('<i>reader</i>')], [])])]);

    expect(onlyRow(result)?.roles).toBe('ClusterRole <i>reader</i>');
  });

  // A role may narrow to a thousand names of 253 characters: a row names the first five, as the row holds them.
  it.each<[number, string]>([
    [5, 'only secret-000, secret-001, secret-002, secret-003, secret-004'],
    [6, 'only secret-000, secret-001, secret-002, secret-003, secret-004 and 1 more'],
    [1000, 'only secret-000, secret-001, secret-002, secret-003, secret-004 and 995 more'],
  ])('names the first five of %i names a role is narrowed to', (count, names) => {
    const narrowed = Array.from({ length: count }, (_, i) => `secret-${String(i).padStart(3, '0')}`);

    expect(onlyRow(accessResult([matched(RISKY_GET_SECRETS, [findingRow(ALICE, [roleRef('shop', 'secret-reader')], ['shop'], narrowed)])]))?.names).toBe(names);
  });
});

describe("a group's members", () => {
  // Twelve workloads, five of them in shop, each running as its own account.
  const TWELVE: ClusterResources = withPods(
    SHOP,
    workload('shop', 'deployer'),
    workload('shop', 'web'),
    workload('billing', 'migrate'),
    workload('access-example', 'wide-client', 'wide'),
    workload('access-example', 'unbound-client', 'unbound'),
  );
  const NONE_IN_SHOP: ClusterResources = { ...SHOP, pods: SHOP.pods.filter((p) => p.namespace !== 'shop') };
  const PODS_REFUSED: ClusterResources = { ...TWELVE, readErrors: refused('pods') };

  // Kubernetes makes these groups itself, so who belongs is known; the count is of workloads, never a list of them.
  it.each<[string, string, ClusterResources, readonly string[]]>([
    ['a group of the identity provider', 'auditors', TWELVE, ["A group's members are kept by your identity provider, which netatlas does not read."]],
    ['every service account', 'system:serviceaccounts', TWELVE, ['Every service account is a member: 12 workloads run as one.']],
    ['every service account while the pods were not read', 'system:serviceaccounts', PODS_REFUSED, ['Every service account is a member.']],
    ["the service accounts of shop", 'system:serviceaccounts:shop', TWELVE, ['Every service account of shop is a member: 5 workloads run as one.']],
    ['the service accounts of shop, where no workload runs', 'system:serviceaccounts:shop', NONE_IN_SHOP, ['Every service account of shop is a member: 0 workloads run as one.']],
    ['every signed-in user', 'system:authenticated', TWELVE, ['Every signed-in user and every service account is a member: 12 workloads run as a service account.']],
    ['every request with no credentials', 'system:unauthenticated', TWELVE, ['Every request that carries no credentials is a member.']],
    ['the group Kubernetes grants every right', 'system:masters', TWELVE, ['Kubernetes grants this group every right, whatever its bindings say.']],
  ])('%s', (_case, name, resources, notes) => {
    const result = accessResult([matched(OPEN_CLUSTER_WIDE, [findingRow(group(name), [WIDE_ADMIN], [null])])]);

    expect(onlyRow(result, atlasB(resources))?.subject).toStrictEqual<SubjectCell>({ kind: 'Group', name, notes });
  });
});

describe('the workloads that run as an account', () => {
  const REC = 'shop/Deployment/recommender';
  /** recommender behind a load balancer and a node port, both sure. */
  const TWO_WAYS = waysIn([
    wayIn({ kind: 'load-balancer', id: 'load-balancer/shop/recommender', namespace: 'shop', object: 'Service shop / recommender' }, { address: ['10.0.0.7, private address'], ports: ['TCP 8080'], from: ['any address'], behind: [behindOf(REC)] }),
    wayIn({ kind: 'node-port', id: 'node-port/shop/recommender', namespace: 'shop', object: 'Service shop / recommender' }, { address: ["every node's address, port 31080"], ports: ['TCP 31080'], from: ['any address'], behind: [behindOf(REC)] }),
  ]);

  // recommender is selected by no policy and its findings were not read, so it is open and exposed, never vulnerable.
  it("lists each workload with the marks of its row in the Workloads list, linked to its Access tab, or says none runs as it", () => {
    const result = accessResult([matched(RISKY_GET_SECRETS, [findingRow(sa('shop', 'recommender'), [WIDE_ADMIN], [null]), findingRow(sa('shop', 'nobody'), [WIDE_ADMIN], [null])])]);

    expect(findings(result, {}, atlasB(SHOP), TWO_WAYS).blocks[0]?.rows.map((r: BlockRow) => r.workloads)).toStrictEqual([
      { items: [{ text: 'shop / recommender', href: '/workloads/atlas-b/shop/Deployment/recommender/access', marks: ['open', 'exposed'] }], none: null },
      { items: [], none: 'No workload runs as it now.' },
    ]);
  });

  it('gives no workloads to a User or a Group, whose workloads netatlas cannot tell', () => {
    const result = accessResult([matched(RISKY_GET_SECRETS, [findingRow(ALICE, [WIDE_ADMIN], [null]), findingRow(AUDITORS, [WIDE_ADMIN], [null])])]);

    expect(findings(result).blocks[0]?.rows.map((r: BlockRow) => r.workloads)).toStrictEqual([null, null]);
  });

  // Kubernetes signs an account in as system:serviceaccount:<namespace>:<name>, so a User of that name is the account:
  // its row lists the account's workloads, and the subject stays as the binding writes it.
  it('lists the workloads of the account a User named as that account is', () => {
    const result = accessResult([matched(RISKY_GET_SECRETS, [findingRow(user('system:serviceaccount:shop:recommender'), [WIDE_ADMIN], [null])])]);
    const row = onlyRow(result, atlasB(SHOP), TWO_WAYS);

    expect([row?.subject, row?.workloads]).toStrictEqual([
      { kind: 'User', name: 'system:serviceaccount:shop:recommender', notes: [] },
      { items: [{ text: 'shop / recommender', href: '/workloads/atlas-b/shop/Deployment/recommender/access', marks: ['open', 'exposed'] }], none: null },
    ]);
  });

  // Without the pods netatlas cannot tell which workloads run as an account: never none.
  it.each<[string, SubjectInfo]>([
    ['an account', sa('shop', 'recommender')],
    ['a User named as an account', user('system:serviceaccount:shop:recommender')],
  ])('gives no workloads to %s while the pods are refused', (_case, subject) => {
    const result = accessResult([matched(RISKY_GET_SECRETS, [findingRow(subject, [WIDE_ADMIN], [null])])]);

    expect(onlyRow(result, atlasB({ ...SHOP, pods: [], readErrors: refused('pods') }))?.workloads).toBe(null);
  });
});

describe("Kubescape's RBAC record of an account", () => {
  const DEPLOYER: SubjectInfo = sa('shop', 'deployer');
  const RESOURCES = withPods(SHOP, workload('shop', 'deployer'));
  const readWith = (...records: readonly unknown[]): ClusterSnapshot => atlasB(RESOURCES, { findings: { state: 'read', at: NOW, data: findingsData([], records) } });
  const kubescapeOf = (s: ClusterSnapshot) => onlyRow(accessResult([matched(RISKY_GET_SECRETS, [findingRow(DEPLOYER, [WIDE_ADMIN], [null])])]), s)?.kubescape;

  it.each<[string, ClusterSnapshot, string | null]>([
    ['names the failed controls in order', readWith(rbacRecordOf('shop', 'deployer', ['C-0034', 'C-0015'])), "Kubescape's RBAC record of shop / deployer: failed C-0015, C-0034."],
    ['says when no control failed', readWith(rbacRecordOf('shop', 'deployer', [])), "Kubescape's RBAC record of shop / deployer: no failed control."],
    ['says nothing while Kubescape was not read', atlasB(RESOURCES), null],
    ['says nothing when no record names the account', readWith(rbacRecordOf('shop', 'other', ['C-0034'])), null],
  ])('%s', (_case, s, expected) => {
    expect(kubescapeOf(s)).toBe(expected);
  });

  it('names the record of the account a User named as that account is', () => {
    const row = onlyRow(accessResult([matched(RISKY_GET_SECRETS, [findingRow(user('system:serviceaccount:shop:deployer'), [WIDE_ADMIN], [null])])]), readWith(rbacRecordOf('shop', 'deployer', ['C-0034'])));

    expect(row?.kubescape).toBe("Kubescape's RBAC record of shop / deployer: failed C-0034.");
  });
});

describe("a rule's block", () => {
  const rowsOf = (count: number) => Array.from({ length: count }, (_, i) => findingRow(sa('shop', `account-${String(i).padStart(3, '0')}`), [WIDE_ADMIN], [null]));
  const blockOf = (result: AccessResult): RuleBlock | undefined => findings(result).blocks[0];

  // The rows kept are the first in the rule's order: account-200 and account-201 are left out.
  it.each<[number, number, string | null]>([
    [200, 200, null],
    [201, 200, 'and 1 more row. Search or the filters narrow them.'],
    [202, 200, 'and 2 more rows. Search or the filters narrow them.'],
  ])('of %i rows shows the first %i and names the rest', (rows, shown, more) => {
    const block = blockOf(accessResult([matched(RISKY_GET_SECRETS, rowsOf(rows))]));

    expect([block?.rows.length, block?.rows[0]?.subject?.name, block?.rows.at(-1)?.subject?.name, block?.more]).toStrictEqual([shown, 'shop / account-000', 'shop / account-199', more]);
  });

  it.each<[number, string | null]>([
    [0, null],
    [1, 'The allow list hides 1 row of this rule.'],
    [2, 'The allow list hides 2 rows of this rule.'],
  ])('with %i rows hidden by the allow list says so', (hidden, expected) => {
    expect(blockOf(accessResult([matched(RISKY_GET_SECRETS, rowsOf(1), { hidden })]))?.hidden).toBe(expected);
  });

  it('of the rule on namespaces with many subjects counts the subjects of each namespace it names', () => {
    const result = accessResult([
      matched(MANY_SUBJECTS, rowsOf(1), {
        counts: [
          { scope: 'shop', subjects: 5 },
          { scope: null, subjects: 7 },
        ],
      }),
    ]);

    expect(blockOf(result)?.counts).toStrictEqual(['Namespace shop: 5 subjects.', 'Every namespace: 7 subjects.']);
  });

  // A role nothing binds grants no one anything yet; Krane lists it, since its query returns roles, not subjects.
  it('of a rule that matched only roles nothing binds says no subject matches it', () => {
    const block = blockOf(accessResult([matched(RISKY_ATTACH_PODS, [findingRow(null, [roleRef('shop', 'attacher')], [])])]));

    expect([block?.empty, block?.rows]).toStrictEqual<[string | null | undefined, BlockRow[] | undefined]>([
      'No subject matches this rule.',
      [{ subject: null, roles: 'Role shop / attacher', namespaces: 'none', names: null, workloads: null, kubescape: null }],
    ]);
  });

  // Whether no subject matches is decided from all the rule's rows, so a search never makes the block say it.
  it('of a rule that matched a bound role too says nothing of it when a search leaves only the unbound role', () => {
    const result = accessResult([matched(RISKY_ATTACH_PODS, [findingRow(sa('shop', 'deployer'), [roleRef('shop', 'debugger')], ['shop']), findingRow(null, [roleRef('shop', 'attacher')], [])])]);
    const block = findings(result, { q: 'attacher' }).blocks[0];

    expect([block?.empty, block?.rows.map((r: BlockRow) => r.roles)]).toStrictEqual([null, ['Role shop / attacher']]);
  });
});

// A block lists at most 200 rows and names the rest, but netatlas knows how many rows match, so the count of findings is
// that number, never "or more".
describe('how many findings match the filters', () => {
  const rowsOf = (count: number) => Array.from({ length: count }, (_, i) => findingRow(sa('shop', `account-${String(i).padStart(3, '0')}`), [WIDE_ADMIN], [null]));

  it.each<[string, number]>([
    ['a block that lists every row', 200],
    ['a block that names more rows than it lists', 212],
  ])('%s', (_case, rows) => {
    expect(findings(accessResult([matched(RISKY_GET_SECRETS, rowsOf(rows))])).matched).toBe(rows);
  });

  it('counts the matching rows of every block', () => {
    expect(findings(accessResult([matched(RISKY_GET_SECRETS, rowsOf(1)), matched(OPEN_CLUSTER_WIDE, rowsOf(201))])).matched).toBe(202);
  });

  // The rows the page lists are the first 200 and the count is all of them: the sentence says what the page names.
  it('says 212 findings match, with no "or more", and the block lists 200 and names the rest', () => {
    const view = findings(accessResult([matched(RISKY_GET_SECRETS, rowsOf(212))]));
    expect([countSentence(view.matched, { one: 'finding', many: 'findings', by: 'these filters' }, false, view.empty ?? ''), view.blocks[0]?.rows.length, view.blocks[0]?.more]).toStrictEqual([
      '212 findings match these filters.',
      200,
      'and 12 more rows. Search or the filters narrow them.',
    ]);
  });

  it('counts only the rows a search leaves', () => {
    expect(findings(accessResult([matched(RISKY_GET_SECRETS, rowsOf(201))]), { q: 'account-005' }).matched).toBe(1);
  });

  it('counts none when no rule matched', () => {
    expect(findings(accessResult([unmatched(RISKY_GET_SECRETS)])).matched).toBe(0);
  });
});

describe('the Rules tab', () => {
  const PSP = accessRule('subjects-with-privileged-psp-not-scoped-to-ns', 'Subjects with privileged PSP access', 'danger', { kind: 'not-evaluated', reason: 'psp' });
  const GRAPH = accessRule('team-graph-check', 'Team graph check', 'warning', { kind: 'not-evaluated', reason: 'query' }, { from: 'custom' });
  const EXAMPLE = accessRule('example-rule', 'Example rule', 'danger', { kind: 'not-evaluated', reason: 'query' }, { on: false, offBy: 'krane' });
  const MANY_OFF = { ...MANY_SUBJECTS, on: false, offBy: 'custom' as const, from: 'krane-changed' as const };
  // A custom rule changed this rule's info, and Krane's file still turns it off.
  const LIST_SECRETS_OFF = accessRule('risky-list-secrets', 'Risky list secrets', 'warning', { kind: 'risky-role', matchRules: [] }, { on: false, offBy: 'krane', from: 'krane-changed' });
  const UNSURE = accessRule('risky-exec-pods', 'Risky exec', 'danger', { kind: 'risky-role', matchRules: [] });

  // Every rule, in the order of the rule set: Krane's file, then the custom rules.
  it("lists every rule with its grade, whether it is on, where it comes from and why it was not evaluated", () => {
    const result = accessResult(
      [
        notEvaluated(PSP, 'psp'),
        notEvaluated(EXAMPLE, 'off'),
        notEvaluated(MANY_OFF, 'off'),
        notEvaluated(LIST_SECRETS_OFF, 'off'),
        matched(RISKY_ATTACH_PODS, [findingRow(null, [roleRef('shop', 'attacher')], [])]),
        unmatched(RISKY_GET_SECRETS, 'passed', 2),
        unmatched(NON_EXISTING_ROLES),
        unmatched(UNSURE, 'cannot tell'),
        notEvaluated(GRAPH, 'query'),
      ],
      ['Role shop / huge'],
    );

    expect(rulesRows(result)).toStrictEqual<RulesRow[]>([
      { id: 'subjects-with-privileged-psp-not-scoped-to-ns', grade: 'danger', on: 'on', from: "Krane's file", why: 'PodSecurityPolicy was removed in Kubernetes 1.25.' },
      { id: 'example-rule', grade: 'danger', on: 'off', from: "Krane's file", why: "Krane's file turns it off." },
      { id: 'namespaces-with-many-subjects', grade: 'info', on: 'off', from: "Krane's file, changed by this install's custom rules", why: "This install's custom rules turn it off." },
      { id: 'risky-list-secrets', grade: 'warning', on: 'off', from: "Krane's file, changed by this install's custom rules", why: "Krane's file turns it off." },
      { id: 'risky-attach-pods', grade: 'danger', on: 'on', from: "Krane's file", why: '' },
      { id: 'risky-get-secrets', grade: 'passed, 2 hidden by the allow list', on: 'on', from: "Krane's file", why: '' },
      { id: 'subjects-with-non-existing-roles', grade: 'passed', on: 'on', from: "Krane's file", why: '' },
      { id: 'risky-exec-pods', grade: 'cannot tell', on: 'on', from: "Krane's file", why: '' },
      { id: 'team-graph-check', grade: 'warning', on: 'on', from: "this install's custom rules", why: 'netatlas does not run graph queries or Ruby, so it did not evaluate team-graph-check.' },
    ]);
  });
});

describe("a workload's Access tab", () => {
  const WIDE_ADMIN_ROLE = clusterRole('wide-admin', [[['*'], ['*'], ['*']]]);
  const DEPLOYER = 'shop/Deployment/deployer';
  /** deployer's account holds wide-admin cluster-wide beside legacy / client, and every account of shop a role that does not exist. */
  const TAB_CLUSTER: ClusterResources = {
    // rollout's two templates run as a and b, as during a rollout that changes the account.
    ...withPods(SHOP, workload('shop', 'deployer'), workload('shop', 'rollout', 'a'), workload('shop', 'rollout', 'b').map((p) => ({ ...p, name: 'rollout-7f8e9d6c5-r5t6y' }))),
    rbac: rbacOf(
      WIDE_ADMIN_ROLE,
      clusterRoleBinding('wide', WIDE_ADMIN_ROLE, [sa('shop', 'deployer'), CLIENT]),
      roleBinding('shop', 'missing', { kind: 'Role', name: 'no-such-role' }, [group('system:serviceaccounts:shop')]),
    ),
  };
  const SET: AccessRuleSet = { rules: [OPEN_CLUSTER_WIDE, NON_EXISTING_ROLES], allow: NO_ALLOW_LIST };

  // Of every row of each rule, only those naming the workload's account or a group the account belongs to.
  it("lists the rows of the rules that name the workload's account or a group it belongs to", () => {
    const tab = accessTab(atlasB(TAB_CLUSTER), SET, DEPLOYER, NO_WAYS);

    expect([tab.state.kind, tab.lead, tab.blocks, tab.empty]).toStrictEqual<unknown[]>([
      'read',
      'Runs as ServiceAccount shop / deployer',
      [
        {
          id: 'subjects-with-open-cluster-wide-access',
          grade: 'danger',
          title: 'Subjects with too open cluster-wide access',
          info: 'Subjects with too open cluster-wide access: review them.',
          label: 'Subjects of subjects-with-open-cluster-wide-access',
          counts: [],
          rows: [
            {
              subject: { kind: 'ServiceAccount', name: 'shop / deployer', notes: [] },
              roles: 'ClusterRole wide-admin',
              namespaces: 'every namespace',
              names: null,
              workloads: { items: [{ text: 'shop / deployer', href: '/workloads/atlas-b/shop/Deployment/deployer/access', marks: ['open'] }], none: null },
              kubescape: null,
            },
          ],
          empty: null,
          more: null,
          hidden: null,
        },
        {
          id: 'subjects-with-non-existing-roles',
          grade: 'warning',
          title: 'Subjects associated with non-existing roles',
          info: 'Subjects associated with non-existing roles: review them.',
          label: 'Subjects of subjects-with-non-existing-roles',
          counts: [],
          rows: [
            {
              // frontend, cart, recommender, deployer and rollout run in shop.
              subject: { kind: 'Group', name: 'system:serviceaccounts:shop', notes: ['Every service account of shop is a member: 5 workloads run as one.'] },
              roles: 'Role shop / no-such-role',
              namespaces: 'shop',
              names: null,
              workloads: null,
              kubescape: null,
            },
          ],
          empty: null,
          more: null,
          hidden: null,
        },
      ],
      null,
    ]);
  });

  it('names each account its pods run as', () => {
    expect(accessTab(atlasB(TAB_CLUSTER), SET, 'shop/Deployment/rollout', NO_WAYS).lead).toBe('Runs as ServiceAccount shop / a and ServiceAccount shop / b');
  });

  // Only the cluster-wide rule is read here, and it names deployer and legacy / client alone.
  it.each<[string, ClusterResources, string, string]>([
    [
      'two accounts',
      TAB_CLUSTER,
      'shop/Deployment/rollout',
      "No rule of Krane's names ServiceAccount shop / a or ServiceAccount shop / b, or a group one of them belongs to.",
    ],
    [
      'three accounts',
      withPods(TAB_CLUSTER, workload('shop', 'trio', 'a'), workload('shop', 'trio', 'b').map((p) => ({ ...p, name: 'trio-2' })), workload('shop', 'trio', 'c').map((p) => ({ ...p, name: 'trio-3' }))),
      'shop/Deployment/trio',
      "No rule of Krane's names ServiceAccount shop / a, ServiceAccount shop / b or ServiceAccount shop / c, or a group one of them belongs to.",
    ],
  ])("says no rule names any of the workload's %s or a group one of them belongs to", (_case, resources, id, empty) => {
    expect(accessTab(atlasB(resources), { rules: [OPEN_CLUSTER_WIDE], allow: NO_ALLOW_LIST }, id, NO_WAYS).empty).toBe(empty);
  });

  // The example's allow list hides the second secret reader's row: a row it hid may have named the account.
  it("says no rule names the workload's account or its groups, apart from what the allow list hides", () => {
    const tab = accessTab(ACCESS_EXAMPLE_SNAPSHOT, EXAMPLE_SET, 'access-example/Deployment/unbound-client', NO_WAYS);

    expect([tab.state.kind, tab.lead, tab.blocks, tab.empty]).toStrictEqual([
      'read',
      'Runs as ServiceAccount access-example / unbound',
      [],
      "No rule of Krane's names ServiceAccount access-example / unbound or a group it belongs to, apart from what this install's allow list hides.",
    ]);
  });

  // The allow list speaks only when it holds a name: a list of no name hides nothing.
  it.each<[string, AccessRuleSet['allow'], string, string]>([
    ['no allow list, one account', NO_ALLOW_LIST, 'shop/Deployment/loner', "No rule of Krane's names ServiceAccount shop / loner or a group it belongs to."],
    [
      'an allow list of one name, one account',
      { ...NO_ALLOW_LIST, common: { 'some-rule': { whitelist_subject_names: ['someone'] } } },
      'shop/Deployment/loner',
      "No rule of Krane's names ServiceAccount shop / loner or a group it belongs to, apart from what this install's allow list hides.",
    ],
    [
      'an allow list of one name in one cluster, two accounts',
      { ...NO_ALLOW_LIST, cluster: { 'atlas-a': { 'some-rule': { whitelist_role_names: ['some-role'] } } } },
      'shop/Deployment/rollout',
      "No rule of Krane's names ServiceAccount shop / a or ServiceAccount shop / b, or a group one of them belongs to, apart from what this install's allow list hides.",
    ],
    ['an allow list of empty lists, one account', { ...NO_ALLOW_LIST, global: { whitelist_role_names: [] } }, 'shop/Deployment/loner', "No rule of Krane's names ServiceAccount shop / loner or a group it belongs to."],
  ])('with %s, says what the allow list may hide', (_case, allow, id, empty) => {
    expect(accessTab(atlasB(withPods(TAB_CLUSTER, workload('shop', 'loner'))), { rules: [OPEN_CLUSTER_WIDE], allow }, id, NO_WAYS).empty).toBe(empty);
  });

  // Kubernetes signs an account in as system:serviceaccount:<namespace>:<name>: a binding to the User of that name grants
  // the account, and the row reads as the binding writes it.
  it('lists the rows of a User named as the account its pods run as', () => {
    const ciAdmin = clusterRole('ci-admin', [[['*'], ['*'], ['*']]]);
    const r = withPods({ ...SHOP, rbac: rbacOf(ciAdmin, clusterRoleBinding('ci-admin', ciAdmin, [user('system:serviceaccount:shop:ci')])) }, workload('shop', 'ci-runner', 'ci'));
    const tab = accessTab(atlasB(r), { rules: [OPEN_CLUSTER_WIDE], allow: NO_ALLOW_LIST }, 'shop/Deployment/ci-runner', NO_WAYS);

    expect([tab.lead, tab.blocks.map((b: RuleBlock) => [b.id, b.rows.map((row: BlockRow) => [row.subject, row.roles, row.workloads?.items.map((w) => w.text) ?? null])]), tab.empty]).toStrictEqual([
      'Runs as ServiceAccount shop / ci',
      [['subjects-with-open-cluster-wide-access', [[{ kind: 'User', name: 'system:serviceaccount:shop:ci', notes: [] }, 'ClusterRole ci-admin', ['shop / ci-runner']]]]],
      null,
    ]);
  });

  // The account comes from the pods, which netatlas read, so the tab still says what the workload runs as.
  it('says which kind was refused and still names the account', () => {
    const tab = accessTab(atlasB({ ...TAB_CLUSTER, readErrors: refused('clusterrolebindings') }), SET, DEPLOYER, NO_WAYS);

    // The state's sentence stands alone: no rule was read, so no line says none names the account.
    expect([tab.state, tab.lead, tab.blocks, tab.empty]).toStrictEqual([
      { kind: 'refused', lines: ["Cannot read ClusterRoleBindings: netatlas's role does not allow it. Access lists nothing without all four."] },
      'Runs as ServiceAccount shop / deployer',
      [],
      null,
    ]);
  });
});

