import { describe, expect, it } from 'vitest';
import { DEV_SHM_RULE, FILES_RULE, PROCESS_RULE, READ_RULES, RULES } from './fixtures/alerts';
import { bindingsOf, type BindingRule, bindsRule, type RuleBinding, type RuleRow, ruleRows, rulesOf, rulesSentence, type RuntimeRule } from './runtime-rules';

const binding = (name: string, ...rules: BindingRule[]): RuleBinding => ({ namespace: null, name, rules });

/** The chart's binding as the rows below change it: it names R0001 by ID and R0002 by name. */
const BOTH_RULES = binding('all-rules-all-pods', { ruleID: 'R0001' }, { ruleName: 'Files Access Anomalies in container' });

/** A rule with a name and an ID and nothing else, as netatlas reads it. */
const BARE: RuntimeRule = { namespace: 'a', object: 'b', id: 'R9', name: 'y', enabled: false, severity: null, tactic: null, technique: null, tags: [] };

describe("Kubescape's rules", () => {
  it('are read from each Rules object with their namespace and object', () => {
    expect(rulesOf(RULES)).toStrictEqual([PROCESS_RULE, FILES_RULE, DEV_SHM_RULE]);
  });

  // The node agent keeps a rule only when it is enabled, so anything but the boolean true reads as off.
  it('leave out an entry with no ID and read a rule that is not enabled as true as off', () => {
    const list = { items: [{ metadata: { namespace: 'a', name: 'b' }, spec: { rules: [{ name: 'x' }, { id: 'R9', name: 'y', enabled: 'yes' }] } }] };

    expect(rulesOf(list)).toStrictEqual([BARE]);
  });

  it('are none in an answer that is not a list', () => {
    expect(rulesOf('x')).toStrictEqual([]);
  });
});

describe('a rule binding', () => {
  it('is read with the rules it names, and an entry that names none is left out', () => {
    const list = {
      items: [{ metadata: { name: 'all-rules-all-pods' }, spec: { rules: [{ ruleName: 'Unexpected process launched' }, { ruleTags: ['exec'] }, { parameters: {} }] } }],
    };

    expect(bindingsOf(list)).toStrictEqual([binding('all-rules-all-pods', { ruleName: 'Unexpected process launched' }, { ruleTags: ['exec'] })]);
  });

  // The node agent reads an entry by its ID first, then its name, then its tags, and uses the first it finds.
  it('reads an entry with several keys by the first the node agent reads', () => {
    const list = {
      items: [
        {
          metadata: { name: 'mixed' },
          spec: { rules: [{ ruleID: 'R0001', ruleName: 'Files Access Anomalies in container' }, { ruleName: 'Unexpected process launched', ruleTags: ['file'] }] },
        },
      ],
    };

    expect(bindingsOf(list)).toStrictEqual([binding('mixed', { ruleID: 'R0001' }, { ruleName: 'Unexpected process launched' })]);
  });

  // The chart's own binding names a rule called so, which none of the chart's rules is.
  it('that names a rule no rule is called does not bind the rule from /dev/shm', () => {
    expect(bindsRule(binding('all-rules-all-pods', { ruleName: 'Process executed from malicious source' }), DEV_SHM_RULE)).toBe(false);
  });

  describe('binds the unexpected process rule', () => {
    it.each<[string, BindingRule, boolean]>([
      ['by its ID', { ruleID: 'R0001' }, true],
      ['by its name', { ruleName: 'Unexpected process launched' }, true],
      ['not by its name in other letters', { ruleName: 'unexpected process launched' }, false],
      ['by any one of its tags', { ruleTags: ['exec', 'nothing'] }, true],
      ['not by a tag it does not carry', { ruleTags: ['file'] }, false],
    ])('%s', (_case, rule, expected) => {
      expect(bindsRule(binding('one', rule), PROCESS_RULE)).toBe(expected);
    });
  });
});

describe('the rows of the rules in force', () => {
  it('give each rule whether it is on, its severity, tactic, technique and the bindings that bind it', () => {
    expect(ruleRows(READ_RULES, [BOTH_RULES])).toStrictEqual<RuleRow[]>([
      { id: 'R0001', name: 'Unexpected process launched', on: 'on', severity: 'severity 1', tactic: 'TA0002', technique: 'T1059', bindings: 'all-rules-all-pods' },
      { id: 'R0002', name: 'Files Access Anomalies in container', on: 'off', severity: 'severity 1', tactic: 'TA0009', technique: 'T1005', bindings: 'all-rules-all-pods' },
      { id: 'R1000', name: 'Process Executed from /dev/shm', on: 'on', severity: 'severity 8', tactic: 'TA0002', technique: 'T1059', bindings: 'none' },
    ]);
  });

  it('say so when a rule has no severity, tactic, technique or binding', () => {
    expect(ruleRows([BARE], [])).toStrictEqual<RuleRow[]>([{ id: 'R9', name: 'y', on: 'off', severity: 'no severity', tactic: 'none', technique: 'none', bindings: 'none' }]);
  });

  it('name every binding that binds a rule', () => {
    const rows = ruleRows([PROCESS_RULE], [binding('all-rules-all-pods', { ruleID: 'R0001' }), binding('process-only', { ruleTags: ['process'] })]);

    expect(rows.map((row) => row.bindings)).toStrictEqual(['all-rules-all-pods, process-only']);
  });

  it('are in the order of the ID, then the object', () => {
    const copy: RuntimeRule = { ...PROCESS_RULE, object: 'z-copy', name: 'copy' };

    expect(ruleRows([DEV_SHM_RULE, copy, PROCESS_RULE], []).map((row) => [row.id, row.name])).toStrictEqual([
      ['R0001', 'Unexpected process launched'],
      ['R0001', 'copy'],
      ['R1000', 'Process Executed from /dev/shm'],
    ]);
  });
});

describe('the sentence of the rules on', () => {
  it.each<[string, readonly RuleBinding[], string]>([
    ['in one binding', [BOTH_RULES], ' Rules on: 2 of 3, in 1 rule binding.'],
    ['in no binding', [], ' Rules on: 2 of 3, in 0 rule bindings.'],
    ['in two bindings', [BOTH_RULES, binding('process-only', { ruleID: 'R0001' })], ' Rules on: 2 of 3, in 2 rule bindings.'],
  ])('%s', (_case, bindings, expected) => {
    expect(rulesSentence(READ_RULES, bindings)).toBe(expected);
  });
});
