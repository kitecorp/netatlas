import type { ConnectionsPoll } from '@/model/connections-status';
import type { FindingsPoll } from '@/model/findings-status';
import { field } from '@/model/is-record';
import { KUBESCAPE_API, recordPath, type RecordRead } from '@/model/kubescape';
import { connectionsData, isShortLivedCopy, PROFILE_TOO_LARGE, profileVersion, readProfile, unreadableProfile, type ProfileRecord } from '@/model/profiles';
import { atMost } from '../at-most';
import { apiServerAnswered, KUBE_MAX_BYTES } from '../kube-request';
import { messageOf } from '../message-of';
import type { ClusterConfig } from '../registry';
import type { KubeAnswer, KubeGet } from './kube-get';
import { repeatAfter } from './repeat';
import type { Source } from './source';

export const FINDINGS_INTERVAL_MS = 60_000;
/** The profiles change only as the node agent learns, in minutes, and a cluster's list of them is long. */
export const CONNECTIONS_INTERVAL_MS = 300_000;
/** Summaries a page asks for; the API server hands the rest after the page's `continue` token. */
export const PAGE_LIMIT = 500;
/**
 * Pages one list may take, 100,000 summaries at PAGE_LIMIT. The cap bounds one page, not a list, and the
 * tokens are Kubescape's own, so a storage that never stops handing new ones must not hold the poll, and
 * the items it gathers, for ever.
 */
export const MAX_PAGES = 200;
/**
 * Profile GETs one poll has in flight. Each answer is parsed whole, up to the 8 MiB cap, and the pod's memory limit is
 * 512Mi, so a cluster's first poll, which GETs every profile, must not ask for all of them at once.
 */
export const PROFILE_GETS_AT_ONCE = 4;

const SUMMARY_KINDS = ['vulnerabilitymanifestsummaries', 'workloadconfigurationscansummaries'] as const;
const PROFILES = 'containerprofiles';

/** Each member of a union without its time. */
type WithoutAt<P> = P extends unknown ? Omit<P, 'at'> : never;
/** What one poll's reads found, before the poll's time is added. */
type FindingsOutcome = WithoutAt<FindingsPoll>;
type ConnectionsOutcome = WithoutAt<ConnectionsPoll>;
/** What kept a list or discovery from being read, for both polls. */
type Miss = Exclude<FindingsOutcome, { kind: 'read' }>;

const NOT_A_LIST: Miss = { kind: 'failed', reason: "the API server's answer was not a list" };
const TOO_LARGE: Miss = { kind: 'failed', reason: `a page of Kubescape's results was larger than ${KUBE_MAX_BYTES / 1024 / 1024} MiB` };
const REPEATED_PAGE: Miss = { kind: 'failed', reason: "Kubescape's API repeated a page" };
const TOO_MANY_PAGES: Miss = { kind: 'failed', reason: `Kubescape's API answered more than ${MAX_PAGES} pages` };

/** Why an answer with this status, which no caller reads as a state of its own, has no result. */
export function statusReason(status: number): string {
  // Kubescape's storage is one pod behind an aggregated API; while it restarts, the API server answers
  // 503 for the group (25 s of them in the trial's upgrade).
  return status === 503 ? "Kubescape's storage did not answer" : apiServerAnswered(status);
}

/** What an answer other than `ok` says about Kubescape, for discovery and for a list alike. */
function missOf(answer: Exclude<KubeAnswer, { type: 'ok' }>): Miss {
  switch (answer.type) {
    case 'too-large':
      return TOO_LARGE;
    case 'failed':
      return { kind: 'failed', reason: answer.reason };
    case 'status':
      if (answer.status === 404) return { kind: 'not-installed' };
      // Discovery may be read by any signed-in identity (Kubernetes's system:discovery role), so a 403
      // comes from a list: the role netatlas runs under does not grant Kubescape's kinds.
      if (answer.status === 403) return { kind: 'forbidden' };
      return { kind: 'failed', reason: statusReason(answer.status) };
  }
}

/** A profile's last read, with the resourceVersion it was read at; kept by the profile's uid. */
interface KeptRead {
  readonly resourceVersion: string;
  readonly read: RecordRead<ProfileRecord>;
}

/**
 * Asks each cluster's Kubescape, beside the cluster reader and independent of it, through the capped GET, on two polls
 * of its own: its two lists of summaries every 60 s (the findings), and its container profiles every 5 minutes (the
 * connections it saw). It lists and never watches: a watch event carries the same emptied body as a plain list, so
 * only a GET or a `fullSpec` list has the summaries' counts. The profiles are listed plainly, for their names and
 * versions, and each one new or written since the last poll is read with a GET of its own, so a poll does not read the
 * whole of every profile again. A failure is a poll the sink shows, and the polling goes on, so the source never
 * reports itself lost. A poll that `stop` aborts sends nothing. Each poll logs a failure when its reason differs from
 * the last one it logged, and again after a poll that did not fail, so a cause that lasts logs one line, not one a minute.
 */
export function kubescapeSource(c: ClusterConfig, get: KubeGet, opts: { every?: number; connectionsEvery?: number; pageLimit?: number } = {}): Source {
  const every = opts.every ?? FINDINGS_INTERVAL_MS;
  const connectionsEvery = opts.connectionsEvery ?? CONNECTIONS_INTERVAL_MS;
  const pageLimit = opts.pageLimit ?? PAGE_LIMIT;
  const profileGet = atMost(PROFILE_GETS_AT_ONCE);
  let kept: ReadonlyMap<string, KeptRead> = new Map();
  let loops: { stop(): Promise<void> }[] = [];

  /**
   * Every item of one kind, page by page, with their size as JSON, or what kept a page from being read. The size is
   * counted on each page's items as it comes, the API server writing them without spaces, so a long list is not
   * written out whole again only to be measured.
   */
  async function list(kind: string, query: string, signal: AbortSignal): Promise<{ items: unknown[]; bytes: number } | Miss> {
    const items: unknown[] = [];
    let bytes = 0;
    const tokens = new Set<string>();
    let token: string | undefined;
    do {
      if (tokens.size === MAX_PAGES) return TOO_MANY_PAGES;
      const next = token === undefined ? '' : `&continue=${encodeURIComponent(token)}`;
      const answer = await get.get(`${KUBESCAPE_API}/${kind}?${query}limit=${pageLimit}${next}`, signal);
      if (answer.type !== 'ok') return missOf(answer);
      const page = field(answer.body, 'items');
      if (!Array.isArray(page)) return NOT_A_LIST;
      for (const item of page) items.push(item);
      bytes += Buffer.byteLength(JSON.stringify(page));
      const cont = field(field(answer.body, 'metadata'), 'continue');
      token = typeof cont === 'string' && cont !== '' ? cont : undefined;
      if (token !== undefined && tokens.has(token)) return REPEATED_PAGE;
      if (token !== undefined) tokens.add(token);
    } while (token !== undefined);
    return { items, bytes };
  }

  /**
   * The kinds Kubescape's API serves. Asked first: a list without netatlas's rule answers 403 whether Kubescape is
   * installed or not, and only discovery tells a cluster without it apart. Asked on every poll, not once, because
   * Kubescape can be installed or removed while netatlas runs.
   */
  async function served(signal: AbortSignal): Promise<{ kinds: ReadonlySet<unknown> } | Miss> {
    const discovery = await get.get(KUBESCAPE_API, signal);
    if (discovery.type !== 'ok') return missOf(discovery);
    const resources = field(discovery.body, 'resources');
    return { kinds: new Set(Array.isArray(resources) ? resources.map((r) => field(r, 'name')) : []) };
  }

  async function readFindings(signal: AbortSignal): Promise<FindingsOutcome> {
    const api = await served(signal);
    if (!('kinds' in api)) return api;
    const absent = SUMMARY_KINDS.find((kind) => !api.kinds.has(kind));
    if (absent) return { kind: 'failed', reason: `Kubescape's API lists no ${absent}` };
    const vulnerabilities = await list('vulnerabilitymanifestsummaries', 'resourceVersion=fullSpec&', signal);
    if (!('items' in vulnerabilities)) return vulnerabilities;
    const configurations = await list('workloadconfigurationscansummaries', 'resourceVersion=fullSpec&', signal);
    if (!('items' in configurations)) return configurations;
    return { kind: 'read', vulnerabilities: vulnerabilities.items, configurations: configurations.items };
  }

  /**
   * One listed profile: its last read when the list names the same write of it, else a GET of it. A failed GET costs
   * that profile alone, which is named as one netatlas cannot read and counted in `failed`; it is asked again on the
   * next poll, while a read, or an answer above the cap, stays what it is until the profile is written again. A GET
   * whose profile is not read and names no template hash takes the list item's, so the model still tells its version.
   */
  async function readListed(item: unknown, signal: AbortSignal, next: Map<string, KeptRead>, failed: { count: number }): Promise<RecordRead<ProfileRecord>> {
    const listed = readProfile(item);
    const record = listed.kind === 'read' ? listed.value.record : listed.record;
    // Only an item that is not a record at all names no profile to ask for.
    if (record === null) return listed;
    const version = profileVersion(item);
    if (!version) return unreadableProfile(item, 'it has no metadata.uid or no metadata.resourceVersion');
    const last = kept.get(version.uid);
    if (last?.resourceVersion === version.resourceVersion) {
      next.set(version.uid, last);
      return last.read;
    }
    const answer = await profileGet(() => get.get(recordPath(PROFILES, record), signal));
    const keep = (read: RecordRead<ProfileRecord>) => {
      next.set(version.uid, { resourceVersion: version.resourceVersion, read });
      return read;
    };
    switch (answer.type) {
      case 'ok': {
        const read = readProfile(answer.body);
        const listedHash = listed.kind === 'read' ? listed.value.templateHash : listed.templateHash;
        return keep(read.kind === 'read' || read.templateHash !== undefined || !listedHash ? read : { ...read, templateHash: listedHash });
      }
      case 'too-large':
        return keep(unreadableProfile(item, PROFILE_TOO_LARGE));
      case 'status':
        failed.count += 1;
        return unreadableProfile(item, statusReason(answer.status));
      case 'failed':
        failed.count += 1;
        return unreadableProfile(item, answer.reason);
    }
  }

  /** The warning of the last connections poll whose GETs of profiles failed, which its outcome does not carry. */
  let failedGets: string | undefined;

  async function readConnections(signal: AbortSignal): Promise<ConnectionsOutcome> {
    const api = await served(signal);
    if (!('kinds' in api)) return api;
    // Kubescape's API without the kind keeps no connections this release reads; the page names the chart it was tested with.
    if (!api.kinds.has(PROFILES)) return { kind: 'not-served' };
    const started = performance.now();
    // A plain list, without resourceVersion=fullSpec: storage then reads each profile's metadata alone, which is all the
    // list is for, where a fullSpec list would load every profile whole on every poll.
    failedGets = undefined;
    const listed = await list(PROFILES, '', signal);
    if (!('items' in listed)) return listed;
    // What the list read, for sizing a poll; reported, never shown.
    const read = { bytes: listed.bytes, ms: Math.round(performance.now() - started) };
    // While a profile learns, storage lists short-lived copies of it beside it, which carry no record of their own.
    const profiles = listed.items.filter((item) => !isShortLivedCopy(item));
    const next = new Map<string, KeptRead>();
    const failed = { count: 0 };
    const reads = await Promise.all(profiles.map((item) => readListed(item, signal, next, failed)));
    if (failed.count) failedGets = failed.count === 1 ? 'the GET of 1 profile failed' : `the GETs of ${failed.count} profiles failed`;
    // A poll that stop aborted read some of the profiles but not all, so it keeps nothing. Only the profiles this list
    // named are kept, so a profile deleted is not kept for ever.
    if (!signal.aborted) kept = next;
    return { kind: 'read', data: connectionsData(reads, read) };
  }

  /**
   * Polls `read` every `interval` ms, sending each outcome with its time; `name` heads its warnings. A read that is not
   * a failure may still warn of what it read in part (`warning`), by the same rule: once per text, again after a poll
   * with nothing to warn of.
   */
  function poll<O extends { readonly kind: string; readonly reason?: string }>(
    name: string,
    interval: number,
    read: (signal: AbortSignal) => Promise<O>,
    send: (outcome: O, at: Date) => void,
    warning: () => string | undefined = () => undefined,
  ) {
    let warned: string | undefined;
    const warn = (text: string) => {
      if (text === warned) return;
      warned = text;
      console.warn(`netatlas: ${name} for ${c.name}: ${text}`);
    };
    return repeatAfter(interval, async (signal) => {
      const at = new Date();
      try {
        const outcome = await read(signal);
        if (signal.aborted) return;
        // Only a failure carries a reason.
        const text = outcome.reason ?? warning();
        if (text !== undefined) warn(text);
        else warned = undefined;
        send(outcome, at);
      } catch (err) {
        // A listener of the sink that throws; the next poll still comes.
        warn(`the poll failed: ${messageOf(err)}`);
      }
    });
  }

  return {
    label: 'Kubescape',
    async start(sink) {
      loops = [
        poll('findings', every, readFindings, (outcome, at) => sink.update({ kind: 'findings', poll: { ...outcome, at } })),
        poll('connections', connectionsEvery, readConnections, (outcome, at) => sink.update({ kind: 'connections', poll: { ...outcome, at } }), () => failedGets),
      ];
    },
    async stop() {
      await Promise.all(loops.map((loop) => loop.stop()));
    },
  };
}
