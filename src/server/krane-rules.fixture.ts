// Krane's rules as the rows of Access read them: from the file netatlas carries, resolved as the server resolves them.
// A model test may not read a file, so the rows that name a rule of Krane by its id live beside the server's loader.
import { type AccessRule, type MatchRule, resolveRules, type RuleFile } from '@/model/krane-rules';
import { loadKraneRules } from './krane-rules';

let plain: readonly AccessRule[] | undefined;

/**
 * Krane's rules resolved with `custom` merged in, or with none. Read at the first row that asks, never when a test file
 * loads, so a missing file or module fails the rows that need it, each with its own reason.
 */
export function kraneRules(custom: RuleFile | null = null): readonly AccessRule[] {
  if (custom === null && plain !== undefined) return plain;
  const result = resolveRules(loadKraneRules(), custom);
  if ('error' in result) throw new Error(`resolveRules refused Krane's file: ${result.error}`);
  if (custom === null) plain = result;
  return result;
}

/** The rule of `rules` with this id, or the row stops naming it. */
export function kraneRule(id: string, rules: readonly AccessRule[] = kraneRules()): AccessRule {
  const rule = rules.find((r) => r.id === id);
  if (rule === undefined) throw new Error(`no rule ${id}`);
  return rule;
}

/** The match rules of one of Krane's risky-role rules, or the row stops naming the rule. */
export function matchRulesOf(id: string): readonly MatchRule[] {
  const how = kraneRule(id).how;
  if (how.kind !== 'risky-role') throw new Error(`rule ${id} is not a risky-role rule`);
  return how.matchRules;
}
