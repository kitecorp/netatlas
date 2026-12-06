import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { DELETE, POST } from '@/app/api/session/route';
import { eventsResponse } from './events';
import type { ClusterConfig } from './registry';
import { bodyOf, signedInAs, signInRequest, signOutRequest } from './session.fixture';
import { sessions } from './sessions';
import { refusedToWrite, requireSession, SignedIn, stillSignedIn } from './signed-in';
import { createStore, getStore, initStore, type Store } from './store';

// requireSession with login.type proxy: oauth2-proxy runs beside netatlas in its pod and names the person in
// X-Forwarded-User, the only thing that signs anyone in. Only the names in login.proxy.writers may change things with
// netatlas's own account. The settings are read once per process, so proxy mode has a file of its own, beside
// signed-in.test.ts, which reads the password settings.

// Before any module loads: the clocks the server reads are faked, so a module that keeps Date.now or a timer from its
// first load keeps the fake one, and the server is pointed at the proxy settings. setImmediate stays real: a row lets
// one turn of the event loop pass with it.
await vi.hoisted(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-02T09:00:00Z'), toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const { PROXY_LOGIN, serverSettingsFile } = await import('./session.fixture');
  serverSettingsFile({ login: PROXY_LOGIN });
});

afterAll(() => {
  vi.useRealTimers();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
const config = (name: string): ClusterConfig => ({ name, login: { type: 'inCluster' }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } });

/** A request to a route as the proxy forwards it: the browser's Host, and `headers`. */
const forwarded = (headers: Record<string, string>): Request => new Request('http://netatlas.test/api/clusters', { headers: { host: 'localhost:3000', ...headers } });
/** A request the proxy forwards for `user`, whom it names in X-Forwarded-User. */
const as = (user: string): Request => forwarded({ 'x-forwarded-user': user });

/** What a route's refusal said, or what requireSession let in. */
const answered = async (made: SignedIn | Response) => (made instanceof Response ? [made.status, await bodyOf(made)] : made);

// One store for the file: it lives on globalThis for the whole worker and initStore runs once.
let store: Store;
beforeAll(() => {
  store = initStore({ clusters: [config('atlas-a')] });
});

// Everyone the proxy lets in sees every page: e2e-reader reads the store as e2e-writer does, and may not write.
it.each<[string, { user: string }, boolean]>([
  ['e2e-writer, who is in login.proxy.writers, and may write', { user: 'e2e-writer' }, true],
  ['e2e-reader, who is not, and may not write', { user: 'e2e-reader' }, false],
])('a route asked with X-Forwarded-User gives a SignedIn that reads the store and names %s', async (_name, by, writes) => {
  const made = await requireSession(as(by.user));
  expect(made instanceof Response ? await answered(made) : { readsTheStore: getStore(made) === store, by: made.by, writes: made.writes }).toStrictEqual({
    readsTheStore: true,
    by,
    writes,
  });
});

// The one check every route that changes things with netatlas's own account asks, each action with its own words.
it.each<[string, string, 'apply' | 'add' | 'remove', { status: 403; message: string } | undefined]>([
  ["e2e-writer's apply passes", 'e2e-writer', 'apply', undefined],
  [
    "e2e-reader's apply is refused",
    'e2e-reader',
    'apply',
    { status: 403, message: 'netatlas applies with its own account only for the people in login.proxy.writers. Apply with your own token.' },
  ],
  ["e2e-reader's add is refused", 'e2e-reader', 'add', { status: 403, message: 'netatlas adds a cluster, or sets one up again, only for the people in login.proxy.writers.' }],
  ["e2e-reader's remove is refused", 'e2e-reader', 'remove', { status: 403, message: 'netatlas removes a cluster only for the people in login.proxy.writers.' }],
])('refusedToWrite: %s', async (_name, user, action, expected) => {
  expect(refusedToWrite(await signedInAs(user), action)).toStrictEqual(expected);
});

// A cast compiles, so the check first asks whether requireSession made the object, as getStore and detailsOf do.
it("refusedToWrite, given an object with SignedIn's prototype that requireSession never made, throws", () => {
  expect(() => refusedToWrite(Object.create(SignedIn.prototype), 'apply')).toThrow(new Error('netatlas: cluster data read without a session'));
});

// In proxy mode the netatlas-session cookie is not read, so one left from password mode on the same host signs nobody
// in, even one the server's sessions hold. X-Auth-Request-User is not read either, and X-Forwarded-User holding two
// names joined by a comma is what a proxy that stopped stripping the browser's own would pass on.
it.each<[string, Record<string, string>]>([
  ['no header and a session cookie the server holds', { cookie: `netatlas-session=${sessions().open(Buffer.alloc(32)).cookie}` }],
  ['X-Auth-Request-User e2e-writer alone', { 'x-auth-request-user': 'e2e-writer' }],
  ['X-Forwarded-User e2e-a,e2e-b', { 'x-forwarded-user': 'e2e-a,e2e-b' }],
])('a route asked with %s answers 401', async (_name, headers) => {
  expect(await answered(await requireSession(forwarded(headers)))).toStrictEqual([401, { message: 'Sign in first.' }]);
});

// The session routes are the password's: in proxy mode both answer 404, reading no body and no password.
it.each<[string, () => Promise<Response>]>([
  ['POST with a JSON body', () => POST(signInRequest({ password: 'typed-under-test' }))],
  ['DELETE with a session cookie the server holds', () => DELETE(signOutRequest(sessions().open(Buffer.alloc(32)).cookie))],
])('/api/session answers %s with 404', async (_name, send) => {
  const answer = await send();
  expect([answer.status, await bodyOf(answer)]).toStrictEqual([404, { message: 'This netatlas signs in through the identity proxy in front of it.' }]);
});

// The proxy checks its own cookie on each request, so a stream it lets through is cut once it is 30 s old: it ends at
// its second ping, 50 s on, and the browser opens it again through the proxy. A stream opened at 0 is still signed in
// at 29,999 ms and not from 30,000 ms.
it('stillSignedIn in proxy mode, for a stream opened at 0, answers true at 29,999 ms and false at 30,000 ms', () => {
  const request = as('e2e-writer');
  vi.setSystemTime(29_999);
  const before = stillSignedIn(request, 0);
  vi.setSystemTime(30_000);
  expect([before, stillSignedIn(request, 0)]).toStrictEqual([true, false]);
});

// The browser's reconnect keeps the version its page was rendered from, so after any change each stream it opens
// sends one change at once and the page renders again, about every 53 s (50 s and the browser's 3 s retry). A store
// built as events.test.ts builds its own.
it('in proxy mode, a stream given a version before one change sends that change at once, holds a ping at 25,000 ms, and is done at 50,000 ms', async () => {
  vi.setSystemTime(0);
  const streamed = createStore({ clusters: [config('atlas-a'), config('atlas-b')] });
  const since = streamed.version();
  streamed.update('atlas-a', { synced: true });
  const request = as('e2e-writer');
  const leave = new AbortController();
  const answer = eventsResponse(streamed, `http://netatlas.test/api/events?since=${since}`, leave.signal, () => stillSignedIn(request, 0));
  const reader = answer.body?.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let ended = false;
  const read = (async () => {
    for (;;) {
      const next = await reader?.read();
      if (next === undefined || next.done) break;
      text += decoder.decode(next.value, { stream: true });
    }
    ended = true;
  })();
  const after = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await nextTurn();
    return [text, ended];
  };
  const at25 = await after(25_000);
  const at50 = await after(25_000);
  // Ends a stream still open too, so no row waits on it.
  leave.abort();
  await read;
  const sent = 'retry: 3000\n\nevent: change\ndata: {"cluster":null}\n\n: ping\n\n';
  expect([at25, at50]).toStrictEqual([
    [sent, false],
    [sent, true],
  ]);
});

/**
 * What the server's console says while `asks` runs and the minute passes: a count an earlier row started is written and
 * done with first, before the console is read.
 */
async function loggedWhile(asks: () => Promise<void>): Promise<string[]> {
  await vi.advanceTimersByTimeAsync(60_001);
  const lines: string[] = [];
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, name).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
  }
  await asks();
  await vi.advanceTimersByTimeAsync(60_001);
  return lines;
}

// A request with an X-Forwarded-User netatlas does not read is counted, and the count is logged once a minute while any
// came; the value is never logged, since it comes from the request.
it('three requests with an X-Forwarded-User that is not a name are counted in the line written once the minute has passed', async () => {
  const lines = await loggedWhile(async () => {
    for (let i = 0; i < 3; i += 1) await requireSession(as('a b'));
  });
  expect(lines).toStrictEqual(['forwarded-user {"refused":3}']);
});

// A page asks twice for one request, in its layout and in the page itself, with the same headers; a count of the
// requests refused counts it once. Another request is another count, though its headers read the same.
it.each<[string, (made: Request) => Request[], string]>([
  ['the same request asked twice', (made) => [made, made], 'forwarded-user {"refused":1}'],
  ['the same request asked twice, then another with the same headers', (made) => [made, made, as('a b')], 'forwarded-user {"refused":2}'],
  ['two requests with the same headers', () => [as('a b'), as('a b')], 'forwarded-user {"refused":2}'],
])('an X-Forwarded-User that is not a name is counted once for each request: %s', async (_name, asked, expected) => {
  const lines = await loggedWhile(async () => {
    for (const request of asked(as('a b'))) await requireSession(request);
  });
  expect(lines).toStrictEqual([expected]);
});
