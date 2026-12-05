import { readAlertLine, type Alert } from '@/model/alerts';
import type { AgentRead, AgentState, AlertsPoll, RulesRead } from '@/model/alerts-status';
import { field, text } from '@/model/is-record';
import { FIRST_TAIL_LINES, LOG_LIMIT_BYTES, logPath, readLog, type LogCursor } from '@/model/node-agent-log';
import { bindingsOf, rulesOf } from '@/model/runtime-rules';
import { atMost } from '../at-most';
import { answerReason, apiServerAnswered } from '../kube-request';
import type { ClusterConfig } from '../registry';
import type { KubeAnswer, KubeGet, KubeTextGet } from './kube-get';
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

/** A node agent pod as a poll lists it. */
export interface NodeAgentPod {
  readonly uid: string;
  readonly name: string;
  readonly node: string;
  readonly phase: string;
}

const NO_NODE = 'no node yet';
const RULES_PATH = '/apis/kubescape.io/v1/rules';
// The binding kind is cluster-scoped or namespaced by which CRD Kubescape's chart installed; this path lists either.
const BINDINGS_PATH = '/apis/kubescape.io/v1/runtimerulealertbindings';

const listItems = (list: unknown): unknown[] => {
  const items = field(list, 'items');
  return Array.isArray(items) ? items : [];
};

/**
 * The pods of a pod list that are Kubescape's node agent: owned by a DaemonSet, with a container named node-agent. The
 * labels alone do not tell: any pod in Kubescape's namespace may wear them, and the log of a pod that is not the node
 * agent may hold anything.
 */
export function nodeAgentPodsOf(list: unknown): NodeAgentPod[] {
  return listItems(list).flatMap((item): NodeAgentPod[] => {
    const metadata = field(item, 'metadata');
    const uid = text(field(metadata, 'uid'));
    const name = text(field(metadata, 'name'));
    const owners = field(metadata, 'ownerReferences');
    const controller = (Array.isArray(owners) ? owners : []).find((o) => field(o, 'controller') === true);
    const containers = field(field(item, 'spec'), 'containers');
    const runsAgent = (Array.isArray(containers) ? containers : []).some((c) => field(c, 'name') === 'node-agent');
    if (uid === undefined || name === undefined || field(controller, 'kind') !== 'DaemonSet' || !runsAgent) return [];
    // The API server writes a phase on every pod; Unknown is its own word for a pod whose state it cannot tell.
    return [{ uid, name, node: text(field(field(item, 'spec'), 'nodeName')) ?? NO_NODE, phase: text(field(field(item, 'status'), 'phase')) ?? 'Unknown' }];
  });
}

/** Each member of a union without its time. */
type WithoutAt<P> = P extends unknown ? Omit<P, 'at'> : never;

/**
 * What the source keeps of one node agent pod between polls: where its log was last read, its counts since then, and how
 * far back its first read reached (AgentRead's `from`).
 */
interface PodKept {
  readonly cursor: LogCursor | null;
  readonly unread: readonly { readonly field: string; readonly count: number }[];
  readonly skipped: number;
  readonly from: string | null;
}

const FRESH: PodKept = { cursor: null, unread: [], skipped: 0, from: null };

/** `counts` with one more line lacking `name`, a field first seen going last. */
function countedUnread(counts: PodKept['unread'], name: string): PodKept['unread'] {
  return counts.some((c) => c.field === name) ? counts.map((c) => (c.field === name ? { field: name, count: c.count + 1 } : c)) : [...counts, { field: name, count: 1 }];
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

/**
 * Reads what each cluster's Kubescape node agents detected, from their own logs, beside the cluster reader and the
 * Kubescape source and independent of both, every `every` ms: it lists the node agent pods in `namespace`, Kubescape's,
 * reads each running one's log (the last 1000 lines first, then from the last line read), at most LOG_GETS_AT_ONCE at
 * once for every source together (or as `limiter` bounds them), and lists Kubescape's rules and rule bindings. Each poll sends what it read; the store keeps the alerts. The
 * source keeps only each listed pod's cursor and counts, by the pod's uid, so a pod replaced starts afresh and one gone
 * is forgotten. A failure is a poll the sink shows, and the polling goes on, so the source never reports itself lost. A
 * poll that `stop` aborts sends nothing and keeps nothing.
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
  },
): Source {
  const { namespace } = opts;
  const every = opts.every ?? ALERTS_INTERVAL_MS;
  const log = opts.log ?? ((line: string) => console.warn(line));
  const now = opts.now ?? (() => new Date());
  const logGet = opts.limiter ?? LOG_GETS;
  const podsPath = `/api/v1/namespaces/${encodeURIComponent(namespace)}/pods?labelSelector=${encodeURIComponent(NODE_AGENT_SELECTOR)}`;
  let kept: ReadonlyMap<string, PodKept> = new Map();
  /** The reasons the last poll logged, each as its line. */
  let logged: ReadonlySet<string> = new Set();
  let loop: { stop(): Promise<void> } | undefined;

  /** One running node agent pod's read: its state, the alerts it held, and what the source keeps of it after. */
  async function readPod(pod: NodeAgentPod, before: PodKept, signal: AbortSignal): Promise<{ state: AgentState; alerts: Alert[]; after: PodKept }> {
    const answer = await logGet(() => textGet.get(logPath(namespace, pod.name, before.cursor), signal));
    if (answer.type === 'status' && answer.status === 403) return { state: { state: 'refused' }, alerts: [], after: before };
    if (answer.type !== 'text') return { state: { state: 'failed', reason: answerReason(answer) }, alerts: [], after: before };
    // Whether the kubelet cut the answer at limitBytes, from the bytes that came: the decoded text can be longer.
    const limitReached = answer.bytes >= LOG_LIMIT_BYTES;
    const read = readLog(answer.text, before.cursor, limitReached);
    // A read with no cursor takes the last 1000 lines. When those may not reach the start of the log, the alerts before
    // the first line are not known, so the pod keeps that line's time for as long as it runs.
    const from = before.cursor !== null ? before.from : read.whole >= FIRST_TAIL_LINES || limitReached ? read.firstAt : null;
    const alerts: Alert[] = [];
    let unread = before.unread;
    for (const line of read.lines) {
      const fields = readAlertLine(line);
      if (fields.kind === 'alert') alerts.push({ ...fields.alert, node: pod.node });
      else if (fields.kind === 'unread') unread = countedUnread(unread, fields.field);
    }
    return { state: { state: 'read' }, alerts, after: { cursor: read.cursor, unread, skipped: before.skipped + read.skipped, from } };
  }

  /** One poll, without its time; `reasons` gathers what it logs. */
  async function readPoll(signal: AbortSignal, reasons: string[], next: Map<string, PodKept>): Promise<WithoutAt<AlertsPoll>> {
    const [pods, rules, bindings] = await Promise.all([get.get(podsPath, signal), get.get(RULES_PATH, signal), get.get(BINDINGS_PATH, signal)]);
    // The pods kind always exists, so a 404 can only mean Kubescape's namespace: no node agent runs in it.
    const absent = pods.type === 'status' && pods.status === 404;
    if (pods.type !== 'ok' && !absent) {
      const reason = answerReason(pods);
      reasons.push(reason);
      return { kind: 'agents-failed', reason };
    }
    const rulesRead = rulesReadOf(kindRead(rules), kindRead(bindings));
    if (rulesRead.kind === 'failed') reasons.push(`the rules: ${rulesRead.reason}`);
    if (rulesRead.kind === 'forbidden') reasons.push(`the rules: ${apiServerAnswered(403)}`);
    const listed = pods.type === 'ok' ? nodeAgentPodsOf(pods.body) : [];
    const reads = await Promise.all(
      listed.map(async (pod): Promise<{ agent: AgentRead; alerts: Alert[] }> => {
        const before = kept.get(pod.uid) ?? FRESH;
        const { state, alerts, after } =
          pod.phase === 'Running' ? await readPod(pod, before, signal) : { state: { state: 'failed', reason: `its pod is ${pod.phase}` } as const, alerts: [], after: before };
        next.set(pod.uid, after);
        if (state.state === 'refused') reasons.push(`the log of ${pod.name}: ${apiServerAnswered(403)}`);
        if (state.state === 'failed') reasons.push(`the log of ${pod.name}: ${state.reason}`);
        return { agent: { pod: pod.name, node: pod.node, read: state, unread: after.unread, skipped: after.skipped, from: after.from }, alerts };
      }),
    );
    return { kind: 'read', agents: reads.map((r) => r.agent), rules: rulesRead, alerts: reads.flatMap((r) => r.alerts) };
  }

  return {
    label: 'Alerts',
    async start(sink) {
      loop = repeatAfter(every, async (signal) => {
        const at = now().toISOString();
        const reasons: string[] = [];
        const next = new Map<string, PodKept>();
        try {
          const outcome = await readPoll(signal, reasons, next);
          if (signal.aborted) return;
          // Only the pods this poll listed are kept, so a pod replaced or gone leaves its cursor and counts behind. A poll
          // that could not list them keeps every cursor: read again from the last 1000 lines, each alert would be kept twice.
          if (outcome.kind === 'read') kept = next;
          const lines = new Set(reasons.map((reason) => `netatlas: alerts for ${c.name}: ${reason}`));
          for (const line of lines) if (!logged.has(line)) log(line);
          logged = lines;
          sink.update({ kind: 'alerts', poll: { ...outcome, at } });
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
