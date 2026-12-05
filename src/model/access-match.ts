// A risky-role rule of Krane's against one role. Krane's code compares a role's rule with the match rule as text, so a
// role with `verbs: ['*']` does not match `get secrets` there, while Kubernetes grants that request through it.
// netatlas reads "grants" as Kubernetes grants: every role Krane's code matches, netatlas matches, and also the roles
// that grant the same through a wildcard. Resource names do not narrow a match, as in Krane; they are given so the page
// can name them.
import { compareText } from './classes';
import type { MatchRule } from './krane-rules';
import type { RbacRule, RoleInfo } from './types';

/** What a role's rules grant of every pair a rule's match_rules ask for, or null when one pair is not granted. */
export interface Granted {
  /** The names that narrow the granting rules, sorted; none when a rule grants a pair without names. */
  readonly resourceNames: readonly string[];
}

/** What matches a role against a risky-role rule: `roleGrants`, or a wrapper of it that counts its calls. */
export type RoleMatcher = (role: Pick<RoleInfo, 'rules'>, matchRules: readonly MatchRule[]) => Granted | null;

// Kubernetes reads a star, then a slash and a subresource, as that subresource of every resource, and a star nowhere
// else in a resource but alone.
function resourceMatches(granted: string, wanted: string): boolean {
  if (granted === '*' || granted === wanted) return true;
  const slash = wanted.indexOf('/');
  return slash >= 0 && granted === `*${wanted.slice(slash)}`;
}

/** Kubernetes reads a URL ending in a star as every URL it begins. */
function urlMatches(granted: string, wanted: string): boolean {
  return granted === '*' || granted === wanted || (granted.endsWith('*') && wanted.startsWith(granted.slice(0, -1)));
}

const verbMatches = (granted: string, wanted: string): boolean => granted === '*' || granted === wanted;

/**
 * A role's rule names one API group per resource, so the match rule's groups are alternatives, and a match rule that
 * names none takes any. A rule that names no group, as a rule of URLs, grants no resource.
 */
const groupMatches = (rule: RbacRule, wanted: readonly string[]): boolean => rule.apiGroups.some((g) => g === '*' || wanted.length === 0 || wanted.includes(g));

/** The rules of the role that grant one pair a match rule asks for. */
function grantingRules(rules: readonly RbacRule[], m: MatchRule, target: string, verb: string, isUrl: boolean): readonly RbacRule[] {
  const grantsTarget = isUrl
    ? (rule: RbacRule) => rule.nonResourceURLs.some((u) => urlMatches(u, target))
    : (rule: RbacRule) => groupMatches(rule, m.apiGroups) && rule.resources.some((r) => resourceMatches(r, target));
  return rules.filter((rule) => rule.verbs.some((v) => verbMatches(v, verb)) && grantsTarget(rule));
}

export function roleGrants(role: Pick<RoleInfo, 'rules'>, matchRules: readonly MatchRule[]): Granted | null {
  const names = new Set<string>();
  for (const m of matchRules) {
    // Krane's file writes a rule of URLs that are not resources as a match rule with no resources.
    const isUrl = m.resources.length === 0;
    for (const target of isUrl ? m.nonResourceURLs : m.resources) {
      for (const verb of m.verbs) {
        const granting = grantingRules(role.rules, m, target, verb, isUrl);
        if (granting.length === 0) return null;
        if (granting.every((rule) => rule.resourceNames.length > 0)) for (const rule of granting) for (const n of rule.resourceNames) names.add(n);
      }
    }
  }
  return { resourceNames: [...names].sort(compareText) };
}
