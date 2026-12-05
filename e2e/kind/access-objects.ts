import { applyObject, ATLAS_B, kubectl } from './kube';

// Example Roles and bindings in atlas-b, for the Access page and a workload's Access tab. A namespace made by
// scripts/e2e/up.sh would change the workloads that journeys 01, 10, 14 and 31 count in atlas-b, so the journeys that
// need these objects make them in a namespace of their own and delete it at their end, as journey 34 does with its
// own. Two of them are cluster-wide, so deleting the namespace does not take them: a ClusterRole with every verb on every
// resource and the ClusterRoleBinding that gives it to a service account a workload runs as, which is what a cluster
// should not hold and the page must name.

/** The namespace of the example objects. */
export const ACCESS_NAMESPACE = 'access-example';

/**
 * A second namespace with a Role and a binding of its own, made by journey 36 alone. With the first namespace alone,
 * every row of the example objects is of access-example or of every namespace, so choosing a namespace in a filter
 * would leave out nothing a journey can see go. The pictures and the demo do not make it, so they show what they showed.
 */
export const SECOND_NAMESPACE = 'access-example-two';

/** The name of the ClusterRole and of the ClusterRoleBinding, which live outside the namespace. */
const WIDE = 'access-example-wide';

// The kind nodes already hold this image, so the pods start without a pull.
const IMAGE = 'registry.k8s.io/pause:3.10';

/** How long the Deployments may take to be available: their image is on the node, and the namespace has no sidecar injection. */
const AVAILABLE_S = 120;

const RBAC_GROUP = 'rbac.authorization.k8s.io';

/** Reads one kind of object and nothing else: Krane's rule for secrets matches it. */
const GET_SECRETS = [{ apiGroups: [''], resources: ['secrets'], verbs: ['get'] }];

const serviceAccount = (name: string) => ({ apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name, namespace: ACCESS_NAMESPACE } });

/** One pod that runs as `account`, so the Workloads list and Access name the account the workload runs as. */
const deployment = (name: string, account: string) => ({
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  metadata: { name, namespace: ACCESS_NAMESPACE },
  spec: {
    replicas: 1,
    selector: { matchLabels: { app: name } },
    template: { metadata: { labels: { app: name } }, spec: { serviceAccountName: account, containers: [{ name: 'pause', image: IMAGE }] } },
  },
});

const role = (name: string, namespace = ACCESS_NAMESPACE) => ({ apiVersion: `${RBAC_GROUP}/v1`, kind: 'Role', metadata: { name, namespace }, rules: GET_SECRETS });

const roleBinding = (name: string, roleName: string, subjects: readonly object[], namespace = ACCESS_NAMESPACE) => ({
  apiVersion: `${RBAC_GROUP}/v1`,
  kind: 'RoleBinding',
  metadata: { name, namespace },
  roleRef: { apiGroup: RBAC_GROUP, kind: 'Role', name: roleName },
  subjects,
});

/** Every verb on every resource of every group, given to the account wide-client runs as, in every namespace. */
const WIDE_ROLE = { apiVersion: `${RBAC_GROUP}/v1`, kind: 'ClusterRole', metadata: { name: WIDE }, rules: [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }] };

const WIDE_BINDING = {
  apiVersion: `${RBAC_GROUP}/v1`,
  kind: 'ClusterRoleBinding',
  metadata: { name: WIDE },
  roleRef: { apiGroup: RBAC_GROUP, kind: 'ClusterRole', name: WIDE },
  subjects: [{ kind: 'ServiceAccount', name: 'wide', namespace: ACCESS_NAMESPACE }],
};

/**
 * A group, and two users whose names a page must show as their characters: one holds markup, the other the control
 * that turns the text after it right to left (U+202E). Kubernetes asks nothing of a user's or a group's name but that
 * it is not empty, so both are taken as written.
 */
const SECRET_READERS = roleBinding('secret-reader', 'secret-reader', [
  { kind: 'Group', apiGroup: RBAC_GROUP, name: 'access-example:auditors' },
  { kind: 'User', apiGroup: RBAC_GROUP, name: '<b>access-example-user</b>' },
  { kind: 'User', apiGroup: RBAC_GROUP, name: 'access-example-‮resu' },
]);

/**
 * The same right as secret-reader, which the battery's allow list hides from Krane's rule for secrets
 * (e2e/values.template.yaml). Its service account is written with no namespace, which Kubernetes reads as the binding's.
 */
const ALLOWED_SECRET_READER = roleBinding('allowed-secret-reader', 'allowed-secret-reader', [{ kind: 'ServiceAccount', name: 'wide' }]);

/** A binding to a Role that does not exist, which Kubernetes accepts: nothing checks the role a binding names. */
const MISSING_ROLE = roleBinding('missing-role', 'no-such-role', [{ kind: 'ServiceAccount', name: 'wide', namespace: ACCESS_NAMESPACE }]);

/**
 * Makes the example objects in atlas-b and waits until both Deployments are available. It applies, so a run stopped
 * before its clean-up leaves nothing that makes a second call fail.
 */
export function makeAccessObjects(): void {
  applyObject(ATLAS_B, { apiVersion: 'v1', kind: 'Namespace', metadata: { name: ACCESS_NAMESPACE } });
  applyObject(ATLAS_B, {
    apiVersion: 'v1',
    kind: 'List',
    items: [
      serviceAccount('wide'),
      serviceAccount('unbound'),
      deployment('wide-client', 'wide'),
      deployment('unbound-client', 'unbound'),
      WIDE_ROLE,
      WIDE_BINDING,
      role('secret-reader'),
      SECRET_READERS,
      role('allowed-secret-reader'),
      ALLOWED_SECRET_READER,
      MISSING_ROLE,
    ],
  });
  kubectl(ATLAS_B, 'wait', '--for=condition=Available', 'deployment', '--all', '--namespace', ACCESS_NAMESPACE, `--timeout=${AVAILABLE_S}s`);
}

/**
 * Makes the second namespace with a Role that reads secrets, which Krane's rule for secrets matches, and its binding to
 * one user. It holds no workload, so nothing waits for a pod. It applies, as makeAccessObjects does.
 */
export function makeSecondNamespaceObjects(): void {
  applyObject(ATLAS_B, { apiVersion: 'v1', kind: 'Namespace', metadata: { name: SECOND_NAMESPACE } });
  applyObject(ATLAS_B, {
    apiVersion: 'v1',
    kind: 'List',
    items: [
      role('secret-reader', SECOND_NAMESPACE),
      roleBinding('secret-reader', 'secret-reader', [{ kind: 'User', apiGroup: RBAC_GROUP, name: 'access-example-two-reader' }], SECOND_NAMESPACE),
    ],
  });
}

/**
 * Deletes the example objects and waits until they are gone: both namespaces, then the ClusterRoleBinding and the
 * ClusterRole, which live outside them. Nothing has to exist, so it also clears what a run stopped inside a journey left.
 */
export function deleteAccessObjects(): void {
  kubectl(ATLAS_B, 'delete', 'namespace', ACCESS_NAMESPACE, '--ignore-not-found', '--wait=true', '--timeout=120s');
  kubectl(ATLAS_B, 'delete', 'namespace', SECOND_NAMESPACE, '--ignore-not-found', '--wait=true', '--timeout=120s');
  kubectl(ATLAS_B, 'delete', 'clusterrolebinding', WIDE, '--ignore-not-found', '--wait=true', '--timeout=60s');
  kubectl(ATLAS_B, 'delete', 'clusterrole', WIDE, '--ignore-not-found', '--wait=true', '--timeout=60s');
}

/**
 * The longest deleteAccessObjects and makeAccessObjects may take together, for a hook's time limit. The second
 * namespace's objects are made in a few applies with nothing to wait for, inside the room a hook adds to this.
 */
export const ACCESS_OBJECTS_MS = (120 + 120 + 60 + 60 + AVAILABLE_S) * 1_000;
