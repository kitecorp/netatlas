import { createHash, randomBytes } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { KubeRequester } from './kube-request';
import { passwordOf } from './password';
import { secretFileReader } from './secret-file';
import { serverPassword } from './session-deps';
import { answerOf, madePassword, serverSettingsFile, settingsHolding, signInRequest } from './session.fixture';
import { signInResponse } from './sign-in';
import { fakeSessionDeps } from './sign-in.fixture';
import { unmountedFile } from './sources/fake-prometheus.fixture';
import type { KubeAnswer } from './sources/kube-get';

/** What the server's own requester was asked, in place of an API server: each request's arguments. */
const requested = vi.hoisted((): unknown[][] => []);
vi.mock('./kube-request', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./kube-request')>()),
  kubeRequester: (): KubeRequester => ({
    request: (...args) => {
      requested.push(args);
      return Promise.resolve({ type: 'ok', status: 200, body: { kind: 'Secret' } });
    },
  }),
}));

const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();

/** A fake API server's PATCH, which records each one and answers the next of `answers`, the last one from then on. */
function fakePatch(first: KubeAnswer, ...later: KubeAnswer[]) {
  const answers = [first, ...later];
  const calls: [path: string, body: unknown][] = [];
  return {
    calls,
    patch: (path: string, body: unknown) => {
      calls.push([path, body]);
      return Promise.resolve(answers[Math.min(calls.length, answers.length) - 1] ?? first);
    },
  };
}

/** The password a merge patch of the Secret writes, decoded from its base64 `data`; null when the body holds none. */
function passwordIn(body: unknown): string | null {
  const data = typeof body === 'object' && body !== null ? (body as { data?: { password?: unknown } }).data : undefined;
  return typeof data?.password === 'string' ? Buffer.from(data.password, 'base64').toString('utf8') : null;
}

// With neither login.password nor login.existingSecret the chart mounts <release>-login with no password in it, and
// netatlas makes one on its first start: 18 random bytes as base64url. Until the kubelet shows it in the mount, netatlas
// signs in with the one it keeps in memory, so a mount not updated yet never reads as no password.
it('with no password file, ensure() patches a made password into t-login once, and current() holds it before the mount shows it', async () => {
  const api = fakePatch({ type: 'ok', status: 200, body: { kind: 'Secret' } });
  const random = vi.fn((n: number) => randomBytes(n));
  const password = passwordOf(settingsHolding(null), { read: secretFileReader(() => new Date()), patch: api.patch, random, now: () => new Date() });
  await password.ensure();
  const made = passwordIn(api.calls[0]?.[1]) ?? '';
  expect([api.calls, random.mock.calls, made, password.current()]).toStrictEqual([
    [['/api/v1/namespaces/default/secrets/t-login', { data: { password: expect.stringMatching(/^[A-Za-z0-9+/]{32}$/) } }]],
    [[18]],
    expect.stringMatching(/^[A-Za-z0-9_-]{24}$/),
    { kind: 'ok', digest: sha256(made) },
  ]);
});

it('with a password file, ensure() patches nothing and current() holds the file', async () => {
  const right = madePassword();
  const api = fakePatch({ type: 'ok', status: 200, body: { kind: 'Secret' } });
  const password = passwordOf(settingsHolding(right), { read: secretFileReader(() => new Date()), patch: api.patch, random: randomBytes, now: () => new Date() });
  await password.ensure();
  expect([api.calls, password.current()]).toStrictEqual([[], { kind: 'ok', digest: sha256(right) }]);
});

// The server's own patch, through the requester it builds over the pod's account (session-deps.ts): a JSON merge patch
// writes the one key and leaves the rest of the Secret as Helm made it.
it('the server sends the password it made to the API server as a JSON merge patch of t-login', async () => {
  serverSettingsFile({ login: { type: 'password', username: 'admin', makesPassword: true, passwordSecret: 't-login', passwordFile: unmountedFile('password') } });
  await serverPassword().ensure();
  expect(requested).toStrictEqual([
    [
      'PATCH',
      '/api/v1/namespaces/default/secrets/t-login',
      { body: { data: { password: expect.stringMatching(/^[A-Za-z0-9+/]{32}$/) } }, contentType: 'application/merge-patch+json' },
    ],
  ]);
});

it.each<[string, KubeAnswer, string]>([
  ['answered 403', { type: 'status', status: 403 }, 'netatlas has no password yet: the API server answered 403. Set login.password or login.existingSecret.'],
  [
    'not reached',
    { type: 'failed', reason: 'the API server refused the connection' },
    'netatlas has no password yet: the API server refused the connection. Set login.password or login.existingSecret.',
  ],
])('a patch the API server %s leaves netatlas with no password, and the sign-in answers 503 with why', async (_name, answer, message) => {
  const settings = settingsHolding(null);
  const password = passwordOf(settings, { read: secretFileReader(() => new Date()), patch: fakePatch(answer).patch, random: randomBytes, now: () => new Date() });
  await password.ensure();
  const { deps } = fakeSessionDeps(settings, { password: () => password.current() });
  expect(await answerOf(await signInResponse(signInRequest({ password: madePassword() }), deps))).toStrictEqual({
    status: 503,
    cacheControl: 'no-store',
    cookies: [],
    retryAfter: null,
    body: { message },
  });
});

const NOT_KEPT = 'netatlas has no password yet: the API server answered 403. Set login.password or login.existingSecret.';
/** The path of the made password's Secret, t-login in the namespace default, which each patch goes to. */
const LOGIN_SECRET = '/api/v1/namespaces/default/secrets/t-login';

/**
 * A made password the API server refused to keep at start, on a clock the row moves: by default its first patch answers
 * 403 and any later one 200. The sign-in finds no password and tries to keep one again, at most once every 60 s.
 */
async function notKeptAtStart(api = fakePatch({ type: 'status', status: 403 }, { type: 'ok', status: 200, body: { kind: 'Secret' } })) {
  let at = Date.UTC(2026, 11, 1, 9);
  const settings = settingsHolding(null);
  const password = passwordOf(settings, { read: secretFileReader(() => new Date()), patch: api.patch, random: randomBytes, now: () => new Date(at) });
  await password.ensure();
  const { deps } = fakeSessionDeps(settings, { password: () => password.current() });
  return {
    api,
    password,
    later: (ms: number) => {
      at += ms;
    },
    /** A sign-in with a password nobody made, read once every patch it started has been answered. */
    signIn: async () => {
      const answer = await answerOf(await signInResponse(signInRequest({ password: madePassword() }), deps));
      await new Promise<void>((resolve) => setImmediate(resolve));
      return answer;
    },
  };
}

// The failed patch's sentence stays the sign-in's answer until a password is kept, and a sign-in 61 s after the failed
// patch sends the made password again, which the API server now keeps: netatlas then has a password.
it('a sign-in 61 s after a patch that failed sends the made password again, and once it is kept netatlas has a password', async () => {
  const start = await notKeptAtStart();
  start.later(61_000);

  const answer = await start.signIn();

  const again = passwordIn(start.api.calls[1]?.[1]) ?? '';
  expect([answer.body, start.api.calls.map(([path]) => path), start.password.current()]).toStrictEqual([
    { message: NOT_KEPT },
    [LOGIN_SECRET, LOGIN_SECRET],
    { kind: 'ok', digest: sha256(again) },
  ]);
});

// At most once every 60 s by the password's clock: a sign-in 59 s after the failed patch sends none.
it("a sign-in 59 s after a patch that failed sends no patch, and answers with the failed patch's sentence", async () => {
  const start = await notKeptAtStart();
  start.later(59_000);

  const answer = await start.signIn();

  expect([answer.body, start.api.calls.map(([path]) => path), start.password.current()]).toStrictEqual([
    { message: NOT_KEPT },
    [LOGIN_SECRET],
    { kind: 'refused', message: NOT_KEPT },
  ]);
});

/**
 * A fake API server whose first patch answers 403 and whose later ones wait until the row answers them, so a patch can
 * still be out while the row signs in again.
 */
function heldPatch() {
  const calls: [path: string, body: unknown][] = [];
  const held = Promise.withResolvers<KubeAnswer>();
  return {
    calls,
    answer: (answer: KubeAnswer) => held.resolve(answer),
    patch: (path: string, body: unknown) => {
      calls.push([path, body]);
      return calls.length === 1 ? Promise.resolve<KubeAnswer>({ type: 'status', status: 403 }) : held.promise;
    },
  };
}

// The 60 s are counted from when a patch is sent, not from its answer: a second sign-in while the retry's patch is still
// out sends none, so a slow API server never gets two at once. Once that one patch is kept, netatlas has a password.
it("two sign-ins 61 s after a patch that failed, while the retry's patch is still out, send one patch", async () => {
  const api = heldPatch();
  const start = await notKeptAtStart(api);
  start.later(61_000);

  const first = await start.signIn();
  const second = await start.signIn();
  const sent = api.calls.map(([path]) => path);
  api.answer({ type: 'ok', status: 200, body: { kind: 'Secret' } });
  await new Promise<void>((resolve) => setImmediate(resolve));

  const again = passwordIn(api.calls[1]?.[1]) ?? '';
  expect([first.body, second.body, sent, start.password.current()]).toStrictEqual([
    { message: NOT_KEPT },
    { message: NOT_KEPT },
    [LOGIN_SECRET, LOGIN_SECRET],
    { kind: 'ok', digest: sha256(again) },
  ]);
});
