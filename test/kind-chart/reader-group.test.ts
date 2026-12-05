import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// test/chart reads what the chart renders; these rows read what atlas-b's API server grants once access mode is
// installed there (scripts/e2e/kubescape.sh installs it, with access.writer=true). A binding that renders as the tests
// expect but that the server reads otherwise, a subject's kind or apiGroup or a rule's resourceNames, shows only here.
// Each row asks kubectl auth can-i as kind's admin, impersonating a user in a group, because the API server impersonates
// a group only together with a user; that user is also in system:authenticated, which the "no" rows include. The
// Gateway API rows ask with a SubjectAccessReview instead, for the reason given there. A row reads only yes or no: no
// token is read.

const ATLAS_B = 'kind-atlas-b';

// kubectl auth can-i's answers read as [exit status, stdout], measured on atlas-b: `auth can-i list pods` as its admin,
// and `auth can-i get secrets --as netatlas-test-user`, a user nothing is bound to. kubectl exits 1 for "no" as for an
// error, so an error reads as [1, ''] and fails every row.
const YES = [0, 'yes'];
const NO = [1, 'no'];

/** kubectl auth can-i on atlas-b with `args`, read as [exit status, stdout]. */
function canI(args: string[]) {
  const run = spawnSync('kubectl', ['--context', ATLAS_B, 'auth', 'can-i', ...args], { encoding: 'utf8' });
  return [run.status, run.stdout.trim()];
}

describe("atlas-b's API server, with access mode installed", () => {
  it.each<[string, string, string, (string | number)[]]>([
    ['list', 'pods', 'netatlas.dev:netatlas', YES],
    ['watch', 'networkpolicies.networking.k8s.io', 'netatlas.dev:netatlas', YES],
    // The rules grant the ConfigMap istio by name and no other ConfigMap, and the server holds to the name.
    ['get', 'configmaps/istio', 'netatlas.dev:netatlas', YES],
    ['get', 'configmaps/kube-root-ca.crt', 'netatlas.dev:netatlas', NO],
    ['get', 'secrets', 'netatlas.dev:netatlas', NO],
    ['list', 'secrets', 'netatlas.dev:netatlas', NO],
    // access.writer binds the writer role to the group too, and it grants create and update on NetworkPolicies, never
    // delete.
    ['create', 'networkpolicies.networking.k8s.io', 'netatlas.dev:netatlas', YES],
    ['delete', 'networkpolicies.networking.k8s.io', 'netatlas.dev:netatlas', NO],
    ['watch', 'services', 'netatlas.dev:netatlas', YES],
    // Who may do what is read, never changed: no binding made, and no role widened or bound beyond what netatlas holds.
    ['watch', 'clusterrolebindings.rbac.authorization.k8s.io', 'netatlas.dev:netatlas', YES],
    ['list', 'roles.rbac.authorization.k8s.io', 'netatlas.dev:netatlas', YES],
    ['create', 'rolebindings.rbac.authorization.k8s.io', 'netatlas.dev:netatlas', NO],
    ['escalate', 'clusterroles.rbac.authorization.k8s.io', 'netatlas.dev:netatlas', NO],
    ['bind', 'clusterroles.rbac.authorization.k8s.io', 'netatlas.dev:netatlas', NO],
  ])('answers %s %s for a member of the group %s', (verb, resource, group, expected) => {
    expect(canI([verb, resource, '--as', 'netatlas-test-user', '--as-group', group])).toStrictEqual(expected);
  });

  // A SubjectAccessReview's answer read as [exit status, stdout]: kubectl create prints its status.allowed, which the API
  // server always writes, true or false.
  const ALLOWED = [0, 'true'];
  const REFUSED = [0, 'false'];

  /**
   * Whether atlas-b lets netatlas-test-user, a member of `group` and of system:authenticated, `verb` the `resource` of the
   * API group `apiGroup`: a SubjectAccessReview kind's admin creates, read as [exit status, stdout].
   */
  function accessReview(verb: string, apiGroup: string, resource: string, group: string) {
    const review = {
      apiVersion: 'authorization.k8s.io/v1',
      kind: 'SubjectAccessReview',
      spec: { user: 'netatlas-test-user', groups: [group, 'system:authenticated'], resourceAttributes: { verb, group: apiGroup, resource } },
    };
    const run = spawnSync('kubectl', ['--context', ATLAS_B, 'create', '-f', '-', '-o', 'jsonpath={.status.allowed}'], { encoding: 'utf8', input: JSON.stringify(review) });
    return [run.status, run.stdout.trim()];
  }

  // atlas-b serves no Gateway API, and kubectl auth can-i asks about a kind the server does not serve with an empty
  // group and the whole typed name as the resource (resourceFor in kubectl's pkg/cmd/auth/cani.go), which no rule
  // names: it would answer no whatever the role grants. A SubjectAccessReview names the group and the resource apart.
  // ReferenceGrants, a kind of the same group that the role does not grant, show that the review can answer false.
  it.each<[string, string, string, string, (string | number)[]]>([
    ['list', 'gateway.networking.k8s.io', 'gateways', 'netatlas.dev:netatlas', ALLOWED],
    ['list', 'gateway.networking.k8s.io', 'gatewayclasses', 'netatlas.dev:netatlas', ALLOWED],
    ['list', 'gateway.networking.k8s.io', 'httproutes', 'netatlas.dev:netatlas', ALLOWED],
    ['list', 'gateway.networking.k8s.io', 'referencegrants', 'netatlas.dev:netatlas', REFUSED],
  ])('reviews %s on %s %s for a member of the group %s', (verb, apiGroup, resource, group, expected) => {
    expect(accessReview(verb, apiGroup, resource, group)).toStrictEqual(expected);
  });

  // The binding's other subject: a netatlas that reads atlas-b with the token still reads.
  it('lets the ServiceAccount netatlas list pods', () => {
    expect(canI(['list', 'pods', '--as', 'system:serviceaccount:netatlas-access:netatlas'])).toStrictEqual(YES);
  });
});
