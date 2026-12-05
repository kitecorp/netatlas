import { describe, expect, it } from 'vitest';
import { NO_ALLOW_LIST } from './access-allow-list';
import { accessOf, findingsOrder, type RuleResult } from './access-evaluate';
import type { FindingRow } from './access-templates';
import { role, roleBinding, sa, withRbac } from './fixtures/rbac';
import { SHOP } from './fixtures/shop';
import type { AccessRule, AccessRuleSet, Severity } from './krane-rules';

// Every rule evaluated once per snapshot, and the order the Findings tab lists them in. These rows make up their own
// rules; the rows on Krane's rules read its file, which only a server test may do: src/server/krane-evaluated.test.ts.

const SECRET_READERS: AccessRule = {
  id: 'secret-readers',
  title: 'Roles that read secrets',
  severity: 'warning',
  info: 'Review them.',
  on: true,
  offBy: null,
  how: { kind: 'risky-role', matchRules: [{ apiGroups: [''], resources: ['secrets'], verbs: ['get'], nonResourceURLs: [] }] },
  params: {},
  from: 'custom',
};

const SET: AccessRuleSet = { rules: [SECRET_READERS], allow: NO_ALLOW_LIST };

const READER = role('shop', 'secret-reader', [[[''], ['secrets'], ['get']]]);
const RESOURCES = withRbac(SHOP, READER, roleBinding('shop', 'secret-reader', READER, [sa('shop', 'deployer')]));

describe('the access of a snapshot', () => {
  it('is evaluated once for one snapshot and one rule set', () => {
    expect(accessOf(RESOURCES, SET, 'atlas-b') === accessOf(RESOURCES, SET, 'atlas-b')).toBe(true);
  });

  it('is evaluated again for a new snapshot of the same objects, to the same result', () => {
    const first = accessOf(RESOURCES, SET, 'atlas-b');
    const again = accessOf({ ...RESOURCES }, SET, 'atlas-b');

    expect([again === first, again.results]).toStrictEqual([false, first.results]);
  });

  it('is evaluated again for another rule set', () => {
    const first = accessOf(RESOURCES, SET, 'atlas-b');

    expect(accessOf(RESOURCES, { ...SET }, 'atlas-b') === first).toBe(false);
  });

  // An allow list may hold names for one cluster alone, so one resources object read under two names is two results:
  // atlas-b is read first, and atlas-a must not get its result.
  it('is evaluated again for another cluster, with the allow list of that cluster', () => {
    const allowedInA: AccessRuleSet = { ...SET, allow: { ...NO_ALLOW_LIST, cluster: { 'atlas-a': { 'secret-readers': { whitelist_role_names: ['secret-reader'] } } } } };
    const inB = accessOf(RESOURCES, allowedInA, 'atlas-b');
    const inA = accessOf(RESOURCES, allowedInA, 'atlas-a');

    expect([inB.results.map((r) => [r.rule.id, r.grade]), inA.results.map((r) => [r.rule.id, r.grade])]).toStrictEqual([
      [['secret-readers', 'warning']],
      [['secret-readers', 'passed']],
    ]);
  });

  it('is evaluated against the Roles and bindings of the snapshot', () => {
    const grades = [withRbac(SHOP), RESOURCES].map((r) => accessOf(r, SET, 'atlas-b').results.map((result) => [result.rule.id, result.grade]));

    expect(grades).toStrictEqual([[['secret-readers', 'passed']], [['secret-readers', 'warning']]]);
  });
});

describe('the order of the Findings tab', () => {
  const rowsOf = (count: number): readonly FindingRow[] =>
    Array.from({ length: count }, (_, i) => ({ subject: sa('shop', `account-${i}`), roles: [], scopes: ['shop'], resourceNames: [] }));
  const resultOf = (id: string, grade: Severity, rows: number): RuleResult => ({
    rule: { ...SECRET_READERS, id, severity: grade },
    outcome: { kind: 'matched', rows: rowsOf(rows), hidden: 0, counts: [] },
    grade,
  });

  it('is danger, then warning, then info, and the rule with most rows first', () => {
    const results = [resultOf('many-roles', 'info', 3), resultOf('exec', 'danger', 1), resultOf('get-secrets', 'warning', 5), resultOf('any-verb', 'danger', 4)];

    expect(findingsOrder(results).map((r) => r.rule.id)).toStrictEqual(['any-verb', 'exec', 'get-secrets', 'many-roles']);
  });

  it('is by id where the grade and the number of rows are the same', () => {
    const results = [resultOf('b-rule', 'danger', 2), resultOf('c-rule', 'danger', 2), resultOf('a-rule', 'danger', 2)];

    expect(findingsOrder(results).map((r) => r.rule.id)).toStrictEqual(['a-rule', 'b-rule', 'c-rule']);
  });
});
