import { describe, expect, it } from 'vitest';
import { type Granted, roleGrants } from '@/model/access-match';
import { role, type RuleRow } from '@/model/fixtures/rbac';
import { kraneRules, matchRulesOf } from './krane-rules.fixture';

type Rules = readonly RuleRow[];

const GRANTED: Granted = { resourceNames: [] };

/** One of Krane's risky-role rules against a Role of these rules. */
const grants = (id: string, rules: Rules): Granted | null => roleGrants(role('shop', 'under-test', rules), matchRulesOf(id));

// For each risky-role rule of Krane's file, in the file's order: a role whose rules are the rule's match rules, and the
// same role without the last verb of its last rule. Where that would leave the rule no verb, the verb is list instead,
// or get where the verb taken away was list.
const RISKY_ROLES: readonly (readonly [id: string, granting: Rules, lacking: Rules])[] = [
  ['risky-get-secrets', [[[''], ['secrets'], ['get']]], [[[''], ['secrets'], ['list']]]],
  ['risky-list-secrets', [[[''], ['secrets'], ['list']]], [[[''], ['secrets'], ['get']]]],
  ['risky-impersonate-privileged-groups', [[[''], ['groups'], ['impersonate']]], [[[''], ['groups'], ['list']]]],
  ['risky-any-verb-secrets', [[[''], ['secrets'], ['*']]], [[[''], ['secrets'], ['list']]]],
  ['risky-any-verb-pods', [[[''], ['pods'], ['*']]], [[[''], ['pods'], ['list']]]],
  ['risky-any-verb-deployments', [[['apps'], ['deployments'], ['*']]], [[['apps'], ['deployments'], ['list']]]],
  ['risky-any-verb-daemonsets', [[['apps'], ['daemonsets'], ['*']]], [[['apps'], ['daemonsets'], ['list']]]],
  ['risky-any-verb-statefulsets', [[['apps'], ['statefulsets'], ['*']]], [[['apps'], ['statefulsets'], ['list']]]],
  ['risky-any-verb-replicationcontrollers', [[[''], ['replicationcontrollers'], ['*']]], [[[''], ['replicationcontrollers'], ['list']]]],
  ['risky-any-verb-replicasets', [[['apps'], ['replicasets'], ['*']]], [[['apps'], ['replicasets'], ['list']]]],
  ['risky-any-verb-cronjobs', [[['batch'], ['cronjobs'], ['*']]], [[['batch'], ['cronjobs'], ['list']]]],
  ['risky-any-verb-jobs', [[['batch'], ['jobs'], ['*']]], [[['batch'], ['jobs'], ['list']]]],
  ['risky-any-verb-roles', [[['rbac.authorization.k8s.io'], ['roles'], ['*']]], [[['rbac.authorization.k8s.io'], ['roles'], ['list']]]],
  ['risky-any-verb-clusterroles', [[['rbac.authorization.k8s.io'], ['clusterroles'], ['*']]], [[['rbac.authorization.k8s.io'], ['clusterroles'], ['list']]]],
  ['risky-any-verb-rolebindings', [[['rbac.authorization.k8s.io'], ['rolebindings'], ['*']]], [[['rbac.authorization.k8s.io'], ['rolebindings'], ['list']]]],
  ['risky-any-verb-clusterrolebindings', [[['rbac.authorization.k8s.io'], ['clusterrolebindings'], ['*']]], [[['rbac.authorization.k8s.io'], ['clusterrolebindings'], ['list']]]],
  ['risky-any-verb-users', [[[''], ['users'], ['*']]], [[[''], ['users'], ['list']]]],
  ['risky-any-verb-groups', [[[''], ['groups'], ['*']]], [[[''], ['groups'], ['list']]]],
  ['risky-any-resource-delete', [[['*'], ['*'], ['delete']]], [[['*'], ['*'], ['list']]]],
  ['risky-any-resource-deletecollection', [[['*'], ['*'], ['deletecollection']]], [[['*'], ['*'], ['list']]]],
  ['risky-any-resource-create', [[['*'], ['*'], ['create']]], [[['*'], ['*'], ['list']]]],
  ['risky-any-resource-list', [[['*'], ['*'], ['list']]], [[['*'], ['*'], ['get']]]],
  ['risky-any-resource-get', [[['*'], ['*'], ['get']]], [[['*'], ['*'], ['list']]]],
  ['risky-any-resource-impersonate', [[['*'], ['*'], ['impersonate']]], [[['*'], ['*'], ['list']]]],
  ['risky-create-deployments', [[['apps'], ['deployments'], ['create']]], [[['apps'], ['deployments'], ['list']]]],
  ['risky-update-deployments', [[['apps'], ['deployments'], ['update']]], [[['apps'], ['deployments'], ['list']]]],
  ['risky-create-daemonsets', [[['apps'], ['daemonsets'], ['create']]], [[['apps'], ['daemonsets'], ['list']]]],
  ['risky-update-daemonsets', [[['apps'], ['daemonsets'], ['update']]], [[['apps'], ['daemonsets'], ['list']]]],
  ['risky-create-statefulsets', [[['apps'], ['statefulsets'], ['create']]], [[['apps'], ['statefulsets'], ['list']]]],
  ['risky-update-statefulsets', [[['apps'], ['statefulsets'], ['update']]], [[['apps'], ['statefulsets'], ['list']]]],
  ['risky-create-replicationcontrollers', [[[''], ['replicationcontrollers'], ['create']]], [[[''], ['replicationcontrollers'], ['list']]]],
  ['risky-update-replicationcontrollers', [[[''], ['replicationcontrollers'], ['update']]], [[[''], ['replicationcontrollers'], ['list']]]],
  ['risky-create-replicasets', [[['apps'], ['replicasets'], ['create']]], [[['apps'], ['replicasets'], ['list']]]],
  ['risky-update-replicasets', [[['apps'], ['replicasets'], ['update']]], [[['apps'], ['replicasets'], ['list']]]],
  ['risky-create-jobs', [[['batch'], ['jobs'], ['create']]], [[['batch'], ['jobs'], ['list']]]],
  ['risky-update-jobs', [[['batch'], ['jobs'], ['update']]], [[['batch'], ['jobs'], ['list']]]],
  ['risky-create-cronjobs', [[['batch'], ['cronjobs'], ['create']]], [[['batch'], ['cronjobs'], ['list']]]],
  ['risky-update-cronjobs', [[['batch'], ['cronjobs'], ['update']]], [[['batch'], ['cronjobs'], ['list']]]],
  ['risky-create-rolebinding-role', [[['rbac.authorization.k8s.io'], ['rolebindings'], ['create']], [['rbac.authorization.k8s.io'], ['roles'], ['bind']]], [[['rbac.authorization.k8s.io'], ['rolebindings'], ['create']], [['rbac.authorization.k8s.io'], ['roles'], ['list']]]],
  ['risky-create-rolebinding-clusterrole', [[['rbac.authorization.k8s.io'], ['rolebindings'], ['create']], [['rbac.authorization.k8s.io'], ['clusterroles'], ['bind']]], [[['rbac.authorization.k8s.io'], ['rolebindings'], ['create']], [['rbac.authorization.k8s.io'], ['clusterroles'], ['list']]]],
  ['risky-create-clusterrolebinding', [[['rbac.authorization.k8s.io'], ['clusterrolebindings'], ['create']]], [[['rbac.authorization.k8s.io'], ['clusterrolebindings'], ['list']]]],
  ['risky-exec-pods', [[[''], ['pods/exec'], ['create']], [[''], ['pods'], ['get']]], [[[''], ['pods/exec'], ['create']], [[''], ['pods'], ['list']]]],
  ['risky-attach-pods', [[[''], ['pods/attach'], ['create']], [[''], ['pods'], ['get']]], [[[''], ['pods/attach'], ['create']], [[''], ['pods'], ['list']]]],
  ['risky-add-rolebinding', [[['rbac.authorization.k8s.io'], ['rolebindings'], ['patch', 'get']]], [[['rbac.authorization.k8s.io'], ['rolebindings'], ['patch']]]],
];

describe("every risky-role rule of Krane's file, against a role", () => {
  // A rule added to the file, or one renamed, has no row until someone writes its two roles here.
  it('has a row for each rule, in the order of the file', () => {
    const ids = kraneRules()
      .filter((r) => r.how.kind === 'risky-role')
      .map((r) => r.id);

    expect(RISKY_ROLES.map(([id]) => id)).toStrictEqual(ids);
  });

  it.each(RISKY_ROLES)('%s is granted by a role whose rules are its match rules', (id, granting) => {
    expect(grants(id, granting)).toStrictEqual(GRANTED);
  });

  it.each(RISKY_ROLES)('%s is not granted by the same role lacking one verb', (id, _granting, lacking) => {
    expect(grants(id, lacking)).toBeNull();
  });
});

// Krane's code compares a role's rule with the match rule as text, so a wildcard in the role matches nothing there.
// Kubernetes grants a request through a wildcard, and netatlas reads a rule as Kubernetes grants it.
describe("Krane's rules read as Kubernetes grants", () => {
  it.each<[string, string, Rules, Granted | null]>([
    ['every verb on secrets grants the rule on getting secrets', 'risky-get-secrets', [[[''], ['secrets'], ['*']]], GRANTED],
    ['get on every resource of the core group grants it', 'risky-get-secrets', [[[''], ['*'], ['get']]], GRANTED],
    ['get on secrets of every API group grants it', 'risky-get-secrets', [[['*'], ['secrets'], ['get']]], GRANTED],
    ['get on secrets of another API group does not', 'risky-get-secrets', [[['apps'], ['secrets'], ['get']]], null],
    // Krane's match ignores resource names, and so does netatlas's: the names are given for the page to show.
    ['get on one named secret grants it, with the name', 'risky-get-secrets', [[[''], ['secrets'], ['get'], ['db-password']]], { resourceNames: ['db-password'] }],
    ['create on the exec of every resource, with get on pods, grants exec into pods', 'risky-exec-pods', [[[''], ['*/exec'], ['create']], [[''], ['pods'], ['get']]], GRANTED],
    ['create and get on pods alone do not: exec is a resource of its own', 'risky-exec-pods', [[[''], ['pods'], ['create', 'get']]], null],
    ['create and get on every resource of the core group grant it', 'risky-exec-pods', [[[''], ['*'], ['create', 'get']]], GRANTED],
    ['delete on every resource of the core group does not grant deleting any resource, which asks for every group', 'risky-any-resource-delete', [[[''], ['*'], ['delete']]], null],
    ['every verb on every resource of every group grants it', 'risky-any-resource-delete', [[['*'], ['*'], ['*']]], GRANTED],
    ['delete on pods of every group does not, since the rule asks for every resource', 'risky-any-resource-delete', [[['*'], ['pods'], ['delete']]], null],
    [
      'each verb on pods named one by one does not grant every verb on pods',
      'risky-any-verb-pods',
      [[[''], ['pods'], ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete', 'deletecollection']]],
      null,
    ],
    // Several match rules must all be granted by the same role.
    ['create on rolebindings alone does not grant binding a Role, which also asks bind on roles', 'risky-create-rolebinding-role', [[['rbac.authorization.k8s.io'], ['rolebindings'], ['create']]], null],
  ])('%s', (_name, id, rules, expected) => {
    expect(grants(id, rules)).toStrictEqual(expected);
  });
});
