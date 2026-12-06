import { count } from './format';
import { byOrder } from './graph';
import { field, isRecord, text } from './is-record';

/** One rule of a Rules object (kubescape.io/v1), which the node agent loads from every namespace. */
export interface RuntimeRule {
  readonly namespace: string;
  readonly object: string;
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly severity: number | null;
  readonly tactic: string | null;
  readonly technique: string | null;
  readonly tags: readonly string[];
}

/** How an entry of a rule binding names rules: by ID, by exact name, or by any one of some tags. */
export type BindingRule = { readonly ruleID: string } | { readonly ruleName: string } | { readonly ruleTags: readonly string[] };

/** A rule binding (runtimerulealertbindings.kubescape.io): which rules raise alerts. It is cluster-wide, so its namespace is usually null. */
export interface RuleBinding {
  readonly namespace: string | null;
  readonly name: string;
  readonly rules: readonly BindingRule[];
}

/** The items of a list the API server answered; none when the answer is not a list. */
export const itemsOf = (list: unknown): readonly unknown[] => {
  const items = field(list, 'items');
  return Array.isArray(items) ? items : [];
};

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);

const stringOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** The rules of a list of Rules objects (kubescape.io/v1); an entry with no string id or name is left out. */
export function rulesOf(list: unknown): RuntimeRule[] {
  return itemsOf(list).flatMap((item) => {
    const namespace = text(field(field(item, 'metadata'), 'namespace')) ?? '';
    const object = text(field(field(item, 'metadata'), 'name')) ?? '';
    const rules = field(field(item, 'spec'), 'rules');
    return (Array.isArray(rules) ? rules : []).flatMap((rule): RuntimeRule[] => {
      const id = field(rule, 'id');
      const name = field(rule, 'name');
      if (typeof id !== 'string' || typeof name !== 'string') return [];
      const severity = field(rule, 'severity');
      return [
        {
          namespace,
          object,
          id,
          name,
          // The node agent keeps a rule only when it is enabled, so anything but the boolean true is off.
          enabled: field(rule, 'enabled') === true,
          severity: typeof severity === 'number' ? severity : null,
          tactic: stringOrNull(field(rule, 'mitreTactic')),
          technique: stringOrNull(field(rule, 'mitreTechnique')),
          tags: strings(field(rule, 'tags')),
        },
      ];
    });
  });
}

/** One entry of a binding by the first key the node agent reads: the ID, then the name, then the tags. */
function bindingRule(entry: unknown): BindingRule | null {
  if (!isRecord(entry)) return null;
  if (typeof entry.ruleID === 'string') return { ruleID: entry.ruleID };
  if (typeof entry.ruleName === 'string') return { ruleName: entry.ruleName };
  if (Array.isArray(entry.ruleTags)) return { ruleTags: strings(entry.ruleTags) };
  return null;
}

/** The rule bindings of a list; an entry that names no rule is left out. */
export function bindingsOf(list: unknown): RuleBinding[] {
  return itemsOf(list).flatMap((item) => {
    const name = text(field(field(item, 'metadata'), 'name'));
    if (name === undefined) return [];
    const entries = field(field(item, 'spec'), 'rules');
    const rules = (Array.isArray(entries) ? entries : []).flatMap((entry) => bindingRule(entry) ?? []);
    return [{ namespace: text(field(field(item, 'metadata'), 'namespace')) ?? null, name, rules }];
  });
}

/** Whether a binding names a rule: its ID, its exact name, or one of its tags. */
export function bindsRule(b: RuleBinding, r: RuntimeRule): boolean {
  return b.rules.some((entry) => {
    if ('ruleID' in entry) return entry.ruleID === r.id;
    if ('ruleName' in entry) return entry.ruleName === r.name;
    return entry.ruleTags.some((tag) => r.tags.includes(tag));
  });
}

/** One row of the fold of the rules in force, in the words the page shows. */
export interface RuleRow {
  readonly id: string;
  readonly name: string;
  readonly on: 'on' | 'off';
  readonly severity: string;
  readonly tactic: string;
  readonly technique: string;
  readonly bindings: string;
}

/** The fold's rows, by ID then object. */
export function ruleRows(rules: readonly RuntimeRule[], bindings: readonly RuleBinding[]): RuleRow[] {
  return rules.toSorted(byOrder<RuntimeRule>((r) => r.id, (r) => r.object)).map((r) => {
    const binding = bindings.filter((b) => bindsRule(b, r)).map((b) => b.name);
    return {
      id: r.id,
      name: r.name,
      on: r.enabled ? 'on' : 'off',
      severity: r.severity === null ? 'no severity' : `severity ${r.severity}`,
      tactic: r.tactic ?? 'none',
      technique: r.technique ?? 'none',
      bindings: binding.length === 0 ? 'none' : binding.join(', '),
    };
  });
}

/** The count of the rules on and of the bindings: what the sentence above the table names. */
export function rulesSentenceOf(on: number, all: number, bindings: number): string {
  return ` Rules on: ${on} of ${all}, in ${count(bindings, 'rule binding', 'rule bindings')}.`;
}

/** ` Rules on: 24 of 34, in 1 rule binding.` with its leading space, as the line above the table ends. */
export function rulesSentence(rules: readonly RuntimeRule[], bindings: readonly RuleBinding[]): string {
  return rulesSentenceOf(rules.filter((r) => r.enabled).length, rules.length, bindings.length);
}
