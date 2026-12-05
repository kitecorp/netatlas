import { describe, expect, it } from 'vitest';
import { grantsOf, type RoleRef } from './access-grants';
import {
  type Allowed,
  type FindingRow,
  multipleRoleSubjects,
  multipleSubjectNamespaces,
  rbacManaging,
  type RuleOutcome,
  unauthenticatedSubjectAccess,
  undefinedRoleSubjects,
  unrestrictedClusterWide,
  unrestrictedNamespaceLevel,
} from './access-templates';
import { clusterRole, clusterRoleBinding, group, KIND_DEFAULTS, nonResourceRule, rbacOf, role, roleBinding, type RuleInput, sa, user, VIEW } from './fixtures/rbac';
import type { BindingInfo, RoleInfo, SubjectInfo } from './types';

// Krane's named templates, each one fixed query of its graph, written as code. Unlike Krane's queries, which pair any
// role of a subject with any namespace of it, netatlas reads each binding as given: its role, where it grants.

const NOTHING_ALLOWED: Allowed = { roles: new Set(), subjects: new Set(), namespaces: new Set() };
const allowing = (field: keyof Allowed, ...names: string[]): Allowed => ({ ...NOTHING_ALLOWED, [field]: new Set(names) });

const NONE: RuleOutcome = { kind: 'none', hidden: 0 };
const matched = (rows: readonly FindingRow[], counts: Extract<RuleOutcome, { kind: 'matched' }>['counts'] = []): RuleOutcome => ({ kind: 'matched', rows, hidden: 0, counts });
const row = (subject: SubjectInfo, roles: readonly RoleRef[], scopes: readonly (string | null)[]): FindingRow => ({ subject, roles, scopes, resourceNames: [] });

const clusterRoleRef = (name: string): RoleRef => ({ kind: 'ClusterRole', namespace: '', name });
const roleRef = (namespace: string, name: string): RoleRef => ({ kind: 'Role', namespace, name });

const grants = (...objects: readonly (RoleInfo | BindingInfo)[]) => grantsOf(rbacOf(...objects));

const CLIENT = sa('legacy', 'client');
const DEPLOYER = sa('shop', 'deployer');
const WIDE_ADMIN = clusterRole('wide-admin', [[['*'], ['*'], ['*']]]);

describe('subjects with every right on every resource', () => {
  it('a ClusterRoleBinding to a role with every verb on every resource is open cluster-wide access', () => {
    const g = grants(WIDE_ADMIN, clusterRoleBinding('wide', WIDE_ADMIN, [CLIENT]));

    expect([unrestrictedClusterWide(g, NOTHING_ALLOWED), unrestrictedNamespaceLevel(g, NOTHING_ALLOWED)]).toStrictEqual([
      matched([row(CLIENT, [clusterRoleRef('wide-admin')], [null])]),
      NONE,
    ]);
  });

  // A RoleBinding grants in its namespace alone, also when it names a ClusterRole.
  it('a RoleBinding to the same role is open access in its namespace, not cluster-wide', () => {
    const g = grants(WIDE_ADMIN, roleBinding('legacy', 'wide', WIDE_ADMIN, [CLIENT]));

    expect([unrestrictedClusterWide(g, NOTHING_ALLOWED), unrestrictedNamespaceLevel(g, NOTHING_ALLOWED)]).toStrictEqual([
      NONE,
      matched([row(CLIENT, [clusterRoleRef('wide-admin')], ['legacy'])]),
    ]);
  });

  // The query asks for the core group or every group, every resource and every verb. A rule of URLs has no API group.
  it.each<[string, readonly RuleInput[], RuleOutcome]>([
    ['every verb on every resource of the core group is open access', [[[''], ['*'], ['*']]], matched([row(CLIENT, [clusterRoleRef('open')], [null])])],
    ['every verb on every resource of one other group is not', [[['apps'], ['*'], ['*']]], NONE],
    ['every verb on every URL that is not a resource is not', [nonResourceRule(['*'], ['*'])], NONE],
  ])('%s', (_name, rules, expected) => {
    const open = clusterRole('open', rules);

    expect(unrestrictedClusterWide(grants(open, clusterRoleBinding('open', open, [CLIENT])), NOTHING_ALLOWED)).toStrictEqual(expected);
  });

  it('cluster-admin bound to system:masters is left out, as a role Kubernetes made', () => {
    expect(unrestrictedClusterWide(grants(...KIND_DEFAULTS), NOTHING_ALLOWED)).toStrictEqual(NONE);
  });

  // Krane's graph would join this account's cluster-wide binding with the namespace-level role of its other binding.
  it('one account with a cluster-wide role that reads pods and every right in shop has open access in shop alone', () => {
    const podReader = clusterRole('pod-reader', [[[''], ['pods'], ['get']]]);
    const all = role('shop', 'all', [[['*'], ['*'], ['*']]]);
    const g = grants(podReader, all, clusterRoleBinding('pod-reader', podReader, [DEPLOYER]), roleBinding('shop', 'all', all, [DEPLOYER]));

    expect([unrestrictedClusterWide(g, NOTHING_ALLOWED), unrestrictedNamespaceLevel(g, NOTHING_ALLOWED)]).toStrictEqual([
      NONE,
      matched([row(DEPLOYER, [roleRef('shop', 'all')], ['shop'])]),
    ]);
  });

  // Krane's queries compare a subject's name alone, a ServiceAccount's too.
  it("a subject whose name the allow list holds is hidden, and counted", () => {
    const g = grants(WIDE_ADMIN, clusterRoleBinding('wide', WIDE_ADMIN, [CLIENT]));

    expect(unrestrictedClusterWide(g, allowing('subjects', 'client'))).toStrictEqual({ kind: 'none', hidden: 1 });
  });
});

describe('subjects that may manage RBAC', () => {
  const managing = (rules: readonly RuleInput[], options: { readonly platform?: boolean } = {}) => {
    const r = role('shop', 'rbac-writer', rules, options);
    return rbacManaging(grants(r, roleBinding('shop', 'rbac-writer', r, [DEPLOYER])), NOTHING_ALLOWED);
  };

  it.each<[string, readonly RuleInput[], RuleOutcome]>([
    ['create on rolebindings is managing RBAC', [[['rbac.authorization.k8s.io'], ['rolebindings'], ['create']]], matched([row(DEPLOYER, [roleRef('shop', 'rbac-writer')], ['shop'])])],
    ['get on rolebindings is not', [[['rbac.authorization.k8s.io'], ['rolebindings'], ['get']]], NONE],
    ['every verb on every resource of every group is', [[['*'], ['*'], ['*']]], matched([row(DEPLOYER, [roleRef('shop', 'rbac-writer')], ['shop'])])],
  ])('%s', (_name, rules, expected) => {
    expect(managing(rules)).toStrictEqual(expected);
  });

  it('a role Kubernetes made is left out', () => {
    expect(managing([[['rbac.authorization.k8s.io'], ['rolebindings'], ['create']]], { platform: true })).toStrictEqual(NONE);
  });

  it('a binding to a role that does not exist is not', () => {
    expect(rbacManaging(grants(roleBinding('shop', 'x', { kind: 'Role', name: 'no-such-role' }, [DEPLOYER])), NOTHING_ALLOWED)).toStrictEqual(NONE);
  });
});

describe('subjects bound to a role that does not exist', () => {
  it('a RoleBinding to a missing Role is listed with the role it names and its namespace', () => {
    expect(undefinedRoleSubjects(grants(roleBinding('shop', 'x', { kind: 'Role', name: 'no-such-role' }, [DEPLOYER])))).toStrictEqual(
      matched([row(DEPLOYER, [roleRef('shop', 'no-such-role')], ['shop'])]),
    );
  });

  it('a RoleBinding to a Role that exists is not', () => {
    const r = role('shop', 'reader', [[[''], ['pods'], ['get']]]);

    expect(undefinedRoleSubjects(grants(r, roleBinding('shop', 'reader', r, [DEPLOYER])))).toStrictEqual(NONE);
  });
});

describe('subjects with many roles, four or more', () => {
  const AUDITOR = clusterRole('auditor', [[[''], ['events'], ['list']]]);
  const VIEWER = clusterRole('viewer', [[[''], ['pods'], ['get']]]);
  const BUILDER = role('shop', 'builder', [[['batch'], ['jobs'], ['create']]]);
  const OWN = role('shop', 'deployer', [[['apps'], ['deployments'], ['create']]]);

  it('an account holding four roles is listed once, with its roles in order and where they are granted', () => {
    const g = grants(
      AUDITOR,
      VIEWER,
      BUILDER,
      OWN,
      roleBinding('shop', 'deployer', OWN, [DEPLOYER]),
      roleBinding('shop', 'viewer', VIEWER, [DEPLOYER]),
      clusterRoleBinding('auditor', AUDITOR, [DEPLOYER]),
      roleBinding('shop', 'builder', BUILDER, [DEPLOYER]),
    );

    expect(multipleRoleSubjects(g, NOTHING_ALLOWED, 4)).toStrictEqual(
      matched([row(DEPLOYER, [clusterRoleRef('auditor'), clusterRoleRef('viewer'), roleRef('shop', 'builder'), roleRef('shop', 'deployer')], [null, 'shop'])]),
    );
  });

  it('three roles, one of them bound twice, are three', () => {
    const g = grants(VIEWER, BUILDER, OWN, roleBinding('shop', 'deployer', OWN, [DEPLOYER]), roleBinding('shop', 'viewer', VIEWER, [DEPLOYER]), roleBinding('billing', 'viewer', VIEWER, [DEPLOYER]), roleBinding('shop', 'builder', BUILDER, [DEPLOYER]));

    expect(multipleRoleSubjects(g, NOTHING_ALLOWED, 4)).toStrictEqual(NONE);
  });

  it('a role Kubernetes made and a role that does not exist are not counted', () => {
    const g = grants(
      VIEWER,
      BUILDER,
      OWN,
      VIEW,
      roleBinding('shop', 'deployer', OWN, [DEPLOYER]),
      roleBinding('shop', 'viewer', VIEWER, [DEPLOYER]),
      roleBinding('shop', 'builder', BUILDER, [DEPLOYER]),
      roleBinding('shop', 'view', VIEW, [DEPLOYER]),
      roleBinding('shop', 'gone', { kind: 'Role', name: 'no-such-role' }, [DEPLOYER]),
    );

    expect(multipleRoleSubjects(g, NOTHING_ALLOWED, 4)).toStrictEqual(NONE);
  });

  // Krane's query groups subjects by name; two accounts of one name in two namespaces are two accounts.
  it('two accounts named deployer in two namespaces, with two roles each, are two accounts', () => {
    const inBilling = sa('billing', 'deployer');
    const g = grants(
      VIEWER,
      AUDITOR,
      roleBinding('shop', 'viewer', VIEWER, [DEPLOYER]),
      roleBinding('shop', 'auditor', AUDITOR, [DEPLOYER]),
      roleBinding('billing', 'viewer', VIEWER, [inBilling]),
      roleBinding('billing', 'auditor', AUDITOR, [inBilling]),
    );

    expect(multipleRoleSubjects(g, NOTHING_ALLOWED, 4)).toStrictEqual(NONE);
  });

  it('an account whose name the allow list holds is hidden, and counted', () => {
    const g = grants(AUDITOR, VIEWER, BUILDER, OWN, ...[AUDITOR, VIEWER, BUILDER, OWN].map((r) => roleBinding('shop', r.name, r, [DEPLOYER])));

    expect(multipleRoleSubjects(g, allowing('subjects', 'deployer'), 4)).toStrictEqual({ kind: 'none', hidden: 1 });
  });
});

describe('namespaces with many subjects, five or more', () => {
  const READER = role('shop', 'reader', [[[''], ['pods'], ['get']]]);
  const WIDE_READER = clusterRole('reader', [[[''], ['pods'], ['get']]]);
  const accounts = (count: number) => ['a', 'b', 'c', 'd', 'e'].slice(0, count).map((name) => sa('shop', name));
  const inShop = (count: number) => grants(READER, roleBinding('shop', 'readers', READER, accounts(count)));
  const clusterWide = () => grants(WIDE_READER, clusterRoleBinding('readers', WIDE_READER, accounts(5)));

  it('five subjects granted in shop are listed, and counted in shop', () => {
    expect(multipleSubjectNamespaces(inShop(5), NOTHING_ALLOWED, 5)).toStrictEqual(
      matched(
        accounts(5).map((s) => row(s, [roleRef('shop', 'reader')], ['shop'])),
        [{ scope: 'shop', subjects: 5 }],
      ),
    );
  });

  it('four are not', () => {
    expect(multipleSubjectNamespaces(inShop(4), NOTHING_ALLOWED, 5)).toStrictEqual(NONE);
  });

  it('five subjects granted in every namespace are counted there', () => {
    expect(multipleSubjectNamespaces(clusterWide(), NOTHING_ALLOWED, 5)).toStrictEqual(
      matched(
        accounts(5).map((s) => row(s, [clusterRoleRef('reader')], [null])),
        [{ scope: null, subjects: 5 }],
      ),
    );
  });

  // The query leaves no role out: a role Kubernetes made counts too.
  it('subjects granted a role Kubernetes made are counted', () => {
    const g = grants(VIEW, roleBinding('shop', 'view', VIEW, accounts(5)));

    expect(multipleSubjectNamespaces(g, NOTHING_ALLOWED, 5)).toStrictEqual(
      matched(
        accounts(5).map((s) => row(s, [clusterRoleRef('view')], ['shop'])),
        [{ scope: 'shop', subjects: 5 }],
      ),
    );
  });

  // Krane names every namespace `*`, and its allow list compares names exactly: `*` hides that one, not each namespace.
  it('an allow list holding * hides the subjects granted in every namespace, and counts them', () => {
    expect(multipleSubjectNamespaces(clusterWide(), allowing('namespaces', '*'), 5)).toStrictEqual({ kind: 'none', hidden: 5 });
  });

  it('an allow list holding * hides nothing granted in shop', () => {
    expect(multipleSubjectNamespaces(inShop(5), allowing('namespaces', '*'), 5)).toStrictEqual(
      matched(
        accounts(5).map((s) => row(s, [roleRef('shop', 'reader')], ['shop'])),
        [{ scope: 'shop', subjects: 5 }],
      ),
    );
  });
});

describe('subjects granting access to callers who are not signed in', () => {
  // Krane's own parameters, from its rule file.
  const PARAMS = {
    unauthenticated_subject_names: ['system:anonymous', 'system:unauthenticated'],
    baseline_role_names: ['system:public-info-viewer', 'kubeadm:bootstrap-signer-clusterinfo'],
  };
  const UNAUTHENTICATED = group('system:unauthenticated');
  const unauthenticatedView = clusterRoleBinding('anonymous-view', VIEW, [UNAUTHENTICATED]);

  it('the role every cluster grants them, to read its health and version, is left out', () => {
    expect(unauthenticatedSubjectAccess(grants(...KIND_DEFAULTS), NOTHING_ALLOWED, PARAMS)).toStrictEqual(NONE);
  });

  // Unlike the other rules, this one does not leave out roles Kubernetes made: they are the likeliest to be bound.
  it('view bound to them is listed, though Kubernetes made it', () => {
    expect(unauthenticatedSubjectAccess(grantsOf(rbacOf(...KIND_DEFAULTS, unauthenticatedView)), NOTHING_ALLOWED, PARAMS)).toStrictEqual(
      matched([row(UNAUTHENTICATED, [clusterRoleRef('view')], [null])]),
    );
  });

  it('a binding of the anonymous user to a role that does not exist is not', () => {
    const g = grants(...KIND_DEFAULTS, clusterRoleBinding('anonymous-gone', { kind: 'ClusterRole', name: 'gone' }, [user('system:anonymous')]));

    expect(unauthenticatedSubjectAccess(g, NOTHING_ALLOWED, PARAMS)).toStrictEqual(NONE);
  });

  it('view bound to every signed-in caller is not', () => {
    const g = grants(...KIND_DEFAULTS, clusterRoleBinding('authenticated-view', VIEW, [group('system:authenticated')]));

    expect(unauthenticatedSubjectAccess(g, NOTHING_ALLOWED, PARAMS)).toStrictEqual(NONE);
  });

  it('a role whose name the allow list holds is hidden, and counted', () => {
    expect(unauthenticatedSubjectAccess(grantsOf(rbacOf(...KIND_DEFAULTS, unauthenticatedView)), allowing('roles', 'view'), PARAMS)).toStrictEqual({ kind: 'none', hidden: 1 });
  });
});
