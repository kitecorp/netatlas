import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { sessionDeps } from './session-deps';
import { sessionCookieIn } from './sessions';

/**
 * A request requireSession let in. The two ways to cluster data, getStore and detailsOf, take one and check at run
 * time that requireSession made it: a cast compiles, so only that check keeps a caller without a session out. It holds
 * only the session's tag; the password's digest stays in the server's sessions.
 */
export class SignedIn {
  // oxlint-disable-next-line no-unused-private-class-members -- read by no code: a private field makes TypeScript refuse an object literal for a SignedIn.
  readonly #brand = true;
  readonly tag: string;

  constructor(tag: string) {
    this.tag = tag;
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

/** The tag of the live session `cookie` names, signed in with the current password; undefined for none. */
function liveSession(cookie: string | undefined): string | undefined {
  if (cookie === undefined) return undefined;
  const state = sessionDeps.password();
  return state.kind === 'ok' ? sessionDeps.sessions.find(cookie, state.digest)?.tag : undefined;
}

/** Whether the request's session is still live: signed out, a changed password and 12 hours each end it. */
export function stillSignedIn(request: Request): boolean {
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
  // Pages read the Cookie header with the routes' parser, so one rule decides a session wherever it is read.
  const cookie = sessionCookieIn(request ? request.headers.get('cookie') : (await headers()).get('cookie'));
  const tag = liveSession(cookie);
  if (tag === undefined) {
    if (request) return Response.json({ message: 'Sign in first.' }, { status: 401 });
    redirect('/sign-in');
  }
  const signedIn = new SignedIn(tag);
  made().add(signedIn);
  return signedIn;
}
