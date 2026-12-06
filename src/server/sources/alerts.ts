import { AHEAD_MS, datedAhead, readAlertLine, type Alert } from '@/model/alerts';
import {
  DAY_MS,
  keepGone,
  keptWithinDay,
  mergeMisses,
  newestKept,
  NO_MISSES,
  withGap,
  withUnread,
  type AgentRead,
  type AgentState,
  type AlertsPoll,
  type Gap,
  type GoneNode,
  type NodeMisses,
  type RulesRead,
} from '@/model/alerts-status';
import { field, text } from '@/model/is-record';
import {
  BACK_TAIL_LINES,
  firstRequest,
  isoOf,
  LOG_LIMIT_BYTES,
  logPath,
  nextRequest,
  readLog,
  wentBack,
  type LogCursor,
  type LogLine,
  type LogRead,
  type LogRequest,
} from '@/model/node-agent-log';
import { bindingsOf, itemsOf, rulesOf } from '@/model/runtime-rules';
import { atMost } from '../at-most';
import { answerReason, apiServerAnswered, type KubeTextAnswer } from '../kube-request';
import type { ClusterConfig } from '../registry';
import type { KubeAnswer, KubeGet, KubeTextGet } from './kube-get';
import { NOT_A_LIST_REASON, pagedList, type PagedList } from './paged-list';
import { repeatAfter } from './repeat';
import type { Source } from './source';

/** A poll a minute: what the node agent detected shows within a minute, and each node agent's log is asked once in it. */
export const ALERTS_INTERVAL_MS = 60_000;
/**
 * Log GETs netatlas has in flight at once, for every cluster together. Each answer may hold 5 MiB as it comes and about
 * as much again as decoded text, and the pod's memory limit is 512Mi, so the bound is one for the process: a bound per
 * cluster would let a netatlas that reads many clusters of many nodes hold many logs at once.
 */
export const LOG_GETS_AT_ONCE = 4;

/** The one bound of the process on log GETs, which every alerts source shares unless it is given its own. */
const LOG_GETS = atMost(LOG_GETS_AT_ONCE);
/** The labels Kubescape's chart gives every node agent DaemonSet's pods, which detectNodeAgent reads too. */
export const NODE_AGENT_SELECTOR = 'app.kubernetes.io/part-of=kubescape,app.kubernetes.io/component=node-agent';
/** Node agent pods a page of their list asks for: far under the 8 MiB cap of one answer, which one list of all fails. */
export const POD_PAGE_LIMIT = 100;
/** Pages the node agent list may take: 5,000 node agents, one per node, and Kubernetes is made for at most 5,000 nodes. */
export const POD_MAX_PAGES = 50;
/**
 * The most node agent pods one listing may hold, and the most nodes kept after their pod is gone. An API server that
 * keeps to the page size never lists more; one that ignores it could fit tens of thousands of small pods into one page,
 * each then a read and kept state.
 */
const MOST_NODE_AGENTS = POD_PAGE_LIMIT * POD_MAX_PAGES;
/**
 * The most bytes the JSON of one listing's items may come to, so what a poll reads and parses from an API server is
 * bounded: 5,000 node agent pods of about 26 KB each, where a pod with its spec, status and managed fields is likely 10
 * to 20 KB.
 */
const POD_LIST_MAX_BYTES = 128 * 1024 * 1024;

/** The node agent container that ran before the running one, with its start and end as the API server wrote them. */
export interface EndedContainer {
  readonly startedAt: string;
  readonly finishedAt: string;
}

/** A node agent pod as a poll lists it. */
export interface NodeAgentPod {
  readonly uid: string;
  readonly name: string;
  readonly node: string;
  readonly phase: string;
  /** When the running node agent container started; null while it does not run. */
  readonly runningSince: string | null;
  readonly lastTerminated: EndedContainer | null;
  /** How often the node agent container restarted, as the API server counts; null when it does not say. */
  readonly restarts: number | null;
}

const NO_NODE = 'no node yet';
/** Why the log before a restart was not read when the pod lists no node agent container that ended. */
const NO_ENDED_CONTAINER = 'the pod does not name the container that ran before';
const RULES_PATH = '/apis/kubescape.io/v1/rules';
// The binding kind is cluster-scoped or namespaced by which CRD Kubescape's chart installed; this path lists either.
const BINDINGS_PATH = '/apis/kubescape.io/v1/runtimerulealertbindings';

/** The start times and restart count of a pod's node agent container; another container's are not the node agent's. */
function startTimesOf(item: unknown): Pick<NodeAgentPod, 'runningSince' | 'lastTerminated' | 'restarts'> {
  const statuses = field(field(item, 'status'), 'containerStatuses');
  const agent = (Array.isArray(statuses) ? statuses : []).find((s) => field(s, 'name') === 'node-agent');
  const ended = field(field(agent, 'lastState'), 'terminated');
  const startedAt = text(field(ended, 'startedAt'));
  const finishedAt = text(field(ended, 'finishedAt'));
  const restarts = field(agent, 'restartCount');
  return {
    runningSince: text(field(field(field(agent, 'state'), 'running'), 'startedAt')) ?? null,
    lastTerminated: startedAt !== undefined && finishedAt !== undefined ? { startedAt, finishedAt } : null,
    restarts: typeof restarts === 'number' ? restarts : null,
  };
}

/**
 * The pods of a pod list that are Kubescape's node agent: owned by a DaemonSet, with a container named node-agent. The
 * labels alone do not tell: any pod in Kubescape's namespace may wear them, and the log of a pod that is not the node
 * agent may hold anything.
 */
export function nodeAgentPodsOf(list: unknown): NodeAgentPod[] {
  return nodeAgentPodsAmong(itemsOf(list));
}

/**
 * Each pod once, the first of a uid kept. The pages of one list are one snapshot, so a uid that comes twice is the first
 * pod's: a cursor is kept by uid, and two reads of one log in a poll would send its alerts twice.
 */
function firstOfEachUid(pods: readonly NodeAgentPod[]): NodeAgentPod[] {
  const seen = new Set<string>();
  return pods.filter((pod) => {
    if (seen.has(pod.uid)) return false;
    seen.add(pod.uid);
    return true;
  });
}

/** The node agent pods among a list's items, each uid once. */
function nodeAgentPodsAmong(items: readonly unknown[]): NodeAgentPod[] {
  const pods = items.flatMap((item): NodeAgentPod[] => {
    const metadata = field(item, 'metadata');
    const uid = text(field(metadata, 'uid'));
    const name = text(field(metadata, 'name'));
    const owners = field(metadata, 'ownerReferences');
    const controller = (Array.isArray(owners) ? owners : []).find((o) => field(o, 'controller') === true);
    const containers = field(field(item, 'spec'), 'containers');
    const runsAgent = (Array.isArray(containers) ? containers : []).some((c) => field(c, 'name') === 'node-agent');
    if (uid === undefined || name === undefined || field(controller, 'kind') !== 'DaemonSet' || !runsAgent) return [];
    return [
      {
        uid,
        name,
        node: text(field(field(item, 'spec'), 'nodeName')) ?? NO_NODE,
        // The API server writes a phase on every pod; Unknown is its own word for a pod whose state it cannot tell.
        phase: text(field(field(item, 'status'), 'phase')) ?? 'Unknown',
        ...startTimesOf(item),
      },
    ];
  });
  return firstOfEachUid(pods);
}

/** Each member of a union without its time. */
type WithoutAt<P> = P extends unknown ? Omit<P, 'at'> : never;

/**
 * What the source keeps of one node agent pod between polls: where its log was last read, which container that was, and
 * whether it still has lines to read. What its reads could not show is its node's, not its own.
 */
interface PodKept {
  readonly cursor: LogCursor | null;
  /**
   * The cursor from before the last read, when that read was from a time and did not find its place, for one poll: the
   * container may have restarted between the list and that read, which then read the new container's lines, and the end
   * of the one before is read from here at the next poll.
   */
  readonly held: LogCursor | null;
  readonly runningSince: string | null;
  readonly waiting: boolean;
}

const FRESH: PodKept = { cursor: null, held: null, runningSince: null, waiting: false };

/** What the source keeps between polls, replaced whole only by a poll that listed the node agents. */
interface Kept {
  readonly pods: ReadonlyMap<string, PodKept>;
  readonly nodes: ReadonlyMap<string, NodeMisses>;
  readonly gone: readonly GoneNode[];
}

const NOTHING_KEPT: Kept = { pods: new Map(), nodes: new Map(), gone: [] };

/** A time the API server wrote, as an ISO time; `fallback`'s when it is not one, so what it dates is not dropped early. */
function isoAt(written: string, fallback: number): string {
  const ms = Date.parse(written);
  return new Date(Number.isNaN(ms) ? fallback : ms).toISOString();
}

/** The read after `cursor`: the last 24 hours when there is none. */
const requestAfter = (cursor: LogCursor | null, pollAt: number): LogRequest => (cursor === null ? firstRequest(pollAt) : nextRequest(cursor));

const addGap = (misses: NodeMisses, gap: Gap): NodeMisses => ({ ...misses, gaps: withGap(misses.gaps, gap) });

/**
 * The lines a read took, into the alerts of node `node` and what the read adds to that node's misses. An alert dated more
 * than AHEAD_MS after `answeredAt`, the clock when the answer arrived, is left out and counted, so one line cannot hold a
 * place among the alerts kept, and a node that keeps good time is not blamed for the minutes the poll's reads took.
 */
function takeLines(misses: NodeMisses, lines: readonly LogLine[], node: string, answeredAt: number): { alerts: Alert[]; misses: NodeMisses } {
  const alerts: Alert[] = [];
  let added = misses;
  for (const line of lines) {
    const fields = readAlertLine(line.text);
    if (fields.kind === 'unread') added = { ...added, unread: withUnread(added.unread, { field: fields.field, count: 1, newest: isoOf(line.at) }) };
    if (fields.kind !== 'alert') continue;
    if (datedAhead(fields.alert.at, answeredAt)) added = mergeMisses(added, { ...NO_MISSES, ahead: { count: 1, newest: new Date(answeredAt).toISOString() } });
    else alerts.push({ ...fields.alert, node });
  }
  return { alerts, misses: added };
}

/**
 * The missed part of a read of the newest lines that took lines without the cursor's place: the newest lines may not
 * reach back to it. Their number says nothing: the kubelet counts the newest lines by the records of its file, joins a
 * line split into several records, and leaves out a record still being written, so an answer can hold fewer lines
 * without reaching the start of the log. It is dated at the later of the newest time read before the read (`highest`)
 * and the clock when the answer arrived: lines written before the clock went back are dated up to the step, so the first
 * line taken can be earlier than lines that were missed. It is never dated later than AHEAD_MS after the clock when the
 * answer arrived: every line missed was written before that answer, and an alert dated later than that is left out as
 * dated ahead, so a node whose clock ran far ahead does not keep its counts short for as long as it had run ahead.
 */
function tailMiss(read: LogRead, kind: LogRequest['kind'], highest: bigint, answeredAt: number): Gap | null {
  if (kind !== 'tail' || read.found || read.lines.length === 0) return null;
  const at = Math.min(Math.max(Date.parse(isoOf(highest)), answeredAt), answeredAt + AHEAD_MS);
  return { cause: 'clock-back', at: new Date(at).toISOString() };
}

/**
 * What a read of the running container adds to its node's misses: a skipped second, dated at its last millisecond, so
 * the 24 hours counted hold it until the whole second has left them, and the missed part of a read of the newest lines.
 */
function afterRead(misses: NodeMisses, read: LogRead, kind: LogRequest['kind'], highest: bigint, answeredAt: number): NodeMisses {
  let added = misses;
  if (read.skipped !== null && read.cursor !== null) added = addGap({ ...added, skipped: added.skipped + 1 }, { cause: 'skip', at: isoOf(read.cursor.at - 1n) });
  const missed = tailMiss(read, kind, highest, answeredAt);
  return missed === null ? added : addGap(added, missed);
}

/** Why a listing that passed a bound of its walk could not be read, by the bound. */
const TOO_MANY: Readonly<Record<Extract<PagedList, { kind: 'too-many' }>['of'], string>> = {
  pages: `the API server answered more than ${POD_MAX_PAGES} pages`,
  bytes: `the API server's pages of node agents came to more than ${POD_LIST_MAX_BYTES / (1024 * 1024)} MiB`,
  items: `the API server listed more than ${MOST_NODE_AGENTS.toLocaleString('en-US')} node agents`,
};

/** Why one node agent list could not be read, for the banner and the log. */
function listingReason(listed: Exclude<PagedList, { kind: 'items' }>): string {
  switch (listed.kind) {
    case 'answer':
      return answerReason(listed.answer);
    case 'not-a-list':
      return NOT_A_LIST_REASON;
    case 'repeated':
      return 'the API server repeated a page';
    case 'too-many':
      return TOO_MANY[listed.of];
  }
}

/** One kind of Kubescape's runtime rules as listed: its items, or why it could not be read. A kind not served holds nothing. */
type KindRead = { readonly body: unknown; readonly served: boolean } | { readonly forbidden: true } | { readonly reason: string };

function kindRead(answer: KubeAnswer): KindRead {
  if (answer.type === 'ok') return { body: answer.body, served: true };
  if (answer.type === 'status' && answer.status === 404) return { body: null, served: false };
  if (answer.type === 'status' && answer.status === 403) return { forbidden: true };
  return { reason: answerReason(answer) };
}

/** What one poll found of the rules and the bindings: a refusal of either is the role's, else the first failure. */
function rulesReadOf(rules: KindRead, bindings: KindRead): RulesRead {
  if ('forbidden' in rules || 'forbidden' in bindings) return { kind: 'forbidden' };
  if ('reason' in rules) return { kind: 'failed', reason: rules.reason };
  if ('reason' in bindings) return { kind: 'failed', reason: bindings.reason };
  // Only the rules kind says whether runtime detection can be set up here at all.
  return { kind: 'read', served: rules.served, rules: rulesOf(rules.body), bindings: bindingsOf(bindings.body) };
}

/** The state of a log read that was not answered with text: refused by the role, or failed with the reason. */
const unansweredState = (answer: Exclude<KubeTextAnswer, { type: 'text' }>): AgentState =>
  answer.type === 'status' && answer.status === 403 ? { state: 'refused' } : { state: 'failed', reason: answerReason(answer) };

/** Whether the kubelet cut an answer at limitBytes, from the bytes that came: the decoded text can be longer. */
const reachedLimit = (answer: Extract<KubeTextAnswer, { type: 'text' }>): boolean => answer.bytes >= LOG_LIMIT_BYTES;

/**
 * Whether a pod netatlas has not read yet has an ended node agent container whose log may hold lines of the 24 hours the
 * page counts: one that finished at or after the start of them.
 */
const endedWithinDay = (ended: EndedContainer, pollAt: number): boolean => Date.parse(ended.finishedAt) >= pollAt - DAY_MS;

/**
 * Whether the first read of a pod keeps a missed part at the start of its ended container: only when that container
 * started within the 24 hours and the pod restarted it more than once, or does not say how often, can containers before
 * it hold lines of the 24 hours, and the kubelet keeps none of them.
 */
const restartsOnFirstRead = (pod: NodeAgentPod, ended: EndedContainer, pollAt: number): boolean =>
  Date.parse(ended.startedAt) >= pollAt - DAY_MS && (pod.restarts === null || pod.restarts >= 2);

/**
 * What the poll keeps of one node agent pod's read until the poll ends: its state, what the source keeps of the pod
 * after, and what it added to its node's misses. Its alerts are not among them: the read hands them to the poll's list
 * of the newest alerts as it ends, so a poll of many nodes does not hold every alert it read until its end.
 */
interface PodRead {
  readonly state: AgentState;
  readonly after: PodKept;
  readonly misses: NodeMisses;
}

/**
 * Reads what each cluster's Kubescape node agents detected, from their own logs, beside the cluster reader and the
 * Kubescape source and independent of both, every `every` ms: it lists the node agent pods in `namespace`, Kubescape's,
 * `pageLimit` a page (POD_PAGE_LIMIT unless given), reads each running one's log (the last 24 hours first, then from the
 * last line read), at most LOG_GETS_AT_ONCE at once for every source together (or as `limiter` bounds them), and lists
 * Kubescape's rules and rule bindings. Each poll sends what it read, at most the newest ALERTS_KEPT alerts; the store
 * keeps the alerts. The source keeps each listed pod's cursor by the pod's uid, so a pod replaced starts its own log
 * afresh, and what may make a node's counts short by the node, so a pod replaced on its node keeps it; a node no pod is
 * listed on any more is kept while that is within the 24 hours, at most MOST_NODE_AGENTS of them. Only a poll that listed
 * the node agents replaces what is kept. A failure is a poll the sink shows, and the polling goes on, so the source never
 * reports itself lost. A poll that `stop` aborts sends nothing and keeps nothing. Every poll reads the clock at its start
 * and again as each answer arrives, through `now`.
 *
 * A line of the log can hold anything a process was started with, so `log` gets only `netatlas: alerts for <cluster>:
 * <reason>`, built from statuses and error codes: never a line, a field of one or a count by field. Each reason is
 * logged when it is new, so a cause that lasts logs one line, not one a minute.
 */
export function alertsSource(
  c: ClusterConfig,
  get: KubeGet,
  textGet: KubeTextGet,
  opts: {
    namespace: string;
    every?: number;
    log?: (line: string) => void;
    now?: () => Date;
    limiter?: <T>(run: () => Promise<T>) => Promise<T>;
    pageLimit?: number;
  },
): Source {
  const { namespace } = opts;
  const every = opts.every ?? ALERTS_INTERVAL_MS;
  const pageLimit = opts.pageLimit ?? POD_PAGE_LIMIT;
  const log = opts.log ?? ((line: string) => console.warn(line));
  const now = opts.now ?? (() => new Date());
  const clock = (): number => now().getTime();
  const logGet = opts.limiter ?? LOG_GETS;
  const podsPath = `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods?labelSelector=${encodeURIComponent(NODE_AGENT_SELECTOR)}`;
  const podPath = (name: string) => `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(name)}`;
  let kept: Kept = NOTHING_KEPT;
  /** The reasons the last poll logged, each as its line. */
  let logged: ReadonlySet<string> = new Set();
  let loop: { stop(): Promise<void> } | undefined;

  /** One read of `pod`'s log, with the clock when its answer arrived. */
  async function askLog(pod: NodeAgentPod, request: LogRequest, previous: boolean, signal: AbortSignal): Promise<{ answer: KubeTextAnswer; at: number }> {
    const answer = await logGet(() => textGet.get(logPath(namespace, pod.name, request, previous), signal));
    return { answer, at: clock() };
  }

  /**
   * The pod asked again after the log of its container before a restart was read, to see whether the log read was the
   * right one: another running start than the list's means it restarted again meanwhile, and the lines lost are of a
   * container that ended before that start; no running container leaves it unknown, from when the pod answered. A pod
   * that is not answered leaves it unknown too, with the API server's reason. The answer is news only where it differs
   * from the list: a pod listed with no running container whose answer names none, and the same ended container, has not
   * restarted meanwhile. One whose answer names another ended container ran a container between the list and the read,
   * and the kubelet keeps only the newer one, so the log read may not be the one the list named. An answer whose body is
   * no node agent pod (one its DaemonSet no longer owns, say) is taken as naming no running container, which says more
   * than netatlas knows.
   */
  async function podGetMiss(pod: NodeAgentPod, signal: AbortSignal, reasons: string[]): Promise<Gap | null> {
    const asked = await get.get(podPath(pod.name), signal);
    const askedAt = clock();
    if (asked.type !== 'ok') {
      const reason = answerReason(asked);
      reasons.push(`the pod ${pod.name}: ${reason}`);
      return { cause: 'pod-get-failed', at: new Date(askedAt).toISOString(), reason };
    }
    const now = nodeAgentPodsAmong([asked.body])[0];
    const runningNow = now?.runningSince ?? null;
    const endedNow = now?.lastTerminated?.startedAt ?? null;
    const sameEnded = endedNow === (pod.lastTerminated?.startedAt ?? null);
    if (runningNow === pod.runningSince && (runningNow !== null || sameEnded)) return null;
    if (runningNow === null) return { cause: 'restart-during-read', at: new Date(askedAt).toISOString() };
    return { cause: 'restart-during-read', at: isoAt(runningNow, askedAt) };
  }

  /**
   * The container that ran before `pod`'s running one, read once: after a restart, or at the first read of a pod whose
   * ended container finished within the 24 hours (`first`), from 24 hours back. The kubelet keeps one ended container, so
   * the poll after, which lists the same start time, does not read it again. After a restart, when the container read
   * last is not the one that ended last, it restarted more than once, and its lines may be missed from the start of the
   * one that ended last back. Returns the cursor the running container is read on from.
   *
   * When the last read did not find its place, the container may have restarted before that read, which then read the
   * new container's lines; or the kubelet moved the log to a new file the read before did not see. The log is asked from
   * the cursor before that read and read first after the cursor the last read left: when that place is in the answer, the
   * log moved, the lines after it are new, and the running container is read on from where this read ends. When it is
   * not, the last read was of the new container: the answer is read again after the earlier cursor, and the running
   * container is read on from the cursor the last read left, which stands among its lines. Asked from the earlier
   * cursor, the read takes that cursor's floor and margin as they stood a poll ago, a guess on a log that is not read
   * again: what an answer cut at the limit leaves after the cut is not read, and the cut's missed part says so.
   *
   * Its alerts go to `keep` as soon as its lines are taken, before the pod is asked: the pod's GET is not one of the
   * LOG_GETS_AT_ONCE log reads, so alerts held while it waits would have no bound. A GET that fails keeps its own missed
   * part and drops no alert, so the order changes nothing that is sent.
   */
  async function readPrevious(
    pod: NodeAgentPod,
    ended: EndedContainer,
    before: PodKept,
    first: boolean,
    pollAt: number,
    signal: AbortSignal,
    reasons: string[],
    keep: (alerts: readonly Alert[]) => void,
  ): Promise<{ misses: NodeMisses; cursor: LogCursor | null }> {
    const restarts = first ? restartsOnFirstRead(pod, ended, pollAt) : ended.startedAt !== before.runningSince;
    let misses = restarts ? addGap(NO_MISSES, { cause: 'restarts', at: isoAt(ended.startedAt, pollAt) }) : NO_MISSES;
    const endedAt = isoAt(ended.finishedAt, pollAt);
    const request = requestAfter(before.held ?? before.cursor, pollAt);
    const { answer, at } = await askLog(pod, request, true, signal);
    if (answer.type !== 'text') {
      const reason = answerReason(answer);
      reasons.push(`the log of ${pod.name} before its container restarted: ${reason}`);
      return { misses: addGap(misses, { cause: 'previous-failed', at: endedAt, reason }), cursor: before.cursor };
    }
    const limit = reachedLimit(answer);
    const own = readLog(answer.text, before.cursor, limit, request.kind);
    const held = before.held !== null && !own.found ? before.held : null;
    const read = held === null ? own : readLog(answer.text, held, limit, request.kind);
    const taken = takeLines(misses, read.lines, pod.node, at);
    keep(taken.alerts);
    const missed = tailMiss(read, request.kind, (held ?? before.cursor)?.highest ?? 0n, at);
    misses = missed === null ? taken.misses : addGap(taken.misses, missed);
    if (limit) misses = addGap(misses, { cause: 'previous-cut', at: endedAt });
    const during = await podGetMiss(pod, signal, reasons);
    if (during !== null) misses = addGap(misses, during);
    return { misses, cursor: held === null ? read.cursor : before.cursor };
  }

  /**
   * One running node agent pod's read. A read since the cursor that brings nothing new asks for the newest line: dated
   * before what such a read returns, it shows the clock went back, and the newest lines are read in the same poll.
   *
   * Its alerts go to `keep` as each answer is read, never gathered for the end of the read: a read can wait for the
   * limiter between its answers, and alerts held while it waits would not be bounded by the log reads at once. Only this
   * comment holds the order; no row can see when alerts are handed over within a poll.
   */
  async function readPod(
    pod: NodeAgentPod,
    before: PodKept,
    pollAt: number,
    signal: AbortSignal,
    reasons: string[],
    keep: (alerts: readonly Alert[]) => void,
  ): Promise<PodRead> {
    let misses = NO_MISSES;
    // A pod that names no running container keeps the start of the container read last: the start the list named at
    // the last read, or after a first read of the ended container, that container's start. So the next container that
    // runs is seen as a restart, and the one that ended before it is read.
    let after: PodKept = { ...before, held: null, runningSince: pod.runningSince ?? before.runningSince };
    const restarted = before.runningSince !== null && pod.runningSince !== null && pod.runningSince !== before.runningSince;
    const ended = pod.lastTerminated;
    const first = before.cursor === null && before.runningSince === null && ended !== null && endedWithinDay(ended, pollAt);
    if (ended !== null && (restarted || first)) {
      const previous = await readPrevious(pod, ended, before, first, pollAt, signal, reasons, keep);
      misses = previous.misses;
      after = { ...after, cursor: previous.cursor, runningSince: after.runningSince ?? (first ? ended.startedAt : null) };
    } else if (restarted) {
      // With no ended container named, a log asked with previous=true could be any container's, so none is asked, and
      // what the container read last wrote after the cursor may be missed, up to the new container's start.
      misses = addGap(misses, { cause: 'previous-failed', at: isoAt(pod.runningSince, pollAt), reason: NO_ENDED_CONTAINER });
    }

    const take = (read: LogRead, kind: LogRequest['kind'], from: LogCursor | null, answeredAt: number) => {
      const taken = takeLines(misses, read.lines, pod.node, answeredAt);
      keep(taken.alerts);
      misses = afterRead(taken.misses, read, kind, from?.highest ?? 0n, answeredAt);
      after = { ...after, cursor: read.cursor, waiting: read.limitReached && read.skipped === null };
    };
    const done = (state: AgentState): PodRead => ({ state, after, misses });

    const from = after.cursor;
    const request = requestAfter(from, pollAt);
    const { answer, at } = await askLog(pod, request, false, signal);
    if (answer.type !== 'text') return done(unansweredState(answer));
    const read = readLog(answer.text, from, reachedLimit(answer), request.kind);
    take(read, request.kind, from, at);
    // From a cursor at a second boundary (after a skip, or after the reads moved to a cut line's second) the read has no
    // line to find, and takes whatever it gets as its place, the new container's lines too: it cannot tell either. One
    // that took no line either did not move, or moved past a second it could not hold, which a read from before it would
    // only meet again.
    const boundary = from !== null && from.seenAt === 0 && read.lines.length > 0;
    if (request.kind === 'since' && from !== null && (!read.found || boundary)) after = { ...after, held: from };
    if (request.kind !== 'since' || read.lines.length > 0 || read.cursor === null) return done({ state: 'read' });

    // A newest line that is not answered with text is neither logged nor shown: while the clock is back and every probe
    // fails, each poll reads nothing new and the node agent counts as read.
    const probe = await askLog(pod, { kind: 'tail', lines: 1 }, false, signal);
    if (probe.answer.type !== 'text' || !wentBack(probe.answer.text, read.cursor)) return done({ state: 'read' });
    const back = await askLog(pod, { kind: 'tail', lines: BACK_TAIL_LINES }, false, signal);
    if (back.answer.type !== 'text') return done(unansweredState(back.answer));
    const beforeBack = after.cursor;
    take(readLog(back.answer.text, beforeBack, reachedLimit(back.answer), 'tail'), 'tail', beforeBack, back.at);
    return done({ state: 'read' });
  }

  /** What a node had before this poll: its live entry, else what was kept of it once its pod was gone. */
  function nodeHad(node: string): NodeMisses {
    const live = kept.nodes.get(node);
    if (live !== undefined) return live;
    const gone = kept.gone.find((g) => g.node === node);
    if (gone === undefined) return NO_MISSES;
    const { node: _node, ...misses } = gone;
    return misses;
  }

  /**
   * What the source keeps after a poll that listed `listed` and read them as `reads` (in the same order), and what each
   * agent carries: every node listed keeps what it had with each of its pods' additions, in list order, and the first pod
   * listed on a node carries the node's misses, so each note comes once. A node no pod is listed on is gone: the nodes
   * gone before come first, then those gone at this poll.
   */
  function nextKept(listed: readonly NodeAgentPod[], reads: readonly PodRead[], pollAt: string): { next: Kept; agents: AgentRead[] } {
    const pods = new Map<string, PodKept>();
    const nodes = new Map<string, NodeMisses>();
    listed.forEach((pod, i) => {
      const read = reads[i];
      if (read === undefined) return;
      pods.set(pod.uid, read.after);
      nodes.set(pod.node, mergeMisses(nodes.get(pod.node) ?? nodeHad(pod.node), read.misses));
    });
    // A part whose own time left the 24 hours hides no alert of them, so it goes, with a pod as without one.
    for (const [node, misses] of nodes) nodes.set(node, keptWithinDay(misses, pollAt));
    const carried = new Set<string>();
    const agents = listed.flatMap((pod, i): AgentRead[] => {
      const read = reads[i];
      if (read === undefined) return [];
      const { unread, skipped, gaps, ahead } = carried.has(pod.node) ? NO_MISSES : (nodes.get(pod.node) ?? NO_MISSES);
      carried.add(pod.node);
      return [{ pod: pod.name, node: pod.node, read: read.state, unread, skipped, gaps, ahead, waiting: read.after.waiting }];
    });
    const goneBefore = kept.gone.filter((g) => !nodes.has(g.node));
    const goneNow = [...kept.nodes].filter(([node]) => !nodes.has(node)).map(([node, misses]): GoneNode => ({ node, ...misses }));
    // Dropping the oldest past the bound never drops the newest time, so whether a count may be short stays the same.
    const gone = keepGone([...goneBefore, ...goneNow], pollAt, MOST_NODE_AGENTS);
    return { next: { pods, nodes, gone }, agents };
  }

  /** One poll at `pollAt`, without its time, and what the source keeps after it (null when it could not list); `reasons` gathers what it logs. */
  async function readPoll(pollAt: number, signal: AbortSignal, reasons: string[]): Promise<{ outcome: WithoutAt<AlertsPoll>; next: Kept | null }> {
    const [pods, rules, bindings] = await Promise.all([
      pagedList(get, podsPath, { pageLimit, maxPages: POD_MAX_PAGES, maxBytes: POD_LIST_MAX_BYTES, maxItems: MOST_NODE_AGENTS }, signal, nodeAgentPodsAmong),
      get.get(RULES_PATH, signal),
      get.get(BINDINGS_PATH, signal),
    ]);
    // A 404 on the first page reads as no node agent, as it always has, but it is not known to say the namespace is gone
    // (the API server answers a list in a namespace that does not exist with no items), so what is kept stays, as after
    // a failed listing. On a later page the first one has shown the list is there, and the list is incomplete.
    const absent = pods.kind === 'answer' && pods.later !== true && pods.answer.type === 'status' && pods.answer.status === 404;
    if (pods.kind !== 'items' && !absent) {
      const reason = listingReason(pods);
      reasons.push(reason);
      return { outcome: { kind: 'agents-failed', reason }, next: null };
    }
    const rulesRead = rulesReadOf(kindRead(rules), kindRead(bindings));
    if (rulesRead.kind === 'failed') reasons.push(`the rules: ${rulesRead.reason}`);
    if (rulesRead.kind === 'forbidden') reasons.push(`the rules: ${apiServerAnswered(403)}`);
    const listed = pods.kind === 'items' ? firstOfEachUid(pods.items) : [];
    // One list of the newest alerts, merged as each answer is read: a poll holds at most ALERTS_KEPT alerts besides those
    // of the reads in progress, which take LOG_GETS_AT_ONCE answers at once for the process.
    let newest: { alerts: readonly Alert[]; cut: boolean } = { alerts: [], cut: false };
    const keep = (alerts: readonly Alert[]): void => {
      const merged = newestKept(newest.alerts, alerts);
      newest = { alerts: merged.alerts, cut: newest.cut || merged.dropped };
    };
    const reads = await Promise.all(
      listed.map(async (pod): Promise<PodRead> => {
        const before = kept.pods.get(pod.uid) ?? FRESH;
        const read: PodRead =
          pod.phase === 'Running'
            ? await readPod(pod, before, pollAt, signal, reasons, keep)
            : { state: { state: 'failed', reason: `its pod is ${pod.phase}` }, after: { ...before, held: null }, misses: NO_MISSES };
        if (read.state.state === 'refused') reasons.push(`the log of ${pod.name}: ${apiServerAnswered(403)}`);
        if (read.state.state === 'failed') reasons.push(`the log of ${pod.name}: ${read.state.reason}`);
        return read;
      }),
    );
    const { next, agents } = nextKept(listed, reads, new Date(pollAt).toISOString());
    const outcome: WithoutAt<AlertsPoll> = {
      kind: 'read',
      agents,
      rules: rulesRead,
      alerts: newest.alerts,
      ...(newest.cut ? { cut: true as const } : {}),
      ...(next.gone.length > 0 ? { gone: next.gone } : {}),
    };
    return { outcome, next: absent ? null : next };
  }

  return {
    label: 'Alerts',
    async start(sink) {
      loop = repeatAfter(every, async (signal) => {
        const at = now();
        const reasons: string[] = [];
        try {
          const { outcome, next } = await readPoll(at.getTime(), signal, reasons);
          if (signal.aborted) return;
          // A poll that could not list the node agents keeps every cursor and every node's misses: read again from the
          // last 24 hours, each alert would be kept twice.
          if (next !== null) kept = next;
          const lines = new Set(reasons.map((reason) => `netatlas: alerts for ${c.name}: ${reason}`));
          for (const line of lines) if (!logged.has(line)) log(line);
          logged = lines;
          sink.update({ kind: 'alerts', poll: { ...outcome, at: at.toISOString() } });
        } catch (err) {
          // A listener of the sink that throws, or a fault of netatlas's own: named by the error's kind alone, since a
          // message could quote a line of the log. The next poll still comes.
          log(`netatlas: alerts for ${c.name}: the poll failed (${err instanceof Error ? err.name : 'not an error'})`);
        }
      });
    },
    async stop() {
      await loop?.stop();
    },
  };
}
