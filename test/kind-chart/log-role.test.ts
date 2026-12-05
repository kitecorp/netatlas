import { describe, expect, it } from 'vitest';
import { canI } from '../../e2e/kind/kube';

// test/chart reads the log Role the chart renders; these rows read what atlas-b's API server grants netatlas's
// ServiceAccount once access mode is installed there with Kubescape on (scripts/e2e/kubescape.sh). netatlas reads the
// node agent's log through the API server, so the account may get the pods' logs in Kubescape's namespace and in no
// other, since the log of every other application may hold anything; and it lists Kubescape's runtime rules, to say
// whether detection is set up at all. A row reads only yes or no: no token is read.

const ATLAS_B = 'kind-atlas-b';
const ACCOUNT = 'system:serviceaccount:netatlas-access:netatlas';

describe("atlas-b's API server, with access mode and Kubescape installed", () => {
  // kubectl auth can-i reads `pods/log` as the pod named log, as it reads `configmaps/istio` (reader-group.test.ts), so a
  // pod's log is asked as the subresource of pods.
  it.each<[string, string[], string]>([
    ["the pods' logs in kubescape", ['get', 'pods', '--subresource=log', '--namespace', 'kubescape'], 'yes'],
    ["the pods' logs in shop", ['get', 'pods', '--subresource=log', '--namespace', 'shop'], 'no'],
    ["Kubescape's runtime rules in every namespace", ['list', 'rules.kubescape.io', '--all-namespaces'], 'yes'],
  ])("answers whether netatlas's ServiceAccount may read %s", (_name, args, expected) => {
    expect(canI(ATLAS_B, ...args, '--as', ACCOUNT)).toBe(expected);
  });
});
