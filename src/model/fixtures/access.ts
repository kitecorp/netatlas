// What the page models of Access read: atlas-b's shop with the example Roles and bindings the Access journey makes in
// its own namespace, rules made up for the rows, and rule results written out, so that a row about a page's words tests
// the page alone. The rules carry the ids of Krane's rules the page names, but their match and texts are written here:
// a test under src/model reads no file, and the rows on Krane's own file are server tests.
import type { AccessResult, RuleResult } from '../access-evaluate';
import { NO_ALLOW_LIST } from '../access-allow-list';
import type { RoleRef } from '../access-grants';
import type { FindingRow } from '../access-templates';
import type { AccessRule, AccessRuleSet, MatchRule } from '../krane-rules';
import type { ClusterResources, ClusterSnapshot, PodInfo, SubjectInfo } from '../types';
import { PROD } from './clusters';
import wcssRbac from './kubescape/workloadconfigurationscansummaries.rbac-record.get.json';
import { clusterRole, clusterRoleBinding, group, KIND_DEFAULTS, rbacOf, role, roleBinding, sa, user } from './rbac';
import { deployment, SHOP } from './shop';

/** One cluster's snapshot named atlas-b, as every Access address of the journeys names it. */
export const atlasB = (resources: ClusterResources, over: Partial<ClusterSnapshot> = {}): ClusterSnapshot => ({ ...PROD, name: 'atlas-b', resources, ...over });

/** The pods of a Deployment, each running as `account` rather than as the Deployment's own name. */
export const runningAs = (pods: readonly PodInfo[], account: string): PodInfo[] => pods.map((p) => ({ ...p, serviceAccount: account }));

/** A Deployment of one pod, running as an account named as the Deployment is, unless the row names another. */
export const workload = (namespace: string, name: string, account = name): PodInfo[] => runningAs(deployment(namespace, name, [`${name}-6c9d8f7b5-q2w4e`], []), account);

/** `r` with these pods too. */
export const withPods = (r: ClusterResources, ...pods: readonly PodInfo[][]): ClusterResources => ({ ...r, pods: [...r.pods, ...pods.flat()] });

// The example objects: a role with every verb on every resource bound cluster-wide to the account wide-client runs as,
// a secret reader bound to a group and to two users whose names hold markup and a direction control, the same rule
// bound to wide again (the allow list below hides it), and a binding to a role that does not exist. unbound-client runs
// as an account no binding names. The User name with U+202E is kept as netatlas keeps it: the reader shows U+FFFD in
// place of a direction control before anything else reads the name.
export const MARKUP_USER = user('<b>access-example-user</b>');
export const REVERSED_USER = user('access-example-�resu');
export const AUDITORS = group('access-example:auditors');
export const WIDE = sa('access-example', 'wide');
const ACCESS_EXAMPLE_WIDE = clusterRole('access-example-wide', [[['*'], ['*'], ['*']]]);
const SECRET_READER = role('access-example', 'secret-reader', [[[''], ['secrets'], ['get']]]);
const ALLOWED_SECRET_READER = role('access-example', 'allowed-secret-reader', [[[''], ['secrets'], ['get']]]);

export const ACCESS_EXAMPLE: ClusterResources = {
  ...withPods(SHOP, workload('access-example', 'wide-client', 'wide'), workload('access-example', 'unbound-client', 'unbound')),
  namespaces: [...SHOP.namespaces, { name: 'access-example', labels: { 'kubernetes.io/metadata.name': 'access-example' } }],
  rbac: rbacOf(
    ...KIND_DEFAULTS,
    ACCESS_EXAMPLE_WIDE,
    clusterRoleBinding('access-example-wide', ACCESS_EXAMPLE_WIDE, [WIDE]),
    SECRET_READER,
    roleBinding('access-example', 'secret-reader', SECRET_READER, [AUDITORS, MARKUP_USER, REVERSED_USER]),
    ALLOWED_SECRET_READER,
    // Written without a namespace, as a RoleBinding may name an account of its own namespace.
    roleBinding('access-example', 'allowed-secret-reader', ALLOWED_SECRET_READER, [sa('', 'wide')]),
    roleBinding('access-example', 'missing-role', { kind: 'Role', name: 'no-such-role' }, [sa('', 'wide')]),
  ),
};

export const ACCESS_EXAMPLE_SNAPSHOT: ClusterSnapshot = atlasB(ACCESS_EXAMPLE);

/** A rule of the rows: on, from Krane's file, and no params unless the row says otherwise. */
export const accessRule = (id: string, title: string, severity: AccessRule['severity'], how: AccessRule['how'], over: Partial<AccessRule> = {}): AccessRule => ({
  id,
  title,
  severity,
  info: `${title}: review them.`,
  on: true,
  offBy: null,
  how,
  params: {},
  from: 'krane',
  ...over,
});

const matchRule = (apiGroups: readonly string[], resources: readonly string[], verbs: readonly string[]): MatchRule => ({ apiGroups, resources, verbs, nonResourceURLs: [] });

export const OPEN_CLUSTER_WIDE = accessRule('subjects-with-open-cluster-wide-access', 'Subjects with too open cluster-wide access', 'danger', {
  kind: 'template',
  template: 'unrestricted-cluster-wide-subjects',
});
export const RISKY_GET_SECRETS = accessRule('risky-get-secrets', 'Risky Roles/ClusterRoles allowing viewing specific secrets', 'warning', {
  kind: 'risky-role',
  matchRules: [matchRule([''], ['secrets'], ['get'])],
});
export const NON_EXISTING_ROLES = accessRule('subjects-with-non-existing-roles', 'Subjects associated with non-existing roles', 'warning', {
  kind: 'template',
  template: 'undefined-role-subjects',
});
export const RISKY_ATTACH_PODS = accessRule('risky-attach-pods', 'Risky Roles/ClusterRoles allowing attaching pod and view all its logs in realtime', 'danger', {
  kind: 'risky-role',
  matchRules: [matchRule([''], ['pods/attach'], ['create']), matchRule([''], ['pods'], ['get'])],
});
export const MANY_SUBJECTS = accessRule('namespaces-with-many-subjects', 'Namespaces with multiple subjects', 'info', {
  kind: 'template',
  template: 'multiple-subject-namespaces',
  threshold: 5,
});

/** The rules the example objects are read against, with the allow list that hides the second secret reader's row. */
export const EXAMPLE_SET: AccessRuleSet = {
  rules: [OPEN_CLUSTER_WIDE, NON_EXISTING_ROLES, RISKY_GET_SECRETS],
  allow: { ...NO_ALLOW_LIST, common: { 'risky-get-secrets': { whitelist_role_names: ['allowed-secret-reader'] } } },
};

export const clusterRoleRef = (name: string): RoleRef => ({ kind: 'ClusterRole', namespace: '', name });
export const roleRef = (namespace: string, name: string): RoleRef => ({ kind: 'Role', namespace, name });

/** A row of a rule's finding: its subject (null for a role nothing binds), its roles and the namespaces they grant in. */
export const findingRow = (subject: SubjectInfo | null, roles: readonly RoleRef[], scopes: readonly (string | null)[], resourceNames: readonly string[] = []): FindingRow => ({
  subject,
  roles,
  scopes,
  resourceNames,
});

/** The rule matched these rows, graded by its severity. */
export const matched = (rule: AccessRule, rows: readonly FindingRow[], over: { readonly hidden?: number; readonly counts?: Extract<RuleResult['outcome'], { kind: 'matched' }>['counts'] } = {}): RuleResult => ({
  rule,
  outcome: { kind: 'matched', rows, hidden: over.hidden ?? 0, counts: over.counts ?? [] },
  grade: rule.severity,
});

/** The rule matched nothing: passed, or cannot tell while an object was kept only in part. */
export const unmatched = (rule: AccessRule, grade: 'passed' | 'cannot tell' = 'passed', hidden = 0): RuleResult => ({ rule, outcome: { kind: 'none', hidden }, grade });

/** The rule was not evaluated, for this reason: it then has no grade. */
export const notEvaluated = (rule: AccessRule, reason: 'psp' | 'query' | 'off'): RuleResult => ({ rule, outcome: { kind: 'not-evaluated', reason }, grade: null });

/** An evaluation's result written out: these rule results, no grant, and the objects kept only in part. */
export const accessResult = (results: readonly RuleResult[], cut: readonly string[] = []): AccessResult => ({ results, grants: [], cut });

/**
 * Kubescape's RBAC record of the ServiceAccount `namespace / name`, made from the one Kubescape wrote for istiod, failing
 * only the controls `failing` names; every other control of the record passed.
 */
export function rbacRecordOf(namespace: string, name: string, failing: readonly string[]): unknown {
  const controls = Object.fromEntries(
    Object.entries(wcssRbac.spec.controls).map(([id, control]) => [id, { ...control, status: { ...control.status, status: failing.includes(id) ? 'failed' : 'passed' } }]),
  );
  for (const id of failing.filter((c) => !(c in controls))) {
    controls[id] = { controlID: id, severity: { severity: 'Medium', scoreFactor: 5 }, status: { status: 'failed', subStatus: '', info: '' } };
  }
  return {
    ...wcssRbac,
    metadata: {
      ...wcssRbac.metadata,
      name: `serviceaccount-${name}-role-${name}-rolebinding-${name}`,
      labels: {
        ...wcssRbac.metadata.labels,
        'kubescape.io/role-name': name,
        'kubescape.io/role-namespace': namespace,
        'kubescape.io/rolebinding-name': name,
        'kubescape.io/rolebinding-namespace': namespace,
        'kubescape.io/workload-name': name,
        'kubescape.io/workload-namespace': namespace,
      },
    },
    spec: { ...wcssRbac.spec, controls },
  };
}
