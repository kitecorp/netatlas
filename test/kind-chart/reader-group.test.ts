import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// test/chart reads what the chart renders; these rows read what atlas-b's API server grants once reader mode is
// installed there (scripts/e2e/kubescape.sh installs it). A binding that renders as the tests expect but that the server
// reads otherwise, a subject's kind or apiGroup or a rule's resourceNames, shows only here. Each row asks kubectl auth
// can-i as kind's admin, impersonating a user in a group, because the API server impersonates a group only together
// with a user; that user is also in system:authenticated, which the "no" rows include. A row reads only yes or no: no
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

describe("atlas-b's API server, with reader mode installed", () => {
  it.each<[string, string, string, (string | number)[]]>([
    ['list', 'pods', 'netatlas.dev:netatlas', YES],
    ['watch', 'networkpolicies.networking.k8s.io', 'netatlas.dev:netatlas', YES],
    // The rules grant the ConfigMap istio by name and no other ConfigMap, and the server holds to the name.
    ['get', 'configmaps/istio', 'netatlas.dev:netatlas', YES],
    ['get', 'configmaps/kube-root-ca.crt', 'netatlas.dev:netatlas', NO],
    ['get', 'secrets', 'netatlas.dev:netatlas', NO],
    ['list', 'secrets', 'netatlas.dev:netatlas', NO],
    ['create', 'networkpolicies.networking.k8s.io', 'netatlas.dev:netatlas', NO],
    // The group's earlier name, which the Terraform example of 0.3.1 bound, gets nothing in a cluster it never set up.
    ['list', 'pods', 'netatlas-readers', NO],
  ])('answers %s %s for a member of the group %s', (verb, resource, group, expected) => {
    expect(canI([verb, resource, '--as', 'netatlas-test-user', '--as-group', group])).toStrictEqual(expected);
  });

  // The binding's other subject: a netatlas that reads atlas-b with the token still reads.
  it('lets the ServiceAccount netatlas-reader list pods', () => {
    expect(canI(['list', 'pods', '--as', 'system:serviceaccount:netatlas-access:netatlas-reader'])).toStrictEqual(YES);
  });
});
