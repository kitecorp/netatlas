import type { FindingsPoll } from '@/model/findings-status';
import { field } from '@/model/is-record';
import { KUBESCAPE_API } from '@/model/kubescape';
import { messageOf } from '../message-of';
import type { ClusterConfig } from '../registry';
import { KUBE_GET_MAX_BYTES, type KubeAnswer, type KubeGet } from './kube-get';
import { repeatAfter } from './repeat';
import type { Source } from './source';

export const FINDINGS_INTERVAL_MS = 60_000;
/** Summaries a page asks for; the API server hands the rest after the page's `continue` token. */
export const PAGE_LIMIT = 500;
/**
 * Pages one list may take, 100,000 summaries at PAGE_LIMIT. The cap bounds one page, not a list, and the
 * tokens are Kubescape's own, so a storage that never stops handing new ones must not hold the poll, and
 * the items it gathers, for ever.
 */
export const MAX_PAGES = 200;

const SUMMARY_KINDS = ['vulnerabilitymanifestsummaries', 'workloadconfigurationscansummaries'] as const;

/** Each member of a union without its time. */
type WithoutAt<P> = P extends unknown ? Omit<P, 'at'> : never;
/** What one poll's reads found, before the poll's time is added. */
type Outcome = WithoutAt<FindingsPoll>;
type Miss = Exclude<Outcome, { kind: 'read' }>;

const NOT_A_LIST: Miss = { kind: 'failed', reason: "the API server's answer was not a list" };
const TOO_LARGE: Miss = { kind: 'failed', reason: `a page of Kubescape's results was larger than ${KUBE_GET_MAX_BYTES / 1024 / 1024} MiB` };
const REPEATED_PAGE: Miss = { kind: 'failed', reason: "Kubescape's API repeated a page" };
const TOO_MANY_PAGES: Miss = { kind: 'failed', reason: `Kubescape's API answered more than ${MAX_PAGES} pages` };

/** Why an answer with this status, which no caller reads as a state of its own, has no result. */
export function statusReason(status: number): string {
  // Kubescape's storage is one pod behind an aggregated API; while it restarts, the API server answers
  // 503 for the group (25 s of them in the trial's upgrade).
  return status === 503 ? "Kubescape's storage did not answer" : `the API server answered ${status}`;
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

/**
 * Asks each cluster's Kubescape for its two lists of summaries every 60 s, beside the cluster reader
 * and independent of it, through the capped GET. It lists and never watches: a watch event carries the
 * same emptied body as a plain list, so only a GET or a `fullSpec` list has the counts. A failure is a
 * poll the sink shows, and the polling goes on, so the source never reports itself lost. A poll that
 * `stop` aborts sends nothing. A failure is logged when its reason differs from the last one logged, and
 * again after a poll that did not fail, so a cause that lasts logs one line, not one a minute.
 */
export function kubescapeSource(c: ClusterConfig, get: KubeGet, opts: { every?: number; pageLimit?: number } = {}): Source {
  const every = opts.every ?? FINDINGS_INTERVAL_MS;
  const pageLimit = opts.pageLimit ?? PAGE_LIMIT;
  let warned: string | undefined;
  const warn = (text: string) => {
    if (text === warned) return;
    warned = text;
    console.warn(`netatlas: findings for ${c.name}: ${text}`);
  };
  let loop: { stop(): Promise<void> } | undefined;

  /** Every item of one kind, page by page, or what kept a page from being read. */
  async function list(kind: (typeof SUMMARY_KINDS)[number], signal: AbortSignal): Promise<{ items: unknown[] } | Miss> {
    const items: unknown[] = [];
    const tokens = new Set<string>();
    let token: string | undefined;
    do {
      if (tokens.size === MAX_PAGES) return TOO_MANY_PAGES;
      const next = token === undefined ? '' : `&continue=${encodeURIComponent(token)}`;
      const answer = await get.get(`${KUBESCAPE_API}/${kind}?resourceVersion=fullSpec&limit=${pageLimit}${next}`, signal);
      if (answer.type !== 'ok') return missOf(answer);
      const page = field(answer.body, 'items');
      if (!Array.isArray(page)) return NOT_A_LIST;
      for (const item of page) items.push(item);
      const cont = field(field(answer.body, 'metadata'), 'continue');
      token = typeof cont === 'string' && cont !== '' ? cont : undefined;
      if (token !== undefined && tokens.has(token)) return REPEATED_PAGE;
      if (token !== undefined) tokens.add(token);
    } while (token !== undefined);
    return { items };
  }

  async function read(signal: AbortSignal): Promise<Outcome> {
    // Discovery first: a list without netatlas's rule answers 403 whether Kubescape is installed or not,
    // and only discovery tells a cluster without it apart. Asked on every poll, not once, because
    // Kubescape can be installed or removed while netatlas runs.
    const discovery = await get.get(KUBESCAPE_API, signal);
    if (discovery.type !== 'ok') return missOf(discovery);
    const resources = field(discovery.body, 'resources');
    const names = new Set(Array.isArray(resources) ? resources.map((r) => field(r, 'name')) : []);
    const absent = SUMMARY_KINDS.find((kind) => !names.has(kind));
    if (absent) return { kind: 'failed', reason: `Kubescape's API lists no ${absent}` };
    const vulnerabilities = await list('vulnerabilitymanifestsummaries', signal);
    if (!('items' in vulnerabilities)) return vulnerabilities;
    const configurations = await list('workloadconfigurationscansummaries', signal);
    if (!('items' in configurations)) return configurations;
    return { kind: 'read', vulnerabilities: vulnerabilities.items, configurations: configurations.items };
  }

  return {
    label: 'Kubescape',
    async start(sink) {
      loop = repeatAfter(every, async (signal) => {
        const at = new Date();
        try {
          const outcome = await read(signal);
          if (signal.aborted) return;
          if (outcome.kind === 'failed') warn(outcome.reason);
          else warned = undefined;
          sink.update({ kind: 'findings', poll: { ...outcome, at } });
        } catch (err) {
          // A listener of the sink that throws; the next poll still comes.
          warn(`the poll failed: ${messageOf(err)}`);
        }
      });
    },
    async stop() {
      await loop?.stop();
    },
  };
}
