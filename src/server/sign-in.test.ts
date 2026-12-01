import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { GET as clustersGET } from '@/app/api/clusters/route';
import { GET as eventsGET } from '@/app/api/events/route';
import { DELETE, POST } from '@/app/api/session/route';
import { answerOf, cookieOf, madePassword, settingsHolding, signInRequest, signOutRequest, tagOf, withSession, type Answer } from './session.fixture';
import { createSignInLimiter, signInResponse } from './sign-in';
import { countedLimiter, fakeSessionDeps, heldSleep } from './sign-in.fixture';
import { initStore } from './store';

// Every clock the sign-in reads is Date's: a session's 12 hours, the 60 s before the password file is read again and the
// minute of the sign-in log line. They are faked before any module loads, so a module that keeps Date.now from its
// first load keeps the fake one, and the server is pointed at its settings before it could read them. setImmediate
// stays real: a row lets one turn of the event loop pass with it.
const server = await vi.hoisted(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-01T09:00:00Z'), toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const { serverSettingsFile } = await import('./session.fixture');
  return serverSettingsFile();
});

afterAll(() => {
  vi.useRealTimers();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const NO_MATCH = 'That username and password do not match.';
const COOKIE = /^netatlas-session=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=43200; HttpOnly; SameSite=Strict$/;
const SECURE_COOKIE = /^netatlas-session=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=43200; HttpOnly; SameSite=Strict; Secure$/;
const signedIn = (cookie: RegExp): Answer => ({ status: 204, cacheControl: 'no-store', cookies: [expect.stringMatching(cookie)], retryAfter: null, body: null });
const refused = (status: number, message: string): Answer => ({ status, cacheControl: 'no-store', cookies: [], retryAfter: null, body: { message } });
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

// Safari before 27 drops a Secure cookie on http://localhost, so the three loopback names, compared without the port
// and in lower case, get none. Every other name keeps Secure, a name with a trailing dot too: the browser then drops the
// cookie on a page that gives itself another name over http, so that page never holds a session.
it.each<[string, RegExp]>([
  ['localhost:3000', COOKIE],
  ['netatlas.example.com', SECURE_COOKIE],
  ['[::1]:3000', COOKIE],
  ['127.0.0.1:3000', COOKIE],
  ['LOCALHOST:3000', COOKIE],
  ['localhost.:3000', SECURE_COOKIE],
  ['127.0.0.2:3000', SECURE_COOKIE],
])('the right username and password with Host %s answer 204 and a session cookie', async (host, cookie) => {
  const right = madePassword();
  const { deps } = fakeSessionDeps(settingsHolding(right));
  expect(await answerOf(await signInResponse(signInRequest({ password: right, host }), deps))).toStrictEqual(signedIn(cookie));
});

// Both digests are compared on every check, so the answer takes as long for a wrong username as for a wrong password.
it.each<[string, string, (right: string) => string]>([
  ['a wrong password', 'admin', () => 'wrong-under-test'],
  ['a wrong username', 'not-admin', (right) => right],
])('%s answers 401, and the next check starts only once the 1,000 ms hold after it has passed', async (_name, username, password) => {
  const right = madePassword();
  const hold = heldSleep();
  const counted = countedLimiter(createSignInLimiter({ sleep: hold.sleep }));
  const { deps, equal } = fakeSessionDeps(settingsHolding(right), { limiter: counted.limiter });
  const wrong = signInResponse(signInRequest({ username, password: password(right) }), deps);
  const next = signInResponse(signInRequest({ password: right }), deps);
  // The next check waits once both reached the limiter and the hold began. One turn of the event loop later its
  // compares would have run, had the hold let it through.
  const state = await Promise.race([Promise.all([counted.entered(2), hold.called]).then(() => 'held'), next.then(() => 'answered with no hold')]);
  await nextTurn();
  const comparesWhileHeld = equal.mock.calls.length;
  hold.release();
  expect([state, hold.calls, comparesWhileHeld, await answerOf(await wrong), await answerOf(await next), equal.mock.calls.length]).toStrictEqual([
    'held',
    [1000],
    2,
    refused(401, NO_MATCH),
    signedIn(COOKIE),
    4,
  ]);
});

type FloodParts = Pick<typeof import('./sign-in.fixture'), 'heldSleep' | 'countedLimiter' | 'fakeSessionDeps'> & Pick<typeof import('./sign-in'), 'createSignInLimiter' | 'signInResponse'>;

/**
 * A wrong sign-in, then 20 right ones that wait behind its hold, then one more: that one's answer, taken while the 20
 * still wait, and the others' once the hold is released.
 */
async function floodBehindAHold(m: FloodParts, right: string) {
  const hold = m.heldSleep();
  const counted = m.countedLimiter(m.createSignInLimiter({ sleep: hold.sleep }));
  const { deps, lines } = m.fakeSessionDeps(settingsHolding(right), { limiter: counted.limiter });
  const wrong = m.signInResponse(signInRequest({ password: 'wrong-under-test' }), deps);
  await hold.called;
  const waiting = Array.from({ length: 20 }, () => m.signInResponse(signInRequest({ password: right }), deps));
  await counted.entered(21);
  const tooMany = await m.signInResponse(signInRequest({ password: right }), deps);
  hold.release();
  return { tooMany, wrong: await wrong, waiting: await Promise.all(waiting), lines };
}

it('with 20 checks waiting behind a hold, the 21st answers 429 at once, and the 20 are answered once the hold passed', async () => {
  const right = madePassword();
  const flood = await floodBehindAHold({ heldSleep, countedLimiter, fakeSessionDeps, createSignInLimiter, signInResponse }, right);
  expect([await answerOf(flood.tooMany), flood.waiting.map((answer) => answer.status), flood.wrong.status]).toStrictEqual([
    { status: 429, cacheControl: 'no-store', cookies: [], retryAfter: '60', body: { message: 'Too many sign-in attempts. Try again in a minute.' } },
    Array.from({ length: 20 }, () => 204),
    401,
  ]);
});

/** The right username and password, padded with a field netatlas does not read to exactly `bytes` bytes. */
function paddedTo(bytes: number, password: string): string {
  const bare = JSON.stringify({ username: 'admin', password, pad: '' });
  return JSON.stringify({ username: 'admin', password, pad: 'x'.repeat(bytes - bare.length) });
}

// The first two bodies hold the right username and password, so a route that read past its refusal would sign in.
it.each<[string, string, (right: string) => string, Answer]>([
  ['a body of 5,120 bytes', 'application/json', (right) => paddedTo(5120, right), refused(413, 'The request is larger than netatlas takes.')],
  ['a body sent as text/plain', 'text/plain', (right) => JSON.stringify({ username: 'admin', password: right }), refused(415, 'netatlas takes the sign-in as application/json.')],
  ['a body that is not JSON', 'application/json', () => '{', refused(400, 'The request needs a username and a password.')],
  ['a body without a password', 'application/json', () => '{"username":"admin"}', refused(400, 'The request needs a username and a password.')],
])('%s is refused before anything is compared', async (_name, contentType, body, expected) => {
  const right = madePassword();
  const { deps, equal } = fakeSessionDeps(settingsHolding(right));
  const request = new Request('http://netatlas.test/api/session', { method: 'POST', headers: { host: 'localhost:3000', 'content-type': contentType }, body: body(right) });
  expect([await answerOf(await signInResponse(request, deps)), equal.mock.calls.length]).toStrictEqual([expected, 0]);
});

it('the 101st sign-in ends the oldest session and keeps the others', async () => {
  const right = madePassword();
  const { deps } = fakeSessionDeps(settingsHolding(right));
  const cookies: string[] = [];
  for (let i = 0; i < 101; i += 1) cookies.push(cookieOf(await signInResponse(signInRequest({ password: right }), deps)));
  const state = deps.password();
  const digest = state.kind === 'ok' ? state.digest : Buffer.alloc(0);
  expect([0, 1, 100].map((i) => (deps.sessions.find(cookies[i] ?? '', digest) ? 'open' : 'ended'))).toStrictEqual(['ended', 'open', 'open']);
});

const SHORT = "netatlas's password in t-login-values is missing or shorter than 15 characters. Set one of 15 or more.";
// One character outside the Basic Multilingual Plane, which takes two UTF-16 code units.
const KEY = String.fromCodePoint(0x1f511);

// A stored password that is empty, short or missing signs nobody in, whatever is typed: an empty one would otherwise
// match an empty password. The chart counts characters, so 14 characters of which one takes two UTF-16 code units are
// 14 here too. The password is the file's text without one byte order mark at its start and one final line end, as the
// chart counts it, so the newline that kubectl create secret --from-file and helm --set-file keep is not counted, and 15
// characters with one sign in.
it.each<[string, (made: string) => string | null, (made: string) => string, Answer]>([
  ['an empty file', () => '', (made) => made, refused(503, SHORT)],
  ['a file of three spaces', () => '   ', (made) => made, refused(503, SHORT)],
  ['no file', () => null, (made) => made, refused(503, SHORT)],
  ['14 characters', (made) => made.slice(0, 14), (made) => made.slice(0, 14), refused(503, SHORT)],
  ['14 characters, one outside the Basic Multilingual Plane', (made) => `${made.slice(0, 13)}${KEY}`, (made) => `${made.slice(0, 13)}${KEY}`, refused(503, SHORT)],
  ['14 characters and a newline', (made) => `${made.slice(0, 14)}\n`, (made) => made.slice(0, 14), refused(503, SHORT)],
  ['15 characters and a newline', (made) => `${made.slice(0, 15)}\n`, (made) => made.slice(0, 15), signedIn(COOKIE)],
  ['15 characters and a Windows line end', (made) => `${made.slice(0, 15)}\r\n`, (made) => made.slice(0, 15), signedIn(COOKIE)],
])('a stored password of %s: the sign-in answers as the 15-character rule says', async (_name, stored, typed, expected) => {
  const made = madePassword();
  // A password of the person's own, from login.password, as the chart renders its settings.
  const { deps } = fakeSessionDeps(settingsHolding(stored(made), { makesPassword: false, passwordSecret: 't-login-values' }));
  expect(await answerOf(await signInResponse(signInRequest({ password: typed(made) }), deps))).toStrictEqual(expected);
});

it.each<[string, string, (right: string) => string]>([
  ['an empty password', 'admin', () => ''],
  ['an empty username', '', (right) => right],
])('%s answers 401 before anything is compared', async (_name, username, password) => {
  const right = madePassword();
  const { deps, equal } = fakeSessionDeps(settingsHolding(right));
  expect([await answerOf(await signInResponse(signInRequest({ username, password: password(right) }), deps)), equal.mock.calls.length]).toStrictEqual([
    refused(401, NO_MATCH),
    0,
  ]);
});

// Through the routes the server serves, which read the settings NETATLAS_SETTINGS_FILE names and the sessions every
// route shares.
describe('a session, as GET /api/clusters reads it', () => {
  beforeAll(() => {
    initStore({ clusters: [{ name: 'atlas-a', login: { type: 'inCluster' }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } }] });
  });

  const signIn = async (cookie?: string) => cookieOf(await POST(signInRequest({ password: server.password(), ...(cookie === undefined ? {} : { cookie }) })));
  const status = async (cookie: string) => (await clustersGET(withSession('http://netatlas.test/api/clusters', cookie))).status;
  // Each row starts on a day of its own, so its sign-in reads the password file again.
  const day = (n: number) => Date.UTC(2026, 11, n, 9);

  it('a sign-in that carries a session cookie ends that session and starts another', async () => {
    vi.setSystemTime(day(2));
    const old = await signIn();
    const next = await signIn(old);
    expect([await status(old), await status(next)]).toStrictEqual([401, 200]);
  });

  it('sign-out answers 204, clears the cookie and ends the session', async () => {
    vi.setSystemTime(day(3));
    const cookie = await signIn();
    const out = await answerOf(await DELETE(signOutRequest(cookie)));
    expect([out, await status(cookie)]).toStrictEqual([
      { status: 204, cacheControl: 'no-store', cookies: ['netatlas-session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict'], retryAfter: null, body: null },
      401,
    ]);
  });

  it('a changed password ends the session once netatlas reads the file again, 60,001 ms on', async () => {
    vi.setSystemTime(day(4));
    const cookie = await signIn();
    const before = await status(cookie);
    server.change(madePassword());
    vi.setSystemTime(day(4) + 60_001);
    expect([before, await status(cookie)]).toStrictEqual([200, 401]);
  });

  it('a session answers until 12 hours after its sign-in, and not from then on', async () => {
    vi.setSystemTime(day(5));
    const cookie = await signIn();
    vi.setSystemTime(day(5) + 43_199_999);
    const last = await status(cookie);
    vi.setSystemTime(day(5) + 43_200_000);
    expect([last, await status(cookie)]).toStrictEqual([200, 401]);
  });

  // The events route checks the session as the stream opens, and asks after it again at each of the stream's pings, 25 s
  // apart, through the request it was opened with: a page left open stops getting changes once its session ends. A ping
  // while the session holds leaves the stream open, so the end is the session's.
  it.each<[string, number, (cookie: string) => Promise<unknown>]>([
    ['a sign-out', 6, (cookie) => DELETE(signOutRequest(cookie))],
    ['the 12 hours of the session', 7, async () => vi.setSystemTime(day(7) + 43_200_000)],
  ])('the events stream, opened with a session, ends within 25 s of %s', async (_name, n, end) => {
    vi.setSystemTime(day(n));
    const cookie = await signIn();
    const leave = new AbortController();
    const answer = await eventsGET(new Request(withSession('http://netatlas.test/api/events', cookie), { signal: leave.signal }));
    let ended = false;
    const read = answer.text().then(() => {
      ended = true;
    });
    await vi.advanceTimersByTimeAsync(25_000);
    await nextTurn();
    const openWhileSignedIn = !ended;
    await end(cookie);
    await vi.advanceTimersByTimeAsync(25_000);
    await nextTurn();
    const endedThen = ended;
    // Ends a stream still open too, so no row waits on it.
    leave.abort();
    await read;
    expect([answer.status, openWhileSignedIn, endedThen]).toStrictEqual([200, true, true]);
  });

  // The password is the file's text without one byte order mark at its start and one final line end, and nothing else
  // taken off, so a space the person gave at either end is part of it: typed with both spaces it signs in, typed without
  // them it does not. Through the server's own reading of the file, which session-deps.ts builds.
  it('a stored password with a space at each end signs in typed with the spaces, and answers 401 typed without them', async () => {
    vi.setSystemTime(day(8));
    const made = madePassword();
    server.change(` ${made} `);
    // A wrong check holds the next one for 1,000 ms on the faked clock, so each sign-in here lets that pass, and no
    // check waits on the one before it, whichever of them is wrong.
    const withSpaces = await answerOf(await POST(signInRequest({ password: ` ${made} ` })));
    await vi.advanceTimersByTimeAsync(1_000);
    const without = await answerOf(await POST(signInRequest({ password: made })));
    await vi.advanceTimersByTimeAsync(1_000);
    // A password with no space at either end again, for any row that signs in after this one.
    server.change(madePassword());
    expect([withSpaces, without]).toStrictEqual([signedIn(COOKIE), refused(401, NO_MATCH)]);
  });

  // A file saved as "UTF-8 with BOM" (Windows PowerShell 5.1's -Encoding UTF8, Notepad) starts with a byte order mark,
  // U+FEFF, which nobody types: the server takes one off, once, before it counts and compares. A second mark is part of
  // the password, as a space after the mark is. Through the server's own reading of the file, each row on a day of its
  // own so the file is read again.
  it.each<[string, number, (made: string) => string, (made: string) => string, Answer]>([
    ['a byte order mark at its start, typed without it', 9, (made) => `\uFEFF${made}`, (made) => made, signedIn(COOKIE)],
    ['two byte order marks at its start, typed with one', 10, (made) => `\uFEFF\uFEFF${made}`, (made) => `\uFEFF${made}`, signedIn(COOKIE)],
    ['a byte order mark and a space at its start, typed with the space', 11, (made) => `\uFEFF ${made}`, (made) => ` ${made}`, signedIn(COOKIE)],
    ['a byte order mark, 14 characters and a newline', 12, (made) => `\uFEFF${made.slice(0, 14)}\n`, (made) => made.slice(0, 14), refused(503, SHORT)],
  ])('a stored password with %s: the sign-in answers as the rule says', async (_name, n, stored, typed, expected) => {
    vi.setSystemTime(day(n));
    const made = madePassword();
    server.change(stored(made));
    const answer = await answerOf(await POST(signInRequest({ password: typed(made) })));
    // A wrong check holds the next one for 1,000 ms on the faked clock; let it pass, and put a password with no mark
    // back, for any row that signs in after this one.
    await vi.advanceTimersByTimeAsync(1_000);
    server.change(madePassword());
    expect(answer).toStrictEqual(expected);
  });
});

describe('the log', () => {
  // Wherever the sign-in keeps its counts, a fresh load of its modules starts them from none, so no other row's
  // sign-ins are in them.
  async function freshModules() {
    vi.resetModules();
    return { ...(await import('./sign-in.fixture')), ...(await import('./sign-in')) };
  }

  /** What anything prints to the console from here on, beside what the sign-in logs. */
  function printed(): string[] {
    const lines: string[] = [];
    for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, name).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      });
    }
    return lines;
  }

  it('a wrong sign-in is counted in the line written once the minute has passed, and no line holds a password typed', async () => {
    const m = await freshModules();
    const right = madePassword();
    const { deps, lines } = m.fakeSessionDeps(settingsHolding(right));
    const consoleLines = printed();
    const answer = await m.signInResponse(signInRequest({ password: 'wrong-under-test' }), deps);
    await vi.advanceTimersByTimeAsync(60_001);
    expect([
      answer.status,
      lines.filter((line) => line.startsWith('sign-in ')),
      [...lines, ...consoleLines].filter((line) => line.includes('wrong-under-test') || line.includes(right)),
    ]).toStrictEqual([401, ['sign-in {"wrong":1,"refused":0}'], []]);
  });

  it('a 429 answer is counted as refused', async () => {
    const m = await freshModules();
    const flood = await floodBehindAHold(m, madePassword());
    await vi.advanceTimersByTimeAsync(60_001);
    expect([flood.tooMany.status, flood.lines.filter((line) => line.startsWith('sign-in '))]).toStrictEqual([429, ['sign-in {"wrong":1,"refused":1}']]);
  });

  it('signing in and signing out each write a session line that names the session by its tag', async () => {
    const m = await freshModules();
    const right = madePassword();
    const { deps, lines } = m.fakeSessionDeps(settingsHolding(right));
    const cookie = cookieOf(await m.signInResponse(signInRequest({ password: right }), deps));
    await m.signOutResponse(signOutRequest(cookie), deps);
    expect(lines.filter((line) => line.startsWith('session '))).toStrictEqual([
      `session {"event":"signed-in","session":"${tagOf(cookie)}"}`,
      `session {"event":"signed-out","session":"${tagOf(cookie)}"}`,
    ]);
  });
});
