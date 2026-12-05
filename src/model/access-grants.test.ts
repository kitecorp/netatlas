import { describe, expect, it } from 'vitest';
import { accountOf, type Grant, grantsOf, type RoleRef, roleText, scopeText, serviceAccountGroups, subjectKey, subjectText } from './access-grants';
import { clusterRole, clusterRoleBinding, group, rbacOf, role, roleBinding, sa, user } from './fixtures/rbac';
import type { SubjectInfo } from './types';

// A RoleBinding grants in its own namespace, also when it names a ClusterRole; a ClusterRoleBinding grants in every
// namespace. Kubernetes looks a RoleBinding's Role up in the binding's namespace and a ClusterRole by name, and a role
// it cannot find grants nothing.

const DEPLOYER = role('shop', 'deployer', [[['apps'], ['deployments'], ['create']]]);
const WIDE_ADMIN = clusterRole('wide-admin', [[['*'], ['*'], ['*']]]);

const roleRef = (kind: string, namespace: string, name: string): RoleRef => ({ kind, namespace, name });

describe('who holds which role, and where', () => {
  it('a RoleBinding to a Role of its namespace grants that Role in the namespace', () => {
    const rbac = rbacOf(DEPLOYER, roleBinding('shop', 'deployer', DEPLOYER, [sa('shop', 'deployer')]));

    expect(grantsOf(rbac)).toStrictEqual<Grant[]>([
      {
        subject: { kind: 'ServiceAccount', name: 'deployer', namespace: 'shop' },
        binding: { kind: 'RoleBinding', namespace: 'shop', name: 'deployer' },
        role: roleRef('Role', 'shop', 'deployer'),
        defined: DEPLOYER,
        scope: 'shop',
      },
    ]);
  });

  it("a RoleBinding to a ClusterRole grants it in the binding's namespace alone", () => {
    const rbac = rbacOf(WIDE_ADMIN, roleBinding('shop', 'wide', WIDE_ADMIN, [sa('shop', 'deployer')]));

    expect(grantsOf(rbac)).toStrictEqual<Grant[]>([
      {
        subject: { kind: 'ServiceAccount', name: 'deployer', namespace: 'shop' },
        binding: { kind: 'RoleBinding', namespace: 'shop', name: 'wide' },
        role: roleRef('ClusterRole', '', 'wide-admin'),
        defined: WIDE_ADMIN,
        scope: 'shop',
      },
    ]);
  });

  it('a ClusterRoleBinding grants its ClusterRole in every namespace', () => {
    const rbac = rbacOf(WIDE_ADMIN, clusterRoleBinding('wide', WIDE_ADMIN, [sa('shop', 'deployer')]));

    expect(grantsOf(rbac)).toStrictEqual<Grant[]>([
      {
        subject: { kind: 'ServiceAccount', name: 'deployer', namespace: 'shop' },
        binding: { kind: 'ClusterRoleBinding', namespace: '', name: 'wide' },
        role: roleRef('ClusterRole', '', 'wide-admin'),
        defined: WIDE_ADMIN,
        scope: null,
      },
    ]);
  });

  it('a RoleBinding to a Role that exists only in another namespace grants a role that does not exist', () => {
    const rbac = rbacOf(role('billing', 'reader', [[[''], ['pods'], ['get']]]), roleBinding('shop', 'reader', { kind: 'Role', name: 'reader' }, [sa('shop', 'deployer')]));

    expect(grantsOf(rbac).map((g) => [g.role, g.defined, g.scope])).toStrictEqual([[roleRef('Role', 'shop', 'reader'), null, 'shop']]);
  });

  it('a ClusterRoleBinding to a ClusterRole that does not exist grants a role that does not exist', () => {
    const rbac = rbacOf(clusterRoleBinding('gone', { kind: 'ClusterRole', name: 'gone' }, [sa('shop', 'deployer')]));

    expect(grantsOf(rbac).map((g) => [g.role, g.defined, g.scope])).toStrictEqual([[roleRef('ClusterRole', '', 'gone'), null, null]]);
  });

  // A RoleBinding that names a ClusterRole finds it among ClusterRoles, never among the Roles of its namespace.
  it('a RoleBinding to a ClusterRole that exists only as a Role of the same name grants a role that does not exist', () => {
    const rbac = rbacOf(role('shop', 'viewer', [[[''], ['pods'], ['get']]]), roleBinding('shop', 'viewer', { kind: 'ClusterRole', name: 'viewer' }, [sa('shop', 'deployer')]));

    expect(grantsOf(rbac).map((g) => [g.role, g.defined, g.scope])).toStrictEqual([[roleRef('ClusterRole', '', 'viewer'), null, 'shop']]);
  });
});

describe('the subjects a binding names', () => {
  // Kubernetes reads a ServiceAccount named without a namespace in a RoleBinding as one of the binding's namespace.
  it("a ServiceAccount without a namespace is one of the binding's namespace", () => {
    const rbac = rbacOf(DEPLOYER, roleBinding('shop', 'deployer', DEPLOYER, [sa('', 'client')]));

    expect(grantsOf(rbac).map((g) => [g.subject, g.scope])).toStrictEqual([[{ kind: 'ServiceAccount', name: 'client', namespace: 'shop' }, 'shop']]);
  });

  it("a ServiceAccount of another namespace keeps it, and is granted in the binding's namespace", () => {
    const rbac = rbacOf(DEPLOYER, roleBinding('shop', 'deployer', DEPLOYER, [sa('legacy', 'client')]));

    expect(grantsOf(rbac).map((g) => [g.subject, g.scope])).toStrictEqual([[{ kind: 'ServiceAccount', name: 'client', namespace: 'legacy' }, 'shop']]);
  });

  // Kubernetes compares a User and a Group by name alone: a namespace written on one means nothing.
  it('a User or a Group written with a namespace has none', () => {
    const groupWithNamespace: SubjectInfo = { kind: 'Group', name: 'auditors', namespace: 'x' };
    const rbac = rbacOf(DEPLOYER, roleBinding('shop', 'deployer', DEPLOYER, [user('alice', 'x'), groupWithNamespace]));

    expect(grantsOf(rbac).map((g) => g.subject)).toStrictEqual([
      { kind: 'Group', name: 'auditors', namespace: '' },
      { kind: 'User', name: 'alice', namespace: '' },
    ]);
  });

  it('a binding with three subjects grants three times', () => {
    const rbac = rbacOf(DEPLOYER, roleBinding('shop', 'deployer', DEPLOYER, [sa('shop', 'deployer'), user('alice'), group('auditors')]));

    expect(grantsOf(rbac).map((g) => [g.subject.kind, g.subject.name])).toStrictEqual([
      ['Group', 'auditors'],
      ['ServiceAccount', 'deployer'],
      ['User', 'alice'],
    ]);
  });

  it('a binding with no subject grants nothing', () => {
    expect(grantsOf(rbacOf(DEPLOYER, roleBinding('shop', 'deployer', DEPLOYER, [])))).toStrictEqual([]);
  });
});

describe('the order of grants', () => {
  // By subject, then by role, then by namespace with every namespace first, whatever order the cluster lists them in.
  it('is by subject, then role, then where, with every namespace first', () => {
    const view = clusterRole('view', [[[''], ['pods'], ['get']]]);
    const deployer = sa('shop', 'deployer');
    const rbac = rbacOf(
      DEPLOYER,
      view,
      clusterRoleBinding('alice-view', view, [user('alice')]),
      roleBinding('shop', 'deployer', DEPLOYER, [deployer]),
      roleBinding('shop', 'deployer-view', view, [deployer]),
      roleBinding('shop', 'auditors-view', view, [group('auditors')]),
      roleBinding('billing', 'deployer-view', view, [deployer]),
      clusterRoleBinding('deployer-view', view, [deployer]),
    );

    expect(grantsOf(rbac).map((g) => [g.subject.kind, g.subject.namespace, g.subject.name, g.role.kind, g.role.namespace, g.role.name, g.scope])).toStrictEqual([
      ['Group', '', 'auditors', 'ClusterRole', '', 'view', 'shop'],
      ['ServiceAccount', 'shop', 'deployer', 'ClusterRole', '', 'view', null],
      ['ServiceAccount', 'shop', 'deployer', 'ClusterRole', '', 'view', 'billing'],
      ['ServiceAccount', 'shop', 'deployer', 'ClusterRole', '', 'view', 'shop'],
      ['ServiceAccount', 'shop', 'deployer', 'Role', 'shop', 'deployer', 'shop'],
      ['User', '', 'alice', 'ClusterRole', '', 'view', null],
    ]);
  });
});

describe('the words for a subject, a role and where it is granted', () => {
  it.each<[string, () => string, string]>([
    ['a ServiceAccount is keyed by its namespace and name', () => subjectKey(sa('shop', 'deployer')), 'ServiceAccount:shop/deployer'],
    ['a User is keyed by its name', () => subjectKey(user('alice')), 'User:alice'],
    ['a Group is keyed by its name', () => subjectKey(group('auditors')), 'Group:auditors'],
    ['a ServiceAccount is written with its namespace', () => subjectText(sa('shop', 'deployer')), 'ServiceAccount shop / deployer'],
    ['a User is written by its name', () => subjectText(user('alice')), 'User alice'],
    ['a Group is written by its name', () => subjectText(group('auditors')), 'Group auditors'],
    // The page shows a name as text: markup in a name stays the characters it is.
    ['a name that holds markup is written as it is', () => subjectText(user('<b>access-example-user</b>')), 'User <b>access-example-user</b>'],
    ['a Role is written with its namespace', () => roleText(roleRef('Role', 'shop', 'deployer')), 'Role shop / deployer'],
    ['a ClusterRole is written by its name', () => roleText(roleRef('ClusterRole', '', 'wide-admin')), 'ClusterRole wide-admin'],
    ['a namespace is written by its name', () => scopeText('shop'), 'shop'],
    ['a grant in every namespace says so', () => scopeText(null), 'every namespace'],
  ])('%s', (_name, words, expected) => {
    expect(words()).toBe(expected);
  });
});

describe('the groups a ServiceAccount is a member of', () => {
  it('are every service account, those of its namespace, and every signed-in caller', () => {
    expect(serviceAccountGroups('shop')).toStrictEqual(['system:serviceaccounts', 'system:serviceaccounts:shop', 'system:authenticated']);
  });
});

// Kubernetes signs a service account in as the user `system:serviceaccount:<namespace>:<name>`, and a binding's User
// subject grants whoever signs in under that name: a User of that name is the account. Neither part of the name may
// hold a colon or be empty, so any other name is no account.
describe('the service account a subject is', () => {
  it.each<[string, SubjectInfo, SubjectInfo | null]>([
    ['a ServiceAccount is itself', sa('shop', 'ci'), sa('shop', 'ci')],
    ["a User named as the account's user is that account", user('system:serviceaccount:shop:ci'), sa('shop', 'ci')],
    ['a User named with no namespace is none', user('system:serviceaccount::ci'), null],
    ['a User named with no account name is none', user('system:serviceaccount:shop:'), null],
    ['a User named with a namespace alone is none', user('system:serviceaccount:shop'), null],
    ['a User named with a third part is none', user('system:serviceaccount:shop:ci:extra'), null],
    ['a User named as the group of a namespace\'s accounts is none', user('system:serviceaccounts:shop'), null],
    ['a User whose name differs in case is none', user('System:serviceaccount:shop:ci'), null],
    ["a Group named as an account's user is none", group('system:serviceaccount:shop:ci'), null],
    ['a User of another name is none', user('alice'), null],
  ])('%s', (_case, subject, expected) => {
    expect(accountOf(subject)).toStrictEqual(expected);
  });

  // The grant keeps the subject as the binding writes it, so its row reads as the binding does and the allow list
  // compares the name as Krane does.
  it("leaves a grant's User subject named as an account as it is written", () => {
    const rbac = rbacOf(WIDE_ADMIN, clusterRoleBinding('ci-admin', WIDE_ADMIN, [user('system:serviceaccount:shop:ci')]));

    expect(grantsOf(rbac).map((g) => g.subject)).toStrictEqual([{ kind: 'User', name: 'system:serviceaccount:shop:ci', namespace: '' }]);
  });
});
