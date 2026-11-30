import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../scripts/site-words.sh', import.meta.url));

// The word netatlas's public pages do not use, written in parts so that no file of the repository holds it whole and a
// search of the repository for it stays empty.
const WORD = 'fr' + 'ee';

/** The line the check prints for a hit: the file under the folder, its line, and up to 40 characters each side of the words. */
const said = (path: string, line: number, text: string) => `words: ${path} line ${line} says "${text}", which netatlas's public pages do not say`;

/** Writes each file at its path under the folder. */
function write(folder: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

/**
 * Runs the check on a new folder holding these files, each at its path under the folder, or, given paths, from that
 * folder on those paths: its status and the lines it printed.
 */
function words(files: Record<string, string>, paths?: string[]): [number | null, string[]] {
  const folder = mkdtempSync(join(tmpdir(), 'netatlas-words-'));
  try {
    write(folder, files);
    const run = spawnSync('bash', [script, ...(paths ?? [folder])], { cwd: folder, encoding: 'utf8' });
    return [run.status, run.stdout === '' ? [] : run.stdout.replace(/\n$/, '').split('\n')];
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** A built page and a sitemap that say none of the words, though the page says what something costs and who is in charge. */
const CLEAN = {
  'index.html': ['<!doctype html>', '<h2>What it costs</h2>', '<p>Who is in charge of each cluster.</p>', ''].join('\n'),
  'sitemap.xml': ['<?xml version="1.0" encoding="utf-8"?>', '<urlset>', '<url><loc>https://netatlas.dev/docs/install.html</loc></url>', '</urlset>', ''].join('\n'),
};

// kitecorp/netatlas#45: the site's word check reads every file the build writes, the pictures' SVG text, the sitemap
// and robots.txt among them, and the other ways of saying the same, in any case and inside a longer word. The fonts'
// licences are not netatlas's words, and a file grep counts as binary holds no text a reader sees.
it.each<[string, Record<string, string>, [number, string[]]]>([
  ['a clean index.html and sitemap.xml', CLEAN, [0, []]],
  [
    'the word in a <text> of the diagram',
    { 'docs/screenshots/how-it-works.svg': ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 20">', `<text x="0" y="15">${WORD} to read</text>`, '</svg>', ''].join('\n') },
    [1, [said('docs/screenshots/how-it-works.svg', 2, `<text x="0" y="15">${WORD} to read</text>`)]],
  ],
  [
    'the word in sitemap.xml',
    { 'sitemap.xml': ['<?xml version="1.0" encoding="utf-8"?>', '<urlset>', `<url><loc>https://netatlas.dev/${WORD}.html</loc></url>`, '</urlset>', ''].join('\n') },
    [1, [said('sitemap.xml', 3, `<url><loc>https://netatlas.dev/${WORD}.html</loc></url>`)]],
  ],
  [
    'the word in robots.txt',
    { 'robots.txt': ['User-agent: *', 'Allow: /', `# ${WORD} to crawl`, 'Sitemap: https://netatlas.dev/sitemap.xml', ''].join('\n') },
    [1, [said('robots.txt', 3, `# ${WORD} to crawl`)]],
  ],
  [
    'at no cost in a line of hugo.toml',
    { 'hugo.toml': ['baseURL = "https://netatlas.dev/"', 'title = "netatlas"', '[params]', 'description = "See policies at no cost"', ''].join('\n') },
    [1, [said('hugo.toml', 4, 'description = "See policies at no cost"')]],
  ],
  ['No Cost', { 'index.html': '<p>Read them at No Cost</p>\n' }, [1, [said('index.html', 1, '<p>Read them at No Cost</p>')]]],
  ['No Charge', { 'index.html': '<p>Read them at No Charge</p>\n' }, [1, [said('index.html', 1, '<p>Read them at No Charge</p>')]]],
  ['GRATIS', { 'index.html': '<p>Read them GRATIS</p>\n' }, [1, [said('index.html', 1, '<p>Read them GRATIS</p>')]]],
  ['Costs Nothing', { 'index.html': '<p>It Costs Nothing</p>\n' }, [1, [said('index.html', 1, '<p>It Costs Nothing</p>')]]],
  ['no-cost, with a hyphen', { 'index.html': '<p>A no-cost tool</p>\n' }, [1, [said('index.html', 1, '<p>A no-cost tool</p>')]]],
  ['costs you nothing', { 'index.html': '<p>It costs you nothing</p>\n' }, [1, [said('index.html', 1, '<p>It costs you nothing</p>')]]],
  ['the word in mixed case inside a longer word', { 'index.html': `<p>Care${'Fr' + 'Ee'} reading</p>\n` }, [1, [said('index.html', 1, `<p>Care${'Fr' + 'Ee'} reading</p>`)]]],
  [
    'a hit in a long line, quoted 40 characters each side',
    { 'index.html': `${'a'.repeat(50)}${WORD}${'b'.repeat(50)}\n` },
    [1, [said('index.html', 1, `${'a'.repeat(40)}${WORD}${'b'.repeat(40)}`)]],
  ],
  [
    'hits in two files, sorted by path',
    { 'sitemap.xml': `<loc>https://netatlas.dev/${WORD}.html</loc>\n`, 'index.html': `<p>${WORD} to read</p>\n` },
    [1, [said('index.html', 1, `<p>${WORD} to read</p>`), said('sitemap.xml', 1, `<loc>https://netatlas.dev/${WORD}.html</loc>`)]],
  ],
  ['the word in fonts/inter/LICENSE', { 'fonts/inter/LICENSE': `Permission is granted, ${WORD} of charge, to any person\n` }, [0, []]],
  ['the word in a file holding a NUL byte', { 'social.png': `PNG\u0000${WORD}\n` }, [0, []]],
])('the word check: %s', (_name, files, expected) => {
  expect(words(files)).toStrictEqual(expected);
});

// scripts/check-site.sh hands the check the files the public pages are written from, one by one, as paths under the
// repository, so a hit names the file as it was given, and a file beside it that was not given is not read.
it('the word check reads one file given as its path, and only that file', () => {
  expect(words({ 'docs/install.md': ['# Install', `It is ${WORD} to install.`, ''].join('\n'), 'docs/other.md': `${WORD} to read\n` }, ['docs/install.md'])).toStrictEqual([
    1,
    [said('docs/install.md', 2, `It is ${WORD} to install.`)],
  ]);
});

// A file the check cannot read is not a clean read: scripts/check-site.sh fails on any status but 0 and 1, so the check
// stops with 2 and names the file, as it does for a path that is neither a folder nor a file. Only its own lines on
// standard error are compared: grep's words for the same failure differ between GNU grep and the Mac's. Mode 000 keeps
// out the user the tests run as, which is not root on CI's runners.
it('the word check stops with status 2 on a file it cannot read', () => {
  const folder = mkdtempSync(join(tmpdir(), 'netatlas-words-'));
  try {
    write(folder, { ...CLEAN, 'locked.html': '<p>Who is in charge of each cluster.</p>\n' });
    chmodSync(join(folder, 'locked.html'), 0o000);
    const run = spawnSync('bash', [script, folder], { encoding: 'utf8' });

    expect([run.status, run.stdout, run.stderr.split('\n').filter((line) => line.startsWith('site-words.sh: '))]).toStrictEqual([
      2,
      '',
      ['site-words.sh: locked.html cannot be read'],
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

const checkSite = fileURLToPath(new URL('../../scripts/check-site.sh', import.meta.url));

/** The files scripts/check-site.sh gives the word check, the sources of the public pages, here each saying none of the words. */
const SOURCES = {
  'README.md': '# netatlas\n',
  'charts/netatlas/README.md': '# netatlas\n',
  'charts/netatlas/Chart.yaml': 'name: netatlas\n',
  'docs/install.md': '# Install\n',
  'e2e/social/card.html': '<p>netatlas</p>\n',
  'site/data/pages.toml': "['index.html']\n",
  'site/hugo.toml': "baseURL = 'https://netatlas.dev/'\n",
};

/**
 * Runs a copy of scripts/check-site.sh, with scripts/site-words.sh beside it, in a new git repository that lists these
 * sources, on a built folder holding these files: the lines of the word check it printed. Its other checks refuse a
 * site this small, so only the lines starting "words: " are kept, and its status is not read.
 */
function checkSiteWords(sources: Record<string, string>, built: Record<string, string>): string[] {
  const work = mkdtempSync(join(tmpdir(), 'netatlas-check-site-'));
  try {
    const repo = join(work, 'repo');
    const site = join(work, 'site');
    mkdirSync(join(repo, 'scripts'), { recursive: true });
    mkdirSync(site);
    copyFileSync(checkSite, join(repo, 'scripts', 'check-site.sh'));
    copyFileSync(script, join(repo, 'scripts', 'site-words.sh'));
    write(repo, sources);
    write(site, built);
    spawnSync('git', ['init', '--quiet', repo]);
    spawnSync('git', ['-C', repo, 'add', '--all']);
    const run = spawnSync('bash', [join(repo, 'scripts', 'check-site.sh'), site], { encoding: 'utf8' });
    return run.stdout.split('\n').filter((line) => line.startsWith('words: '));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Each source saying the word, and LICENSE too, which is not a public page. */
const SAID_IN_SOURCES = { ...Object.fromEntries(Object.keys(SOURCES).map((path) => [path, `${WORD} to read\n`])), LICENSE: `${WORD} of charge\n` };

// kitecorp/netatlas#45's acceptance: check-site.sh runs the word check on every file the build wrote and on every
// source of a public page, and fails on each line it prints. A source renamed or moved would leave the check reading
// nothing there, so a source git does not list fails too.
it.each<[string, Record<string, string>, Record<string, string>, string[]]>([
  [
    'every source of a public page, in the order git lists them, and not LICENSE',
    SAID_IN_SOURCES,
    {},
    [
      said('README.md', 1, `${WORD} to read`),
      said('charts/netatlas/Chart.yaml', 1, `${WORD} to read`),
      said('charts/netatlas/README.md', 1, `${WORD} to read`),
      said('docs/install.md', 1, `${WORD} to read`),
      said('e2e/social/card.html', 1, `${WORD} to read`),
      said('site/data/pages.toml', 1, `${WORD} to read`),
      said('site/hugo.toml', 1, `${WORD} to read`),
    ],
  ],
  [
    "every file the build wrote but the fonts' licences",
    SOURCES,
    {
      'docs/screenshots/how-it-works.svg': ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 20">', `<text x="0" y="15">${WORD} to read</text>`, '</svg>', ''].join('\n'),
      'fonts/inter/LICENSE': `Permission is granted, ${WORD} of charge, to any person\n`,
      'robots.txt': `User-agent: *\n# ${WORD} to crawl\n`,
    },
    [said('docs/screenshots/how-it-works.svg', 2, `<text x="0" y="15">${WORD} to read</text>`), said('robots.txt', 2, `# ${WORD} to crawl`)],
  ],
  [
    'a source git does not list',
    Object.fromEntries(Object.entries(SOURCES).filter(([path]) => path !== 'e2e/social/card.html')),
    {},
    ['words: git lists no e2e/social/card.html, which the word check reads'],
  ],
])('check-site.sh runs the word check on %s', (_name, sources, built, expected) => {
  expect(checkSiteWords(sources, built)).toStrictEqual(expected);
});
