import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  'site/privacy.md': '# Privacy\n',
};

/**
 * Runs a copy of scripts/check-site.sh, with scripts/site-words.sh beside it, in a new git repository that lists these
 * sources, on a built folder holding these files: the lines of the checks named by their prefixes that it printed. Its
 * other checks refuse a site this small, so only the lines starting with one of the prefixes are kept, and its status
 * is not read.
 */
function checkSiteSays(prefixes: string[], sources: Record<string, string>, built: Record<string, string>): string[] {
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
    return run.stdout.split('\n').filter((line) => prefixes.some((prefix) => line.startsWith(prefix)));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The lines of the word check that scripts/check-site.sh printed. */
const checkSiteWords = (sources: Record<string, string>, built: Record<string, string>) => checkSiteSays(['words: '], sources, built);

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
      said('site/privacy.md', 1, `${WORD} to read`),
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

/** The sources of a site of two docs pages, which git lists and the README's Documentation list names in this order. */
const TWO_DOCS_PAGES = {
  ...SOURCES,
  'README.md': ['# netatlas', '', '## Documentation', '', '- [Install](docs/install.md): the chart.', '- [Clusters](docs/clusters.md): adding a cluster.', ''].join('\n'),
  'docs/clusters.md': '# Clusters\n',
};

/**
 * A built page of that site: a top bar that links the docs index, its main part, and a footer that by default links a
 * docs page, the docs index and the privacy note, every address relative to the page; up climbs from its folder to the
 * site's.
 */
function builtPage(up: string, { main = '', footer }: { main?: string; footer?: string } = {}): string {
  const links = footer ?? `<a href="${up}docs/install.html">Install</a> <a href="${up}docs/">All documentation</a> <a href="${up}privacy.html">Privacy</a>`;
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head><title>netatlas</title></head>',
    '<body>',
    `<header><a href="${up}docs/">Docs</a></header>`,
    `<main id="main"><h1>netatlas</h1>${main}</main>`,
    `<footer><p>credit</p><nav>${links}</nav></footer>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** The docs index's list, linking each docs page named, by its file name under docs/, in the order given. */
const docsList = (...names: string[]) => `<ul>${names.map((name) => `<li><a href="${name}.html">${name}</a></li>`).join('')}</ul>`;

/** The site built: the landing page, the privacy note, the two docs pages and the docs index, each with these changes. */
const twoPageSite = (changes: Record<string, string> = {}) => ({
  'index.html': builtPage(''),
  'privacy.html': builtPage(''),
  'docs/install.html': builtPage('../'),
  'docs/clusters.html': builtPage('../'),
  'docs/index.html': builtPage('../', { main: docsList('install', 'clusters') }),
  ...changes,
});

// Every page stays reachable: the footer of every built page links the privacy note and the docs index, and the docs
// index links every docs page once. A link in the top bar or the main part is not the footer's. The docs index's own
// footer links a docs page too, and the footer's links are not the list's, so that page is still linked once.
it.each<[string, Record<string, string>, string[]]>([
  ['a site whose footers link both and whose docs index links each docs page once', twoPageSite(), []],
  [
    'a page whose footer does not link the privacy note',
    twoPageSite({ 'docs/clusters.html': builtPage('../', { footer: '<a href="../docs/">All documentation</a>' }) }),
    ['footer: docs/clusters.html does not link privacy.html in its footer'],
  ],
  [
    'a page that links the docs index in its top bar alone',
    twoPageSite({ 'index.html': builtPage('', { footer: '<a href="privacy.html">Privacy</a>' }) }),
    ['footer: index.html does not link docs/index.html in its footer'],
  ],
  [
    'a page that links the privacy note in its main part alone',
    twoPageSite({ 'docs/install.html': builtPage('../', { main: '<p><a href="../privacy.html">Privacy</a></p>', footer: '<a href="../docs/">All documentation</a>' }) }),
    ['footer: docs/install.html does not link privacy.html in its footer'],
  ],
  [
    'a docs index that does not link a docs page',
    twoPageSite({ 'docs/index.html': builtPage('../', { main: docsList('install') }) }),
    ['docs index: docs/index.html does not link docs/clusters.html'],
  ],
  [
    'a docs index that links a docs page twice',
    twoPageSite({ 'docs/index.html': builtPage('../', { main: docsList('install', 'clusters', 'install') }) }),
    ['docs index: docs/index.html links docs/install.html 2 times, want once'],
  ],
])('check-site.sh holds the footers and the docs index on %s', (_name, built, expected) => {
  expect(checkSiteSays(['footer: ', 'docs index: '], TWO_DOCS_PAGES, built)).toStrictEqual(expected);
});

/** The site built with one of its files left out. */
const twoPageSiteWithout = (path: string) => Object.fromEntries(Object.entries(twoPageSite()).filter(([file]) => file !== path));

// The landing page is the way into the site: every page is reached from it by following the site's links, directly or
// through other pages. In the site above, docs/clusters.html is linked from the docs index alone. A page linked only
// from a page no link leads to is not reached either.
it.each<[string, Record<string, string>, string[]]>([
  ['a site where a docs page is reached through the docs index alone', twoPageSite(), []],
  [
    'a page that no page links',
    twoPageSite({ 'old.html': builtPage('') }),
    ['landing page: no link from index.html leads to old.html, directly or through other pages'],
  ],
  [
    'a page linked only from a page that no page links',
    twoPageSite({ 'old.html': builtPage('', { main: '<p><a href="older.html">Older</a></p>' }), 'older.html': builtPage('') }),
    [
      'landing page: no link from index.html leads to old.html, directly or through other pages',
      'landing page: no link from index.html leads to older.html, directly or through other pages',
    ],
  ],
])('check-site.sh walks from the landing page on %s', (_name, built, expected) => {
  expect(checkSiteSays(['landing page: '], TWO_DOCS_PAGES, built)).toStrictEqual(expected);
});

// The docs index and the privacy note are pages every build writes, as the landing page is.
it.each<[string, Record<string, string>, string[]]>([
  ['a site that holds both', twoPageSite(), []],
  ['a site with no docs index', twoPageSiteWithout('docs/index.html'), ['missing page: no docs/index.html, the docs index']],
  ['a site with no privacy note', twoPageSiteWithout('privacy.html'), ['missing page: no privacy.html, the privacy note']],
])('check-site.sh names a missing page on %s', (_name, built, expected) => {
  expect(checkSiteSays(['missing page: '], TWO_DOCS_PAGES, built)).toStrictEqual(expected);
});

// scripts/check-site.sh refuses a built page that holds a word standing in for what is not made yet, a promise of what is
// not, or a price, and it runs only on the built site, so a sentence of a source that holds one was seen first by CI. The
// pattern is read from the script, so it is written once, and grep itself runs it: a translation to another regex
// dialect could differ from what the script refuses.
const repository = fileURLToPath(new URL('../..', import.meta.url));
const unfinished = /^unfinished='(.*)'$/m.exec(readFileSync(join(repository, 'scripts', 'check-site.sh'), 'utf8'))?.[1] ?? '';

/** What the script's pattern matches in this text, as grep -o -i -E prints it, one match per line with its line number. */
function refusedIn(text: string): string[] {
  const run = spawnSync('grep', ['-n', '-o', '-i', '-E', '-e', unfinished], { input: text, encoding: 'utf8' });
  return run.stdout === '' ? [] : run.stdout.replace(/\n$/, '').split('\n');
}

// One string for each alternative of the pattern, in the case a writer is likely to use, and two that must pass: a figure
// beside a word that only starts like a currency, and a count of things. A pattern not found in the script is empty and
// matches every line, which the two rows that must pass catch.
it.each<[string, string, string[]]>([
  ['a word for a field hint', 'The field keeps its placeholder', ['1:placeholder']],
  ['the same word in capitals', 'PLACEHOLDER', ['1:PLACEHOLDER']],
  ['a promise of a later release', 'Alerts: coming soon', ['1:coming soon']],
  ['a company version', 'The company plan adds it', ['1:company plan']],
  ['a dollar sign and a figure', 'It is $ 5 a month', ['1:$ 5']],
  ['a euro sign and a figure', 'It is €5 a month', ['1:€5']],
  ['a pound sign and a figure', 'It is £5 a month', ['1:£5']],
  ['a figure and usd at the end of a line', 'It is 5 usd', ['1:5 usd']],
  ['a figure and eur before a space', 'It is 5 EUR a month', ['1:5 EUR ']],
  ['a figure and gbp before a stop', 'It is 5gbp.', ['1:5gbp.']],
  ['a figure and dollars', 'It is 5 dollars', ['1:5 dollars']],
  ['a figure and one euro', 'It is 1 euro', ['1:1 euro']],
  ['a figure and euros', 'It is 5 euros', ['1:5 euros']],
  ['usd before a figure', 'It is usd 5', ['1:usd 5']],
  ['eur before a figure', 'It is EUR5', ['1:EUR5']],
  ['gbp before a figure', 'It is gbp 5', ['1:gbp 5']],
  ['a count of things and a word that only starts like a currency', 'It keeps 2 of 3 programs and 5 usdx', []],
  ['the search of a card', 'A field named Search with the hint path, argument or name', []],
])('the unfinished pattern of check-site.sh: %s', (_name, text, expected) => {
  expect(refusedIn(text)).toStrictEqual(expected);
});

/** The sources the public pages are written from that hold prose: the docs, the README whose Documentation list the docs index shows, and the privacy note. */
const PAGE_SOURCES = [
  'README.md',
  ...readdirSync(join(repository, 'docs'))
    .filter((file) => file.endsWith('.md'))
    .sort()
    .map((file) => `docs/${file}`),
  'site/privacy.md',
];

it('no source of a public page holds text that check-site.sh refuses as unfinished', () => {
  const found = PAGE_SOURCES.flatMap((path) => refusedIn(readFileSync(join(repository, path), 'utf8')).map((hit) => `${path}:${hit}`));

  expect(found).toStrictEqual([]);
});
