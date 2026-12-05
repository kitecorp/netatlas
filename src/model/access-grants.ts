// Each binding read as Kubernetes reads it: a RoleBinding grants in its own namespace, also when it names a ClusterRole,
// and a ClusterRoleBinding grants in every namespace. Kubernetes finds a RoleBinding's Role in the binding's namespace
// and a ClusterRole by name, and a role it cannot find grants nothing. Krane's graph instead pairs any role of a
// subject with any of its namespaces; netatlas keeps each binding's role and namespace together.
import { compareText } from './classes';
import type { BindingInfo, RbacObjects, RoleInfo, SubjectInfo } from './types';

/** The role a binding names, whether or not the cluster holds it: a ClusterRole's namespace is `''`. */
export interface RoleRef {
  readonly kind: string;
  readonly namespace: string;
  readonly name: string;
}

/** One subject holding one binding's role, where that binding grants it. */
export interface Grant {
  /** A ServiceAccount's namespace filled in; a User's and a Group's namespace is `''`. */
  readonly subject: SubjectInfo;
  readonly binding: { readonly kind: BindingInfo['kind']; readonly namespace: string; readonly name: string };
  readonly role: RoleRef;
  /** null: the role the binding names does not exist. */
  readonly defined: RoleInfo | null;
  /** The namespace it grants in; null for every namespace. */
  readonly scope: string | null;
}

/** Each account is one per namespace and name; Kubernetes compares a User and a Group by name alone. */
export const subjectKey = (s: SubjectInfo): string => (s.kind === 'ServiceAccount' ? `${s.kind}:${s.namespace}/${s.name}` : `${s.kind}:${s.name}`);

export const subjectText = (s: SubjectInfo): string => (s.kind === 'ServiceAccount' ? `${s.kind} ${s.namespace} / ${s.name}` : `${s.kind} ${s.name}`);

export const roleText = (r: RoleRef): string => (r.namespace === '' ? `${r.kind} ${r.name}` : `${r.kind} ${r.namespace} / ${r.name}`);

export const bindingText = (b: Grant['binding']): string => (b.namespace === '' ? `${b.kind} ${b.name}` : `${b.kind} ${b.namespace} / ${b.name}`);

export const scopeText = (scope: string | null): string => scope ?? 'every namespace';

const ACCOUNT_USER = 'system:serviceaccount:';

/**
 * The service account a subject is, or null. Kubernetes signs an account in as the user
 * `system:serviceaccount:<namespace>:<name>`, and a binding's User subject grants whoever signs in under its name, so a
 * User of exactly that name is the account. Neither a namespace nor an account's name may hold a colon.
 */
export function accountOf(s: SubjectInfo): SubjectInfo | null {
  if (s.kind === 'ServiceAccount') return s;
  if (s.kind !== 'User' || !s.name.startsWith(ACCOUNT_USER)) return null;
  const parts = s.name.slice(ACCOUNT_USER.length).split(':');
  const [namespace = '', name = ''] = parts;
  return parts.length === 2 && namespace !== '' && name !== '' ? { kind: 'ServiceAccount', namespace, name } : null;
}

/** The groups every ServiceAccount of a namespace is a member of. */
export const serviceAccountGroups = (namespace: string): readonly string[] => ['system:serviceaccounts', `system:serviceaccounts:${namespace}`, 'system:authenticated'];

/** Every namespace first, then the namespaces by name. */
export const compareScopes = (a: string | null, b: string | null): number => (a === b ? 0 : a === null ? -1 : b === null ? 1 : compareText(a, b));

/** A subject as Kubernetes reads it: a ServiceAccount named without a namespace is one of the binding's namespace. */
function subjectIn(s: SubjectInfo, binding: BindingInfo): SubjectInfo {
  if (s.kind !== 'ServiceAccount') return { kind: s.kind, name: s.name, namespace: '' };
  return { kind: s.kind, name: s.name, namespace: s.namespace === '' ? binding.namespace : s.namespace };
}

const roleKey = (kind: string, namespace: string, name: string): string => `${kind}:${namespace}/${name}`;

export function grantsOf(rbac: RbacObjects): readonly Grant[] {
  const roles = new Map<string, RoleInfo>();
  for (const r of [...rbac.roles, ...rbac.clusterRoles]) roles.set(roleKey(r.kind, r.namespace, r.name), r);
  const grants: Grant[] = [];
  for (const b of [...rbac.roleBindings, ...rbac.clusterRoleBindings]) {
    // Only a Role is looked up in the binding's namespace; a ClusterRole, also one a RoleBinding names, by name alone.
    const role: RoleRef = { kind: b.roleRef.kind, namespace: b.roleRef.kind === 'Role' ? b.namespace : '', name: b.roleRef.name };
    const defined = roles.get(roleKey(role.kind, role.namespace, role.name)) ?? null;
    const binding = { kind: b.kind, namespace: b.namespace, name: b.name };
    const scope = b.kind === 'RoleBinding' ? b.namespace : null;
    for (const s of b.subjects) grants.push({ subject: subjectIn(s, b), binding, role, defined, scope });
  }
  const keyed = grants.map((g) => ({ g, subject: subjectKey(g.subject), role: roleText(g.role) }));
  keyed.sort((a, b) => compareText(a.subject, b.subject) || compareText(a.role, b.role) || compareScopes(a.g.scope, b.g.scope));
  return keyed.map((k) => k.g);
}
