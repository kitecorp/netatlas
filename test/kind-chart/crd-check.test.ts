import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { kubectl } from '../../e2e/kind/kube';
import { fetchKubescapeChartFirst } from '../kubescape-chart';

const root = fileURLToPath(new URL('../../', import.meta.url));
const ATLAS_B = 'kind-atlas-b';

/**
 * An upgrade of atlas-b's release netatlas that keeps the values scripts/e2e/kubescape.sh installed it with, Kubescape
 * on among them. A server-side dry run: it installs nothing, and the chart's lookup reads the cluster only under a
 * server, so the CRD check acts. Its stdout is the whole rendered release, which the test does not read.
 */
function upgrade() {
  const run = spawnSync(
    'helm',
    ['upgrade', 'netatlas', 'charts/netatlas', '--kube-context', ATLAS_B, '--namespace', 'netatlas-access', '--reset-then-reuse-values', '--dry-run=server'],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'] },
  );
  return { status: run.status, stderr: run.stderr };
}

/**
 * A template's fail message, without the words Helm puts before it: "Error: UPGRADE FAILED: execution error at
 * (netatlas/templates/validate.yaml:<line>:<column>): " for an upgrade, measured with Helm 4.3.2. The line and the
 * column move whenever the template changes, so they are not part of what the test compares. Any other error comes back
 * whole, so a failure shows what Helm said.
 */
const messageOf = (stderr: string) => stderr.match(/execution error at \([^)]*\): (.*)/)?.[1] ?? stderr.trim();

fetchKubescapeChartFirst();

// Puts back the CRD the test deletes. If the run dies before this hook, the next run of scripts/e2e/kubescape.sh restores
// it: that script applies deploy/kubescape-crds.yaml on every run.
afterAll(() => {
  kubectl(ATLAS_B, 'apply', '-f', `${root}deploy/kubescape-crds.yaml`);
}, 60_000);

describe("the chart's check of Kubescape's CRDs, in atlas-b", () => {
  // The first upgrade, with all six CRDs there, shows that what refuses the second is the one CRD deleted between them.
  // --ignore-not-found: that first status already says whether the CRD was there, and without the flag a battery that
  // lacks it would stop at kubectl's error before the assertion that names the cause.
  it('refuses to turn Kubescape on while one of its CRDs is missing', () => {
    const first = upgrade();
    kubectl(ATLAS_B, 'delete', 'crd', 'servicesscanresults.kubescape.io', '--ignore-not-found');
    const second = upgrade();

    expect([first.status, second.status, messageOf(second.stderr)]).toStrictEqual([
      0,
      1,
      "Kubescape's CRDs are missing (servicesscanresults.kubescape.io). Helm installs a chart's CRDs only on its first install: apply them first with kubectl apply -f https://raw.githubusercontent.com/kitecorp/netatlas/v0.14.0/deploy/kubescape-crds.yaml",
    ]);
  });
});
