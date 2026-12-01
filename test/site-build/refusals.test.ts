import { spawnSync } from 'node:child_process';
import { constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// What scripts/build-site.sh refuses to build, and what scripts/check-site.sh refuses in a site it built, each with the
// sentence that names the fault: the site is built from a changed copy of the repository by the copy's own
// build-site.sh, which runs Hugo in docker, so this file needs docker and runs in its own Vitest project, in CI's site
// job (npm run test:site-build).

const repository = fileURLToPath(new URL('../..', import.meta.url));

/** A change to one file of the copy: the text it holds once, and the text that takes its place. */
type Change = { file: string; from: string; to: string };

/**
 * The line Hugo ends with after naming each error it logged, which counts them and is not a refusal of its own. An error
 * that stops Hugo at once is printed after the same words and is read as a refusal.
 */
const summary = /^ERROR error building site: logged \d+ error\(s\)$/;

/** What git prints, or an error naming what it said, so a copy git could not make never reads as a refusal. */
function git(args: string[]): string {
  const run = spawnSync('git', args, { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')} stopped with ${run.status}: ${run.stderr}`);
  return run.stdout;
}

/**
 * Copies the repository as it is on disk, its tracked files and the new ones git does not ignore, into the folder
 * repository under work, with these changes made, and builds the site from the copy into the folder site under work:
 * build-site.sh's run.
 */
function buildCopy(work: string, changes: Change[]) {
  const copy = join(work, 'repository');
  const files = git(['-C', repository, 'ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0');
  for (const file of files) {
    // A file deleted but not yet committed is listed too, and is not part of what is built.
    if (file === '' || !existsSync(join(repository, file))) continue;
    mkdirSync(dirname(join(copy, file)), { recursive: true });
    copyFileSync(join(repository, file), join(copy, file), constants.COPYFILE_FICLONE);
  }
  for (const { file, from, to } of changes) {
    const parts = readFileSync(join(copy, file), 'utf8').split(from);
    if (parts.length !== 2) throw new Error(`${file} holds ${JSON.stringify(from)} ${parts.length - 1} times, and a change needs it once`);
    writeFileSync(join(copy, file), parts.join(to));
  }
  // build-site.sh names the commit it builds, to which links to the repository's files lead; one empty commit names it.
  git(['init', '--quiet', copy]);
  git(['-C', copy, '-c', 'user.name=netatlas', '-c', 'user.email=', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '--message', 'copy']);
  return spawnSync('bash', [join(copy, 'scripts', 'build-site.sh'), join(work, 'site')], { cwd: copy, encoding: 'utf8' });
}

/**
 * Builds the site from a copy of the repository with these changes made: the build's status and its refusals, the
 * lines build-site.sh prints for what it refuses before Hugo runs and the lines Hugo prints for each error. Docker's
 * lines and Hugo's progress are not read.
 */
function build(changes: Change[]): [number | null, string[]] {
  const work = mkdtempSync(join(tmpdir(), 'netatlas-site-build-'));
  try {
    const run = buildCopy(work, changes);
    const refusals = run.stderr.split('\n').filter((line) => line.startsWith('build-site.sh: ') || (line.startsWith('ERROR ') && !summary.test(line)));
    return [run.status, refusals];
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Builds the site from a copy of the repository with these changes made, and runs the copy's check-site.sh on it: the
 * lines of the check that start with the prefix. The check reads which files git lists, so the copy's files are added
 * to its index first, as a checkout has them. A build that fails throws, so the check never reads a site not built.
 */
function checkSays(prefix: string, changes: Change[]): string[] {
  const work = mkdtempSync(join(tmpdir(), 'netatlas-site-build-'));
  try {
    const built = buildCopy(work, changes);
    if (built.status !== 0) throw new Error(`build-site.sh stopped with ${built.status}: ${built.stderr}`);
    const copy = join(work, 'repository');
    git(['-C', copy, 'add', '--all']);
    const run = spawnSync('bash', [join(copy, 'scripts', 'check-site.sh'), join(work, 'site')], { cwd: copy, encoding: 'utf8' });
    return run.stdout.split('\n').filter((line) => line.startsWith(prefix));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Two lines of the README's Documentation list, as it is. */
const EKS = "- [EKS](docs/eks.md): reading EKS clusters with the pod's AWS role.\n";
const FINDINGS = "- [Findings](docs/findings.md): Kubescape's results per workload, installing Kubescape for netatlas, and what each state means.\n";
/** The Install line of that list, changed to link the Findings page in its text, as a line may mention another page. */
const INSTALL_MENTIONS_FINDINGS: Change = { file: 'README.md', from: '- [Install](docs/install.md): the chart,', to: '- [Install](docs/install.md): the chart, the [Findings](docs/findings.md) page,' };
/** A paragraph added to the privacy note before its last line, linking this address. */
const noteLinks = (address: string): Change => ({ file: 'site/privacy.md', from: '\nLast updated: ', to: `\nSee [Install](${address}).\n\nLast updated: ` });

// The README's Documentation list gives each docs page its place, its link text and its line from the page's own item,
// the line that starts with its link: a page whose own item is missing fails, and so does a page the list links more
// than once, in two items or inside another page's line, so no page can take another item's place, text or line. The
// footer names five pages by site/hugo.toml's footerDocs. The privacy note is a Markdown page the build reads as the
// docs pages, so a shortcode start or a front matter start in it is refused before Hugo runs, and it is built at the
// site's root, not at its file's place, so it links only mailto: and https: addresses. The repository as it is builds,
// so each refusal below comes from its change alone.
it.each<[string, Change[], [number, string[]]]>([
  ['the repository as it is', [], [0, []]],
  [
    "a footerDocs name that is no docs page's",
    [{ file: 'site/hugo.toml', from: "footerDocs = ['install'", to: "footerDocs = ['nope'" }],
    [1, ["ERROR site/hugo.toml's footerDocs names nope, and no docs page is docs/nope.md, so the footer would link a page the site does not build"]],
  ],
  [
    "a docs page the README's list does not link",
    [{ file: 'README.md', from: EKS, to: '' }],
    [1, ["ERROR README.md's Documentation list has no item for docs/eks.md, and the docs index lists each docs page by its own item there"]],
  ],
  [
    "a docs page in two items of the README's list",
    [{ file: 'README.md', from: EKS, to: EKS + EKS }],
    [1, ["ERROR README.md's Documentation list links docs/eks.md 2 times, and the docs index lists each docs page once, by its own item there"]],
  ],
  [
    "a docs page linked in another page's line of the README's list as well as in its own item",
    [INSTALL_MENTIONS_FINDINGS],
    [1, ["ERROR README.md's Documentation list links docs/findings.md 2 times, and the docs index lists each docs page once, by its own item there"]],
  ],
  [
    "a docs page linked only in another page's line of the README's list",
    [INSTALL_MENTIONS_FINDINGS, { file: 'README.md', from: FINDINGS, to: '' }],
    [1, ["ERROR README.md's Documentation list has no item for docs/findings.md, and the docs index lists each docs page by its own item there"]],
  ],
  [
    'a privacy note that starts with front matter',
    [{ file: 'site/privacy.md', from: '# Privacy\n', to: '---\n# Privacy\n' }],
    [1, ['build-site.sh: site/privacy.md line 1 holds "---": Hugo would read the start of the page as front matter, where GitHub shows the text as written']],
  ],
  [
    'a privacy note that holds the start of a shortcode',
    [{ file: 'site/privacy.md', from: '# Privacy\n', to: '# Privacy\nHugo reads {{< as the start of a shortcode.\n' }],
    [
      1,
      [
        'build-site.sh: site/privacy.md line 2 holds "Hugo reads {{< as the start of a shortcode.": Hugo would read the start of a shortcode in {{< or {{%, even in a code block, where GitHub shows the text as written',
      ],
    ],
  ],
  [
    "a privacy note that links a docs page from the repository's root",
    [noteLinks('docs/install.md')],
    [1, ['ERROR site/privacy.md: the link docs/install.md is relative, and the privacy note links only mailto: and https: addresses']],
  ],
  [
    "a privacy note that links a docs page from its file's place",
    [noteLinks('../docs/install.md')],
    [1, ['ERROR site/privacy.md: the link ../docs/install.md is relative, and the privacy note links only mailto: and https: addresses']],
  ],
])("build-site.sh's refusals for %s", (_name, changes, expected) => {
  expect(build(changes)).toStrictEqual(expected);
});

// A docs page's own HTML is built as GitHub shows it, and the build stops only a script, a frame, an object, an embed,
// a base element or a Markdown picture of another host, so a picture of another host written in HTML is built. The
// privacy note names the proxy and the host as the ones a page's request reaches, so check-site.sh refuses the page
// that loads it.
it.each<[string, Change[], string[]]>([
  [
    'a docs page whose own HTML shows a picture of another host',
    [{ file: 'docs/eks.md', from: '# EKS\n\n', to: '# EKS\n\n<img src="https://images.example.net/badge.svg" alt="A badge">\n\n' }],
    ['outside address: docs/eks.html: https://images.example.net/badge.svg is fetched from outside the site, and the site asks no other host for anything'],
  ],
])("check-site.sh's refusals for %s", (_name, changes, expected) => {
  expect(checkSays('outside address: ', changes)).toStrictEqual(expected);
});
