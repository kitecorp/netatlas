import { describe, expect, it } from 'vitest';
import { type AllowList, NO_ALLOW_LIST } from '@/model/access-allow-list';
import { type AccessResult, evaluateAccess, type RoleMatcher, type RuleResult } from '@/model/access-evaluate';
import { roleGrants } from '@/model/access-match';
import { KIND_DEFAULTS, rbacOf, role, roleBinding, type RuleRow, sa, user } from '@/model/fixtures/rbac';
import { parseRuleFile, type RuleFile } from '@/model/krane-rules';
import type { BindingInfo, RbacObjects, RoleInfo } from '@/model/types';
import { kraneRules } from './krane-rules.fixture';

// Krane's rules, read from the file netatlas carries, evaluated against Roles and bindings.

const allowList = (common: AllowList['common']): AllowList => ({ ...NO_ALLOW_LIST, common });

function evaluated(rbac: RbacObjects, allow: AllowList = NO_ALLOW_LIST, custom: RuleFile | null = null, matcher?: RoleMatcher): AccessResult {
  return evaluateAccess(rbac, { rules: kraneRules(custom), allow }, 'atlas-b', matcher);
}

/** The result of the rule with this id, or the row stops naming it. */
function resultOf(access: AccessResult, id: string): RuleResult {
  const result = access.results.find((r) => r.rule.id === id);
  if (result === undefined) throw new Error(`no result for ${id}`);
  return result;
}

/** The outcome and the grade of one rule against these objects. */
const outcomeOf = (id: string, objects: readonly (RoleInfo | BindingInfo)[], allow: AllowList = NO_ALLOW_LIST) => {
  const result = resultOf(evaluated(rbacOf(...objects), allow), id);
  return [result.outcome, result.grade];
};

const GET_SECRETS: RuleRow = [[''], ['secrets'], ['get']];
const DEPLOYER = sa('shop', 'deployer');

describe('rules netatlas does not evaluate', () => {
  // A custom rule written as a graph query, as in Krane's documentation.
  const TEAM_QUERY = [
    'rules:',
    '  - id: team-graph-check',
    "    group_title: Subjects a team's query names",
    "    severity: ':warning'",
    '    info: An example.',
    "    query: 'MATCH (s:Subject) RETURN s.name'",
    "    writer: 'result.name'",
    '',
  ].join('\n');

  // None of them is graded: a rule not evaluated is never passed.
  it.each<[string, string, string]>([
    ['the PodSecurityPolicy rule, which Kubernetes no longer has', 'subjects-with-privileged-psp-not-scoped-to-ns', 'psp'],
    ["Krane's example, which its file turns off", 'example-rule', 'off'],
    ['a custom rule written as a query', 'team-graph-check', 'query'],
  ])('%s is listed with the reason, and no grade', (_name, id, reason) => {
    const custom = parseRuleFile(TEAM_QUERY);
    if ('error' in custom) throw new Error(`parseRuleFile refused the text: ${custom.error}`);
    const result = resultOf(evaluated(rbacOf(), NO_ALLOW_LIST, custom), id);

    expect([result.outcome, result.grade]).toStrictEqual([{ kind: 'not-evaluated', reason }, null]);
  });
});

describe('the allow list', () => {
  const SECRET_READER = role('shop', 'secret-reader', [GET_SECRETS]);
  const ALLOWED_SECRET_READER = role('shop', 'allowed-secret-reader', [GET_SECRETS]);
  const READERS = [
    SECRET_READER,
    ALLOWED_SECRET_READER,
    roleBinding('shop', 'secret-reader', SECRET_READER, [sa('shop', 'reader')]),
    roleBinding('shop', 'allowed-secret-reader', ALLOWED_SECRET_READER, [sa('shop', 'allowed-reader')]),
  ];

  it('hides a role it names from the rule on getting secrets, and counts it', () => {
    const allow = allowList({ 'risky-get-secrets': { whitelist_role_names: ['allowed-secret-reader'] } });

    expect(outcomeOf('risky-get-secrets', READERS, allow)).toStrictEqual([
      {
        kind: 'matched',
        rows: [{ subject: sa('shop', 'reader'), roles: [{ kind: 'Role', namespace: 'shop', name: 'secret-reader' }], scopes: ['shop'], resourceNames: [] }],
        hidden: 1,
        counts: [],
      },
      'warning',
    ]);
  });

  it('hiding every role that matched leaves the rule passed, with what it hid counted', () => {
    const allow = allowList({ 'risky-get-secrets': { whitelist_role_names: ['allowed-secret-reader', 'secret-reader'] } });

    expect(outcomeOf('risky-get-secrets', READERS, allow)).toStrictEqual([{ kind: 'none', hidden: 2 }, 'passed']);
  });

  // Krane's queries compare a subject's name alone, so one name hides a ServiceAccount of any namespace and a User.
  it('hides each subject of a name it holds from the rule on managing RBAC, and counts them', () => {
    const writer = role('shop', 'rbac-writer', [[['rbac.authorization.k8s.io'], ['rolebindings'], ['create']]]);
    const allow = allowList({ 'subjects-with-rbac-management': { whitelist_subject_names: ['deployer'] } });

    expect(outcomeOf('subjects-with-rbac-management', [writer, roleBinding('shop', 'rbac-writer', writer, [DEPLOYER, user('deployer')])], allow)).toStrictEqual([
      { kind: 'none', hidden: 2 },
      'passed',
    ]);
  });

  // The risky-role query reads the allow list's role names alone.
  it('hides no subject from the rule on getting secrets', () => {
    const allow = allowList({ 'risky-get-secrets': { whitelist_subject_names: ['deployer'] } });

    expect(outcomeOf('risky-get-secrets', [SECRET_READER, roleBinding('shop', 'secret-reader', SECRET_READER, [DEPLOYER])], allow)).toStrictEqual([
      {
        kind: 'matched',
        rows: [{ subject: DEPLOYER, roles: [{ kind: 'Role', namespace: 'shop', name: 'secret-reader' }], scopes: ['shop'], resourceNames: [] }],
        hidden: 0,
        counts: [],
      },
      'warning',
    ]);
  });

  // The query for subjects of roles that do not exist reads no allow list.
  it('hides no subject from the rule on roles that do not exist', () => {
    const allow = allowList({ 'subjects-with-non-existing-roles': { whitelist_subject_names: ['deployer'] } });

    expect(outcomeOf('subjects-with-non-existing-roles', [roleBinding('shop', 'x', { kind: 'Role', name: 'no-such-role' }, [DEPLOYER])], allow)).toStrictEqual([
      {
        kind: 'matched',
        rows: [{ subject: DEPLOYER, roles: [{ kind: 'Role', namespace: 'shop', name: 'no-such-role' }], scopes: ['shop'], resourceNames: [] }],
        hidden: 0,
        counts: [],
      },
      'warning',
    ]);
  });
});

describe('a risky-role rule', () => {
  // Krane's query returns roles, not subjects, so a role nothing binds is listed too.
  it('lists a role that grants it and that nothing binds, with no subject', () => {
    expect(outcomeOf('risky-get-secrets', [role('shop', 'old-reader', [GET_SECRETS])])).toStrictEqual([
      { kind: 'matched', rows: [{ subject: null, roles: [{ kind: 'Role', namespace: 'shop', name: 'old-reader' }], scopes: [], resourceNames: [] }], hidden: 0, counts: [] },
      'warning',
    ]);
  });

  it("leaves out a role Kubernetes made, such as kind's job controller, which creates jobs", () => {
    expect(outcomeOf('risky-create-jobs', KIND_DEFAULTS)).toStrictEqual([{ kind: 'none', hidden: 0 }, 'passed']);
  });
});

// A role kept only in part may hold a rule netatlas did not keep: a rule that matched nothing cannot be sure of it.
describe('Roles and bindings kept only in part', () => {
  const HUGE = role('shop', 'huge', [[['apps'], ['deployments'], ['get']]], { cut: true });

  it('make a rule that matched nothing cannot tell, and are named', () => {
    const access = evaluated(rbacOf(HUGE));

    expect([resultOf(access, 'risky-get-secrets').grade, access.cut]).toStrictEqual(['cannot tell', ['Role shop / huge']]);
  });

  // A binding kept only in part may name a subject netatlas did not keep: the rules on subjects cannot be sure of it.
  it('make a rule that matched nothing cannot tell when the object is a binding of 1,001 subjects, and name it', () => {
    const podReader = role('shop', 'pod-reader', [[[''], ['pods'], ['get']]]);
    const access = evaluated(rbacOf(podReader, roleBinding('shop', 'many', podReader, [DEPLOYER], { cut: true })));

    expect([resultOf(access, 'subjects-with-open-cluster-wide-access').grade, resultOf(access, 'risky-get-secrets').grade, access.cut]).toStrictEqual([
      'cannot tell',
      'cannot tell',
      ['RoleBinding shop / many'],
    ]);
  });

  it('leave a rule that matched another role graded by its severity', () => {
    const access = evaluated(rbacOf(HUGE, role('shop', 'secret-reader', [GET_SECRETS])));

    expect([resultOf(access, 'risky-get-secrets').grade, access.cut]).toStrictEqual(['warning', ['Role shop / huge']]);
  });
});

// Each role is matched once against each risky-role rule, however many bindings name it: the cost of a snapshot grows
// with its roles, never with its bindings. The matcher the evaluation is given counts the calls to the real one.
describe('the cost of evaluating a cluster', () => {
  const RULES: readonly RuleRow[] = [GET_SECRETS, ...Array.from({ length: 19 }, (_, i): RuleRow => [['example.com'], [`widgets-${i}`], ['get']])];
  const ROLES = Array.from({ length: 2_000 }, (_, i) => role('shop', `role-${i}`, RULES));
  const bindings = (count: number) => Array.from({ length: count }, (_, i) => roleBinding('shop', `binding-${i}`, { kind: 'Role', name: `role-${i % 2_000}` }, [sa('shop', `account-${i}`)]));

  function counted(count: number): { readonly calls: number; readonly access: AccessResult } {
    let calls = 0;
    const matcher: RoleMatcher = (r, matchRules) => {
      calls += 1;
      return roleGrants(r, matchRules);
    };
    const access = evaluated(rbacOf(...ROLES, ...bindings(count)), NO_ALLOW_LIST, null, matcher);
    return { calls, access };
  }

  it('is 88,000 matches for 2,000 roles and 44 rules, with 10 bindings or with 10,000', () => {
    const few = counted(10);
    const many = counted(10_000);
    const rows = resultOf(many.access, 'risky-get-secrets').outcome;

    expect([few.calls, many.calls, rows.kind === 'matched' ? rows.rows.length : rows.kind]).toStrictEqual([88_000, 88_000, 10_000]);
  });
});
