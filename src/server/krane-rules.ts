import { type AccessRuleSet, resolveRules } from '@/model/krane-rules';
import { loadKraneRules } from './krane-rules-file';
import { serverSettings } from './settings';

export { KraneRulesError, kraneRulesFile, loadKraneRules } from './krane-rules-file';

let rules: AccessRuleSet | undefined;

/** Krane's rules merged with this install's custom rules, and its allow list: read once, as the settings are. */
export function accessRules(): AccessRuleSet {
  if (rules !== undefined) return rules;
  const { customRules, allowList } = serverSettings().krane;
  const resolved = resolveRules(loadKraneRules(), customRules);
  // The settings refused, when they were read, any custom rules this refuses: they resolve them against the same file.
  if ('error' in resolved) throw new Error(`krane.customRules ${resolved.error}`);
  rules = { rules: resolved, allow: allowList };
  return rules;
}
