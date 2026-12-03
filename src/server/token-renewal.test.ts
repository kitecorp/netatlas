import { expect, it } from 'vitest';
import type { KubeAnswer } from './kube-request';
import { createRenewer, issuedToken, renewalPatch, renewalTime, retryDelay, tokenRequest } from './token-renewal';

// No audiences, so the token is good for the API server's own, and no bound object: the token is bound in time and to the
// ServiceAccount's UID, so deleting the ServiceAccount is what ends it.
it('asks a TokenRequest for the lifetime in seconds, with no audiences and no bound object', () => {
  expect(tokenRequest(1440)).toStrictEqual({ apiVersion: 'authentication.k8s.io/v1', kind: 'TokenRequest', spec: { expirationSeconds: 86400 } });
});

// Half the granted lifetime, at most an hour: a day's token is renewed every hour, so it always has about 23 hours left.
it.each<[string, string, string, string]>([
  ["an hour after a day's token was issued", '2026-12-02T00:00:00Z', '2026-12-03T00:00:00Z', '2026-12-02T01:00:00.000Z'],
  ['half way through a token of 40 minutes', '2026-12-02T00:00:00Z', '2026-12-02T00:40:00Z', '2026-12-02T00:20:00.000Z'],
])('renews %s', (_name, issued, expires, expected) => {
  expect(renewalTime(new Date(issued), new Date(expires)).toISOString()).toBe(expected);
});

const NOW = new Date('2026-12-02T00:00:00Z');

// The token is checked as a pasted one is, since the API server that answers chooses it; a refusal names no token.
it.each<[string, unknown, unknown]>([
  ['its token and expiry', { status: { token: 'eyJ.a.b', expirationTimestamp: '2026-12-03T00:00:00Z' } }, { token: 'eyJ.a.b', expiresAt: '2026-12-03T00:00:00.000Z' }],
  ['no token', { status: { expirationTimestamp: '2026-12-03T00:00:00Z' } }, { refused: "the API server's answer held no token" }],
  ['an expiry that is not after now', { status: { token: 'eyJ.a.b', expirationTimestamp: '2026-12-02T00:00:00Z' } }, { refused: 'the token has no expiry time, or has already expired' }],
  ['a token and no expiry', { status: { token: 'eyJ.a.b' } }, { refused: 'the token has no expiry time, or has already expired' }],
  // A time netatlas cannot read gives it no expiry time either.
  ['an expiry that is not a time', { status: { token: 'eyJ.a.b', expirationTimestamp: 'tomorrow' } }, { refused: 'the token has no expiry time, or has already expired' }],
  ['an expiry in the past', { status: { token: 'eyJ.a.b', expirationTimestamp: '2026-12-01T00:00:00Z' } }, { refused: 'the token has no expiry time, or has already expired' }],
  ['a token holding a space', { status: { token: 'a b', expirationTimestamp: '2026-12-03T00:00:00Z' } }, { refused: 'the token holds a character an Authorization header cannot carry.' }],
])('reads an answer with %s', (_name, body, expected) => {
  expect(issuedToken(body, NOW)).toStrictEqual(expected);
});

// The test op makes the API server apply the replace only while the key holds the exact text renewed, so a renewal never
// writes over a setup's new record or writes back a removed cluster.
it('patches the renewed text in only where the key still holds the text renewed', () => {
  expect(renewalPatch('atlas-b', 'QUJD', 'REVG')).toStrictEqual([
    { op: 'test', path: '/data/atlas-b', value: 'QUJD' },
    { op: 'replace', path: '/data/atlas-b', value: 'REVG' },
  ]);
});

it('tries again after 1, 2, 4 and 8 minutes, then every 15', () => {
  expect([1, 2, 4, 5, 9].map((failures) => retryDelay(failures))).toStrictEqual([60_000, 120_000, 480_000, 900_000, 900_000]);
});

/** netatlas's own Secret of the clusters added on the page, which each renewal patches. */
const CLUSTERS_SECRET = '/api/v1/namespaces/netatlas/secrets/netatlas-clusters';
/** Where a TokenRequest for netatlas's account in netatlas-access is posted. */
const TOKEN_PATH = '/api/v1/namespaces/netatlas-access/serviceaccounts/netatlas/token';
const DAY_TOKEN_REQUEST = { apiVersion: 'authentication.k8s.io/v1', kind: 'TokenRequest', spec: { expirationSeconds: 86400 } };

/** A record as <release>-clusters keeps it: the renewer changes its token and times and keeps the rest. */
interface Kept {
  server: string;
  token: string;
  issuedAt: string;
  expiresAt: string;
  at: string;
}
type Held = { record: Kept; stored: string };

/** atlas-b's record as its setup at 00:00 kept it, with a token good for a day. */
const ISSUED: Kept = { server: 'https://172.18.0.3:6443', token: 'old-token', issuedAt: '2026-12-02T00:00:00.000Z', expiresAt: '2026-12-03T00:00:00.000Z', at: '2026-12-02T00:00:00.000Z' };
/** The same record once renewed at 01:00 with a token good for a day from then. */
const RENEWED: Kept = { server: 'https://172.18.0.3:6443', token: 'new-token', issuedAt: '2026-12-02T01:00:00.000Z', expiresAt: '2026-12-03T01:00:00.000Z', at: '2026-12-02T00:00:00.000Z' };
/** The text the Secret holds under atlas-b: base64 of the record's JSON. */
const ISSUED_TEXT = Buffer.from(JSON.stringify(ISSUED), 'utf8').toString('base64');

/** The record a stored text holds, read back from its base64 JSON; anything else as it came. */
const recordIn = (text: unknown): unknown => (typeof text === 'string' ? JSON.parse(Buffer.from(text, 'base64').toString('utf8')) : text);
/** A JSON patch body with the replace op's text read back as the record it holds, so a diff shows fields, not base64. */
const opsIn = (body: unknown): unknown =>
  Array.isArray(body) ? body.map((op: { op?: unknown; value?: unknown }) => (op.op === 'replace' ? { ...op, value: recordIn(op.value) } : op)) : body;

const tokenAnswer = (token: string, expirationTimestamp: string): KubeAnswer => ({
  type: 'ok',
  status: 201,
  body: { apiVersion: 'authentication.k8s.io/v1', kind: 'TokenRequest', spec: { expirationSeconds: 86400 }, status: { token, expirationTimestamp } },
});
/** A TokenRequest at 01:00 answered with a token good for a day. */
const RENEWED_ANSWER = tokenAnswer('new-token', '2026-12-03T01:00:00Z');
const FORBIDDEN: KubeAnswer = { type: 'status', status: 403 };
const UNANSWERED: KubeAnswer = { type: 'failed', reason: 'the API server stopped answering' };
const FAILED_403_LINE = 'cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"the API server answered 403","expires":"2026-12-03T00:00:00.000Z"}';
const FAILED_UNANSWERED_LINE = 'cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"the API server stopped answering","expires":"2026-12-03T00:00:00.000Z"}';
const NOT_RENEWED_403 =
  'netatlas could not renew its token in atlas-b: the API server answered 403. The token stops working at 2026-12-03 00:00 UTC. Set it up again: paste a kubeconfig for atlas-b.';

/** Answers each TokenRequest with the next of `answers`, and with the last one from then on. */
function inTurn(...answers: KubeAnswer[]): () => Promise<KubeAnswer> {
  let asked = 0;
  return () => {
    const next = answers[Math.min(asked, answers.length - 1)];
    asked += 1;
    return next === undefined ? Promise.reject(new Error('the row gave no answer')) : Promise.resolve(next);
  };
}

/**
 * Every fake answers with a promise already settled (a held answer once the row gives it), so a renewal's round
 * runs in microtasks, which Node runs to the end before the next macrotask: after one setImmediate the round is over.
 */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

const PATCHED: KubeAnswer = { type: 'ok', status: 200, body: { kind: 'Secret' } };

interface RenewingOptions {
  /** Answers each patch: 200 when not given. */
  patched?: () => Promise<KubeAnswer>;
  /** The clock when the renewer is made: 00:00, the record's issuedAt, when not given. */
  start?: string;
}

/**
 * A renewer of atlas-b's token, issued at 00:00 for a day, on a clock and timers the row moves, with fakes in place of
 * the cluster's API server and netatlas's own. `answer` answers each TokenRequest and `patched` each patch; every call is
 * recorded, and the registry's entry is the one `held` the fakes read and swap.
 */
function renewing(answer: () => Promise<KubeAnswer>, { patched = inTurn(PATCHED), start = '2026-12-02T00:00:00.000Z' }: RenewingOptions = {}) {
  let clock = Date.parse(start);
  let held: Held | undefined = { record: ISSUED, stored: ISSUED_TEXT };
  const timers: { when: number; run: () => void; state: 'pending' | 'cleared' | 'ran' }[] = [];
  const calls = {
    requests: [] as [path: string, body: unknown][],
    /** The clock's time when each TokenRequest went out. */
    requestedAt: [] as string[],
    patches: [] as [path: string, body: unknown, contentType: string][],
    swaps: [] as Held[],
    notes: [] as (string | undefined)[],
    lines: [] as string[],
    /** Each log line with the clock's time when it was logged. */
    stamped: [] as [at: string, line: string][],
    /** The time of each timer `clear()` was called on. */
    clears: [] as string[],
    /**
     * The requests, patches, timers and swaps in the order they were made, each as `<clock HH:MM> <call>`: a patch with
     * its ops (`test+replace`, or `test` alone), a timer with the time it is set for.
     */
    order: [] as string[],
  };
  const minute = (ms: number) => new Date(ms).toISOString().slice(11, 16);
  const made = (call: string) => calls.order.push(`${minute(clock)} ${call}`);
  const renewer = createRenewer<Kept>({
    cluster: 'atlas-b',
    tokenMinutes: 1440,
    clustersSecretPath: CLUSTERS_SECRET,
    held: () => held,
    swap: (next: Held) => {
      calls.swaps.push(next);
      made('swap');
      if (held === undefined) return false;
      held = next;
      return true;
    },
    request: (path: string, body: unknown) => {
      calls.requests.push([path, body]);
      calls.requestedAt.push(new Date(clock).toISOString());
      made('request');
      return answer();
    },
    patch: (path: string, body: unknown, contentType: string) => {
      calls.patches.push([path, body, contentType]);
      made(`patch ${Array.isArray(body) ? body.map((op: { op?: unknown }) => String(op.op)).join('+') : typeof body}`);
      return patched();
    },
    note: (text: string | undefined) => {
      calls.notes.push(text);
    },
    log: (line: string) => {
      calls.lines.push(line);
      calls.stamped.push([new Date(clock).toISOString(), line]);
    },
    now: () => new Date(clock),
    at: (when: Date, run: () => void) => {
      const timer = { when: when.getTime(), run, state: 'pending' as 'pending' | 'cleared' | 'ran' };
      timers.push(timer);
      made(`timer ${minute(timer.when)}`);
      return {
        clear: () => {
          calls.clears.push(new Date(timer.when).toISOString());
          if (timer.state === 'pending') timer.state = 'cleared';
        },
      };
    },
  });
  return {
    calls,
    stop: () => renewer.stop(),
    /** A mark in the calls: the function it returns gives what each list recorded after it. */
    mark: () => {
      const n = { clears: calls.clears.length, requests: calls.requests.length, patches: calls.patches.length, swaps: calls.swaps.length, notes: calls.notes.length, lines: calls.lines.length };
      return () => ({
        clears: calls.clears.slice(n.clears),
        requests: calls.requests.slice(n.requests),
        patches: calls.patches.slice(n.patches),
        swaps: calls.swaps.slice(n.swaps),
        notes: calls.notes.slice(n.notes),
        lines: calls.lines.slice(n.lines),
      });
    },
    /** Runs each cleared timer, as a timer that fired just before its clear would run, each round over before the next. */
    async runCleared() {
      for (const timer of timers.filter((t) => t.state === 'cleared')) {
        timer.state = 'ran';
        timer.run();
        await settled();
      }
    },
    held: () => held,
    /** The registry's note: the last one given, undefined when none was or the last one cleared it. */
    note: () => calls.notes.at(-1),
    /** The times of the timers still to run. */
    timers: () => timers.filter((t) => t.state === 'pending').map((t) => new Date(t.when).toISOString()),
    /** The registry drops atlas-b's entry, as a removal or a new setup does. */
    drop: () => {
      held = undefined;
    },
    /** The registry's entry holds another record and text, as after a setup of atlas-b again. */
    replace: (next: Held) => {
      held = next;
    },
    /**
     * Runs every timer due by `time`, earliest first, with the clock at its time, each round over before the next. A round
     * the renewer started without a timer is over first.
     */
    async until(time: string) {
      const end = Date.parse(time);
      await settled();
      for (let ran = 0; ; ran += 1) {
        const due = timers.filter((t) => t.state === 'pending' && t.when <= end).sort((a, b) => a.when - b.when)[0];
        if (due === undefined) break;
        // A renewer that sets a timer for now over and over would never let the clock reach `time`.
        if (ran === 1000) throw new Error(`the renewer ran 1000 timers before ${time}`);
        clock = Math.max(clock, due.when);
        due.state = 'ran';
        due.run();
        await settled();
      }
      clock = Math.max(clock, end);
    },
  };
}

type Renewing = ReturnType<typeof renewing>;

/** The TokenRequest at 01:00 gets a new token for a day, and the patch 200. */
async function renewedAtOne(): Promise<Renewing> {
  const r = renewing(() => Promise.resolve(RENEWED_ANSWER));
  await r.until('2026-12-02T01:00:00.000Z');
  return r;
}

/** The same TokenRequest, but the patch answers 422: its test found another text under atlas-b. */
async function patchTestFailed(): Promise<Renewing> {
  const r = renewing(() => Promise.resolve(RENEWED_ANSWER), { patched: inTurn({ type: 'status', status: 422 }) });
  await r.until('2026-12-02T01:00:00.000Z');
  return r;
}

/** The TokenRequest at 01:00 answers 403. */
async function refusedAtOne(): Promise<Renewing> {
  const r = renewing(() => Promise.resolve(FORBIDDEN));
  await r.until('2026-12-02T01:00:00.000Z');
  return r;
}

/** The TokenRequest at 01:00 gets no answer at all. */
async function unansweredAtOne(): Promise<Renewing> {
  const r = renewing(() => Promise.resolve(UNANSWERED));
  await r.until('2026-12-02T01:00:00.000Z');
  return r;
}

/** Every TokenRequest answers 403, run until two hours after the token expired at 2026-12-03 00:00. */
async function refusedUntilExpiry(): Promise<Renewing> {
  const r = renewing(() => Promise.resolve(FORBIDDEN));
  await r.until('2026-12-03T02:00:00.000Z');
  return r;
}

/**
 * The TokenRequest at 01:00 is still out when the registry drops atlas-b, and then gets a good answer. `sent` is
 * what had gone out before the drop: the request whose answer would lead to the patch.
 */
async function droppedBeforeTheAnswer(): Promise<{ r: Renewing; sent: [string, unknown][] }> {
  const answer = Promise.withResolvers<KubeAnswer>();
  const r = renewing(() => answer.promise);
  await r.until('2026-12-02T01:00:00.000Z');
  const sent = [...r.calls.requests];
  r.drop();
  answer.resolve(RENEWED_ANSWER);
  await settled();
  return { r, sent };
}

// Each hourly success is silent; the API server's audit log records every TokenRequest.
it("renews a day's token at 01:00: patches the new record over the text renewed, holds it, sets the next renewal at 02:00 and logs nothing", async () => {
  const r = await renewedAtOne();
  const held = r.held();

  expect({
    requests: r.calls.requests,
    patches: r.calls.patches.map(([path, , contentType]) => [path, contentType]),
    written: r.calls.patches.map(([, body]) => opsIn(body)),
    held: held && { record: held.record, stored: recordIn(held.stored) },
    timers: r.timers(),
    log: r.calls.lines,
  }).toStrictEqual({
    requests: [[TOKEN_PATH, DAY_TOKEN_REQUEST]],
    patches: [[CLUSTERS_SECRET, 'application/json-patch+json']],
    written: [
      [
        { op: 'test', path: '/data/atlas-b', value: ISSUED_TEXT },
        { op: 'replace', path: '/data/atlas-b', value: RENEWED },
      ],
    ],
    held: { record: RENEWED, stored: RENEWED },
    timers: ['2026-12-02T02:00:00.000Z'],
    log: [],
  });
});

/**
 * The TokenRequest at 01:00 gets a good answer, and while the patch is out the registry entry changes as `change` says;
 * then the patch answers 422, as the API server does once the key no longer holds the text renewed.
 */
async function changedWhilePatching(change: (r: Renewing) => void): Promise<Renewing> {
  const answer = Promise.withResolvers<KubeAnswer>();
  const r = renewing(() => Promise.resolve(RENEWED_ANSWER), { patched: () => answer.promise });
  await r.until('2026-12-02T01:00:00.000Z');
  change(r);
  answer.resolve({ type: 'status', status: 422 });
  await settled();
  return r;
}

// A 422 after a setup or a removal of atlas-b changed the key: that writer has already replaced or stopped this reading,
// so the new token is dropped, and the renewal ends with no line and no note. The registry keeps what that writer gave it.
it.each<[string, (r: Renewing) => void, string | undefined]>([
  ['a setup replaced', (r) => r.replace({ record: SET_UP_AGAIN, stored: Buffer.from(JSON.stringify(SET_UP_AGAIN), 'utf8').toString('base64') }), 'setup-token'],
  ['a removal dropped', (r) => r.drop(), undefined],
])('drops the new token when %s the registry entry while the patch was out, and the patch answers 422: no line, no note, no swap and no next renewal', async (_name, change, held) => {
  const r = await changedWhilePatching(change);

  expect({ patches: r.calls.patches.map(([path]) => path), swaps: r.calls.swaps, held: r.held()?.record.token, notes: r.calls.notes, log: r.calls.lines, timers: r.timers(), leaks: leaksIn(r) }).toStrictEqual({
    patches: [CLUSTERS_SECRET],
    swaps: [],
    held,
    notes: [],
    log: [],
    timers: [],
    leaks: [],
  });
});

// A 422 while the registry still holds the text renewed: the key holds another text, or none, that this pod's registry
// does not hold, as when the pod restarted soon after a renewal and read the Secret before its mount showed the write.
// The token held is still good until its expiry, so the renewal keeps that expiry: nothing renews before it, and at it
// the cluster carries a note that names the Secret and asks for Set it up again, as the other expiry notes do.
it('a patch answered 422 while the registry still holds the text renewed keeps the expiry: nothing renews before it, and at it the note names the Secret', async () => {
  const r = await patchTestFailed();
  const afterOne = r.timers();
  await r.until('2026-12-03T02:00:00.000Z');

  expect({
    afterOne,
    requestedAt: r.calls.requestedAt,
    patches: r.calls.patches.map(([path]) => path),
    swaps: r.calls.swaps,
    held: r.held()?.record.token,
    note: r.note(),
    log: r.calls.stamped,
    timers: r.timers(),
    leaks: leaksIn(r),
  }).toStrictEqual({
    afterOne: ['2026-12-03T00:00:00.000Z'],
    requestedAt: ['2026-12-02T01:00:00.000Z'],
    patches: [CLUSTERS_SECRET],
    swaps: [],
    held: 'old-token',
    note: "netatlas's token in atlas-b expired at 2026-12-03 00:00 UTC: netatlas could not renew it (netatlas could not store the new token: the Secret netatlas-clusters no longer holds the record netatlas read for atlas-b). Set it up again: paste a kubeconfig for atlas-b.",
    log: [
      ['2026-12-02T01:00:00.000Z', 'cluster {"event":"renewal-dropped","cluster":"atlas-b"}'],
      ['2026-12-03T00:00:00.000Z', 'cluster {"event":"token-expired","cluster":"atlas-b","expired":"2026-12-03T00:00:00.000Z"}'],
    ],
    timers: [],
    leaks: [],
  });
});

it('a TokenRequest refused with 403 notes why and when the token stops working, logs token-renewal-failed and tries again a minute later, writing nothing', async () => {
  const r = await refusedAtOne();

  expect({ note: r.note(), log: r.calls.lines, timers: r.timers(), patches: r.calls.patches, swaps: r.calls.swaps }).toStrictEqual({
    note: NOT_RENEWED_403,
    log: [FAILED_403_LINE],
    timers: ['2026-12-02T01:01:00.000Z'],
    patches: [],
    swaps: [],
  });
});

// The cluster already shows as unreachable, so a failure with no HTTP status adds no note. The next try is 60 000 ms
// after the one at 01:00.
it('a TokenRequest with no answer adds no note, logs token-renewal-failed and tries again 60 000 ms later, writing nothing', async () => {
  const r = await unansweredAtOne();

  expect({ note: r.note(), log: r.calls.lines, timers: r.timers(), patches: r.calls.patches }).toStrictEqual({
    note: undefined,
    log: [FAILED_UNANSWERED_LINE],
    timers: ['2026-12-02T01:01:00.000Z'],
    patches: [],
  });
});

// token-renewal-failed is logged at the first failure of a streak and again only when the reason changes, so a streak of
// 403s logs it once; token-expired is logged when the token expires, at its expiresAt, and then the renewal stops.
it('when every try is refused until the token expires, notes that it expired and why, logs token-renewal-failed at the first try and token-expired at the expiry, and sets no more timers', async () => {
  const r = await refusedUntilExpiry();

  expect({ note: r.note(), log: r.calls.stamped, timers: r.timers(), patches: r.calls.patches }).toStrictEqual({
    note: "netatlas's token in atlas-b expired at 2026-12-03 00:00 UTC: netatlas could not renew it (the API server answered 403). Set it up again: paste a kubeconfig for atlas-b.",
    log: [
      ['2026-12-02T01:00:00.000Z', FAILED_403_LINE],
      ['2026-12-03T00:00:00.000Z', 'cluster {"event":"token-expired","cluster":"atlas-b","expired":"2026-12-03T00:00:00.000Z"}'],
    ],
    timers: [],
    patches: [],
  });
});

// A setup or a removal won while the TokenRequest was out: the new token is never written or held, and expires unused.
it('drops the new token when the registry dropped atlas-b before the answer came: no patch, no swap and no next renewal', async () => {
  const { r, sent } = await droppedBeforeTheAnswer();

  expect({ sent, patches: r.calls.patches, swaps: r.calls.swaps, timers: r.timers() }).toStrictEqual({
    sent: [[TOKEN_PATH, DAY_TOKEN_REQUEST]],
    patches: [],
    swaps: [],
    timers: [],
  });
});

/** Every token the rows' records and TokenRequest answers carry. */
const TOKENS = ['old-token', 'new-token', 'newer-token', 'spaced token', 'setup-token'];

/**
 * The log lines and notes of a run that hold a token or a record's text: the rows' tokens, the issued record's text, and
 * every text a patch sent, a swap held or the registry holds, since a record's text holds its token.
 */
function leaksIn(r: Renewing): string[] {
  const lines = [...r.calls.lines, ...r.calls.notes.flatMap((n) => (n === undefined ? [] : [n]))];
  const written = r.calls.patches.flatMap(([, body]) => (Array.isArray(body) ? body.flatMap((op: { value?: unknown }) => (typeof op.value === 'string' ? [op.value] : [])) : []));
  const held = r.held();
  const secrets = [...TOKENS, ISSUED_TEXT, ...written, ...r.calls.swaps.map((s) => s.stored), ...(held === undefined ? [] : [held.stored])];
  return lines.filter((l) => secrets.some((s) => l.includes(s)));
}

// The rows above hold that these runs log and note, so the lines read here are not none.
it('puts no token and no record text in any log line or note of the renewals above', async () => {
  const runs = [await renewedAtOne(), await patchTestFailed(), await refusedAtOne(), await unansweredAtOne(), await refusedUntilExpiry(), (await droppedBeforeTheAnswer()).r];

  expect(runs.flatMap(leaksIn)).toStrictEqual([]);
});

// The success that ends a failure streak clears the note and is logged once; each later hourly success is silent. The
// next renewal counts from the new token's issuedAt, 01:01.
it('a good answer after a refused one clears the note, logs token-renewed with the new expiry, and sets the next renewal an hour on', async () => {
  const r = renewing(inTurn(FORBIDDEN, tokenAnswer('new-token', '2026-12-03T01:01:00Z')));
  await r.until('2026-12-02T01:01:00.000Z');

  expect({ note: r.note(), log: r.calls.stamped, held: r.held()?.record.token, timers: r.timers(), leaks: leaksIn(r) }).toStrictEqual({
    note: undefined,
    log: [
      ['2026-12-02T01:00:00.000Z', FAILED_403_LINE],
      ['2026-12-02T01:01:00.000Z', 'cluster {"event":"token-renewed","cluster":"atlas-b","expires":"2026-12-03T01:01:00.000Z"}'],
    ],
    held: 'new-token',
    timers: ['2026-12-02T02:01:00.000Z'],
    leaks: [],
  });
});

// A setup or a removal stops the old reading, and with it its renewal timer. A timer that fired just before its clear
// still finds the renewer stopped, so it asks for no token.
it.each<[string, string, string]>([
  ['before its first renewal', '2026-12-02T00:00:00.000Z', '2026-12-02T01:00:00.000Z'],
  ['after a renewal', '2026-12-02T01:00:00.000Z', '2026-12-02T02:00:00.000Z'],
])('stop(), %s, clears the pending timer, and running that timer does nothing', async (_name, stoppedAt, pending) => {
  const r = renewing(() => Promise.resolve(RENEWED_ANSWER));
  await r.until(stoppedAt);
  const since = r.mark();

  r.stop();
  await r.runCleared();

  expect({ timers: r.timers(), since: since() }).toStrictEqual({
    timers: [],
    since: { clears: [pending], requests: [], patches: [], swaps: [], notes: [], lines: [] },
  });
});

// The record's renewal time, 01:00, has passed when netatlas starts at 05:00, so the token is renewed with the clock
// still at 05:00, and the next renewal counts from then.
it('renews at once a record whose renewal time passed before the renewer started', async () => {
  const r = renewing(() => Promise.resolve(tokenAnswer('new-token', '2026-12-03T05:00:00Z')), { start: '2026-12-02T05:00:00.000Z' });
  await r.until('2026-12-02T05:00:00.000Z');
  const held = r.held();

  expect({
    requests: r.calls.requests,
    requestedAt: r.calls.requestedAt,
    held: held && { record: held.record, stored: recordIn(held.stored) },
    timers: r.timers(),
    log: r.calls.lines,
    leaks: leaksIn(r),
  }).toStrictEqual({
    requests: [[TOKEN_PATH, DAY_TOKEN_REQUEST]],
    requestedAt: ['2026-12-02T05:00:00.000Z'],
    held: {
      record: { server: 'https://172.18.0.3:6443', token: 'new-token', issuedAt: '2026-12-02T05:00:00.000Z', expiresAt: '2026-12-03T05:00:00.000Z', at: '2026-12-02T00:00:00.000Z' },
      stored: { server: 'https://172.18.0.3:6443', token: 'new-token', issuedAt: '2026-12-02T05:00:00.000Z', expiresAt: '2026-12-03T05:00:00.000Z', at: '2026-12-02T00:00:00.000Z' },
    },
    timers: ['2026-12-02T06:00:00.000Z'],
    log: [],
    leaks: [],
  });
});

// A 403 at 01:00, then no answer at 01:01 and 01:03: the line is logged again when the reason changes, and not for the
// same reason twice. The note says what the latest failure was: with no answer the cluster shows as unreachable by its own
// reading, so the 403's note would be a stale reason and is cleared, once. The third failure's retry comes 4 minutes later.
it('logs token-renewal-failed again when the reason changes, and not again while it stays the same; no answer clears the note once', async () => {
  const r = renewing(inTurn(FORBIDDEN, UNANSWERED));
  await r.until('2026-12-02T01:03:00.000Z');

  expect({ log: r.calls.stamped, notes: r.calls.notes, requestedAt: r.calls.requestedAt, timers: r.timers(), leaks: leaksIn(r) }).toStrictEqual({
    log: [
      ['2026-12-02T01:00:00.000Z', FAILED_403_LINE],
      ['2026-12-02T01:01:00.000Z', FAILED_UNANSWERED_LINE],
    ],
    notes: [NOT_RENEWED_403, undefined],
    requestedAt: ['2026-12-02T01:00:00.000Z', '2026-12-02T01:01:00.000Z', '2026-12-02T01:03:00.000Z'],
    timers: ['2026-12-02T01:07:00.000Z'],
    leaks: [],
  });
});

// An answer with an HTTP status that issuedToken refuses is a failed renewal like a refused one: the note and the line
// carry issuedToken's reason, nothing is written or held, and the next try is a minute later.
it.each<[string, KubeAnswer, string, string]>([
  [
    'no token',
    { type: 'ok', status: 201, body: { apiVersion: 'authentication.k8s.io/v1', kind: 'TokenRequest', status: { expirationTimestamp: '2026-12-03T01:00:00Z' } } },
    "netatlas could not renew its token in atlas-b: the API server's answer held no token. The token stops working at 2026-12-03 00:00 UTC. Set it up again: paste a kubeconfig for atlas-b.",
    'cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"the API server\'s answer held no token","expires":"2026-12-03T00:00:00.000Z"}',
  ],
  [
    'a token whose expiry is not after now',
    tokenAnswer('new-token', '2026-12-02T01:00:00Z'),
    'netatlas could not renew its token in atlas-b: the token has no expiry time, or has already expired. The token stops working at 2026-12-03 00:00 UTC. Set it up again: paste a kubeconfig for atlas-b.',
    'cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"the token has no expiry time, or has already expired","expires":"2026-12-03T00:00:00.000Z"}',
  ],
  // The note puts one period after its reason, never two, so a reason that ends with one loses it there. The line
  // carries the reason as it is.
  [
    'a token no header can carry',
    tokenAnswer('spaced token', '2026-12-03T01:00:00Z'),
    'netatlas could not renew its token in atlas-b: the token holds a character an Authorization header cannot carry. The token stops working at 2026-12-03 00:00 UTC. Set it up again: paste a kubeconfig for atlas-b.',
    'cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"the token holds a character an Authorization header cannot carry.","expires":"2026-12-03T00:00:00.000Z"}',
  ],
])('a 201 answer with %s is a failed renewal: the note and the line give why, nothing is written, and it tries again a minute later', async (_name, answer, note, line) => {
  const r = renewing(() => Promise.resolve(answer));
  await r.until('2026-12-02T01:00:00.000Z');

  expect({ note: r.note(), log: r.calls.lines, swaps: r.calls.swaps, patches: r.calls.patches, timers: r.timers(), leaks: leaksIn(r) }).toStrictEqual({
    note,
    log: [line],
    swaps: [],
    patches: [],
    timers: ['2026-12-02T01:01:00.000Z'],
    leaks: [],
  });
});

const SERVER_ERROR: KubeAnswer = { type: 'status', status: 500 };
const CONFLICT: KubeAnswer = { type: 'status', status: 422 };
const NOT_STORED_500_NOTE =
  'netatlas could not renew its token in atlas-b: netatlas could not store the new token: the API server answered 500. The token stops working at 2026-12-03 00:00 UTC. Set it up again: paste a kubeconfig for atlas-b.';
const NOT_STORED_500_LINE =
  'cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"netatlas could not store the new token: the API server answered 500","expires":"2026-12-03T00:00:00.000Z"}';
const NOT_STORED_403_NOTE =
  'netatlas could not renew its token in atlas-b: netatlas could not store the new token: the API server answered 403. The token stops working at 2026-12-03 00:00 UTC. Set it up again: paste a kubeconfig for atlas-b.';
const NOT_STORED_403_LINE =
  'cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"netatlas could not store the new token: the API server answered 403","expires":"2026-12-03T00:00:00.000Z"}';
const NOT_STORED_UNANSWERED_NOTE =
  'netatlas could not renew its token in atlas-b: netatlas could not store the new token: the API server stopped answering. The token stops working at 2026-12-03 00:00 UTC. Set it up again: paste a kubeconfig for atlas-b.';
const NOT_STORED_UNANSWERED_LINE =
  'cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"netatlas could not store the new token: the API server stopped answering","expires":"2026-12-03T00:00:00.000Z"}';

// A write of the new token that fails is a failed renewal, as a refused TokenRequest is: counted, logged and noted, with
// the next try a minute later. The new record stays unconfirmed inside the renewer only, so nothing is swapped and the
// registry keeps the old record. The reason names the write, and says the cluster's answer after the colon as the other
// reasons do. The note is set with no answer too: the cluster answered the TokenRequest, so nothing else on its row would
// say that its token is not being renewed.
it.each<[string, KubeAnswer, string, string]>([
  ['500', SERVER_ERROR, NOT_STORED_500_NOTE, NOT_STORED_500_LINE],
  ['403', FORBIDDEN, NOT_STORED_403_NOTE, NOT_STORED_403_LINE],
  ['with no answer', UNANSWERED, NOT_STORED_UNANSWERED_NOTE, NOT_STORED_UNANSWERED_LINE],
])('a patch of the new token answered %s is a failed renewal: nothing is swapped, the note and the line give why, and it tries again a minute later', async (_name, patchAnswer, note, line) => {
  const r = renewing(() => Promise.resolve(RENEWED_ANSWER), { patched: inTurn(patchAnswer) });
  await r.until('2026-12-02T01:00:00.000Z');

  expect({
    patches: r.calls.patches.map(([path]) => path),
    swaps: r.calls.swaps,
    held: r.held()?.record.token,
    note: r.note(),
    log: r.calls.lines,
    timers: r.timers(),
    leaks: leaksIn(r),
  }).toStrictEqual({
    patches: [CLUSTERS_SECRET],
    swaps: [],
    held: 'old-token',
    note,
    log: [line],
    timers: ['2026-12-02T01:01:00.000Z'],
    leaks: [],
  });
});

/** The text the first write sent: the new record's text, unconfirmed while that write's answer was not 2xx or 422. */
function firstNewText(r: Renewing): unknown {
  const body = r.calls.patches[0]?.[1];
  return Array.isArray(body) ? body.find((op: { op?: unknown }) => op.op === 'replace')?.value : undefined;
}

/**
 * The texts of a run named: the issued record's text, and the text the first write sent, which a test-only patch must
 * carry byte for byte; any other text read back as the record it holds.
 */
function namer(r: Renewing): (value: unknown) => unknown {
  const first = firstNewText(r);
  return (value) => (value === ISSUED_TEXT ? 'the issued text' : first !== undefined && value === first ? 'the first new text' : recordIn(value));
}

/** Each patch body sent, with its texts named. */
function namedBodies(r: Renewing): unknown[] {
  const named = namer(r);
  return r.calls.patches.map(([, body]) => (Array.isArray(body) ? body.map((op: { value?: unknown }) => ({ ...op, value: named(op.value) })) : body));
}

const RENEWED_LINE = 'cluster {"event":"token-renewed","cluster":"atlas-b","expires":"2026-12-03T01:00:00.000Z"}';

// A write whose answer was neither 2xx nor 422 may still have taken effect: an answer lost after the API server applied
// it leaves the new token in the Secret. So before it mints another token, the next try asks, with a patch that holds
// only the test, whether the key holds the new record's text. A 2xx says it does: that record is held with no second
// TokenRequest, and the next renewal counts from its own times.
it.each<[string, KubeAnswer, string]>([
  ['answered 500', SERVER_ERROR, NOT_STORED_500_LINE],
  ['whose answer was lost', UNANSWERED, NOT_STORED_UNANSWERED_LINE],
])('a write of the new token %s is asked about first at the next try, and a 2xx to that test holds the new record with no second TokenRequest', async (_name, writeAnswer, failureLine) => {
  const r = renewing(() => Promise.resolve(RENEWED_ANSWER), { patched: inTurn(writeAnswer, PATCHED) });
  await r.until('2026-12-02T01:01:00.000Z');
  const held = r.held();

  expect({
    order: r.calls.order,
    patches: r.calls.patches.map(([path, , contentType]) => [path, contentType]),
    bodies: namedBodies(r),
    firstNewText: recordIn(firstNewText(r)),
    held: held && { record: held.record, stored: namer(r)(held.stored) },
    note: r.note(),
    log: r.calls.stamped,
    timers: r.timers(),
    leaks: leaksIn(r),
  }).toStrictEqual({
    order: ['00:00 timer 01:00', '01:00 request', '01:00 patch test+replace', '01:00 timer 01:01', '01:01 patch test', '01:01 swap', '01:01 timer 02:00'],
    patches: [
      [CLUSTERS_SECRET, 'application/json-patch+json'],
      [CLUSTERS_SECRET, 'application/json-patch+json'],
    ],
    bodies: [
      [
        { op: 'test', path: '/data/atlas-b', value: 'the issued text' },
        { op: 'replace', path: '/data/atlas-b', value: 'the first new text' },
      ],
      [{ op: 'test', path: '/data/atlas-b', value: 'the first new text' }],
    ],
    firstNewText: RENEWED,
    held: { record: RENEWED, stored: 'the first new text' },
    note: undefined,
    log: [
      ['2026-12-02T01:00:00.000Z', failureLine],
      ['2026-12-02T01:01:00.000Z', RENEWED_LINE],
    ],
    timers: ['2026-12-02T02:00:00.000Z'],
    leaks: [],
  });
});

/** The issued record renewed at 01:01, after the write at 01:00 failed, with a second new token good for a day. */
const RENEWED_AGAIN: Kept = { server: 'https://172.18.0.3:6443', token: 'newer-token', issuedAt: '2026-12-02T01:01:00.000Z', expiresAt: '2026-12-03T01:01:00.000Z', at: '2026-12-02T00:00:00.000Z' };

// A 422 to the test-only patch says the write had not taken effect: the unconfirmed record is forgotten and the same try
// goes on as usual, with a TokenRequest and a write that tests the old record's text, which the Secret still holds.
it('a write answered 403, then a test-only patch answered 422: the same try asks for another token and writes it over the old record', async () => {
  const r = renewing(inTurn(RENEWED_ANSWER, tokenAnswer('newer-token', '2026-12-03T01:01:00Z')), { patched: inTurn(FORBIDDEN, CONFLICT, PATCHED) });
  await r.until('2026-12-02T01:01:00.000Z');
  const held = r.held();

  expect({
    order: r.calls.order,
    bodies: namedBodies(r),
    firstNewText: recordIn(firstNewText(r)),
    held: held && { record: held.record, stored: namer(r)(held.stored) },
    note: r.note(),
    log: r.calls.stamped,
    timers: r.timers(),
    leaks: leaksIn(r),
  }).toStrictEqual({
    order: [
      '00:00 timer 01:00',
      '01:00 request',
      '01:00 patch test+replace',
      '01:00 timer 01:01',
      '01:01 patch test',
      '01:01 request',
      '01:01 patch test+replace',
      '01:01 swap',
      '01:01 timer 02:01',
    ],
    bodies: [
      [
        { op: 'test', path: '/data/atlas-b', value: 'the issued text' },
        { op: 'replace', path: '/data/atlas-b', value: 'the first new text' },
      ],
      [{ op: 'test', path: '/data/atlas-b', value: 'the first new text' }],
      [
        { op: 'test', path: '/data/atlas-b', value: 'the issued text' },
        { op: 'replace', path: '/data/atlas-b', value: RENEWED_AGAIN },
      ],
    ],
    firstNewText: RENEWED,
    held: { record: RENEWED_AGAIN, stored: RENEWED_AGAIN },
    note: undefined,
    log: [
      ['2026-12-02T01:00:00.000Z', NOT_STORED_403_LINE],
      ['2026-12-02T01:01:00.000Z', 'cluster {"event":"token-renewed","cluster":"atlas-b","expires":"2026-12-03T01:01:00.000Z"}'],
    ],
    timers: ['2026-12-02T02:01:00.000Z'],
    leaks: [],
  });
});

// A test-only patch that fails is a failed try with the write's reason: the line is logged again only when the reason
// changes, and the unconfirmed record is still the first thing each later try asks about, with the same text.
it.each<[string, KubeAnswer[], [string, string][], string]>([
  ['answered 500', [SERVER_ERROR], [['2026-12-02T01:00:00.000Z', NOT_STORED_500_LINE]], NOT_STORED_500_NOTE],
  [
    'not answered',
    [SERVER_ERROR, UNANSWERED],
    [
      ['2026-12-02T01:00:00.000Z', NOT_STORED_500_LINE],
      ['2026-12-02T01:01:00.000Z', NOT_STORED_UNANSWERED_LINE],
    ],
    NOT_STORED_UNANSWERED_NOTE,
  ],
])('after a write answered 500, a test-only patch %s keeps the new record unconfirmed, and the next try asks about it again', async (_name, patchAnswers, log, note) => {
  const r = renewing(() => Promise.resolve(RENEWED_ANSWER), { patched: inTurn(...patchAnswers) });
  await r.until('2026-12-02T01:03:00.000Z');

  expect({
    order: r.calls.order,
    bodies: namedBodies(r),
    swaps: r.calls.swaps,
    held: r.held()?.record.token,
    note: r.note(),
    log: r.calls.stamped,
    timers: r.timers(),
    leaks: leaksIn(r),
  }).toStrictEqual({
    order: ['00:00 timer 01:00', '01:00 request', '01:00 patch test+replace', '01:00 timer 01:01', '01:01 patch test', '01:01 timer 01:03', '01:03 patch test', '01:03 timer 01:07'],
    bodies: [
      [
        { op: 'test', path: '/data/atlas-b', value: 'the issued text' },
        { op: 'replace', path: '/data/atlas-b', value: 'the first new text' },
      ],
      [{ op: 'test', path: '/data/atlas-b', value: 'the first new text' }],
      [{ op: 'test', path: '/data/atlas-b', value: 'the first new text' }],
    ],
    swaps: [],
    held: 'old-token',
    note,
    log,
    timers: ['2026-12-02T01:07:00.000Z'],
    leaks: [],
  });
});

// stop() is final and forgets the unconfirmed record: the pending try is cleared, and a timer that fired just before its
// clear asks nothing.
it('stop() after a write answered 500 clears the pending try, and running that try anyway sends nothing', async () => {
  const r = renewing(() => Promise.resolve(RENEWED_ANSWER), { patched: inTurn(SERVER_ERROR) });
  await r.until('2026-12-02T01:00:00.000Z');
  const since = r.mark();

  r.stop();
  await r.runCleared();

  expect({ timers: r.timers(), since: since() }).toStrictEqual({
    timers: [],
    since: { clears: ['2026-12-02T01:01:00.000Z'], requests: [], patches: [], swaps: [], notes: [], lines: [] },
  });
});

/** atlas-b set up again from the page while the write of 01:00 was unconfirmed, with a token of its own. */
const SET_UP_AGAIN: Kept = { server: 'https://172.18.0.3:6443', token: 'setup-token', issuedAt: '2026-12-02T01:00:30.000Z', expiresAt: '2026-12-03T01:00:30.000Z', at: '2026-12-02T01:00:30.000Z' };

// A setup or a removal that came after the unconfirmed write has replaced or stopped this reading and won: the next try
// asks nothing, writes nothing and says nothing, and the renewal stops.
it.each<[string, (r: Renewing) => void]>([
  ['is replaced by a new setup', (r) => r.replace({ record: SET_UP_AGAIN, stored: Buffer.from(JSON.stringify(SET_UP_AGAIN), 'utf8').toString('base64') })],
  ['is dropped by a removal', (r) => r.drop()],
])('after a write answered 500, when the registry entry %s before the next try, that try makes no call, no line and no note', async (_name, change) => {
  const r = renewing(() => Promise.resolve(RENEWED_ANSWER), { patched: inTurn(SERVER_ERROR) });
  await r.until('2026-12-02T01:00:00.000Z');
  change(r);
  const since = r.mark();

  await r.until('2026-12-02T01:01:00.000Z');

  const made = since();
  expect({
    timers: r.timers(),
    made: { requests: made.requests, patches: made.patches, swaps: made.swaps, notes: made.notes, lines: made.lines },
    leaks: leaksIn(r),
  }).toStrictEqual({
    timers: [],
    made: { requests: [], patches: [], swaps: [], notes: [], lines: [] },
    leaks: [],
  });
});

// Every note that gives a reason puts one period or one closing bracket after it, never a period before them, so the
// expiry note drops the period a reason ends with. The line keeps the reason as it is.
it('the expiry note gives a reason that ends with a period without it, before its closing bracket', async () => {
  const r = renewing(() => Promise.resolve(tokenAnswer('spaced token', '2026-12-04T00:00:00Z')));
  await r.until('2026-12-03T02:00:00.000Z');

  expect({ note: r.note(), log: r.calls.stamped, timers: r.timers(), leaks: leaksIn(r) }).toStrictEqual({
    note: "netatlas's token in atlas-b expired at 2026-12-03 00:00 UTC: netatlas could not renew it (the token holds a character an Authorization header cannot carry). Set it up again: paste a kubeconfig for atlas-b.",
    log: [
      ['2026-12-02T01:00:00.000Z', 'cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"the token holds a character an Authorization header cannot carry.","expires":"2026-12-03T00:00:00.000Z"}'],
      ['2026-12-03T00:00:00.000Z', 'cluster {"event":"token-expired","cluster":"atlas-b","expired":"2026-12-03T00:00:00.000Z"}'],
    ],
    timers: [],
    leaks: [],
  });
});
