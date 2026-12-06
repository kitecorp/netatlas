import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { carriesForwardedUser, forwardedUser } from './forwarded-user';
import { countsEachMinute } from './log-line';
import { sessionDeps } from './session-deps';
import { sessionCookieIn } from './sessions';
import type { Settings } from './settings';

/** Who was let in: the session's tag with the password login, or the name the proxy gave with login.type proxy. */
export type SignedInBy = { session: string } | { user: string };

/**
 * A request requireSession let in. The two ways to cluster data, getStore and detailsOf, take one and check at run
 * time that requireSession made it: a cast compiles, so only that check keeps a caller without a session out. It holds
 * who was let in, which every log line spreads (`...signedIn.by`), never the password's digest or a cookie, and whether
 * that person may change things with netatlas's own account, which requireSession alone works out.
 */
export class SignedIn {
  // oxlint-disable-next-line no-unused-private-class-members -- read by no code: a private field makes TypeScript refuse an object literal for a SignedIn.
  readonly #brand = true;
  readonly by: SignedInBy;
  readonly writes: boolean;

  constructor(by: SignedInBy, writes: boolean) {
    this.by = by;
    this.writes = writes;
  }
}

// On globalThis for the reason store.ts gives: store.ts and findings-details.ts check the objects requireSession made,
// whichever copy of this module made them.
const KEY = Symbol.for('netatlas.signed-in');
const holder = globalThis as typeof globalThis & { [KEY]?: WeakSet<object> };
const made = (): WeakSet<object> => (holder[KEY] ??= new WeakSet());

const NOT_SIGNED_IN = 'netatlas: cluster data read without a session';

/** Throws unless requireSession made `x`. */
export function assertSignedIn(x: unknown): asserts x is SignedIn {
  if (typeof x !== 'object' || x === null || !made().has(x)) throw new Error(NOT_SIGNED_IN);
}

/**
 * Whether `user`, as the proxy named them, may change things with netatlas's own account: everyone when
 * login.proxy.writers is empty, else only a name the list holds exactly, letter case included. The password login has
 * no list, so everyone signed in may.
 */
export function writesFor(login: Settings['login'], user: string): boolean {
  return login.type === 'password' || login.writers.length === 0 || login.writers.includes(user);
}

/** What each changing route answers a person not in login.proxy.writers: Apply and the create share one text. */
const NOT_A_WRITER = {
  apply: 'netatlas applies with its own account only for the people in login.proxy.writers. Apply with your own token.',
  add: 'netatlas adds a cluster, or sets one up again, only for the people in login.proxy.writers.',
  remove: 'netatlas removes a cluster only for the people in login.proxy.writers.',
} as const;

/**
 * The one check every route that changes things with netatlas's own account makes, right after the Host's and before
 * it reads the body: undefined for a person who may, else the 403 and the action's words, which name nobody and hold
 * nothing the request sent. Only an object requireSession made passes, as for getStore and detailsOf.
 */
export function refusedToWrite(signedIn: SignedIn, action: 'apply' | 'add' | 'remove'): { status: 403; message: string } | undefined {
  assertSignedIn(signedIn);
  return signedIn.writes ? undefined : { status: 403, message: NOT_A_WRITER[action] };
}

/** The tag of the live session `cookie` names, signed in with the current password; undefined for none. */
function liveSession(cookie: string | undefined): string | undefined {
  if (cookie === undefined) return undefined;
  const state = sessionDeps.password();
  return state.kind === 'ok' ? sessionDeps.sessions.find(cookie, state.digest)?.tag : undefined;
}

// In this module, as sign-in.ts keeps its counts: each copy of the module counts its own refusals and logs its line.
const countRefusedName = countsEachMinute('forwarded-user', ['refused'], (line) => sessionDeps.log(line));

// A page asks who sent its request twice, for its title and for the page, and Next's headers() gives both the request's
// one headers object, as a route's Request gives its own. The line counts requests, so a request is counted once, by
// that object. Kept beside the count it guards: the title and the page of one route run in one copy of this module.
const counted = new WeakSet<object>();

/**
 * Who a request comes from, the one decision pages and routes share; undefined for nobody. With the password login, the
 * live session of the Cookie header, read with the routes' parser, and the headers the proxy sets are what any client
 * chose to send, so they are not read. With login.type proxy, the name the proxy gave and nothing else: netatlas's
 * session cookie is not read, so one left from the password login signs nobody in. A name the proxy's header gives that
 * netatlas does not read is counted, never logged.
 */
function whoIs(sent: { get(name: string): string | null }): { by: SignedInBy; writes: boolean } | undefined {
  const { login } = sessionDeps.settings;
  if (login.type === 'proxy') {
    const user = forwardedUser(sent);
    if (user !== undefined) return { by: { user }, writes: writesFor(login, user) };
    if (carriesForwardedUser(sent) && !counted.has(sent)) {
      counted.add(sent);
      countRefusedName('refused');
    }
    return undefined;
  }
  const tag = liveSession(sessionCookieIn(sent.get('cookie')));
  return tag === undefined ? undefined : { by: { session: tag }, writes: true };
}

/**
 * The proxy checks its own cookie on every request but not during a stream it let through, so a stream is cut once it
 * is 30 s old: it ends at its second ping, 50 s on, and the browser opens it again through the proxy 3 s later.
 */
const PROXY_STREAM_MS = 30_000;

/**
 * Whether a stream the route let in at `openedAt` (Date.now()) may go on. With the password login, whether the
 * request's session is still live: signed out, a changed password and 12 hours each end it. With login.type proxy,
 * whether the stream is younger than 30 s, so that a person the proxy signed out leaves within a minute.
 */
export function stillSignedIn(request: Request, openedAt: number): boolean {
  if (sessionDeps.settings.login.type === 'proxy') return Date.now() - openedAt < PROXY_STREAM_MS;
  return liveSession(sessionCookieIn(request.headers.get('cookie'))) !== undefined;
}

/**
 * The session of the request, checked before anything else is read. A page calls it first and is sent to /sign-in
 * without one; a route passes its request and answers the 401 it gets. Either way an unknown cluster name gets the same
 * answer as a known one.
 */
export function requireSession(): Promise<SignedIn>;
export function requireSession(request: Request): Promise<SignedIn | Response>;
export async function requireSession(request?: Request): Promise<SignedIn | Response> {
  const who = whoIs(request ? request.headers : await headers());
  if (who === undefined) {
    if (request) return Response.json({ message: 'Sign in first.' }, { status: 401 });
    redirect('/sign-in');
  }
  const signedIn = new SignedIn(who.by, who.writes);
  made().add(signedIn);
  return signedIn;
}
