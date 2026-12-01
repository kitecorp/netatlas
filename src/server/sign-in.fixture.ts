import { randomBytes, timingSafeEqual } from 'node:crypto';
import { vi } from 'vitest';
import { passwordOf, type PasswordDeps } from './password';
import { passwordText, secretFileReader } from './secret-file';
import { createSessions } from './sessions';
import type { Settings } from './settings';
import { createSignInLimiter, type SessionDeps, type SignInLimiter } from './sign-in';

/**
 * PasswordDeps as the server builds them (session-deps.ts): the password file's text as passwordText takes it, the
 * file's clock and the password's Date's, with `patch` the row's fake API server.
 */
export function passwordDeps(patch: PasswordDeps['patch'] = () => Promise.resolve({ type: 'failed', reason: 'this row has no API server' })): PasswordDeps {
  return { read: secretFileReader(() => new Date(), passwordText), patch, random: randomBytes, now: () => new Date() };
}

/**
 * The session routes' deps for one row: its own sessions, a limiter whose hold after a wrong check passes at once, the
 * real compare, counted, and the lines it logs. The sessions' clock is Date's, which a row moves with the fake timers.
 */
export function fakeSessionDeps(settings: Settings, changes: Partial<SessionDeps> = {}) {
  const lines: string[] = [];
  const equal = vi.fn((a: Buffer, b: Buffer) => timingSafeEqual(a, b));
  const password = passwordOf(settings, passwordDeps());
  const deps: SessionDeps = {
    settings,
    password: () => password.current(),
    sessions: createSessions({ now: () => Date.now(), random: randomBytes }),
    limiter: createSignInLimiter({ sleep: () => Promise.resolve() }),
    equal,
    log: (line) => {
      lines.push(line);
    },
    ...changes,
  };
  return { deps, lines, equal };
}

/** The limiter's sleep, held until the row releases it; `called` settles at its first call. */
export function heldSleep(): { sleep(ms: number): Promise<void>; calls: number[]; called: Promise<void>; release(): void } {
  const calls: number[] = [];
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let markCalled = () => {};
  const called = new Promise<void>((resolve) => {
    markCalled = resolve;
  });
  return {
    calls,
    called,
    release: () => release(),
    sleep(ms) {
      calls.push(ms);
      markCalled();
      return released;
    },
  };
}

/** `limiter`, counting the checks handed to it: `entered(n)` settles once n were, which is when they wait. */
export function countedLimiter(limiter: SignInLimiter): { limiter: SignInLimiter; entered(n: number): Promise<void> } {
  let count = 0;
  const waiting: { n: number; resolve(): void }[] = [];
  return {
    limiter: {
      run(check) {
        count += 1;
        for (const w of waiting) if (count >= w.n) w.resolve();
        return limiter.run(check);
      },
    },
    entered: (n) =>
      new Promise<void>((resolve) => {
        if (count >= n) resolve();
        else waiting.push({ n, resolve });
      }),
  };
}
