import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));

/**
 * Adds a beforeAll to the calling test file that fetches Kubescape's packaged chart when charts/netatlas/charts lacks it.
 * git ignores the packaged dependency, and Helm refuses to render, install or upgrade a chart whose dependency is
 * missing from charts/, so a fresh clone fetches it before the first helm command. update, not build: build refuses a
 * repository this machine's Helm has not added, and Chart.yaml pins the version exactly, so update writes the same
 * Chart.lock. The lock names only the version: Helm's digest in it hashes the dependency's name, version and
 * repository, and Helm compares no digest of the file it downloads, so a file replaced at Kubescape's address passes
 * it. scripts/kubescape-chart-digest.sh compares the file's bytes with the sha256 the repository commits, right after
 * the fetch, as every other place that fetches it does. The download can take longer than the 10 seconds Vitest gives
 * a hook.
 */
export function fetchKubescapeChartFirst(): void {
  beforeAll(() => {
    const packaged = `${root}charts/netatlas/charts`;
    if (existsSync(packaged) && readdirSync(packaged).some((file) => /^kubescape-operator-.*\.tgz$/.test(file))) return;
    const run = spawnSync('helm', ['dependency', 'update', 'charts/netatlas'], { cwd: root, encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`helm dependency update failed: ${run.stdout}${run.stderr}`);
    const check = spawnSync('bash', ['scripts/kubescape-chart-digest.sh'], { cwd: root, encoding: 'utf8' });
    if (check.status !== 0) throw new Error(`Kubescape's chart is not the one the repository pins: ${check.stdout}${check.stderr}`);
  }, 60_000);
}
