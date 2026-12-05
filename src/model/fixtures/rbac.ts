// Roles, bindings and their subjects as netatlas keeps them, for the rows of Access. A role's rule is written as rows
// write it, [apiGroups, resources, verbs], with the resource names a rule narrows to as a fourth list.
import type { BindingInfo, ClusterResources, RbacObjects, RbacRule, RoleInfo, SubjectInfo } from '../types';

/** A resource rule as rows write it: its API groups, resources and verbs, and the resource names it narrows to. */
export type RuleRow = readonly [apiGroups: readonly string[], resources: readonly string[], verbs: readonly string[], resourceNames?: readonly string[]];

/** A rule of a role: a row of a resource rule, or a rule built whole, as nonResourceRule builds one. */
export type RuleInput = RuleRow | RbacRule;

/** The resource rule of a row. */
export const ruleOf = ([apiGroups, resources, verbs, resourceNames = []]: RuleRow): RbacRule => ({ apiGroups, resources, verbs, resourceNames, nonResourceURLs: [] });

/** A rule of URLs that are not resources, such as /healthz: it names no API group and no resource. */
export const nonResourceRule = (nonResourceURLs: readonly string[], verbs: readonly string[]): RbacRule => ({
  apiGroups: [],
  resources: [],
  verbs,
  resourceNames: [],
  nonResourceURLs,
});

const rbacRule = (rule: RuleInput): RbacRule => ('nonResourceURLs' in rule ? rule : ruleOf(rule));

/** What a row says of a role beyond its rules: made by Kubernetes or a cloud provider, or kept only in part. */
export interface RoleOptions {
  readonly platform?: boolean;
  readonly cut?: boolean;
}

/** A Role of `namespace`. */
export const role = (namespace: string, name: string, rules: readonly RuleInput[] = [], options: RoleOptions = {}): RoleInfo => ({
  kind: 'Role',
  namespace,
  name,
  rules: rules.map(rbacRule),
  platform: options.platform ?? false,
  cut: options.cut ?? false,
});

/** A ClusterRole, which has no namespace. */
export const clusterRole = (name: string, rules: readonly RuleInput[] = [], options: RoleOptions = {}): RoleInfo => ({
  ...role('', name, rules, options),
  kind: 'ClusterRole',
});

/** A ServiceAccount as a binding names it; `''` when the binding names no namespace, as a RoleBinding may. */
export const sa = (namespace: string, name: string): SubjectInfo => ({ kind: 'ServiceAccount', name, namespace });

/** A User; Kubernetes reads no namespace of one, but a binding may write one. */
export const user = (name: string, namespace = ''): SubjectInfo => ({ kind: 'User', name, namespace });

export const group = (name: string): SubjectInfo => ({ kind: 'Group', name, namespace: '' });

/** The role a binding names: a role built here, or the kind and name of one the cluster may not hold. */
export type RoleRefInput = Pick<RoleInfo, 'kind' | 'name'> | { readonly kind: string; readonly name: string };

/** A RoleBinding of `namespace`, naming `roleRef` for `subjects`. `cut` marks one kept only in part. */
export const roleBinding = (namespace: string, name: string, roleRef: RoleRefInput, subjects: readonly SubjectInfo[] = [], options: { readonly cut?: boolean } = {}): BindingInfo => ({
  kind: 'RoleBinding',
  namespace,
  name,
  roleRef: { kind: roleRef.kind, name: roleRef.name },
  subjects,
  cut: options.cut ?? false,
});

/** A ClusterRoleBinding, which has no namespace and grants in every namespace. */
export const clusterRoleBinding = (name: string, roleRef: RoleRefInput, subjects: readonly SubjectInfo[] = [], options: { readonly cut?: boolean } = {}): BindingInfo => ({
  ...roleBinding('', name, roleRef, subjects, options),
  kind: 'ClusterRoleBinding',
});

/** A cluster's Roles and bindings: each object in the list of its kind, in the order given. */
export function rbacOf(...objects: readonly (RoleInfo | BindingInfo)[]): RbacObjects {
  const roles = (kind: RoleInfo['kind']) => objects.filter((o): o is RoleInfo => o.kind === kind);
  const bindings = (kind: BindingInfo['kind']) => objects.filter((o): o is BindingInfo => o.kind === kind);
  return { roles: roles('Role'), clusterRoles: roles('ClusterRole'), roleBindings: bindings('RoleBinding'), clusterRoleBindings: bindings('ClusterRoleBinding') };
}

/** `r` holding these Roles and bindings, and no other. */
export const withRbac = (r: ClusterResources, ...objects: readonly (RoleInfo | BindingInfo)[]): ClusterResources => ({ ...r, rbac: rbacOf(...objects) });

// The default ClusterRoles and ClusterRoleBindings of a kind cluster that the rows of Access read, each with the rules
// those rows need rather than every rule Kubernetes gives it, and the default bindings those rows read: cluster-admin's
// to system:masters, and system:public-info-viewer's to every caller. Kubernetes labels each as one of its defaults,
// which is how netatlas tells a role it made.
export const CLUSTER_ADMIN = clusterRole('cluster-admin', [[['*'], ['*'], ['*']]], { platform: true });
export const PUBLIC_INFO_VIEWER = clusterRole('system:public-info-viewer', [nonResourceRule(['/healthz', '/livez', '/readyz', '/version'], ['get'])], { platform: true });
export const VIEW = clusterRole('view', [[[''], ['pods', 'services'], ['get', 'list', 'watch']]], { platform: true });
export const JOB_CONTROLLER = clusterRole('system:controller:job-controller', [[['batch'], ['jobs'], ['create']]], { platform: true });

export const KIND_DEFAULTS: readonly (RoleInfo | BindingInfo)[] = [
  CLUSTER_ADMIN,
  clusterRoleBinding('cluster-admin', CLUSTER_ADMIN, [group('system:masters')]),
  PUBLIC_INFO_VIEWER,
  clusterRoleBinding('system:public-info-viewer', PUBLIC_INFO_VIEWER, [group('system:authenticated'), group('system:unauthenticated')]),
  VIEW,
  JOB_CONTROLLER,
];
