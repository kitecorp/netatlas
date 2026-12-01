import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

// The published site passes through a proxy before it reaches a reader, and the proxy's owner can change what it adds
// to an answer. The privacy note says our pages set no cookies and run no analytics or tracking script, and names the
// proxy and the host as the ones a page's request reaches, so a page that made the browser ask another host would make
// it untrue. After each publish and on a schedule scripts/check-live-site.sh reads the pages as a reader's browser gets
// them, and these rows hold what it refuses. A site on this machine stands in for the published one.

const script = fileURLToPath(new URL('../../scripts/check-live-site.sh', import.meta.url));

// Each run of the check runs scripts/check-site.sh, whose checks of the repository take up to about 3 s on a Mac and
// longer beside the package project's other files in parallel workers, past Vitest's 5 s. A hung run still fails.
const ROW_TIMEOUT_MS = 30_000;

/** How one path of the site answers: a status, its headers and its HTML; silent closes the connection unanswered. */
type Answer = { status: number; headers?: Record<string, string>; html?: string } | 'silent';

/**
 * The port the system picks differs on each run, so the site's origin is written as this in the pages served and in
 * the lines read back, and every expected line is a literal.
 */
const ORIGIN = '<origin>';

/** What a run printed, one line each, with no line for the last line end. */
const lines = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));

type Run = { status: number; stdout: string; stderr: string };

/**
 * Runs the check, the repository's or a copy at the path given, with these arguments, as a child waited for without
 * blocking, so a site in this process can answer it.
 */
async function run(args: string[], at = script): Promise<Run> {
  try {
    const { stdout, stderr } = await promisify(execFile)('bash', [at, ...args]);
    return { status: 0, stdout, stderr };
  } catch (failed) {
    const { code, stdout, stderr } = failed as { code: number; stdout: string; stderr: string };
    return { status: code, stdout, stderr };
  }
}

/**
 * Runs the check at the path given on a site on this machine that answers each path with its answer and any other path
 * with 404, given these paths: its run, with the origin written as <origin>, and each request the site was sent,
 * sorted, so a page fetched twice or a redirect followed shows.
 */
async function served(answers: Record<string, Answer>, paths: string[], at = script): Promise<[Run, string[]]> {
  const asked: string[] = [];
  let origin = '';
  const site = createServer((request: IncomingMessage, response: ServerResponse) => {
    asked.push(`${request.method} ${request.url}`);
    const answer = answers[request.url ?? ''] ?? { status: 404, html: '<!doctype html><title>Not found</title>\n' };
    if (answer === 'silent') {
      request.socket.destroy();
      return;
    }
    response.writeHead(answer.status, { 'Content-Type': 'text/html; charset=utf-8', ...answer.headers });
    response.end((answer.html ?? '').replaceAll(ORIGIN, origin));
  });
  await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  try {
    const { status, stdout, stderr } = await run([origin, ...paths], at);
    return [{ status, stdout: stdout.replaceAll(origin, ORIGIN), stderr: stderr.replaceAll(origin, ORIGIN) }, asked.sort()];
  } finally {
    site.closeAllConnections();
    site.close();
  }
}

/** The repository's check on a site as served() gives it: its status, the lines it printed, and the requests sent. */
async function check(answers: Record<string, Answer>, paths: string[]): Promise<[number, string[], string[]]> {
  const [{ status, stdout }, asked] = await served(answers, paths);
  return [status, lines(stdout), asked];
}

/**
 * A copy of the check in a new folder, beside a stand-in for scripts/check-site.sh, which the check finds beside
 * itself, run on a site as served() gives it: its status, its lines on stdout and its lines on stderr.
 */
async function checkBeside(standIn: string, answers: Record<string, Answer>, paths: string[]): Promise<[number, string[], string[]]> {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'netatlas-live-site-'));
  try {
    mkdirSync(join(folder, 'scripts'));
    copyFileSync(script, join(folder, 'scripts', 'check-live-site.sh'));
    writeFileSync(join(folder, 'scripts', 'check-site.sh'), `#!/usr/bin/env bash\n${standIn}\n`, { mode: 0o755 });
    const [{ status, stdout, stderr }] = await served(answers, paths, join(folder, 'scripts', 'check-live-site.sh'));
    return [status, lines(stdout), lines(stderr)];
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * A page as the build writes one, with what every built page holds that the check lets pass: a canonical address and
 * an Open Graph picture on the site's own domain, which the browser does not fetch from the page; a style sheet and a
 * picture on the site, by relative addresses; a link that leaves, which a reader follows or not; a JSON-LD block, whose
 * addresses are data; and a comment, whose markup the browser does not read. extra goes at the end of the body.
 */
const page = (extra = '') =>
  [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<title>netatlas</title>',
    '<link rel="canonical" href="https://netatlas.dev/">',
    '<meta property="og:image" content="https://netatlas.dev/social.png">',
    '<link rel="stylesheet" href="css/site.css">',
    '<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","url":"https://netatlas.dev/"}</script>',
    '</head>',
    '<body>',
    '<!-- <script src="https://old.example.net/counter.js"></script> -->',
    '<main><h1>netatlas</h1><img src="pic.png" alt="A picture" width="1" height="1"><a href="https://github.com/kitecorp/netatlas">GitHub</a></main>',
    extra,
    '</body>',
    '</html>',
    '',
  ].join('\n');

/** A page that answers 200 with these headers, beside the content type every answer has. */
const ok = (html = page(), headers: Record<string, string> = {}): Answer => ({ status: 200, headers, html });

// A header that names the listed headers in its value is not one of them: the check reads header names.
it('passes pages that answer 200 with nothing the proxy adds, naming the origin and how many pages it checked', async () => {
  expect(await check({ '/': ok(page(), { 'Cache-Control': 'max-age=600', 'Access-Control-Expose-Headers': 'Report-To, NEL, Set-Cookie' }), '/privacy.html': ok() }, ['/', '/privacy.html'])).toStrictEqual([
    0,
    ['<origin>: no problem found on 2 of its pages'],
    ['GET /', 'GET /privacy.html'],
  ]);
}, ROW_TIMEOUT_MS);

/** The proxy's check page as it answers a request it doubts, which a runner's request can be. */
const CHECK_PAGE = '<!doctype html><title>Just a moment...</title>\n';

// The page a reader asked for, or nothing: a redirect is a problem of its own, since the check reads the address the
// workflow names and not where the proxy sends it. The proxy marks its check page with cf-mitigated: challenge, its
// name and value in any case, and the line says so, since that answer is no fault of the site; the same status without
// the header is the site's own answer.
it.each<[string, Record<string, Answer>, string, string[]]>([
  ['a page that is not there', {}, '/missing.html', ['<origin>/missing.html: answers 404, want 200']],
  ['a page that moved, without following the redirect', { '/old.html': { status: 301, headers: { Location: '/privacy.html' } }, '/privacy.html': ok() }, '/old.html', ['<origin>/old.html: answers 301, want 200']],
  ['a page that closes the connection unanswered', { '/silent.html': 'silent' }, '/silent.html', ['<origin>/silent.html: gives no answer, want 200']],
  ["the proxy's check page", { '/': { status: 403, headers: { 'cf-mitigated': 'challenge' }, html: CHECK_PAGE } }, '/', ["<origin>/: answers 403 with the proxy's check page, want 200"]],
  ["the proxy's check page, its header written in capitals", { '/': { status: 403, headers: { 'CF-Mitigated': 'Challenge' }, html: CHECK_PAGE } }, '/', ["<origin>/: answers 403 with the proxy's check page, want 200"]],
  ['a page refused without the check page', { '/': { status: 403, html: CHECK_PAGE } }, '/', ['<origin>/: answers 403, want 200']],
])('refuses %s', async (_name, answers, path, expected) => {
  expect(await check(answers, [path])).toStrictEqual([1, expected, [`GET ${path}`]]);
}, ROW_TIMEOUT_MS);

// Each header the proxy can add that sets a cookie, sends reports from the reader's browser, tells it to fetch pages
// ahead or to open a connection, or sends it to another address, named in any case. The line names the header as the
// list writes it. The speculation rules' value holds /cdn-cgi/, which counts only in the page's HTML.
it.each<[string, Record<string, string>, string]>([
  ['Set-Cookie', { 'Set-Cookie': '__cf_bm=x; Path=/; HttpOnly' }, '<origin>/: answers with the header set-cookie, which the site does not send'],
  ['REPORT-TO', { 'REPORT-TO': '{"group":"cf-nel","max_age":604800,"endpoints":[{"url":"https://a.nel.cloudflare.com/report/v4"}]}' }, '<origin>/: answers with the header report-to, which the site does not send'],
  ['Nel', { Nel: '{"report_to":"cf-nel","max_age":604800}' }, '<origin>/: answers with the header nel, which the site does not send'],
  ['Speculation-Rules', { 'Speculation-Rules': '"/cdn-cgi/speculation"' }, '<origin>/: answers with the header speculation-rules, which the site does not send'],
  [
    'content-security-policy-report-only',
    { 'content-security-policy-report-only': "default-src 'self'; report-uri https://csp.example.net/report" },
    '<origin>/: answers with the header content-security-policy-report-only, which the site does not send',
  ],
  ['Reporting-Endpoints', { 'Reporting-Endpoints': 'default="https://reports.example.net/"' }, '<origin>/: answers with the header reporting-endpoints, which the site does not send'],
  ['LINK', { LINK: '<https://fonts.example.net>; rel=preconnect' }, '<origin>/: answers with the header link, which the site does not send'],
  ['Refresh', { Refresh: '0; url=https://other.example.net/' }, '<origin>/: answers with the header refresh, which the site does not send'],
])('refuses a page that answers with the header %s', async (_name, headers, expected) => {
  expect(await check({ '/': ok(page(), headers) }, ['/'])).toStrictEqual([1, [expected], ['GET /']]);
}, ROW_TIMEOUT_MS);

// The proxy serves what it adds to a page under /cdn-cgi/: the script that decodes an address it hid, its check page,
// its counter. One line for the page, however often it says it, and none for the page beside it that does not.
it('refuses a page whose HTML holds /cdn-cgi/, once for the page', async () => {
  const added = ['<a href="/cdn-cgi/l/email-protection#7a">Write to us</a>', "<script>var path = '/cdn-cgi/challenge-platform/scripts/jsd/main.js';</script>"].join('\n');
  expect(await check({ '/': ok(), '/privacy.html': ok(page(added)) }, ['/', '/privacy.html'])).toStrictEqual([
    1,
    ['<origin>/privacy.html: holds the text /cdn-cgi/, which the proxy adds to a page it changes'],
    ['GET /', 'GET /privacy.html'],
  ]);
}, ROW_TIMEOUT_MS);

// What the browser fetches or plays by itself, as scripts/check-site.sh reads a built page: an address that names its
// scheme or starts with //, in a src, srcset candidate, poster, xlink:href, the href of a link element other than the
// canonical one or of an SVG image, or a url() or @import of a style element or attribute, wherever its host is, the
// origin's own included. The build's check and the live check are to agree on what another host is, so the live check
// reads pages with that same reader, and its line ends as check-site.sh's does.
it.each<[string, string, string]>([
  [
    'a script from another host',
    '<script src="https://static.example.net/beacon.js" defer></script>',
    '<origin>/: https://static.example.net/beacon.js is fetched from outside the site, and the site asks no other host for anything',
  ],
  [
    'a style sheet from another host',
    '<link rel="stylesheet" href="https://styles.example.net/site.css">',
    '<origin>/: https://styles.example.net/site.css is fetched from outside the site, and the site asks no other host for anything',
  ],
  [
    'a font a style element names by an address that starts with //',
    '<style>@font-face { font-family: Inter; src: url(//fonts.example.net/inter.woff2) format("woff2"); }</style>',
    '<origin>/: //fonts.example.net/inter.woff2 is fetched from outside the site, and the site asks no other host for anything',
  ],
  [
    'a picture from another host',
    '<img src="https://images.example.net/badge.svg" alt="A badge">',
    '<origin>/: https://images.example.net/badge.svg is fetched from outside the site, and the site asks no other host for anything',
  ],
  [
    'a frame from another host',
    '<iframe src="https://frames.example.net/" title="A frame"></iframe>',
    '<origin>/: https://frames.example.net/ is fetched from outside the site, and the site asks no other host for anything',
  ],
  [
    'a picture from another host as the second candidate of a srcset',
    '<img src="pic.png" srcset="pic.png 1x, https://images.example.net/pic-2x.png 2x" alt="A picture" width="1" height="1">',
    '<origin>/: https://images.example.net/pic-2x.png is fetched from outside the site, and the site asks no other host for anything',
  ],
  [
    'a picture a style attribute names',
    '<div style="background: url(\'https://images.example.net/back.png\')"></div>',
    '<origin>/: https://images.example.net/back.png is fetched from outside the site, and the site asks no other host for anything',
  ],
  [
    'a picture by an upper-case attribute without quotes',
    '<IMG SRC=https://images.example.net/upper.png ALT=Upper>',
    '<origin>/: https://images.example.net/upper.png is fetched from outside the site, and the site asks no other host for anything',
  ],
  [
    'a preconnect link to another host',
    '<link rel="preconnect" href="https://fonts.example.net">',
    '<origin>/: https://fonts.example.net is fetched from outside the site, and the site asks no other host for anything',
  ],
  [
    "a picture by an address that names the origin's own host",
    '<img src="<origin>/pic.png" alt="A picture" width="1" height="1">',
    '<origin>/: <origin>/pic.png is fetched from outside the site, and the site asks no other host for anything',
  ],
])('refuses a page that loads %s', async (_name, extra, expected) => {
  expect(await check({ '/': ok(page(extra)) }, ['/'])).toStrictEqual([1, [expected], ['GET /']]);
}, ROW_TIMEOUT_MS);

it('gives one line for each problem, two problems on two pages giving two lines', async () => {
  const answers = { '/': ok(page(), { 'Set-Cookie': '__cf_bm=x; Path=/' }), '/privacy.html': ok(page('<script src="https://static.example.net/beacon.js" defer></script>')) };
  expect(await check(answers, ['/', '/privacy.html'])).toStrictEqual([
    1,
    [
      '<origin>/: answers with the header set-cookie, which the site does not send',
      '<origin>/privacy.html: https://static.example.net/beacon.js is fetched from outside the site, and the site asks no other host for anything',
    ],
    ['GET /', 'GET /privacy.html'],
  ]);
}, ROW_TIMEOUT_MS);

/** The real scripts/check-site.sh, which two stand-ins below run on the saved pages and then misreport. */
const checkSite = fileURLToPath(new URL('../../scripts/check-site.sh', import.meta.url));

/** The line the check stops with when check-site.sh did not report what each saved page loads. */
const GUARD = 'check-live-site.sh: scripts/check-site.sh did not read every page saved, so no address was checked';

// check-site.sh exits 1 on a folder of a few pages whether or not it read them, so a page reader that stops, or one
// that misses a page, would leave no outside-address line and read as a clean site. The check puts a known address on
// another host into every page it saves and wants check-site.sh to report it for each one. Each stand-in is given the
// folder of saved pages, as the real one is, and exits 1, as the real one does on it.
it.each<[string, string, string[]]>([
  // The real run with every outside-address line taken out: its count of the pages is still there.
  ['counts the page but reports no address on it', `bash '${checkSite}' "$1" | grep -v '^outside address: '\nexit 1`, ['/']],
  ['prints nothing', 'exit 1', ['/']],
  // The real run of two pages with the outside-address lines of the second taken out, the first by name kept.
  [
    'reports the addresses of one page of two',
    [
      `first=$(cd "$1" && find . -type f -name '*.html' | sed 's|^\\./||' | LC_ALL=C sort | head -n 1)`,
      `bash '${checkSite}' "$1" | awk -v first="$first" 'index($0, "outside address: ") != 1 || index($0, "outside address: " first ": ") == 1'`,
      'exit 1',
    ].join('\n'),
    ['/', '/privacy.html'],
  ],
])('stops with its guard line when check-site.sh %s', async (_name, standIn, paths) => {
  expect(await checkBeside(standIn, { '/': ok(), '/privacy.html': ok() }, paths)).toStrictEqual([1, [], [GUARD]]);
}, ROW_TIMEOUT_MS);

// A run that stops for a fault of its tools still names the problems it had found, so a real one is not hidden behind it.
it('prints the problems it found before its guard line', async () => {
  expect(await checkBeside('exit 1', { '/': ok() }, ['/', '/missing.html'])).toStrictEqual([1, ['<origin>/missing.html: answers 404, want 200'], [GUARD]]);
}, ROW_TIMEOUT_MS);

// An origin with no path to read would check nothing and pass, and <origin><path> must be the address a reader opens:
// an origin with a path or a closing /, or a path without its leading /, would make it another. The origin given is on
// this machine, so a run that fetched it anyway would not reach the network.
it.each<[string, string[]]>([
  ['no arguments', []],
  ['an origin without a path', ['http://127.0.0.1:9']],
  ['an origin with a path', ['http://127.0.0.1:9/docs', '/']],
  ['an origin that ends in /', ['http://127.0.0.1:9/', '/']],
  ['an origin with no scheme', ['127.0.0.1:9', '/']],
  ['a path that does not start with /', ['http://127.0.0.1:9', 'privacy.html']],
])('stops with its usage line when given %s', async (_name, args) => {
  const { status, stdout, stderr } = await run(args);
  expect([status, lines(stdout), lines(stderr)]).toStrictEqual([2, [], ['usage: check-live-site.sh <origin> <path>...']]);
}, ROW_TIMEOUT_MS);
