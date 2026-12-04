import { randomBytes } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, expect, it, vi } from 'vitest';
import { GET as clustersGET } from '@/app/api/clusters/route';
import { POST } from '@/app/api/session/route';
import { detailsOf, registerDetails, type DetailsReader } from './findings-details';
import { bodyOf, cookieOf, signInRequest, tagOf, withSession } from './session.fixture';
import type { ProxyLogin } from './settings';
import { requireSession, SignedIn, writesFor } from './signed-in';
import { getStore, initStore, type Store } from './store';

// Before any module loads: requireSession reads the settings NETATLAS_SETTINGS_FILE names, as the server does.
const server = await vi.hoisted(async () => {
  const { serverSettingsFile } = await import('./session.fixture');
  return serverSettingsFile();
});

const NOT_SIGNED_IN = new Error('netatlas: cluster data read without a session');

// A cast compiles, so the two ways to cluster data check at run time that requireSession made the object they are given.
it.each<[string, () => unknown]>([
  ['getStore, given an object cast to SignedIn', () => getStore({} as unknown as SignedIn)],
  ["detailsOf, given an object with SignedIn's prototype that requireSession never made", () => detailsOf(Object.create(SignedIn.prototype), 'atlas-a')],
])('%s, throws', (_name, read) => {
  expect(read).toThrow(NOT_SIGNED_IN);
});

/** A reader no row asks anything of: only which object detailsOf hands back is compared. */
const READER: DetailsReader = {
  manifest: () => Promise.reject(new Error('not asked')),
  configurationScan: () => Promise.reject(new Error('not asked')),
  generatedPolicy: () => Promise.reject(new Error('not asked')),
  profile: () => Promise.reject(new Error('not asked')),
};

// One store and one session for the file: the store lives on globalThis for the whole worker and initStore runs once.
let store: Store;
let cookie: string;
beforeAll(async () => {
  store = initStore({ clusters: [{ name: 'atlas-a', login: { type: 'inCluster' }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } }] });
  registerDetails('atlas-a', READER);
  cookie = cookieOf(await POST(signInRequest({ password: server.password() })));
});

it('the SignedIn requireSession gives for a live session cookie reads the store and the details', async () => {
  const signedIn = await requireSession(withSession('http://netatlas.test/api/clusters', cookie));
  if (signedIn instanceof Response) throw new Error(`requireSession answered ${signedIn.status} to a live session`);
  expect(getStore(signedIn)).toBe(store);
  expect(detailsOf(signedIn, 'atlas-a')).toBe(READER);
});

// Password mode has no list of writers: everyone signed in may change things with netatlas's own account, as before.
it('the SignedIn requireSession gives for a live session cookie names the session by its tag and may write', async () => {
  const signedIn = await requireSession(withSession('http://netatlas.test/api/clusters', cookie));
  if (signedIn instanceof Response) throw new Error(`requireSession answered ${signedIn.status} to a live session`);
  expect([signedIn.by, signedIn.writes]).toStrictEqual([{ session: tagOf(cookie) }, true]);
});

// In password mode the session cookie alone signs a person in. The headers the proxy sets in proxy mode are, here, what
// any client chose to send, so neither signs anyone in, with or without a cookie that no session holds.
it.each<[string, Record<string, string>]>([
  ['X-Forwarded-User', { 'x-forwarded-user': 'e2e-visitor' }],
  ['X-Auth-Request-User', { 'x-auth-request-user': 'e2e-visitor' }],
  [
    'both headers and a session cookie that no session holds',
    { 'x-forwarded-user': 'e2e-visitor', 'x-auth-request-user': 'e2e-visitor', cookie: `netatlas-session=${randomBytes(32).toString('base64url')}` },
  ],
])('in password mode, a route asked with %s answers 401', async (_name, headers) => {
  const answer = await requireSession(new Request('http://netatlas.test/api/clusters', { headers: { host: 'localhost:3000', ...headers } }));
  expect(answer instanceof Response ? [answer.status, await bodyOf(answer)] : answer).toStrictEqual([401, { message: 'Sign in first.' }]);
});

// Who may change things with netatlas's own account, from the name the proxy gave: everyone when login.writers is empty,
// else only a name the list holds exactly, so a name that differs only in case is not in it.
const writersOf = (writers: readonly string[]): ProxyLogin => ({ type: 'proxy', address: 'https://n.test', writers });
it.each<[string, ProxyLogin, string, boolean]>([
  ['an empty list lets e2e-reader', writersOf([]), 'e2e-reader', true],
  ['a list holding e2e-writer lets e2e-writer', writersOf(['e2e-writer']), 'e2e-writer', true],
  ['a list holding e2e-writer does not let e2e-reader', writersOf(['e2e-writer']), 'e2e-reader', false],
  ['a list holding e2e-writer does not let E2E-writer', writersOf(['e2e-writer']), 'E2E-writer', false],
])('writesFor: %s', (_name, login, user, expected) => {
  expect(writesFor(login, user)).toBe(expected);
});

// The probe names no cluster (src/app/api/health/route.test.ts); the names and states need a session.
it('GET /api/clusters with a session answers each cluster with its state', async () => {
  const answer = await clustersGET(withSession('http://netatlas.test/api/clusters', cookie));
  expect([answer.status, await bodyOf(answer)]).toStrictEqual([200, { clusters: [{ name: 'atlas-a', state: 'connecting' }] }]);
});

// The doors to cluster data, read from the files on disk. The data lives on globalThis under Symbol.for keys, which any
// module could read; a server function, which the use server directive makes, answers a POST that no route's check
// sees; and a cast to SignedIn compiles. So the holders are exactly these, no file holds the directive, and no file but
// signed-in.ts, test files aside, casts to SignedIn. Each pattern is written so that this file's own text matches none.
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SYMBOL_FOR = /Symbol\.for\(([^)]*)\)/g;
const DIRECTIVE = /(['"`])use server\1/;
const CAST = /\bas\s+(?:unknown\s+as\s+)?SignedIn\b/;
/** A key's name after `netatlas.`, or the call's whole argument when that is no such literal (a variable, say). */
const holderName = (argument: string): string => /^\s*(['"`])netatlas\.(.*)\1\s*$/.exec(argument)?.[2] ?? argument.trim();
const HOLDERS = [
  ['src/server/findings-details.ts', 'detail-downloads'],
  ['src/server/findings-details.ts', 'details'],
  ['src/server/session-deps.ts', 'password'],
  ['src/server/sessions.ts', 'sessions'],
  ['src/server/setup.ts', 'setup-slots'],
  ['src/server/signed-in.ts', 'signed-in'],
  ['src/server/spans.ts', 'span-clients'],
  ['src/server/start.ts', 'registry'],
  ['src/server/store.ts', 'store'],
];

it('the doors to cluster data: the holders on globalThis are these, no file holds the use server directive, and no other file casts to SignedIn', () => {
  const files = globSync(['src/**/*.ts', 'src/**/*.tsx'], { cwd: ROOT })
    .sort()
    .map((file) => ({ file, text: readFileSync(join(ROOT, file), 'utf8'), test: /\.test\.tsx?$/.test(file) }));
  const code = files.filter((f) => !f.test);
  const holders = code.flatMap(({ file, text }) => [...text.matchAll(SYMBOL_FOR)].map((m) => [file, holderName(m[1] ?? '')]));
  expect({
    holders: holders.sort((a, b) => (a.join(' ') < b.join(' ') ? -1 : 1)),
    directives: files.filter(({ text }) => DIRECTIVE.test(text)).map(({ file }) => file),
    casts: code.filter(({ file, text }) => file !== 'src/server/signed-in.ts' && CAST.test(text)).map(({ file }) => file),
  }).toStrictEqual({ holders: HOLDERS, directives: [], casts: [] });
});
