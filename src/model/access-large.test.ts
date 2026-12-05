import { describe, expect, it } from 'vitest';
import { NO_ALLOW_LIST } from './access-allow-list';
import { type AccessResult, evaluateAccess } from './access-evaluate';
import { reachOf, type ReachView } from './access-reach';
import { type TreeNamespace, treeOf } from './access-tree';
import { clusterRole, rbacOf, role, roleBinding, type RuleRow, user } from './fixtures/rbac';
import type { AccessRuleSet } from './krane-rules';

// Anyone who may bind a role in one namespace can make its Tree and its Reach hold millions of lines: twenty bindings
// of one role to a thousand users each. The page shows a bounded part of them, so building them must cost no more than
// what is shown. The second row of each pair takes longer than a test may when every line is made before the bound.

const NO_RULES: AccessRuleSet = { rules: [], allow: NO_ALLOW_LIST };

const pad = (n: number, width: number): string => String(n).padStart(width, '0');

/**
 * shop with `bindings` RoleBindings of one ClusterRole, each to a thousand Users of its own, `user-00-0000` and on. The
 * role has `rules` rules of 50 resources each, `r000-00` and on, so each user holds 50 lines a rule.
 */
function crowded(bindings: number, rules: number): AccessResult {
  const ruleRows = Array.from({ length: rules }, (_, k): RuleRow => [[''], Array.from({ length: 50 }, (_, j) => `r${pad(k, 3)}-${pad(j, 2)}`), ['get']]);
  const reader = clusterRole('wide-reader', ruleRows);
  const bound = Array.from({ length: bindings }, (_, b) =>
    roleBinding(
      'shop',
      `readers-${pad(b, 2)}`,
      reader,
      Array.from({ length: 1000 }, (_, i) => user(`user-${pad(b, 2)}-${pad(i, 4)}`)),
    ),
  );
  return evaluateAccess(rbacOf(reader, ...bound), NO_RULES, 'atlas-b');
}

/** How a namespace of the Tree reads: its lines, its first and last subject and line, and its cut sentence. */
function namespaceRead(n: TreeNamespace | undefined) {
  const leaves = n?.subjects.flatMap((s) => s.roles.flatMap((r) => r.leaves.map((l) => `${s.name}: ${l.text}`))) ?? [];
  return [n?.namespace, leaves.length, leaves[0], leaves.at(-1), n?.cut];
}

/** Each column of Reach: how many boxes it draws, its first and last box, and what it says of the rest. */
const columnsRead = (v: ReachView | null) => v?.columns.map((c) => [c.nodes.length, c.nodes[0]?.text, c.nodes.at(-1)?.text, c.more]);

describe('the Tree of a namespace of twenty bindings to a thousand users each', () => {
  it('shows the first 1,000 of its 1,000,000 lines and says so', () => {
    const view = treeOf(crowded(20, 1), 'atlas-b', null);

    expect([view.namespaces.map(namespaceRead), view.cut, view.chosen?.readback]).toStrictEqual([
      [['shop', 1000, 'user-00-0000: get r000-00 (core)', 'user-00-0019: get r000-49 (core)', 'netatlas shows 1,000 of the 1,000,000 lines of shop.']],
      null,
      'Namespace shop lets User user-00-0000 get r000-00 (core), through ClusterRole wide-reader.',
    ]);
  });

  // Seven times the lines, from a role of seven rules: still 1,000 lines shown. Ten times as many, made line by line
  // before the bound, take more memory than the test's process has, which stops every row of the file at once.
  it('shows the first 1,000 of 7,000,000 lines when the role holds seven times as many', () => {
    const view = treeOf(crowded(20, 7), 'atlas-b', null);

    expect([view.namespaces.map(namespaceRead), view.cut]).toStrictEqual([
      [['shop', 1000, 'user-00-0000: get r000-00 (core)', 'user-00-0002: get r005-49 (core)', 'netatlas shows 1,000 of the 7,000,000 lines of shop.']],
      null,
    ]);
  });
});

describe('Reach from a namespace of twenty bindings to a thousand users each', () => {
  it('draws the first 50 of its 20,000 subjects, its one role and the 50 lines that role grants', () => {
    expect(columnsRead(reachOf(crowded(20, 1), { kind: 'Namespace', name: 'shop' }, 3))).toStrictEqual([
      [50, 'User user-00-0000', 'User user-00-0049', 'and 19,950 more'],
      [1, 'ClusterRole wide-reader', 'ClusterRole wide-reader', null],
      [50, 'get r000-00 (core)', 'get r000-49 (core)', null],
    ]);
  });

  // Twenty times the lines: made for each of the 20,000 grants before they are told apart, they take longer than a
  // test may; the role is one, so its lines are made once.
  it('draws the first 50 of the 1,000 lines when the role holds twenty times as many', () => {
    expect(columnsRead(reachOf(crowded(20, 20), { kind: 'Namespace', name: 'shop' }, 3))).toStrictEqual([
      [50, 'User user-00-0000', 'User user-00-0049', 'and 19,950 more'],
      [1, 'ClusterRole wide-reader', 'ClusterRole wide-reader', null],
      [50, 'get r000-00 (core)', 'get r000-49 (core)', 'and 950 more'],
    ]);
  });
});

/** A Role of shop with `rules` rules of `resources` resources each, `r000-000` and on, bound to alice. */
function wideRole(rules: number, resources: number, extra: readonly RuleRow[] = []): AccessResult {
  const ruleRows = Array.from({ length: rules }, (_, k): RuleRow => [[''], Array.from({ length: resources }, (_, j) => `r${pad(k, 3)}-${pad(j, 3)}`), ['get']]);
  const wide = role('shop', 'wide', [...ruleRows, ...extra]);
  return evaluateAccess(rbacOf(wide, roleBinding('shop', 'wide', wide, [user('alice')])), NO_RULES, 'atlas-b');
}

const WIDE = { kind: 'Role', namespace: 'shop', name: 'wide' } as const;

// Reach makes at most 5,000 lines for one view, taken in the order of the role's rules, and sorts those: past them it
// knows only that there are more, and says "at least". The lines of rules 0 to 4 are made; r000-000 sorts first.
describe('Reach from one Role of very many lines', () => {
  it('draws the first 50 of the 5,000 lines it makes of 1,000,000, and says there are at least 4,950 more', () => {
    expect(columnsRead(reachOf(wideRole(1000, 1000), WIDE, 2))).toStrictEqual([
      [1, 'User alice', 'User alice', null],
      [50, 'get r000-000 (core)', 'get r000-049 (core)', 'and at least 4,950 more'],
    ]);
  });

  it.each<[string, AccessResult, string]>([
    ['5,000 lines, all made, says how many more', wideRole(5, 1000), 'and 4,950 more'],
    ['5,001 lines, the last not made, says at least how many more', wideRole(5, 1000, [[[''], ['zz-last'], ['get']]]), 'and at least 4,950 more'],
  ])('of %s', (_case, result, more) => {
    expect(columnsRead(reachOf(result, WIDE, 2))?.[1]).toStrictEqual([50, 'get r000-000 (core)', 'get r000-049 (core)', more]);
  });
});

// A role may repeat the same resources across thousands of rules: Reach stops at 5,000 lines made, and what it made
// then holds few distinct lines. With no more of them than the 50 drawn, neither a number nor "at least" is true.
describe('Reach from one Role that repeats its resources in 200 rules', () => {
  /** A Role of shop with 200 rules, each of the same `resources` resources, `res-00` and on, bound to alice. */
  function repeating(resources: number): AccessResult {
    const rule: RuleRow = [[''], Array.from({ length: resources }, (_, j) => `res-${pad(j, 2)}`), ['get']];
    const wide = role('shop', 'wide', Array.from({ length: 200 }, () => rule));
    return evaluateAccess(rbacOf(wide, roleBinding('shop', 'wide', wide, [user('alice')])), NO_RULES, 'atlas-b');
  }

  it.each<[string, number, string]>([
    ['the same 50 resources, 10,000 lines of which 50 differ, says there may be more', 50, 'and maybe more'],
    ['the same 60 resources, 12,000 lines of which 60 differ, says there are at least 10 more', 60, 'and at least 10 more'],
  ])('of %s', (_case, resources, more) => {
    expect(columnsRead(reachOf(repeating(resources), WIDE, 2))?.[1]).toStrictEqual([50, 'get res-00 (core)', 'get res-49 (core)', more]);
  });
});

// One rule of a thousand verbs and a thousand API groups of 253 characters each would make each of its lines half a
// megabyte: a line writes the verbs and groups that fit in 200 characters, always the first.
describe('the Tree of a Role whose rule holds 1,000 verbs and 1,000 API groups of 253 characters', () => {
  const long = (letter: string): string[] => Array.from({ length: 1000 }, (_, i) => `${letter.repeat(250)}${pad(i, 3)}`);
  const verbs = long('v');
  const groups = long('g');

  it('shows lines of at most 1,500 characters, each with the first verb and the first group whole', () => {
    const wide = role('shop', 'wide', [[groups, ['pods', 'secrets', 'services'], verbs]]);
    const view = treeOf(evaluateAccess(rbacOf(wide, roleBinding('shop', 'wide', wide, [user('alice')])), NO_RULES, 'atlas-b'), 'atlas-b', null);
    const texts = view.namespaces.flatMap((n) => n.subjects.flatMap((s) => s.roles.flatMap((r) => r.leaves.map((l) => l.text))));

    expect([texts.length, Math.max(...texts.map((t) => t.length)) <= 1500, texts[1]]).toStrictEqual([3, true, `${verbs[0]} and 999 more secrets (${groups[0]} and 999 more)`]);
  });
});
