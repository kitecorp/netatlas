import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const repository = fileURLToPath(new URL('../../', import.meta.url));

// netatlas says what an account may and may not do, and what a process may write to, instead of this two-word phrase,
// which tells a reader neither. It is built from parts so that this file does not hold it whole, as site-words.test.ts
// builds the word the public pages do not use.
const PHRASE = new RegExp(['read', 'only'].join('[- _]'), 'i');

/**
 * The marks of the private notes a release is planned in: a numbered decision, a section of the notes or the notes
 * themselves, a board or a check by its letter, a line of the spec or a task by its number, and a section cited as
 * `<number>/<section>`. A reader of this repository has none of those notes, so a line that cites them tells that
 * reader nothing, and says its case in words instead. Each pattern holds a class, so that this file holds no mark
 * whole. Istio's L4 and L7, the measurement's V1 to V5 and L1 to L5, Kubescape's control ids, versions, ports and CVE
 * ids match none of them; a mark written as a bare letter and number (a row's name) is not searched for, because
 * nothing tells it from those.
 */
const LABELS = [
  /\br[u]lings?\b/i,
  /\bd[e]sign (section|\d)/i,
  /\bthe d[e]sign\b/i,
  /\b[Bb][o]ard [A-Z]\b/,
  /\b[Ss][p]ec [A-Z]?\d/,
  /\b[Tt][a]sk \d/,
  /\b[Cc][h]eck [A-Z]\b/,
  /(^|[^\w./-])\d{1,3}\/\d+\.\d+\b/,
];

/**
 * Each line of the files, read under the folder, that one of the patterns finds, as `<file>:<line>: <trimmed text>`.
 * A file holding a NUL byte is skipped, as git grep skips it: it is a picture or a font, with no line a reader sees.
 */
function linesHolding(patterns: readonly RegExp[], root: string, files: string[]): string[] {
  return files.flatMap((file) => {
    const bytes = readFileSync(join(root, file));
    if (bytes.includes(0)) return [];
    return bytes
      .toString('utf8')
      .split('\n')
      .flatMap((text, index) => (patterns.some((pattern) => pattern.test(text)) ? [`${file}:${index + 1}: ${text.trim()}`] : []));
  });
}

/** The lines of a file written in a new folder, with what one of the patterns finds in it; the folder is removed after. */
function plantedLines(patterns: readonly RegExp[], lines: string[]): string[] {
  const folder = mkdtempSync(join(tmpdir(), 'netatlas-repository-words-'));
  try {
    writeFileSync(join(folder, 'planted.md'), [...lines, ''].join('\n'));
    return linesHolding(patterns, folder, ['planted.md']);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * Every file git tracks, this one among them, with git's status. package-lock.json is left out: its lines are npm's
 * and the packages', not netatlas's. The status is compared too, so that a copy of the repository without git fails
 * instead of reading no file at all.
 */
function tracked(): [number | null, string[]] {
  const run = spawnSync('git', ['ls-files', '-z'], { cwd: repository, encoding: 'utf8' });
  return [run.status, run.stdout.split('\0').filter((file) => file !== '' && file !== 'package-lock.json')];
}

// The known hit: without it, the empty answer below could come from a search that matches nothing. The first line is
// the Kubernetes field the chart sets, which joins the two words with nothing between them and is not the phrase.
it('finds the phrase in a planted file', () => {
  const lines = plantedLines([PHRASE], ['readOnlyRootFilesystem: true', `The root filesystem is ${['read', 'only'].join('-')}.`]);

  expect(lines).toStrictEqual(['planted.md:2: The root filesystem is ' + ['read', 'only'].join('-') + '.']);
});

it('no line of the repository holds the phrase', () => {
  const [status, files] = tracked();

  expect([status, linesHolding([PHRASE], repository, files)]).toStrictEqual([0, []]);
});

// The known hits, one for each pattern, and below them lines that hold what the repository rightly names, which no
// pattern may find. Each mark is written split by a `|`, taken out before the search, so that this file holds none.
it('finds each mark of the planning notes in a planted file, and none of the names the repository holds', () => {
  const whole = (text: string) => text.replace('|', '');
  const marks = [
    'Ru|ling 3 keeps the name.',
    'The checks in the order of des|ign section 2.',
    'The banners in the order the des|ign lists them.',
    'No line is changed (bo|ard Q).',
    'The check comes before the body is read (sp|ec Z9).',
    'A summary as Ta|sk 0 reads it.',
    'The sidecar holds the calls of its app (ch|eck Q).',
    "The proxy's starting resources (99/1|.2).",
  ];
  const names = [
    "Istio's L4 and L7 policies, and a ztunnel that enforces L4 only.",
    'The checks V1 to V5 read the lines L1 to L5, and the check V5 holds the rule.',
    'The control C-0212 passed with incomplete coverage.',
    'Istio 1.32.0 opens port 15008; CVE-2025-12345 is fixed in 2.3.1.',
    "This works by design, and the plan's labels stay.",
    'netatlas may check a token before it applies, as the dashboard A does.',
    'The pods of 10.244.0.0/16 call 172.18.0.3 on TCP 8078.',
  ];

  expect(plantedLines(LABELS, [...marks.map(whole), ...names])).toStrictEqual(
    [
      'planted.md:1: Ru|ling 3 keeps the name.',
      'planted.md:2: The checks in the order of des|ign section 2.',
      'planted.md:3: The banners in the order the des|ign lists them.',
      'planted.md:4: No line is changed (bo|ard Q).',
      'planted.md:5: The check comes before the body is read (sp|ec Z9).',
      'planted.md:6: A summary as Ta|sk 0 reads it.',
      'planted.md:7: The sidecar holds the calls of its app (ch|eck Q).',
      "planted.md:8: The proxy's starting resources (99/1|.2).",
    ].map(whole),
  );
});

it('no line of the repository cites the planning notes', () => {
  const [status, files] = tracked();

  expect([status, linesHolding(LABELS, repository, files)]).toStrictEqual([0, []]);
});
