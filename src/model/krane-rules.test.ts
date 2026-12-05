import { describe, expect, it } from 'vitest';
import { type AccessRule, parseRuleFile, resolveRules, type RuleFile } from './krane-rules';

// Krane's own file is read from disk, which src/model may not do, so the rows that read it live beside the loader in
// src/server/krane-rules.test.ts. These rows give the resolver small files written here.

/** A rule file of these rules and macros, as parseRuleFile gives it. */
const fileOf = (rules: readonly Record<string, unknown>[], macros: Record<string, Record<string, unknown>> = {}): RuleFile => ({ rules, macros });

/** One rule of Krane's form with every field it requires, `more` added or replacing. */
const ruleOf = (more: Record<string, unknown>): Record<string, unknown> => ({ id: 'm1', group_title: 't', severity: ':warning', info: 'i', ...more });

/** The rules resolveRules gives, or the row stops with the error it gave. */
function resolved(base: RuleFile, custom: RuleFile | null = null): readonly AccessRule[] {
  const result = resolveRules(base, custom);
  if ('error' in result) throw new Error(`resolveRules refused the file: ${result.error}`);
  return result;
}

describe("reading a rule file in Krane's format", () => {
  // Krane's own file writes `macros:` with every entry commented out, which YAML reads as null.
  it('reads a file whose macros are empty as one with no macro, and keeps each rule as written', () => {
    expect(parseRuleFile('macros:\nrules:\n  - id: m1\n    group_title: t\n    disabled: true\n')).toStrictEqual({
      rules: [{ id: 'm1', group_title: 't', disabled: true }],
      macros: {},
    });
  });
});

describe('resolving a rule as Krane resolves it', () => {
  it("takes the template of the macro a rule names, and reads the severity with Krane's leading colon", () => {
    const rules = resolved(fileOf([ruleOf({ macro: 'shared' })], { shared: { template: 'rbac-managing-subjects' } }));

    expect(rules).toStrictEqual([
      {
        id: 'm1',
        title: 't',
        severity: 'warning',
        info: 'i',
        on: true,
        offBy: null,
        how: { kind: 'template', template: 'rbac-managing-subjects' },
        params: {},
        from: 'krane',
      },
    ]);
  });

  // Krane's report writes a rule's text on one line, whatever its YAML folding left in it.
  it('trims the title, and makes each run of whitespace in the info one space', () => {
    const [rule] = resolved(fileOf([ruleOf({ group_title: '  Roles that read pods  ', info: '\n  Roles that read pods.\n\n  Review them.  \n', template: 'rbac-managing-subjects' })]));

    expect([rule?.title, rule?.info]).toStrictEqual(['Roles that read pods', 'Roles that read pods. Review them.']);
  });

  // Krane's file says a query "has precedence over :template", and netatlas runs no query of a rule's own.
  it('reads a rule that has both a query and a template as a query, which netatlas does not evaluate', () => {
    const [rule] = resolved(fileOf([ruleOf({ query: 'MATCH (s:Subject) RETURN s.name', writer: 'result.name', template: 'rbac-managing-subjects' })]));

    expect(rule?.how).toStrictEqual({ kind: 'not-evaluated', reason: 'query' });
  });

  // Krane merges the custom file's macros into its own by name, so a team's macro of a name Krane has changes every
  // rule that names it, and the rule itself stays Krane's.
  it("takes a custom macro's template over Krane's macro of the same name", () => {
    const rules = resolved(fileOf([ruleOf({ macro: 'shared' })], { shared: { template: 'rbac-managing-subjects' } }), fileOf([], { shared: { template: 'undefined-role-subjects' } }));

    expect([rules.length, rules[0]?.how, rules[0]?.from]).toStrictEqual([1, { kind: 'template', template: 'undefined-role-subjects' }, 'krane']);
  });

  // The two templates that count compare with the rule's threshold, so it is part of how the rule is evaluated; another
  // template reads none, as in Krane, and a threshold written on it is not kept.
  it.each<[string, Record<string, unknown>, Record<string, Record<string, unknown>>, AccessRule['how']]>([
    ['multiple-role-subjects with its threshold', ruleOf({ template: 'multiple-role-subjects', threshold: 4 }), {}, { kind: 'template', template: 'multiple-role-subjects', threshold: 4 }],
    [
      'multiple-subject-namespaces, from its macro, with its threshold',
      ruleOf({ macro: 'counting', threshold: 5 }),
      { counting: { template: 'multiple-subject-namespaces' } },
      { kind: 'template', template: 'multiple-subject-namespaces', threshold: 5 },
    ],
    ['rbac-managing-subjects, which counts nothing, without the threshold written on it', ruleOf({ template: 'rbac-managing-subjects', threshold: 3 }), {}, { kind: 'template', template: 'rbac-managing-subjects' }],
  ])('reads the template %s', (_name, rule, macros, how) => {
    expect(resolved(fileOf([rule], macros))[0]?.how).toStrictEqual(how);
  });

  // A match rule asks for every pair of its verbs and its resources or URLs: one with no verb, or with neither, asks for
  // nothing, and every role would then match the rule.
  it('reads a match rule of URLs that are not resources, with its verbs', () => {
    const [rule] = resolved(fileOf([ruleOf({ template: 'risky-role', match_rules: [{ nonResourceURLs: ['/metrics'], verbs: ['get'] }] })]));

    expect(rule?.how).toStrictEqual({ kind: 'risky-role', matchRules: [{ apiGroups: [], resources: [], verbs: ['get'], nonResourceURLs: ['/metrics'] }] });
  });

  it.each<[string, Record<string, unknown>]>([
    ['no verbs', { apiGroups: [''], resources: ['configmaps'] }],
    ['an empty list of verbs', { apiGroups: [''], resources: ['configmaps'], verbs: [] }],
    ['neither resources nor URLs', { apiGroups: [''], verbs: ['get'] }],
    ['empty lists of resources and URLs', { apiGroups: [''], resources: [], nonResourceURLs: [], verbs: ['get'] }],
  ])('refuses a match rule with %s, naming the rule', (_name, matchRule) => {
    const valid = { apiGroups: [''], resources: ['secrets'], verbs: ['get'] };

    expect(resolveRules(fileOf([ruleOf({ template: 'risky-role', match_rules: [valid, matchRule] })]), null)).toStrictEqual({
      error: 'rule m1: each of its match_rules must name verbs, and resources or nonResourceURLs',
    });
  });

  it.each<[string, Record<string, unknown>, Record<string, Record<string, unknown>>, string]>([
    ['a macro the file does not have, and no template', ruleOf({ macro: 'nothing-here' }), {}, 'rule m1 must have query and writer, or a template'],
    ['a severity Krane does not have', ruleOf({ severity: 'critical', template: 'rbac-managing-subjects' }), {}, 'rule m1: severity must be danger, warning or info'],
    ['a template Krane does not have', ruleOf({ template: 'privileged-users' }), {}, 'rule m1 names the template privileged-users, which Krane does not have'],
    ['the template risky-role without match rules', ruleOf({ template: 'risky-role' }), {}, 'rule m1 uses the template risky-role and has no match_rules'],
    // These two templates count, and the count they compare is the rule's threshold: without one they have nothing to
    // compare, so a rule that comes to either, also through a macro, is refused rather than read as matching nothing.
    ['the template multiple-role-subjects without a threshold', ruleOf({ template: 'multiple-role-subjects' }), {}, 'rule m1 uses the template multiple-role-subjects and has no threshold'],
    [
      'the template multiple-subject-namespaces, from its macro, without a threshold',
      ruleOf({ macro: 'counting' }),
      { counting: { template: 'multiple-subject-namespaces' } },
      'rule m1 uses the template multiple-subject-namespaces and has no threshold',
    ],
    ['a threshold written as a text', ruleOf({ template: 'multiple-role-subjects', threshold: 'four' }), {}, 'rule m1: threshold must be a number'],
    ['custom_params that are a list', ruleOf({ template: 'rbac-managing-subjects', custom_params: ['team'] }), {}, 'rule m1: custom_params must be a map of names or lists of names'],
    ['custom_params that are a text', ruleOf({ template: 'rbac-managing-subjects', custom_params: 'team' }), {}, 'rule m1: custom_params must be a map of names or lists of names'],
  ])('refuses a rule with %s', (_name, rule, macros, error) => {
    expect(resolveRules(fileOf([rule], macros), null)).toStrictEqual({ error });
  });
});

// The Rules tab says who turned a rule off: Krane's file, or this install's custom rules. A custom rule that changes
// another field of a rule Krane turns off leaves it Krane's to have turned off.
describe('who turned a rule off', () => {
  const OFF = ruleOf({ template: 'rbac-managing-subjects', disabled: true });
  const ON = ruleOf({ template: 'rbac-managing-subjects' });

  it.each<[string, Record<string, unknown>, Record<string, unknown> | null, readonly unknown[]]>([
    ["Krane's file", OFF, null, [false, 'krane', 'krane']],
    ["Krane's file, when a custom rule changes the rule's info", OFF, { id: 'm1', info: 'x' }, [false, 'krane', 'krane-changed']],
    ["this install's custom rules", ON, { id: 'm1', disabled: true }, [false, 'custom', 'krane-changed']],
    ["nobody, when a custom rule turns Krane's rule back on", OFF, { id: 'm1', disabled: false }, [true, null, 'krane-changed']],
    ['nobody, for a rule on', ON, null, [true, null, 'krane']],
  ])('is %s', (_name, base, custom, expected) => {
    const [rule] = resolved(fileOf([base]), custom === null ? null : fileOf([custom]));

    expect([rule?.on, rule?.offBy, rule?.from]).toStrictEqual(expected);
  });
});
