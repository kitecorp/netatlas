// Every rule of a rule set against one cluster's Roles and bindings. A rule netatlas does not evaluate has no grade,
// never passed; a rule that matched nothing while netatlas kept an object only in part cannot tell, since the part it
// did not keep may hold what the rule looks for.
import { allowedFor } from './access-allow-list';
import { bindingText, type Grant, grantsOf, roleText } from './access-grants';
import { roleGrants, type RoleMatcher } from './access-match';
import {
  multipleRoleSubjects,
  multipleSubjectNamespaces,
  rbacManaging,
  riskyRole,
  type RuleOutcome,
  unauthenticatedSubjectAccess,
  undefinedRoleSubjects,
  unrestrictedClusterWide,
  unrestrictedNamespaceLevel,
} from './access-templates';
import { compareText } from './classes';
import type { AccessRule, AccessRuleSet, Severity } from './krane-rules';
import type { ClusterResources, RbacObjects } from './types';

export type { RoleMatcher } from './access-match';

export type Grade = Severity | 'passed' | 'cannot tell';

export type NotEvaluated = { readonly kind: 'not-evaluated'; readonly reason: 'psp' | 'query' | 'off' };

export interface RuleResult {
  readonly rule: AccessRule;
  readonly outcome: RuleOutcome | NotEvaluated;
  /** null: the rule was not evaluated. */
  readonly grade: Grade | null;
}

export interface AccessResult {
  readonly results: readonly RuleResult[];
  readonly grants: readonly Grant[];
  /** The Roles and bindings netatlas kept only in part, as the page names them. */
  readonly cut: readonly string[];
}

function cutObjects(rbac: RbacObjects): readonly string[] {
  return [
    ...[...rbac.roles, ...rbac.clusterRoles].filter((r) => r.cut).map((r) => roleText(r)),
    ...[...rbac.roleBindings, ...rbac.clusterRoleBindings].filter((b) => b.cut).map((b) => bindingText(b)),
  ].sort(compareText);
}

function outcomeOf(rule: AccessRule, how: Exclude<AccessRule['how'], { kind: 'not-evaluated' }>, rbac: RbacObjects, grants: readonly Grant[], set: AccessRuleSet, cluster: string, matcher: RoleMatcher): RuleOutcome {
  const allowed = allowedFor(set.allow, rule.id, cluster);
  switch (how.kind) {
    case 'risky-role':
      return riskyRole(rbac, grants, how.matchRules, allowed, matcher);
    case 'unauthenticated':
      return unauthenticatedSubjectAccess(grants, allowed, rule.params);
    case 'template':
      switch (how.template) {
        case 'unrestricted-cluster-wide-subjects':
          return unrestrictedClusterWide(grants, allowed);
        case 'unrestricted-ns-level-subjects':
          return unrestrictedNamespaceLevel(grants, allowed);
        case 'rbac-managing-subjects':
          return rbacManaging(grants, allowed);
        case 'undefined-role-subjects':
          return undefinedRoleSubjects(grants);
        case 'multiple-role-subjects':
          return multipleRoleSubjects(grants, allowed, how.threshold);
        case 'multiple-subject-namespaces':
          return multipleSubjectNamespaces(grants, allowed, how.threshold);
      }
  }
}

function resultOf(rule: AccessRule, rbac: RbacObjects, grants: readonly Grant[], cut: readonly string[], set: AccessRuleSet, cluster: string, matcher: RoleMatcher): RuleResult {
  if (!rule.on) return { rule, outcome: { kind: 'not-evaluated', reason: 'off' }, grade: null };
  const { how } = rule;
  if (how.kind === 'not-evaluated') return { rule, outcome: { kind: 'not-evaluated', reason: how.reason }, grade: null };
  const outcome = outcomeOf(rule, how, rbac, grants, set, cluster, matcher);
  const grade: Grade = outcome.kind === 'matched' ? rule.severity : cut.length > 0 ? 'cannot tell' : 'passed';
  return { rule, outcome, grade };
}

/** `matcher` is `roleGrants` but where a caller counts the matches an evaluation makes. */
export function evaluateAccess(rbac: RbacObjects, set: AccessRuleSet, cluster: string, matcher: RoleMatcher = roleGrants): AccessResult {
  const grants = grantsOf(rbac);
  const cut = cutObjects(rbac);
  return { results: set.rules.map((rule) => resultOf(rule, rbac, grants, cut, set, cluster, matcher)), grants, cut };
}

const evaluated = new WeakMap<ClusterResources, WeakMap<AccessRuleSet, Map<string, AccessResult>>>();

/**
 * evaluateAccess of the snapshot's objects, once per (rule set, resources) pair. Every page and tab of a read renders
 * from one resources object, and the source makes a new one at most once per change, so the rules run on the first
 * page read after a change and never for a cluster nobody looks at.
 */
export function accessOf(r: ClusterResources, set: AccessRuleSet, cluster: string): AccessResult {
  let bySet = evaluated.get(r);
  if (bySet === undefined) evaluated.set(r, (bySet = new WeakMap()));
  let byCluster = bySet.get(set);
  if (byCluster === undefined) bySet.set(set, (byCluster = new Map()));
  const found = byCluster.get(cluster);
  if (found !== undefined) return found;
  const access = evaluateAccess(r.rbac, set, cluster);
  byCluster.set(cluster, access);
  return access;
}

const RANK: Readonly<Record<Grade, number>> = { danger: 0, warning: 1, info: 2, 'cannot tell': 3, passed: 4 };

const rankOf = (r: RuleResult): number => (r.grade === null ? 5 : RANK[r.grade]);

const rowCount = (r: RuleResult): number => (r.outcome.kind === 'matched' ? r.outcome.rows.length : 0);

/** The Findings tab's order, Krane's: danger, warning, info; then most rows first; then by id. */
export function findingsOrder(results: readonly RuleResult[]): readonly RuleResult[] {
  return [...results].sort((a, b) => rankOf(a) - rankOf(b) || rowCount(b) - rowCount(a) || compareText(a.rule.id, b.rule.id));
}
