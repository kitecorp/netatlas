import { createHash, randomBytes } from 'node:crypto';

/** The session cookie's name. */
export const SESSION_COOKIE = 'netatlas-session';
/** A session lasts 12 hours from its sign-in, with no idle end: the cookie's Max-Age and the server's own end. */
export const SESSION_SECONDS = 43_200;
const MOST_SESSIONS = 100;
/** 32 random bytes: the cookie carries nothing but this number, which only the server's memory maps to a session. */
const COOKIE_BYTES = 32;

export interface Sessions {
  /** A new session, kept with the digest of the password it signed in with; `tag` names it in the log. */
  open(passwordDigest: Buffer): { cookie: string; tag: string };
  /** The live session of `cookie`, signed in with the password whose digest is `passwordDigest`; a session ended for either reason is forgotten. */
  find(cookie: string, passwordDigest: Buffer): { tag: string } | undefined;
  /** Ends the session of `cookie`, and gives its tag when there was one. */
  close(cookie: string): string | undefined;
}

interface Session {
  readonly passwordDigest: Buffer;
  readonly openedAt: number;
  readonly tag: string;
}

/** The SHA-256 of the cookie, in hex: the key a session is kept under, so the memory holds no cookie a browser sends. */
const keyOf = (cookie: string): string => createHash('sha256').update(cookie).digest('hex');

/**
 * Sessions in memory, at most `max` (100), the oldest dropped first, each for `ttlMs` (12 hours) from its sign-in. A
 * session also ends when the password changes, since each request compares the digest it signed in with to the current
 * one. A restart signs everyone out.
 */
export function createSessions(opts: { now: () => number; random: (n: number) => Buffer; max?: number; ttlMs?: number }): Sessions {
  const max = opts.max ?? MOST_SESSIONS;
  const ttlMs = opts.ttlMs ?? SESSION_SECONDS * 1000;
  // A Map keeps the order sessions were opened in, so its first key is the oldest.
  const open = new Map<string, Session>();
  return {
    open(passwordDigest) {
      const cookie = opts.random(COOKIE_BYTES).toString('base64url');
      const key = keyOf(cookie);
      const tag = key.slice(0, 8);
      open.set(key, { passwordDigest, openedAt: opts.now(), tag });
      for (const oldest of open.keys()) {
        if (open.size <= max) break;
        open.delete(oldest);
      }
      return { cookie, tag };
    },
    find(cookie, passwordDigest) {
      const key = keyOf(cookie);
      const session = open.get(key);
      if (!session) return undefined;
      if (opts.now() - session.openedAt >= ttlMs || !session.passwordDigest.equals(passwordDigest)) {
        open.delete(key);
        return undefined;
      }
      return { tag: session.tag };
    },
    close(cookie) {
      const key = keyOf(cookie);
      const tag = open.get(key)?.tag;
      open.delete(key);
      return tag;
    },
  };
}

// On globalThis for the reason store.ts gives: Next.js loads a server module more than once, and the session the
// sign-in's route opens is the one every page and route must find, whichever copy of this module it loaded.
const KEY = Symbol.for('netatlas.sessions');
const holder = globalThis as typeof globalThis & { [KEY]?: Sessions };

/** The server's sessions. */
export function sessions(): Sessions {
  return (holder[KEY] ??= createSessions({ now: () => Date.now(), random: randomBytes }));
}

/** The session cookie's value in a Cookie header, or undefined when the header carries none. */
export function sessionCookieIn(header: string | null): string | undefined {
  for (const pair of (header ?? '').split(';')) {
    const [name, ...value] = pair.trim().split('=');
    if (name === SESSION_COOKIE) return value.join('=');
  }
  return undefined;
}
