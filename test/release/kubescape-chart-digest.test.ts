import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

const root = fileURLToPath(new URL('../../', import.meta.url));
const CHECK = 'scripts/kubescape-chart-digest.sh';

// Helm writes Kubescape's packaged chart from whatever Kubescape's address serves: Chart.lock's digest hashes only the
// dependency's name, version and repository, and Helm compares no digest of the file it downloads. So the repository
// commits the sha256 of the archive in charts/kubescape-operator.sha256, outside the chart's folder so that helm package
// does not publish it, and the check compares the archive's bytes with it.
//
// Two made-up archives: the check reads only their bytes. Their sha256 were measured with shasum -a 256, sha256sum and
// node:crypto, which agree.
const PUBLISHED = 'kubescape-operator 1.42.0 as its publisher served it\n';
const PUBLISHED_SHA256 = 'ad7eab5ec1a25727f615bc1e42a44b4c12a8771280594d26cbd6923f76bca3b4';
const REPLACED = 'kubescape-operator 1.42.0 replaced after the pin\n';
const REPLACED_SHA256 = '65962692387c824b75d5e83223c60c65751106c3eef87fc4ffb820460bd1e2f9';
const ARCHIVE = 'kubescape-operator-1.42.0.tgz';

/** The committed file as sha256sum writes it: the sha256, two spaces, the archive's name. */
const pin = (sha256: string, archive: string) => `${sha256}  ${archive}\n`;

const lines = (text: string) => text.split('\n').filter((line) => line !== '');

/**
 * Runs a copy of the check in a folder laid out as the repository is, holding charts/kubescape-operator.sha256 and, in
 * charts/netatlas/charts, the archives given by name: its status, the lines it printed and the lines of its errors.
 */
function check(pinned: string, archives: Record<string, string>) {
  const repo = mkdtempSync(join(tmpdir(), 'netatlas-kubescape-chart-'));
  try {
    mkdirSync(join(repo, 'scripts'));
    mkdirSync(join(repo, 'charts', 'netatlas', 'charts'), { recursive: true });
    copyFileSync(join(root, CHECK), join(repo, CHECK));
    writeFileSync(join(repo, 'charts', 'kubescape-operator.sha256'), pinned);
    for (const [name, bytes] of Object.entries(archives)) writeFileSync(join(repo, 'charts', 'netatlas', 'charts', name), bytes);
    const run = spawnSync('bash', [CHECK], { cwd: repo, encoding: 'utf8' });
    return [run.status, lines(run.stdout), lines(run.stderr)];
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

// The archive a release builds into netatlas's chart is the one the repository pinned, byte for byte. Chart.yaml moving
// to another version of Kubescape fetches an archive of another name, which the pin does not name until a person
// measures the new one; a pin that names no archive would compare nothing.
it.each<[string, string, Record<string, string>, unknown[]]>([
  [
    'the archive is the one the pin names',
    pin(PUBLISHED_SHA256, ARCHIVE),
    { [ARCHIVE]: PUBLISHED },
    [0, [`kubescape-chart-digest.sh: charts/netatlas/charts/${ARCHIVE} has the sha256 ${PUBLISHED_SHA256}, the one charts/kubescape-operator.sha256 names`], []],
  ],
  [
    'the archive was replaced at the same version',
    pin(PUBLISHED_SHA256, ARCHIVE),
    { [ARCHIVE]: REPLACED },
    [1, [], [`::error::charts/netatlas/charts/${ARCHIVE} has the sha256 ${REPLACED_SHA256}, where charts/kubescape-operator.sha256 names ${PUBLISHED_SHA256}`]],
  ],
  [
    'the archive is of another version than the pin names',
    pin(PUBLISHED_SHA256, ARCHIVE),
    { 'kubescape-operator-1.43.0.tgz': PUBLISHED },
    [1, [], [`::error::charts/netatlas/charts holds no ${ARCHIVE}, the archive charts/kubescape-operator.sha256 names`]],
  ],
  [
    'the pin is empty',
    '',
    { [ARCHIVE]: PUBLISHED },
    [1, [], ['::error::charts/kubescape-operator.sha256 is not one line of a sha256 and an archive name, as sha256sum writes it']],
  ],
])("Kubescape's packaged chart: %s", (_name, pinned, archives, expected) => {
  expect(check(pinned, archives)).toStrictEqual(expected);
});

/** A file's commands in the order they run, one sequence per workflow job and one for any other file, each trimmed. */
function commands(path: string, text: string): string[][] {
  const shell = (script: string) =>
    script
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'));
  if (path.startsWith('.github/workflows/')) {
    const { jobs = {} } = parse(text) as { jobs?: Record<string, { steps?: { uses?: string; run?: string }[] }> };
    return Object.values(jobs).map(({ steps = [] }) => steps.flatMap((step) => (step.run === undefined ? [`uses: ${step.uses ?? ''}`] : shell(step.run))));
  }
  if (path.endsWith('.sh')) return [shell(text)];
  // TypeScript and JavaScript run a program through child_process.
  return [text.split('\n').filter((line) => /\b(spawnSync|execFileSync|execSync|spawn|execFile)\(/.test(line)).map((line) => line.trim())];
}

const fetchesKubescape = (command: string) => /^helm dependency update\b/.test(command) || /\('helm', \['dependency', 'update'/.test(command);

// Every place that fetches Kubescape's chart runs the content check as its very next command, before anything reads the
// archive. A new place that fetches it shows here and is added to the list, with its check.
it('every place that runs helm dependency update runs the content check right after it', () => {
  const self = fileURLToPath(import.meta.url).slice(root.length);
  const files = spawnSync('git', ['ls-files', '--', '.github/workflows/*.yml', '*.sh', '*.ts', '*.mjs'], { cwd: root, encoding: 'utf8' }).stdout.split('\n');
  const places = files
    .filter((path) => path !== '' && path !== self)
    .flatMap((path) =>
      commands(path, readFileSync(join(root, path), 'utf8')).flatMap((sequence) =>
        sequence.flatMap((command, index) => {
          if (!fetchesKubescape(command)) return [];
          const next = sequence[index + 1] ?? 'nothing';
          return [{ place: path, next: next.includes(CHECK) ? 'the content check' : next }];
        }),
      ),
    );

  expect(places).toStrictEqual([
    { place: '.github/workflows/ci.yml', next: 'the content check' },
    { place: '.github/workflows/release.yml', next: 'the content check' },
    { place: 'scripts/e2e/ambient.sh', next: 'the content check' },
    { place: 'scripts/e2e/cilium.sh', next: 'the content check' },
    { place: 'scripts/e2e/install.sh', next: 'the content check' },
    { place: 'scripts/e2e/kubescape-secrets.sh', next: 'the content check' },
    { place: 'scripts/e2e/kubescape.sh', next: 'the content check' },
    { place: 'scripts/e2e/node-agent.sh', next: 'the content check' },
    { place: 'scripts/kubescape-crds.sh', next: 'the content check' },
    { place: 'test/kubescape-chart.ts', next: 'the content check' },
  ]);
});
