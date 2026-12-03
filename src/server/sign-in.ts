import { createHash } from 'node:crypto';
import { isRecord } from '@/model/is-record';
// The sign-in page reads the same names, to send a password over http only where this cookie leaves out Secure.
import { isLoopbackName } from '@/model/sign-in';
import { hostName, misdirectedRequest } from './hosts';
import { countsEachMinute, logLine } from './log-line';
import type { PasswordState } from './password';
import { readJson } from './read-json';
import { SESSION_COOKIE, SESSION_SECONDS, sessionCookieIn, type Sessions } from './sessions';
import { passwordLoginOf, type Settings } from './settings';

export interface SessionDeps {
  settings: Settings;
  password(): PasswordState;
  sessions: Sessions;
  limiter: SignInLimiter;
  /** Compares two SHA-256 digests in a time that does not depend on where they differ (crypto.timingSafeEqual). */
  equal(a: Buffer, b: Buffer): boolean;
  log(line: string): void;
}

export interface SignInLimiter {
  /** Runs `check` when no other check runs and no hold is on, or answers 'busy' when too many already wait. */
  run<T>(check: () => { value: T; wrong: boolean }): Promise<T | 'busy'>;
}

/** The most of a sign-in's body netatlas reads: a username and a password never come near it. */
const SIGN_IN_MAX_BYTES = 4096;
/** How long a wrong check holds the next one, so that at most one guess a second is checked. */
const HOLD_MS = 1000;
/** More checks waiting than this are answered 429. */
const MOST_WAITING = 20;

const NO_MATCH = 'That username and password do not match.';
const NOT_JSON = 'netatlas takes the sign-in as application/json.';
const MALFORMED = 'The request needs a username and a password.';
const TOO_MANY = 'Too many sign-in attempts. Try again in a minute.';
const RETRY_AFTER_SECONDS = '60';
const SIGNS_IN_THROUGH_PROXY = 'This netatlas signs in through the identity proxy in front of it.';

/**
 * One check at a time for the whole install, and after a wrong one the next waits `holdMs`, so guesses are checked at
 * most one a second. A wrong check's own answer is not held. More than `maxWaiting` waiting are refused at once: a
 * flood then keeps others from signing in while it lasts, but never locks anyone out after it.
 */
export function createSignInLimiter(opts: { holdMs?: number; maxWaiting?: number; sleep: (ms: number) => Promise<void> }): SignInLimiter {
  const holdMs = opts.holdMs ?? HOLD_MS;
  const maxWaiting = opts.maxWaiting ?? MOST_WAITING;
  let waiting = 0;
  // Settles when the next check may start: when the last one ended, or its hold passed.
  let ready: Promise<void> = Promise.resolve();
  return {
    async run(check) {
      if (waiting >= maxWaiting) return 'busy';
      waiting += 1;
      const before = ready;
      let release = () => {};
      ready = new Promise<void>((resolve) => {
        release = resolve;
      });
      await before;
      waiting -= 1;
      try {
        const { value, wrong } = check();
        if (wrong) void opts.sleep(holdMs).then(release, release);
        else release();
        return value;
      } catch (err) {
        release();
        throw err;
      }
    },
  };
}

type Failure = 'wrong' | 'refused';

// By deps, so each server, and each test, counts its own.
const failures = new WeakMap<SessionDeps, (kind: Failure) => void>();

/** Counts a 401 or a 429, and writes the counts once a minute while any sign-in fails; nothing typed is in the line. */
function countFailure(deps: SessionDeps, kind: Failure): void {
  let count = failures.get(deps);
  if (!count) {
    count = countsEachMinute<Failure>('sign-in', ['wrong', 'refused'], (line) => deps.log(line));
    failures.set(deps, count);
  }
  count(kind);
}

const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();

/** Every answer of the session routes: none may be kept by a cache, the browser's or a proxy's. */
const NO_STORE = { 'Cache-Control': 'no-store' };

const refusal = (status: number, message: string, headers: Record<string, string> = {}) => Response.json({ message }, { status, headers: { ...NO_STORE, ...headers } });

/**
 * The 404 of both session routes with login.type proxy, where the proxy in netatlas's pod signs people in and out: no
 * body is read and no password asked for (passwordLoginOf stops a path that would). Null with the password login.
 */
const proxySignsIn = (deps: SessionDeps): Response | null => (deps.settings.login.type === 'proxy' ? refusal(404, SIGNS_IN_THROUGH_PROXY) : null);

/**
 * The session cookie with `value`. Secure, but on the three names a port-forward is opened on: Safari before 27 drops a
 * Secure cookie on http://localhost, and Chrome and Firefox take one there anyway. Every other name keeps Secure, so a
 * page that gives itself another name over http never holds a session.
 */
function sessionCookie(request: Request, value: string, maxAge: number): string {
  // Only a request with a Host header gets here: misdirectedRequest answers 421 to any other.
  const secure = isLoopbackName(hostName(request.headers.get('host'))) ? '' : '; Secure';
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`;
}

/** The username and password typed, or null when the body does not hold both as text. */
function typedIn(body: unknown): { username: string; password: string } | null {
  if (!isRecord(body)) return null;
  const { username, password } = body;
  return typeof username === 'string' && typeof password === 'string' ? { username, password } : null;
}

/**
 * POST /api/session: signs in with the one username and password, answering 204 with a new session's cookie, 401 with
 * the same words for a wrong username and a wrong password, 503 when netatlas has no password it may sign in with, and
 * 429 while too many wait. The body is refused before anything is compared when it is larger than 4 KiB, not
 * application/json, or lacks either field. Both digests are always compared, so a wrong username takes as long as a
 * wrong password. A cookie the request carries ends its session: each sign-in makes a new number.
 *
 * Both session routes answer only to the host names the chart knows, with the 421 of misdirectedRequest before
 * anything else is read. src/proxy.ts makes the same check on every request, and the routes make it again because
 * Next.js documents its proxy for optimistic checks, not as a full session management or authorization solution
 * (node_modules/next/dist/docs/01-app/01-getting-started/16-proxy.md, "Limitations"). With login.type proxy both
 * answer 404 right after that check.
 */
export async function signInResponse(request: Request, deps: SessionDeps): Promise<Response> {
  const wrongHost = misdirectedRequest(request, deps.settings.hosts);
  if (wrongHost) return wrongHost;
  const proxy = proxySignsIn(deps);
  if (proxy) return proxy;
  const read = await readJson(request, { maxBytes: SIGN_IN_MAX_BYTES, notJson: NOT_JSON, malformed: MALFORMED });
  if ('status' in read) return refusal(read.status, read.message);
  const typed = typedIn(read.body);
  if (!typed) return refusal(400, MALFORMED);
  const state = deps.password();
  if (state.kind === 'refused') return refusal(503, state.message);
  // An empty field is wrong whatever is stored, so it is answered with nothing compared.
  if (typed.username === '' || typed.password === '') {
    countFailure(deps, 'wrong');
    return refusal(401, NO_MATCH);
  }
  const matched = await deps.limiter.run(() => {
    const username = deps.equal(sha256(typed.username), sha256(passwordLoginOf(deps.settings).username));
    const password = deps.equal(sha256(typed.password), state.digest);
    return { value: username && password, wrong: !(username && password) };
  });
  if (matched === 'busy') {
    countFailure(deps, 'refused');
    return refusal(429, TOO_MANY, { 'Retry-After': RETRY_AFTER_SECONDS });
  }
  if (!matched) {
    countFailure(deps, 'wrong');
    return refusal(401, NO_MATCH);
  }
  const old = sessionCookieIn(request.headers.get('cookie'));
  if (old !== undefined) deps.sessions.close(old);
  const { cookie, tag } = deps.sessions.open(state.digest);
  deps.log(logLine('session', { event: 'signed-in', session: tag }));
  return new Response(null, { status: 204, headers: { ...NO_STORE, 'Set-Cookie': sessionCookie(request, cookie, SESSION_SECONDS) } });
}

/** DELETE /api/session: ends the session of the cookie the request carries, if any, and clears the cookie. */
export async function signOutResponse(request: Request, deps: SessionDeps): Promise<Response> {
  const wrongHost = misdirectedRequest(request, deps.settings.hosts);
  if (wrongHost) return wrongHost;
  const proxy = proxySignsIn(deps);
  if (proxy) return proxy;
  const cookie = sessionCookieIn(request.headers.get('cookie'));
  const tag = cookie === undefined ? undefined : deps.sessions.close(cookie);
  if (tag !== undefined) deps.log(logLine('session', { event: 'signed-out', session: tag }));
  return new Response(null, { status: 204, headers: { ...NO_STORE, 'Set-Cookie': sessionCookie(request, '', 0) } });
}
