import { field, text } from '@/model/is-record';
import { answerReason, type KubeAnswer } from './kube-request';
import { logLine } from './log-line';
import { tokenUser } from './paste';

// netatlas's token in a cluster added on the page expires, so that a copy of it (a backup, a snapshot of the Secret) is
// good for a day at most. netatlas asks that cluster for a new one before it runs out and writes it into its own Secret.
// Every clock, timer and API server comes in through the deps, and nothing runs at import.

/** Where netatlas's account asks for a token of itself: the renew Role allows create on exactly this name. */
export const TOKEN_REQUEST_PATH = '/api/v1/namespaces/netatlas-access/serviceaccounts/netatlas/token';

/** The only content type whose patch can test the key before it writes; a merge patch writes whatever the key holds. */
const JSON_PATCH = 'application/json-patch+json';

/** A day's token renewed every hour always has about 23 hours left, so netatlas may be stopped that long. */
const LONGEST_RENEWAL_MS = 60 * 60_000;
const FIRST_RETRY_MS = 60_000;
/** Four quick tries (1, 2, 4 and 8 minutes), then 4 an hour: a failing cluster gets at most about 99 TokenRequests a day. */
const QUICK_TRIES = 4;
const LATER_RETRY_MS = 15 * 60_000;

export const NO_TOKEN = "the API server's answer held no token";
export const NO_EXPIRY = 'the token has no expiry time, or has already expired';

/**
 * The TokenRequest for a token of `minutes`. No audiences, so the token is good for the API server's own, and no bound
 * object: the token is bound in time and to the ServiceAccount's UID, so deleting the ServiceAccount ends it.
 */
export function tokenRequest(minutes: number) {
  return { apiVersion: 'authentication.k8s.io/v1', kind: 'TokenRequest', spec: { expirationSeconds: minutes * 60 } };
}

/**
 * When a token is renewed: half its granted life, at most an hour. Not the kubelet's 80%, which would leave a stopped
 * netatlas as little as a fifth of the life. The granted life counts, not the asked one, since a cluster may cap it.
 */
export function renewalTime(issuedAt: Date, expiresAt: Date): Date {
  const granted = expiresAt.getTime() - issuedAt.getTime();
  return new Date(issuedAt.getTime() + Math.min(LONGEST_RENEWAL_MS, granted / 2));
}

/**
 * The token and expiry of a TokenRequest's answer, or why netatlas cannot use them. The API server that answers chooses
 * the token, so it is checked as a pasted one is; no refusal names it. A time netatlas cannot read is no expiry time.
 */
export function issuedToken(body: unknown, now: Date): { token: string; expiresAt: string } | { refused: string } {
  const status = field(body, 'status');
  const token = text(field(status, 'token'));
  if (token === undefined) return { refused: NO_TOKEN };
  const usable = tokenUser(token);
  if ('refused' in usable) return usable;
  const stamp = text(field(status, 'expirationTimestamp'));
  const expiry = stamp === undefined ? Number.NaN : Date.parse(stamp);
  // NaN is never after now, so an unreadable time is refused here too.
  if (!(expiry > now.getTime())) return { refused: NO_EXPIRY };
  return { token: usable.token, expiresAt: new Date(expiry).toISOString() };
}

/** The wait before the next try after `failures` failed tries in a row. */
export function retryDelay(failures: number): number {
  return failures > QUICK_TRIES ? LATER_RETRY_MS : FIRST_RETRY_MS * 2 ** (Math.max(failures, 1) - 1);
}

/** A cluster's key in `<release>-clusters`. A cluster's name is a DNS label, so the path needs no escaping. */
const keyPath = (cluster: string): string => `/data/${cluster}`;

/** The op that makes the API server apply a JSON patch only while the key holds exactly `text`, else answer 422. */
const keyHolds = (cluster: string, text: string) => ({ op: 'test', path: keyPath(cluster), value: text });

/**
 * The renewal's write of `next` under the key `cluster`. The test op makes the API server apply the replace only while the
 * key holds the exact text renewed, judged against the latest stored Secret, so a renewal never writes over a setup's
 * new record or writes back a removed cluster.
 */
export function renewalPatch(cluster: string, renewed: string, next: string) {
  return [keyHolds(cluster, renewed), { op: 'replace', path: keyPath(cluster), value: next }];
}

/** A minute as the notes give it, `2026-12-03 00:00`, in UTC: the server knows no reader's time zone. */
export const utcMinute = (at: Date): string => at.toISOString().slice(0, 16).replace('T', ' ');

/** A record's text as `<release>-clusters` holds it, base64 of its JSON, as the setup writes it. */
export const storedText = (record: object): string => Buffer.from(JSON.stringify(record), 'utf8').toString('base64');

/** A note puts a period or a closing bracket after its reason; a reason from tokenUser ends with a period of its own. */
const withoutPeriod = (reason: string): string => (reason.endsWith('.') ? reason.slice(0, -1) : reason);

/** What every note on a cluster added on the page asks, when the person must paste a kubeconfig for it again. */
export const setUpAgain = (cluster: string): string => `Set it up again: paste a kubeconfig for ${cluster}.`;

const notRenewedNote = (cluster: string, reason: string, expiry: Date): string =>
  `netatlas could not renew its token in ${cluster}: ${withoutPeriod(reason)}. The token stops working at ${utcMinute(expiry)} UTC. ${setUpAgain(cluster)}`;

const expiredNote = (cluster: string, reason: string, expiry: Date): string =>
  `netatlas's token in ${cluster} expired at ${utcMinute(expiry)} UTC: netatlas could not renew it (${withoutPeriod(reason)}). ${setUpAgain(cluster)}`;

/** The reason of a write of the new token that failed, in the form of the other reasons after its colon. */
const notStored = (answer: KubeAnswer): string => `netatlas could not store the new token: ${answerReason(answer)}`;

/** A 422 to a JSON patch: its test op found another text under the key, or no key. */
const testFailed = (answer: KubeAnswer): boolean => answer.type === 'status' && answer.status === 422;

export interface RenewerDeps<R extends { token: string; issuedAt: string; expiresAt: string }> {
  cluster: string;
  tokenMinutes: number;
  /** netatlas's own Secret of the clusters added on the page, in the cluster netatlas runs in. */
  clustersSecretPath: string;
  /** The registry entry's record and its text as the Secret holds it; undefined once the entry is gone or replaced. */
  held(): { record: R; stored: string } | undefined;
  /** Puts a renewed record into the registry entry, if it is still the same entry; false when it is not. */
  swap(next: { record: R; stored: string }): boolean;
  /** A request to the cluster whose token is renewed, sent with the token netatlas holds there. */
  request(path: string, body: unknown): Promise<KubeAnswer>;
  /** A patch in the cluster netatlas runs in. */
  patch(path: string, body: unknown, contentType: string): Promise<KubeAnswer>;
  /** The cluster's renewal note; undefined clears it. */
  note(text: string | undefined): void;
  log(line: string): void;
  now(): Date;
  at(when: Date, run: () => void): { clear(): void };
}

/**
 * Renews the token of one cluster added on the page until `stop()`, which is final: a timer that still fires and an
 * answer that still arrives after it do nothing. One renewal runs at a time. A setup or a removal of the cluster wins
 * over a renewal: the renewal writes only over the text it renewed, and drops its new token when the registry no longer
 * holds that text. Where the Secret no longer holds that text and the registry still does, the new token is dropped too,
 * and the renewal waits for the held token's expiry, which leaves a note. A new token lives only in the round that asked
 * for it, unless its write was not confirmed; a dropped one is kept nowhere and expires unused. No line and no note holds
 * a token or a record's text.
 */
export function createRenewer<R extends { token: string; issuedAt: string; expiresAt: string }>(deps: RenewerDeps<R>): { stop(): void } {
  const { cluster } = deps;
  /** `<release>-clusters`, as a note names it: the last part of its path, a Secret's name needing no escaping. */
  const secretName = deps.clustersSecretPath.slice(deps.clustersSecretPath.lastIndexOf('/') + 1);
  let stopped = false;
  let running = false;
  let timer: { clear(): void } | undefined;
  /** Failed tries since the last renewal, which the retry delay grows with. */
  let failures = 0;
  /** The reason the last failure line gave: a streak logs a line at its start and again only when the reason changes. */
  let loggedReason: string | undefined;
  /** The note last given, so each change is given once, not at every try. */
  let noted: string | undefined;
  /**
   * The new record of a write answered with neither a 2xx nor a 422, or not answered, with its text and the text it was
   * written over. An answer lost after the API server applied the write leaves this record in the Secret, so it is kept,
   * inside the renewer only, until a test of the key says whether the write took effect. That is asked before another
   * token is minted: if the Secret holds this record, a new write that tests the old text answers 422 and ends the
   * renewal, and the Secret keeps a token netatlas no longer holds. stop() and the expiry forget it.
   */
  let unconfirmed: { record: R; stored: string; over: string } | undefined;

  const setNote = (note: string | undefined): void => {
    if (note === noted) return;
    noted = note;
    deps.note(note);
  };

  function end(): void {
    stopped = true;
    timer?.clear();
    timer = undefined;
    unconfirmed = undefined;
  }

  /** Sets the one timer the renewer keeps; it runs `run` unless the renewer has stopped by then. */
  function schedule(when: Date, run: () => void): void {
    timer?.clear();
    const handle = deps.at(when, () => {
      if (timer === handle) timer = undefined;
      if (!stopped) run();
    });
    timer = handle;
  }

  /** Whether the registry still holds the text this round renews: a setup or a removal replaces or drops it. */
  const stillHeld = (renewed: string): boolean => deps.held()?.stored === renewed;

  function expire(expiry: Date, reason: string): void {
    if (deps.held() === undefined) return end();
    deps.log(logLine('cluster', { event: 'token-expired', cluster, expired: expiry.toISOString() }));
    setNote(expiredNote(cluster, reason, expiry));
    end();
  }

  function failed(expiresAt: string, reason: string, noteIt: boolean): void {
    failures += 1;
    const expiry = new Date(expiresAt);
    if (reason !== loggedReason) {
      loggedReason = reason;
      deps.log(logLine('cluster', { event: 'token-renewal-failed', cluster, reason, expires: expiry.toISOString() }));
    }
    // The note says what the latest failure was, so a failure with no answer clears an earlier status's note.
    setNote(noteIt ? notRenewedNote(cluster, reason, expiry) : undefined);
    const retry = deps.now().getTime() + retryDelay(failures);
    // A try at or after the expiry would send a token the API server no longer takes.
    if (retry < expiry.getTime()) schedule(new Date(retry), renew);
    else schedule(expiry, () => expire(expiry, reason));
  }

  /** Holds a record the Secret now holds, and sets the next renewal from its own times. */
  function hold(record: R, stored: string): void {
    if (!deps.swap({ record, stored })) return end();
    setNote(undefined);
    // Each hourly success is silent; the API server's audit log records every TokenRequest.
    if (failures > 0) deps.log(logLine('cluster', { event: 'token-renewed', cluster, expires: record.expiresAt }));
    failures = 0;
    loggedReason = undefined;
    schedule(renewalTime(new Date(record.issuedAt), new Date(record.expiresAt)), renew);
  }

  async function round(): Promise<void> {
    const renewing = deps.held();
    if (renewing === undefined) return end();
    const asking = unconfirmed;
    if (asking !== undefined) {
      // The text the write went over is gone: a setup or a removal came after it, and won.
      if (renewing.stored !== asking.over) return end();
      const asked = await deps.patch(deps.clustersSecretPath, [keyHolds(cluster, asking.stored)], JSON_PATCH);
      if (stopped) return;
      if (!stillHeld(renewing.stored)) return end();
      if (asked.type === 'ok') {
        unconfirmed = undefined;
        return hold(asking.record, asking.stored);
      }
      if (!testFailed(asked)) return failed(renewing.record.expiresAt, notStored(asked), true);
      // The write had not taken effect, so this try renews as usual.
      unconfirmed = undefined;
    }
    const answer = await deps.request(TOKEN_REQUEST_PATH, tokenRequest(deps.tokenMinutes));
    if (stopped) return;
    if (!stillHeld(renewing.stored)) return end();
    const receivedAt = deps.now();
    // A failure with no HTTP status gets no note: the cluster's own reading already shows it unreachable.
    if (answer.type !== 'ok') return failed(renewing.record.expiresAt, answerReason(answer), answer.type !== 'failed');
    const issued = issuedToken(answer.body, receivedAt);
    if ('refused' in issued) return failed(renewing.record.expiresAt, issued.refused, true);
    const record: R = { ...renewing.record, token: issued.token, issuedAt: receivedAt.toISOString(), expiresAt: issued.expiresAt };
    const stored = storedText(record);
    const written = await deps.patch(deps.clustersSecretPath, renewalPatch(cluster, renewing.stored, stored), JSON_PATCH);
    if (stopped) return;
    // A setup or a removal that changed the key while the patch was out has already replaced or dropped this reading.
    if (!stillHeld(renewing.stored)) return end();
    // 422 while the registry still holds the text renewed: the key holds a text this pod never read, as when the pod
    // restarted soon after a renewal and its mount did not show that write yet, or someone edited the Secret. The new
    // token is dropped and nothing renews again, but the token held is good until its expiry, which still ends with a
    // note that names the Secret.
    if (testFailed(written)) {
      deps.log(logLine('cluster', { event: 'renewal-dropped', cluster }));
      const expiry = new Date(renewing.record.expiresAt);
      return schedule(expiry, () => expire(expiry, `netatlas could not store the new token: the Secret ${secretName} no longer holds the record netatlas read for ${cluster}`));
    }
    if (written.type !== 'ok') {
      // Neither confirmed nor refused: the write may have taken effect, so the next try asks before it mints.
      unconfirmed = { record, stored, over: renewing.stored };
      return failed(renewing.record.expiresAt, notStored(written), true);
    }
    hold(record, stored);
  }

  function renew(): void {
    // A timer that fires while a round is out would send a second TokenRequest, and two rounds would each write.
    if (running) return;
    running = true;
    void round().finally(() => {
      running = false;
    });
  }

  const first = deps.held();
  if (first !== undefined) {
    const when = renewalTime(new Date(first.record.issuedAt), new Date(first.record.expiresAt));
    // A renewal time that passed while netatlas was stopped is renewed at once.
    schedule(new Date(Math.max(when.getTime(), deps.now().getTime())), renew);
  }
  return { stop: end };
}
