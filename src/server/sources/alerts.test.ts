import { afterEach, describe, expect, it, vi } from 'vitest';
import { reduceAlerts, type AlertsPoll, type ClusterAlerts, type GoneNode } from '@/model/alerts-status';
import { CP_ALERT, READ_RULES, RULES } from '@/model/fixtures/alerts';
import { LINE } from '@/model/fixtures/node-agent-lines';
import { field } from '@/model/is-record';
import { atMost } from '../at-most';
import type { KubeTextAnswer } from '../kube-request';
import type { ClusterConfig } from '../registry';
import { alertsSource, nodeAgentPodsOf } from './alerts';
import type { KubeAnswer, KubeGet, KubeTextGet } from './kube-get';

// Undone last first, as kubescape.test.ts does.
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const CLUSTER: ClusterConfig = { name: 'atlas-b', login: { type: 'inCluster' }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } };
/** A poll every 20 ms. */
const QUICK = 20;
/** One poll in a test's time: the next is 10 s away. */
const ONCE = 10_000;
/** How long a row waits for polls before it gives up: a bound against a hang, never a pause to let something happen. */
const HANG = 30_000;
/** The source's clock: every poll reads this time. */
const NOW = '2026-12-05T10:00:30.000Z';

/** The node agent pods of Kubescape's namespace, by the labels Kubescape's chart gives every node agent DaemonSet. */
const PODS_BASE = '/api/v1/namespaces/kubescape/pods?labelSelector=app.kubernetes.io%2Fpart-of%3Dkubescape%2Capp.kubernetes.io%2Fcomponent%3Dnode-agent';
/** The first page of that list: the source asks for 100 pods a page unless a row gives it another page size. */
const PODS = `${PODS_BASE}&limit=100`;
/** The path of a page of that list, `limit` pods long, the one after `token` when there is a token. */
const listPath = (limit: number, token?: string) => `${PODS_BASE}&limit=${limit}${token === undefined ? '' : `&continue=${encodeURIComponent(token)}`}`;
const RULES_PATH = '/apis/kubescape.io/v1/rules';
const BINDINGS_PATH = '/apis/kubescape.io/v1/runtimerulealertbindings';
/** Where a read of node agent `pod`'s log starts its path; `previous` asks for the container that ran before. */
const logOf = (pod: string, previous = false) => `/api/v1/namespaces/kubescape/pods/${pod}/log?container=node-agent${previous ? '&previous=true' : ''}&timestamps=true&limitBytes=4194304`;
/** A read of node agent `pod`'s log from the whole second `second`. */
const sinceOf = (pod: string, second: string, previous = false) => `${logOf(pod, previous)}&sinceTime=${encodeURIComponent(second)}`;
/** A read of the newest `lines` lines of node agent `pod`'s log. */
const tailOf = (pod: string, lines: number, previous = false) => `${logOf(pod, previous)}&tailLines=${lines}`;
/** The GET of one node agent pod, which a poll makes to see which container it reads. */
const podPath = (name: string) => `/api/v1/namespaces/kubescape/pods/${name}`;
/** The first read of a node agent pod's log: the 24 hours before NOW, from the whole second they start at. */
const firstRead = (pod: string) => sinceOf(pod, '2026-12-04T10:00:30Z');

const ok = (body: unknown): KubeAnswer => ({ type: 'ok', status: 200, body });
const status = (s: number): KubeAnswer => ({ type: 'status', status: s });
/** A log's answer of 200 with text `t`, of `bytes` received: by default as many as `t` takes in UTF-8. */
const text = (t: string, bytes = Buffer.byteLength(t)): KubeTextAnswer => ({ type: 'text', status: 200, text: t, bytes });

/**
 * A pod of Kubescape's namespace with the node agent's labels: by default one the node agent DaemonSet owns, with a
 * container named node-agent, on node-1 and Running. `node: null` gives a pod the scheduler has not placed yet.
 */
function pod(
  name: string,
  uid: string,
  o: {
    owner?: string;
    container?: string;
    node?: string | null;
    phase?: string;
    runningSince?: string;
    lastTerminated?: { startedAt: string; finishedAt: string };
    restartCount?: number;
  } = {},
) {
  const node = o.node === undefined ? 'node-1' : o.node;
  // The start times of the node agent's container, with another container's before them: the pod's own are not those.
  const statuses =
    o.runningSince === undefined && o.lastTerminated === undefined && o.restartCount === undefined
      ? {}
      : {
          containerStatuses: [
            {
              name: 'sidecar',
              state: { running: { startedAt: '2020-01-01T00:00:00Z' } },
              lastState: { terminated: { exitCode: 0, reason: 'Completed', startedAt: '2020-01-02T00:00:00Z', finishedAt: '2020-01-03T00:00:00Z' } },
            },
            {
              name: 'node-agent',
              state: o.runningSince === undefined ? { waiting: { reason: 'CrashLoopBackOff' } } : { running: { startedAt: o.runningSince } },
              ...(o.lastTerminated ? { lastState: { terminated: { exitCode: 1, reason: 'Error', ...o.lastTerminated } } } : {}),
              ...(o.restartCount === undefined ? {} : { restartCount: o.restartCount }),
            },
          ],
        };
  return {
    metadata: {
      name,
      namespace: 'kubescape',
      uid,
      labels: { 'app.kubernetes.io/part-of': 'kubescape', 'app.kubernetes.io/component': 'node-agent' },
      ownerReferences: [{ apiVersion: 'apps/v1', kind: o.owner ?? 'DaemonSet', name: 'node-agent', uid: 'uid-of-the-owner', controller: true, blockOwnerDeletion: true }],
    },
    spec: { ...(node === null ? {} : { nodeName: node }), containers: [{ name: o.container ?? 'node-agent', image: 'quay.io/kubescape/node-agent:v0.3.310' }] },
    status: { phase: o.phase ?? 'Running', ...statuses },
  };
}
const podList = (...items: unknown[]) => ok({ apiVersion: 'v1', kind: 'PodList', metadata: { resourceVersion: '1' }, items });

/** The kubelet's line: its time with nine digits of nanoseconds, a space, the node agent's text, a newline. */
const kubeletLine = (time: string, line: string) => `${time} ${line}\n`;
/** LINE.r0001 with `change` made to its parsed JSON. */
function r0001With(change: (alert: Record<string, Record<string, unknown>>) => void): string {
  const alert = JSON.parse(LINE.r0001) as Record<string, Record<string, unknown>>;
  change(alert);
  return JSON.stringify(alert);
}

/** The answer to a read of the newest line of a log: its last whole line, or nothing when it holds none. */
function lastLine(log: Extract<KubeTextAnswer, { type: 'text' }>): KubeTextAnswer {
  const last = log.text.split('\n').slice(0, -1).filter((l) => l !== '').at(-1);
  return text(last === undefined ? '' : `${last}\n`);
}

/** One record of a container's log file: its time as the runtime wrote it, its text, and whether the line goes on in the next record. */
interface LogRecord {
  readonly at: string;
  readonly text: string;
  readonly partial?: true;
}

/**
 * What the kubelet can read of one node agent pod: its running container's file, and the container that ended before it,
 * when there is one. A pod whose container waits (a crash loop's back-off) has no running file: the kubelet answers a read
 * of it, with or without `previous`, from the container that ended.
 */
interface KubeletLogs {
  readonly running?: readonly LogRecord[];
  readonly ended?: readonly LogRecord[];
}

/**
 * The kubelet's answer to one read of a log, in the order its log reader works (the Kubernetes source, `logs.go` and
 * `tail.go` of the container runtime client's log package): the file of the container before when `previous=true`, and
 * a 400 when the pod names none; a pod whose container waits answers from the container that ended; `tailLines` first,
 * which counts the file's records, not its lines; then every record older than `sinceTime` left out, though the record
 * still counts as read: a record is written with its time only when the record before it, written or not, ended a line,
 * and the first record always with one; and last the cut at `limitBytes`, inside the record it falls in.
 */
function kubeletAnswer(logs: KubeletLogs, path: string): KubeTextAnswer {
  const query = new URL(path, 'http://kubelet.invalid').searchParams;
  const records = query.get('previous') === 'true' ? logs.ended : (logs.running ?? logs.ended);
  if (records === undefined) return { type: 'status', status: 400 };
  const tail = query.get('tailLines');
  const since = query.get('sinceTime');
  const window = tail === null ? records : records.slice(Math.max(0, records.length - Number(tail)));
  let written = '';
  let endedLine = true;
  for (const r of window) {
    if (since === null || Date.parse(r.at) >= Date.parse(since)) written += `${endedLine ? `${r.at} ` : ''}${r.text}${r.partial ? '' : '\n'}`;
    endedLine = r.partial !== true;
  }
  const bytes = Buffer.from(written);
  const limit = Number(query.get('limitBytes'));
  return bytes.length <= limit ? text(written, bytes.length) : text(bytes.subarray(0, limit).toString('utf8'), limit);
}

/** A `textAnswer` for `start`: each poll's logs, by the name of the pod. */
const kubelet =
  (byPoll: (poll: number) => Readonly<Record<string, KubeletLogs>>) =>
  (path: string, poll: number): KubeTextAnswer => {
    const logs = byPoll(poll)[/\/pods\/([^/]+)\/log\?/.exec(path)?.[1] ?? ''];
    return logs === undefined ? { type: 'failed', reason: `the fake has no log for ${path}` } : kubeletAnswer(logs, path);
  };

/** What the fake API server answers in one poll; a rules list it does not name answers 404. */
interface PollAnswers {
  /** The node agent list's only page, or its first when `pages` names the others; a poll that names neither gets a 500. */
  readonly pods?: KubeAnswer;
  /**
   * The pages of the node agent list by the path asked, each as the answers to give that path in turn: the first time it
   * is asked within the poll the first answer, the next time the next (the last from then on). A list asked again from
   * its first page is a new snapshot, so the same path may answer another page.
   */
  readonly pages?: Readonly<Record<string, readonly KubeAnswer[]>>;
  readonly rules?: KubeAnswer;
  readonly bindings?: KubeAnswer;
  /** Each node agent pod's log, by the pod's name. */
  readonly logs?: Readonly<Record<string, KubeTextAnswer>>;
  /** The answer to the GET of one pod, by its name, in place of the pod as the list holds it. */
  readonly podGets?: Readonly<Record<string, KubeAnswer>>;
}

/** One request a poll sent: the path, the poll it belongs to (polls run one after the other), and whether it asked for text. */
interface Asked {
  readonly path: string;
  readonly poll: number;
  readonly text: boolean;
}

/**
 * Starts atlas-b's alerts source in the namespace kubescape, polling every `every` ms, on fakes that answer each poll
 * from the next of `polls` (the last one from then on), and keeps every request, every poll sent and every line logged.
 * `textAnswer`, when given, answers the log GETs in place of `polls`. `o.cluster` starts another cluster's source,
 * `o.limiter` gives the source its own bound on log reads, `o.pageLimit` its node agent list's page size, and `o.clock` the
 * time its clock reads at its `call`-th reading within poll `poll` (the reading that starts the poll is call 0; every
 * reading is `NOW` without it).
 */
function start(
  polls: readonly PollAnswers[],
  every = ONCE,
  textAnswer?: (path: string, poll: number) => Promise<KubeTextAnswer> | KubeTextAnswer,
  o: { cluster?: ClusterConfig; limiter?: <T>(run: () => Promise<T>) => Promise<T>; pageLimit?: number; clock?: (poll: number, call: number) => string } = {},
) {
  const asked: Asked[] = [];
  const sent: AlertsPoll[] = [];
  const logged: string[] = [];
  /** How many times the source has read its clock in each poll. */
  const clockCalls = new Map<number, number>();
  const clock = (): Date => {
    const poll = sent.length;
    const call = clockCalls.get(poll) ?? 0;
    clockCalls.set(poll, call + 1);
    return new Date(o.clock === undefined ? NOW : o.clock(poll, call));
  };
  const answers = (): PollAnswers => polls[Math.min(sent.length, polls.length - 1)] ?? { pods: status(500) };
  const firstPage = o.pageLimit === undefined ? PODS : listPath(o.pageLimit);
  const get: KubeGet = {
    get: async (path) => {
      asked.push({ path, poll: sent.length, text: false });
      const a = answers();
      const turn = asked.filter((x) => !x.text && x.poll === sent.length && x.path === path).length - 1;
      const paged = a.pages?.[path];
      if (paged) return paged[Math.min(turn, paged.length - 1)] ?? status(500);
      if (path === firstPage) return a.pods ?? status(500);
      const single = /^\/api\/v1\/namespaces\/kubescape\/pods\/([^/?]+)$/.exec(path)?.[1];
      if (single !== undefined) {
        const given = a.podGets?.[single];
        if (given) return given;
        const lists = [a.pods, ...Object.values(a.pages ?? {}).map((answers) => answers[0])];
        const items = lists.flatMap((l) => (l?.type === 'ok' && Array.isArray(field(l.body, 'items')) ? (field(l.body, 'items') as unknown[]) : []));
        const found = items.find((item) => field(field(item, 'metadata'), 'name') === single);
        return found === undefined ? status(404) : ok(found);
      }
      if (path === RULES_PATH) return a.rules ?? status(404);
      if (path === BINDINGS_PATH) return a.bindings ?? status(404);
      return { type: 'failed', reason: `the fake has no answer for ${path}` };
    },
  };
  const textGet: KubeTextGet = {
    get: async (path) => {
      asked.push({ path, poll: sent.length, text: true });
      if (textAnswer) return textAnswer(path, sent.length);
      const name = /\/pods\/([^/]+)\/log\?/.exec(path)?.[1] ?? '';
      const given = answers().logs?.[name] ?? ({ type: 'failed', reason: `the fake has no log for ${path}` } as const);
      // A read of the newest line answers with the last whole line of the log, as the kubelet does.
      return path.endsWith('&tailLines=1') && given.type === 'text' ? lastLine(given) : given;
    },
  };
  const source = alertsSource(o.cluster ?? CLUSTER, get, textGet, {
    namespace: 'kubescape',
    every,
    log: (line) => void logged.push(line),
    now: clock,
    ...(o.limiter ? { limiter: o.limiter } : {}),
    ...(o.pageLimit === undefined ? {} : { pageLimit: o.pageLimit }),
  });
  const started = source.start({
    update: (u) => {
      if (u.kind === 'alerts') sent.push(u.poll);
    },
    lost: () => {},
  });
  let stopping: Promise<void> | undefined;
  const stop = () => (stopping ??= source.stop().then(() => started));
  cleanups.push(stop);
  /** The log paths poll `n` asked, in order. */
  const logPaths = (n: number) => asked.filter((a) => a.text && a.poll === n).map((a) => a.path);
  /** Every path poll `n` asked of a log or of one pod, in order: not the listing, the rules or the rule bindings. */
  const readsOf = (n: number) => asked.filter((a) => a.poll === n && !a.path.startsWith(PODS_BASE) && a.path !== RULES_PATH && a.path !== BINDINGS_PATH).map((a) => a.path);
  return { asked, sent, logged, stop, logPaths, readsOf };
}

/** The first `n` polls the source sends with `polls`, then stopped; `o` as for `start`. */
async function polled(n: number, polls: readonly PollAnswers[], o: Parameters<typeof start>[3] = {}) {
  const run = start(polls, n === 1 ? ONCE : QUICK, undefined, o);
  await vi.waitFor(() => expect(run.sent.length).toBeGreaterThanOrEqual(n), { timeout: HANG });
  await run.stop();
  return run;
}

/** The first `n` polls the source sends over `polls`, the kubelet holding `logs` in each, then stopped; `o` as for `start`. */
async function polledOver(n: number, polls: readonly PollAnswers[], logs: Parameters<typeof kubelet>[0], o: Parameters<typeof start>[3] = {}) {
  const run = start(polls, QUICK, kubelet(logs), o);
  await vi.waitFor(() => expect(run.sent.length).toBeGreaterThanOrEqual(n), { timeout: HANG });
  await run.stop();
  return run;
}

/** A poll without its time: the rows that do not pin the clock compare the rest whole. */
function withoutAt(p: AlertsPoll | undefined): unknown {
  if (p === undefined) return p;
  const { at: _at, ...rest } = p;
  return rest;
}

const NONE_SERVED = { kind: 'read', served: false, rules: [], bindings: [] };
/** The one node agent of these rows, read. */
const READ_AGENT = { pod: 'node-agent-abcde', node: 'node-1', read: { state: 'read' }, unread: [], skipped: 0, gaps: [], ahead: null, waiting: false };
const R0001_AT_10 = kubeletLine('2026-12-05T10:00:00.100000000Z', LINE.r0001);

// Kubescape's node agent is a DaemonSet whose pods run a container named node-agent. A pod of another owner, or without
// that container, wears the labels without being the node agent, and its log is not read.
it("keeps only the pods the node agent DaemonSet owns that run a node-agent container, and reads only those pods' logs", async () => {
  const list = podList(pod('node-agent-abcde', 'u1'), pod('look-alike', 'u2', { owner: 'ReplicaSet' }), pod('no-container', 'u3', { container: 'agent' }));
  const run = await polled(1, [{ pods: list, logs: { 'node-agent-abcde': text('') } }]);

  expect([nodeAgentPodsOf(list.type === 'ok' ? list.body : null), run.logPaths(0)]).toStrictEqual([
    [{ uid: 'u1', name: 'node-agent-abcde', node: 'node-1', phase: 'Running', runningSince: null, lastTerminated: null, restarts: null }],
    [firstRead('node-agent-abcde')],
  ]);
});

it.each<[string, unknown, unknown]>([
  [
    'a pod the scheduler has not placed yet is on no node yet',
    podList(pod('node-agent-zzzzz', 'u9', { node: null, phase: 'Pending' })),
    [{ uid: 'u9', name: 'node-agent-zzzzz', node: 'no node yet', phase: 'Pending', runningSince: null, lastTerminated: null, restarts: null }],
  ],
  ['an answer that is not a pod list holds no pod', ok('x'), []],
  // The statuses of the pod's other containers come first in these pods: only the node agent's own are read.
  [
    "a pod keeps the start times of the node agent's container, as the API server wrote them",
    podList(pod('node-agent-abcde', 'u1', { runningSince: '2026-12-05T09:00:00Z', lastTerminated: { startedAt: '2026-12-05T08:00:00Z', finishedAt: '2026-12-05T08:59:59Z' }, restartCount: 1 })),
    [
      {
        uid: 'u1',
        name: 'node-agent-abcde',
        node: 'node-1',
        phase: 'Running',
        runningSince: '2026-12-05T09:00:00Z',
        lastTerminated: { startedAt: '2026-12-05T08:00:00Z', finishedAt: '2026-12-05T08:59:59Z' },
        restarts: 1,
      },
    ],
  ],
  [
    'a container that never ended has no earlier container',
    podList(pod('node-agent-abcde', 'u1', { runningSince: '2026-12-05T09:00:00Z' })),
    [{ uid: 'u1', name: 'node-agent-abcde', node: 'node-1', phase: 'Running', runningSince: '2026-12-05T09:00:00Z', lastTerminated: null, restarts: null }],
  ],
  [
    'a container that is not running has no start time to compare',
    podList(pod('node-agent-abcde', 'u1', { lastTerminated: { startedAt: '2026-12-05T08:00:00Z', finishedAt: '2026-12-05T08:59:59Z' } })),
    [{ uid: 'u1', name: 'node-agent-abcde', node: 'node-1', phase: 'Running', runningSince: null, lastTerminated: { startedAt: '2026-12-05T08:00:00Z', finishedAt: '2026-12-05T08:59:59Z' }, restarts: null }],
  ],
  // The pages of one list are one snapshot: a uid that comes twice is the first pod's.
  [
    'a pod uid that comes twice is kept once, as its first pod',
    podList(pod('node-agent-first', 'u1'), pod('node-agent-second', 'u1')),
    [{ uid: 'u1', name: 'node-agent-first', node: 'node-1', phase: 'Running', runningSince: null, lastTerminated: null, restarts: null }],
  ],
])('nodeAgentPodsOf: %s', (_name, answer, expected) => {
  expect(nodeAgentPodsOf((answer as Extract<KubeAnswer, { type: 'ok' }>).body)).toStrictEqual(expected);
});

// The first read of a node agent's log takes the last 24 hours. An alert takes the node of the node agent whose log
// held it, which the line does not name.
it("the first poll reads the node agent's last 24 hours into its alerts, each on the node agent's node", async () => {
  const run = await polled(1, [{ pods: podList(pod('node-agent-abcde', 'u1')), logs: { 'node-agent-abcde': text(R0001_AT_10) } }]);

  expect(run.sent[0]).toStrictEqual({ kind: 'read', at: NOW, agents: [READ_AGENT], rules: NONE_SERVED, alerts: [{ ...CP_ALERT, node: 'node-1' }] });
});

/** Three polls of one node agent's log: the same line twice, then the pod replaced by node-agent-fghij. */
const THREE_POLLS: readonly PollAnswers[] = [
  { pods: podList(pod('node-agent-abcde', 'u1')), logs: { 'node-agent-abcde': text(R0001_AT_10) } },
  { pods: podList(pod('node-agent-abcde', 'u1')), logs: { 'node-agent-abcde': text(R0001_AT_10) } },
  { pods: podList(pod('node-agent-fghij', 'u2')), logs: { 'node-agent-fghij': text('') } },
];

// The kubelet reads sinceTime to the second and returns every line from that second on, so a read from one second
// before the last line returns it again: it is not kept twice. A read that brings nothing new asks for the newest line,
// to see whether the clock went back.
it('the next poll asks from one second before the last line read, keeps no line it read before, and asks for the newest line', async () => {
  const run = await polled(2, THREE_POLLS);

  expect([run.logPaths(1), withoutAt(run.sent[1])]).toStrictEqual([
    [sinceOf('node-agent-abcde', '2026-12-05T09:59:59Z'), tailOf('node-agent-abcde', 1)],
    { kind: 'read', agents: [READ_AGENT], rules: NONE_SERVED, alerts: [] },
  ]);
});

// A node agent pod replaced is another pod with another log: its first read takes its last 24 hours, and the pod that
// went is not asked again.
it('a node agent pod replaced between two polls is read from its last 24 hours, and the old pod is not asked again', async () => {
  const run = await polled(3, THREE_POLLS);

  expect([run.logPaths(2), run.asked.filter((a) => a.text && a.poll >= 2 && a.path.includes('node-agent-abcde'))]).toStrictEqual([[firstRead('node-agent-fghij')], []]);
});

// Each node agent's read is its own: one netatlas may not read, one whose read failed, and one whose pod does not run,
// which is not asked.
it("names each node agent's read: refused, failed with the API server's status, and a pod that does not run, which is not asked", async () => {
  const run = await polled(1, [
    {
      pods: podList(pod('node-agent-aaaaa', 'u1', { node: 'node-1' }), pod('node-agent-bbbbb', 'u2', { node: 'node-2' }), pod('node-agent-ccccc', 'u3', { node: 'node-3', phase: 'Pending' })),
      logs: { 'node-agent-aaaaa': { type: 'status', status: 403 }, 'node-agent-bbbbb': { type: 'status', status: 500 } },
    },
  ]);

  expect([withoutAt(run.sent[0]), run.logPaths(0)]).toStrictEqual([
    {
      kind: 'read',
      agents: [
        { ...READ_AGENT, pod: 'node-agent-aaaaa', read: { state: 'refused' } },
        { ...READ_AGENT, pod: 'node-agent-bbbbb', node: 'node-2', read: { state: 'failed', reason: 'the API server answered 500' } },
        { ...READ_AGENT, pod: 'node-agent-ccccc', node: 'node-3', read: { state: 'failed', reason: 'its pod is Pending' } },
      ],
      rules: NONE_SERVED,
      alerts: [],
    },
    [firstRead('node-agent-aaaaa'), firstRead('node-agent-bbbbb')],
  ]);
});

// A list that fails says so, and the log of a lasting cause logs one line. The pods kind always exists, so a 404 can only
// mean Kubescape's namespace: no node agent runs there, and no log is asked for.
it('a pod list answered 503 twice is a failed listing each poll, logged once', async () => {
  const run = await polled(2, [{ pods: status(503) }]);

  expect([run.sent.slice(0, 2).map(withoutAt), run.logged]).toStrictEqual([
    [
      { kind: 'agents-failed', reason: 'the API server answered 503' },
      { kind: 'agents-failed', reason: 'the API server answered 503' },
    ],
    ['netatlas: alerts for atlas-b: the API server answered 503'],
  ]);
});

it('a pod list answered 404 reads no node agent, and asks for no log', async () => {
  const run = await polled(1, [{ pods: status(404) }]);

  expect([withoutAt(run.sent[0]), run.asked.filter((a) => a.text)]).toStrictEqual([{ kind: 'read', agents: [], rules: NONE_SERVED, alerts: [] }, []]);
});

// A process's arguments may hold anything, a password among them: netatlas's own log names the cluster and what failed,
// never a field of a line.
it("logs no field of a line: only the rules' failure, when the process's arguments hold a secret", async () => {
  const secret = r0001With((alert) => {
    const tree = (alert.RuntimeProcessDetails as { processTree: Record<string, unknown> }).processTree;
    tree.cmdline = 'sh -c echo secret-value-in-arguments';
  });
  const run = await polled(1, [
    { pods: podList(pod('node-agent-abcde', 'u1')), rules: status(500), bindings: ok({ items: [] }), logs: { 'node-agent-abcde': text(kubeletLine('2026-12-05T10:00:00.100000000Z', secret)) } },
  ]);
  const poll = run.sent[0];

  expect([
    run.logged,
    run.logged.filter((line) => line.includes('secret-value-in-arguments')),
    poll?.kind === 'read' ? poll.rules : poll,
    poll?.kind === 'read' ? poll.alerts.map((a) => a.process) : poll,
  ]).toStrictEqual([['netatlas: alerts for atlas-b: the rules: the API server answered 500'], [], { kind: 'failed', reason: 'the API server answered 500' }, ['/bin/cp -c echo secret-value-in-arguments']]);
});

/** Log GETs that each wait until the test lets them go, counting how many came and the most waiting at once. */
function heldLogs() {
  const held: (() => void)[] = [];
  const seen = { gets: 0, most: 0 };
  let inFlight = 0;
  const answer = async (): Promise<KubeTextAnswer> => {
    seen.gets += 1;
    inFlight += 1;
    seen.most = Math.max(seen.most, inFlight);
    await new Promise<void>((resolve) => held.push(resolve));
    inFlight -= 1;
    return text('');
  };
  /** Lets `n` GETs go, one at a time, each once one is waiting. */
  const release = async (n: number) => {
    for (let released = 0; released < n; released++) {
      await vi.waitFor(() => expect(held.length).toBeGreaterThan(0));
      held.shift()?.();
    }
  };
  return { answer, release, seen };
}

/** `n` node agent pods named after `prefix`, each with its own uid. */
const agentPods = (prefix: string, n: number) => podList(...Array.from({ length: n }, (_, i) => pod(`node-agent-${prefix}${i + 1}`, `${prefix}-u${i + 1}`)));

// Each GET of a log may answer 4 MiB, so a cluster of many nodes does not send them all to the API server together.
it('asks for at most 4 logs at once', async () => {
  const logs = heldLogs();
  const run = start([{ pods: agentPods('p', 6) }], ONCE, logs.answer);
  await logs.release(6);
  await vi.waitFor(() => expect(run.sent).toHaveLength(1));
  await run.stop();

  expect(logs.seen).toStrictEqual({ most: 4, gets: 6 });
});

// The bound is the pod's memory, which every cluster's source shares: four reads at once in all, not four per cluster.
it('asks for at most 4 logs at once across the sources of two clusters', async () => {
  const logs = heldLogs();
  const atlasA: ClusterConfig = { ...CLUSTER, name: 'atlas-a' };
  const runs = [start([{ pods: agentPods('a', 4) }], ONCE, logs.answer, { cluster: atlasA }), start([{ pods: agentPods('b', 4) }], ONCE, logs.answer)];
  await logs.release(8);
  await vi.waitFor(() => expect(runs.map((r) => r.sent.length)).toStrictEqual([1, 1]));
  for (const run of runs) await run.stop();

  expect(logs.seen).toStrictEqual({ most: 4, gets: 8 });
});

it('a source given its own bound on log reads asks through it', async () => {
  const logs = heldLogs();
  const run = start([{ pods: agentPods('p', 3) }], ONCE, logs.answer, { limiter: atMost(1) });
  await logs.release(3);
  await vi.waitFor(() => expect(run.sent).toHaveLength(1));
  await run.stop();

  expect(logs.seen).toStrictEqual({ most: 1, gets: 3 });
});

// Kubescape's rules say whether runtime detection is set up and name each rule. A kind the API server does not serve
// holds nothing; only the rules kind decides whether the rules are served at all.
it.each<[string, PollAnswers, unknown]>([
  ['neither kind served', { pods: podList(), rules: status(404), bindings: status(404) }, NONE_SERVED],
  ['the rules read, the bindings kind not served', { pods: podList(), rules: ok(RULES), bindings: status(404) }, { kind: 'read', served: true, rules: READ_RULES, bindings: [] }],
  ['the rules refused', { pods: podList(), rules: status(403), bindings: ok({ items: [] }) }, { kind: 'forbidden' }],
])('the rules with %s', async (_name, answers, expected) => {
  const run = await polled(1, [answers]);
  const poll = run.sent[0];

  expect(poll?.kind === 'read' ? poll.rules : poll).toStrictEqual(expected);
});

/** LINE.r0001 without RuntimeK8sDetails.namespace: an alert line netatlas cannot read. */
const NO_NAMESPACE = r0001With((alert) => {
  delete alert.RuntimeK8sDetails?.namespace;
});

// An alert line netatlas cannot read is counted by the field it lacks, for as long as the pod runs.
it('counts the alert lines it cannot read by the field each lacks, across polls', async () => {
  const twoLines = kubeletLine('2026-12-05T10:00:00.100000000Z', NO_NAMESPACE) + kubeletLine('2026-12-05T10:00:00.200000000Z', NO_NAMESPACE);
  // The second read starts at the same second, so the kubelet returns the two lines again before the new one.
  const threeLines = twoLines + kubeletLine('2026-12-05T10:00:00.300000000Z', NO_NAMESPACE);
  const run = await polled(2, [
    { pods: podList(pod('node-agent-abcde', 'u1')), logs: { 'node-agent-abcde': text(twoLines) } },
    { pods: podList(pod('node-agent-abcde', 'u1')), logs: { 'node-agent-abcde': text(threeLines) } },
  ]);
  const unread = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.agents.map((a) => a.unread) : p);

  // Each field keeps the kubelet's time of its newest line, so the page can tell whether the lines it missed are within the 24 hours it counts.
  expect([unread(run.sent[0]), unread(run.sent[1])]).toStrictEqual([
    [[{ field: 'RuntimeK8sDetails.namespace', count: 2, newest: '2026-12-05T10:00:00.200Z' }]],
    [[{ field: 'RuntimeK8sDetails.namespace', count: 3, newest: '2026-12-05T10:00:00.300Z' }]],
  ]);
});

/** The skips of each node agent a poll read. */
const skippedOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.agents.map((a) => a.skipped) : p);
/** The alerts a poll read. */
const alertsOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.alerts : p);
/** The parts of each node agent's log a poll may have missed. */
const gapsOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.agents.map((a) => a.gaps) : p);
/** Whether each node agent a poll read still has lines it did not read. */
const waitingOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.agents.map((a) => a.waiting) : p);
/** What each node agent a poll read left out for being dated ahead of its own clock. */
const aheadOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.agents.map((a) => a.ahead) : p);
/** The lines of the first node agent a poll read that it could not read, by field. */
const unreadOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.agents[0]?.unread : p);
/** What a poll kept of the nodes that run no node agent pod any more. */
const goneOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.gone : p);
/** Whether a poll dropped alerts at the 2,000 it keeps. */
const cutOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.cut : p);

const POD = 'node-agent-abcde';
/** The node agent of these rows, listed alone. */
const ONE_AGENT = podList(pod(POD, 'u1'));
const MIB_4 = 4 * 1024 * 1024;
/** The recorded alert of the rt shell, read from node-1's node agent. */
const CP = { ...CP_ALERT, node: 'node-1' };
/** The read from the second after the one a burst skipped. */
const NEXT = sinceOf(POD, '2026-12-05T10:00:01Z');
/** What a node agent keeps of the second 10:00:00 once it skipped it: dated at the second's last millisecond. */
const SKIP = [{ cause: 'skip', at: '2026-12-05T10:00:00.999Z' }];

/** The kubelet's time at `clock` ('10:00:01.500') on 5 December 2026, or on `day`, with its nine digits. */
const T = (clock: string, day = '2026-12-05') => `${day}T${clock}000000Z`;
/** A record that holds one of R0001's alert lines, and one that holds a line of the node agent's own that is no alert. */
const R = (at: string): LogRecord => ({ at, text: LINE.r0001 });
const Z = (at: string): LogRecord => ({ at, text: LINE.zap });
/** `n` records of lines that are no alert, the first at `base`, each a nanosecond after the one before. */
const ZAPS = (base: string, n: number): LogRecord[] => Array.from({ length: n }, (_, i) => Z(`${base.slice(0, -10)}${String(Number(base.slice(-10, -1)) + i).padStart(9, '0')}Z`));
/** A record whose whole line, with its time, a space and a newline, takes `bytes`. */
const filler = (bytes: number) => (at: string): LogRecord => ({ at, text: 'x'.repeat(bytes - at.length - 2) });
const X1 = filler(1_048_576);
const Y6 = filler(600_000);
/** A record whose text alone is the 4 MiB netatlas reads at once: the kubelet cuts the answer inside it. */
const BIG = (at: string): LogRecord => ({ at, text: 'x'.repeat(MIB_4) });
/** What a burst leaves in the log: R0001's line whole, then a line of more than 4 MiB. */
const CUT_LOG = [R(T('10:00:00.100')), BIG(T('10:00:00.200'))];
/** The log of the one node agent in every poll: the burst, then what `then` adds in that poll. */
const afterBurst =
  (then: (poll: number) => LogRecord[] = () => []) =>
  (poll: number): Record<string, KubeletLogs> => ({ [POD]: { running: [...CUT_LOG, ...then(poll)] } });

// The kubelet cannot start a read inside a second: asked for a second again, it answers the same bytes again. The read
// after the first asks from the second before R0001's line and gets the burst's second again, so it only moves on to the
// cursor's own second; the read after that asks from the cursor's second and, still meeting the burst, skips it. The
// read after the skip asks from the next second and gets what was written then. The newest line, asked after a skipping
// read, is R0001's or later, within the second skipped: no step back, so no read of 1,000 lines.
it('a second that holds more than one read can take is skipped once, at the read that asks from that second itself, and the poll after asks from the next second', async () => {
  const run = await polledOver(4, [{ pods: ONE_AGENT }], afterBurst((poll) => (poll >= 3 ? [R(T('10:00:01.500'))] : [])));

  expect([run.sent.slice(0, 4).map(skippedOf), run.logPaths(1), run.logPaths(2), run.logPaths(3), run.sent.slice(0, 4).map(alertsOf)]).toStrictEqual([
    [[0], [0], [1], [1]],
    [sinceOf(POD, '2026-12-05T09:59:59Z'), tailOf(POD, 1)],
    [sinceOf(POD, '2026-12-05T10:00:00Z'), tailOf(POD, 1)],
    [NEXT],
    [[CP], [], [], [CP]],
  ]);
});

// A skipped second keeps the time of its last millisecond, so the page can tell whether what it may have hidden is still
// within the 24 hours it counts.
it('a skipped second is a missed part dated at the end of the second skipped, kept by the poll after', async () => {
  const run = await polledOver(4, [{ pods: ONE_AGENT }], afterBurst((poll) => (poll >= 3 ? [R(T('10:00:01.500'))] : [])));

  expect(run.sent.slice(0, 4).map(gapsOf)).toStrictEqual([[[]], [[]], [SKIP], [SKIP]]);
});

// The log's last lines at the poll of a skip and at the quiet poll after it are those of the skipped second: they are
// dated before the cursor, which stands at the next second, and no step back.
it('a newest line within the skipped second is no step back, at the poll of the skip and at a quiet poll after it', async () => {
  const run = await polledOver(4, [{ pods: ONE_AGENT }], afterBurst(() => [Z(T('10:00:00.900'))]));

  expect([run.readsOf(2), run.readsOf(3), gapsOf(run.sent[3])]).toStrictEqual([
    [sinceOf(POD, '2026-12-05T10:00:00Z'), tailOf(POD, 1)],
    [NEXT, tailOf(POD, 1)],
    [SKIP],
  ]);
});

// After a skip the reads go on in the next second. The margin of one second would ask the skipped second again as soon as
// a line of the next one is read, meet the same burst and skip the rest of the next second: the floor keeps it from asking.
it('after a skipped second, the reads in the next second never ask from the skipped one again, so nothing of the next second is skipped', async () => {
  const run = await polledOver(5, [{ pods: ONE_AGENT }], afterBurst((poll) => [Z(T('10:00:00.900')), ...(poll >= 3 ? [R(T('10:00:01.500'))] : []), ...(poll >= 4 ? [R(T('10:00:01.700'))] : [])]));

  expect([run.readsOf(3), run.readsOf(4), run.sent.slice(0, 5).map(alertsOf), run.sent.slice(0, 5).map(skippedOf), gapsOf(run.sent[4])]).toStrictEqual([
    [NEXT],
    [NEXT],
    [[CP], [], [], [CP], [CP]],
    [[0], [0], [1], [1], [1]],
    [SKIP],
  ]);
});

// The newest 1,000 lines of one log begin after the burst here, so they hold the skipped second's line and no more. The
// step back is read from them, no missed part is kept for the clock because the place was found, and the reads after it
// start at the second after the skip, where the burst is not.
it('a clock that goes back ten seconds after a skipped second is read by its newest lines once the burst is older than them, and the reads after it start at the second after the skip', async () => {
  const run = await polledOver(
    6,
    [{ pods: ONE_AGENT }],
    afterBurst((poll) => [
      ...ZAPS(T('10:00:00.300'), 999),
      ...(poll >= 3 ? [R(T('09:59:51.000'))] : []),
      ...(poll >= 4 ? [Z(T('10:00:01.200'))] : []),
      ...(poll >= 5 ? [R(T('10:00:01.400'))] : []),
    ]),
  );

  expect([run.readsOf(3), run.readsOf(4), run.readsOf(5), run.sent.slice(3, 6).map(alertsOf), gapsOf(run.sent[5])]).toStrictEqual([
    [NEXT, tailOf(POD, 1), tailOf(POD, 1000)],
    [tailOf(POD, 1000)],
    [NEXT],
    [[CP], [], [CP]],
    [SKIP],
  ]);
});

// The first read took the whole line before the cut one and the answer reached 4 MiB: lines after it are not read yet.
// The next read, from where the last one ended, finds the log under the limit and nothing is waiting.
it('a node agent whose answer reached 4 MiB with whole lines is waiting, until a read answers under 4 MiB', async () => {
  const log = [X1(T('09:00:00.100')), X1(T('09:00:00.200')), X1(T('09:00:00.300')), R(T('10:00:00.100')), X1(T('10:00:05.000'))];
  // The first read is cut a little inside the last line; the read from 09:59:59 is about 1 MiB.
  const run = await polledOver(2, [{ pods: ONE_AGENT }], () => ({ [POD]: { running: log } }));

  expect([run.sent.slice(0, 2).map(waitingOf), run.sent.slice(0, 2).map(skippedOf)]).toStrictEqual([
    [[true], [false]],
    [[0], [0]],
  ]);
});

// A read that stopped in the margin second can only move to the cursor's own second: it is no skip, and the poll says
// the log is not all read.
it('a node agent whose read skips a second is not waiting at that poll', async () => {
  const run = await polledOver(3, [{ pods: ONE_AGENT }], afterBurst());

  expect([run.sent.slice(0, 3).map(waitingOf), run.sent.slice(0, 3).map(skippedOf)]).toStrictEqual([
    [[true], [true], [false]],
    [[0], [0], [1]],
  ]);
});

// Two seconds that each fit and together do not: the read of the second one also meets the end of the first one, and
// must not take that for a burst of its own.
it('two seconds that hold more than 4 MiB together are read whole: the read that meets the first again asks from the second next, and no second is skipped', async () => {
  const log = [Z(T('09:59:00.000')), X1(T('10:00:00.100')), X1(T('10:00:00.200')), X1(T('10:00:00.300')), Y6(T('10:00:01.100')), Y6(T('10:00:01.200')), R(T('10:00:01.800'))];
  const run = await polledOver(3, [{ pods: ONE_AGENT }], () => ({ [POD]: { running: log } }));

  expect([run.readsOf(1), run.readsOf(2), run.sent.slice(0, 3).map(alertsOf), run.sent.slice(0, 3).map(skippedOf)]).toStrictEqual([
    [sinceOf(POD, '2026-12-05T10:00:00Z'), tailOf(POD, 1)],
    [NEXT],
    [[], [], [CP]],
    [[0], [0], [0]],
  ]);
});

// Two streams stamp their lines as they read them, so the last line of an answer can be dated a moment before the line
// above it. That is no step of the clock: a read from one second before its second returns every line written since.
it('a last line stamped a moment before the line above it is read on from one second before its second, and every line after it is sent', async () => {
  const written = Array.from({ length: 1500 }, (_, i) => {
    const at = new Date(Date.parse('2026-12-05T10:00:01.000Z') + i * 10).toISOString().replace('Z', '000000Z');
    return i === 100 ? R(at) : Z(at);
  });
  const run = await polledOver(2, [{ pods: ONE_AGENT }], (poll) => ({ [POD]: { running: [Z(T('10:00:00.100')), Z(T('10:00:00.300')), Z(T('10:00:00.299')), ...(poll >= 1 ? written : [])] } }));

  expect([run.readsOf(1), alertsOf(run.sent[1]), gapsOf(run.sent[1])]).toStrictEqual([[sinceOf(POD, '2026-12-05T09:59:59Z')], [CP], [[]]]);
});

// The text GET decodes each byte that is not UTF-8 as U+FFFD, which takes three bytes in UTF-8, so the text can take more
// bytes than came. An answer of fewer bytes than the limit was not cut: its last line is still being written, and the
// next read gets it whole.
it('an answer under 4 MiB whose text takes more is no skip, and the next poll asks for the last 24 hours again', async () => {
  // 1,500,031 bytes came; their text takes 4,500,031 bytes in UTF-8.
  const decoded = `2026-12-05T10:00:00.100000000Z ${'�'.repeat(1_500_000)}`;
  const run = await polled(2, [
    { pods: ONE_AGENT, logs: { 'node-agent-abcde': text(decoded, 1_500_031) } },
    { pods: ONE_AGENT, logs: { 'node-agent-abcde': text('') } },
  ]);

  expect([skippedOf(run.sent[0]), run.logPaths(1)]).toStrictEqual([[0], [firstRead('node-agent-abcde')]]);
});

// A pod replaced is another log, even under the same name: its own first read asks for the last 24 hours, whatever
// the pod before it had read.
it('a node agent pod replaced gets its own first read, not the cursor of the pod before it', async () => {
  const run = await polled(2, [
    { pods: ONE_AGENT, logs: { 'node-agent-abcde': text(R0001_AT_10) } },
    { pods: podList(pod('node-agent-abcde', 'u2')), logs: { 'node-agent-abcde': text(R0001_AT_10) } },
  ]);

  expect([run.logPaths(0), run.logPaths(1)]).toStrictEqual([[firstRead('node-agent-abcde')], [firstRead('node-agent-abcde')]]);
});

it('a node agent pod listed for the first time is read from the start of the last 24 hours, in one request', async () => {
  const run = await polled(1, [{ pods: ONE_AGENT, logs: { 'node-agent-abcde': text('') } }]);

  expect(run.logPaths(0)).toStrictEqual([sinceOf('node-agent-abcde', '2026-12-04T10:00:30Z')]);
});

/** An alert line of the rt shell with its own time set to `at`. */
const alertAt = (at: string) =>
  r0001With((alert) => {
    (alert.BaseRuntimeMetadata as Record<string, unknown>).timestamp = at;
  });
/** The recorded alert of the rt shell, with its own time set to `at`, read from node-1's node agent. */
const DATED = (at: string) => ({ ...CP_ALERT, at, node: 'node-1' });

// A container that restarted between two polls has a log of its own: the one it had before is read once, from the cursor,
// and the pod is asked which container it is now, to see whether it restarted again while that was read. The kubelet
// keeps one ended container.
describe('a node agent that restarted between two polls', () => {
  const BEFORE = '2026-12-05T09:00:00Z';
  const RESTARTED_AT = '2026-12-05T10:00:10Z';
  const ENDED = { startedAt: BEFORE, finishedAt: '2026-12-05T10:00:09Z' };
  /** The pod before the restart, then as it is listed after it. */
  const before = podList(pod(POD, 'u1', { runningSince: BEFORE }));
  const restarted = (lastTerminated: { startedAt: string; finishedAt: string } = ENDED) => podList(pod(POD, 'u1', { runningSince: RESTARTED_AT, lastTerminated }));
  /** The log the container had before: the line the cursor stands at, then an alert written after it. */
  const PREVIOUS = [R(T('10:00:00.100')), R(T('10:00:09.500'))];
  /** The new container's log, in the poll that finds the restart and in the one after. */
  const RUNNING_12 = Z(T('10:00:12.000'));
  const RUNNING_15 = Z(T('10:00:15.000'));
  /** The kubelet before the restart holds the one log; after it the container before and the running one. */
  const logs =
    (ended?: readonly LogRecord[]) =>
    (poll: number): Record<string, KubeletLogs> => ({
      [POD]: poll === 0 ? { running: [R(T('10:00:00.100'))] } : { running: poll === 1 ? [RUNNING_12] : [RUNNING_12, RUNNING_15], ...(ended === undefined ? {} : { ended }) },
    });

  it("reads the previous container's log once, asks which container the pod is now, then reads the running one", async () => {
    const run = await polledOver(2, [{ pods: before }, { pods: restarted() }], logs(PREVIOUS));

    expect([run.readsOf(1), alertsOf(run.sent[1]), gapsOf(run.sent[1])]).toStrictEqual([
      [sinceOf(POD, '2026-12-05T09:59:59Z', true), podPath(POD), sinceOf(POD, '2026-12-05T10:00:08Z')],
      [CP],
      [[]],
    ]);
  });

  it('does not read the previous log again at the poll after, which lists the same start time', async () => {
    const run = await polledOver(3, [{ pods: before }, { pods: restarted() }, { pods: restarted() }], logs(PREVIOUS));

    expect(run.readsOf(2)).toStrictEqual([sinceOf(POD, '2026-12-05T10:00:11Z')]);
  });

  // Two restarts: the container read last ended before the one that ended last began, so lines of the container read
  // last may be missing, from the start of the last one that ended back.
  it('restarted twice keeps a missed part dated at the start of the last container that ended, and reads its log', async () => {
    const twice = { startedAt: '2026-12-05T10:00:05Z', finishedAt: '2026-12-05T10:00:09Z' };
    const run = await polledOver(2, [{ pods: before }, { pods: restarted(twice) }], logs([R(T('10:00:06.000'))]));

    expect([gapsOf(run.sent[1]), alertsOf(run.sent[1])]).toStrictEqual([[[{ cause: 'restarts', at: '2026-12-05T10:00:05.000Z' }]], [CP]]);
  });

  it('a gap of one cause keeps only its newest time', async () => {
    const twice = (startedAt: string, finishedAt: string) => ({ startedAt, finishedAt });
    const again = podList(pod(POD, 'u1', { runningSince: '2026-12-05T10:00:30Z', lastTerminated: twice('2026-12-05T10:00:25Z', '2026-12-05T10:00:29Z') }));
    const run = await polledOver(
      3,
      [{ pods: before }, { pods: restarted(twice('2026-12-05T10:00:05Z', '2026-12-05T10:00:09Z')) }, { pods: again }],
      (poll) => ({ [POD]: poll === 0 ? { running: [R(T('10:00:00.100'))] } : poll === 1 ? { ended: [Z(T('10:00:06.000'))], running: [RUNNING_12] } : { ended: [Z(T('10:00:27.000'))], running: [Z(T('10:00:31.000'))] } }),
    );

    expect(gapsOf(run.sent[2])).toStrictEqual([[{ cause: 'restarts', at: '2026-12-05T10:00:25.000Z' }]]);
  });

  // The pod lists a new start time and no container that ended, so netatlas cannot tell which container the log before
  // the restart is of: it does not ask for it, and the lines written after its last read are a missed part.
  it('a restart seen on a pod that names no ended container asks for no previous log, and keeps a missed part dated at the new start', async () => {
    const unnamed = podList(pod(POD, 'u1', { runningSince: RESTARTED_AT }));
    const run = await polledOver(2, [{ pods: before }, { pods: unnamed }], logs(PREVIOUS));

    expect([run.readsOf(1).filter((path) => path.includes('previous=true')), gapsOf(run.sent[1])]).toStrictEqual([
      [],
      [[{ cause: 'previous-failed', at: '2026-12-05T10:00:10.000Z', reason: 'the pod does not name the container that ran before' }]],
    ]);
  });

  // The pod's own answer names the container it runs now: another start time than the list's means it restarted again
  // between the list and the read, and the lines lost are of a container that ended before that start.
  it('a pod that restarted again while the previous log was read keeps a missed part dated at the start of the container the pod runs now', async () => {
    const lateStart = pod(POD, 'u1', { runningSince: '2026-12-05T10:00:20Z', lastTerminated: ENDED });
    const run = await polledOver(2, [{ pods: before }, { pods: restarted(), podGets: { [POD]: ok(lateStart) } }], logs(PREVIOUS));

    expect(gapsOf(run.sent[1])).toStrictEqual([[{ cause: 'restart-during-read', at: '2026-12-05T10:00:20.000Z' }]]);
  });

  // The pod GET answers when the clock reads 10:02:00; netatlas does not know whether the container restarted again, only
  // that it could not ask, so the part it may have missed is dated when it asked.
  const LATER = (poll: number, call: number) => (poll >= 1 && call > 0 ? '2026-12-05T10:02:00.000Z' : NOW);

  it("a pod GET that answers 500 after the read before the restart keeps a missed part with the API server's answer, dated when it answered, and logs it once", async () => {
    const run = await polledOver(2, [{ pods: before }, { pods: restarted(), podGets: { [POD]: status(500) } }], logs(PREVIOUS), { clock: LATER });

    expect([gapsOf(run.sent[1]), run.logged.filter((line) => line.includes('the pod node-agent-abcde: the API server answered 500')).length]).toStrictEqual([
      [[{ cause: 'pod-get-failed', at: '2026-12-05T10:02:00.000Z', reason: 'the API server answered 500' }]],
      1,
    ]);
  });

  it('a pod GET that names no running container keeps a missed part of a restart during the read, dated when it answered', async () => {
    const run = await polledOver(2, [{ pods: before }, { pods: restarted(), podGets: { [POD]: ok(pod(POD, 'u1', { lastTerminated: ENDED })) } }], logs(PREVIOUS), { clock: LATER });

    expect(gapsOf(run.sent[1])).toStrictEqual([[{ cause: 'restart-during-read', at: '2026-12-05T10:02:00.000Z' }]]);
  });

  it('a previous log that cannot be read keeps a missed part with the reason, and logs the reason once', async () => {
    const run = await polledOver(2, [{ pods: before }, { pods: restarted() }], logs());

    expect([gapsOf(run.sent[1]), run.logged.filter((line) => line.includes('the API server answered 400')).length]).toStrictEqual([
      [[{ cause: 'previous-failed', at: '2026-12-05T10:00:09.000Z', reason: 'the API server answered 400' }]],
      1,
    ]);
  });

  it('a previous log that reached 4 MiB keeps a missed part dated at the end of that container', async () => {
    const run = await polledOver(2, [{ pods: before }, { pods: restarted() }], logs([R(T('10:00:00.100')), BIG(T('10:00:05.000')), R(T('10:00:09.500'))]));

    expect(gapsOf(run.sent[1])).toStrictEqual([[{ cause: 'previous-cut', at: '2026-12-05T10:00:09.000Z' }]]);
  });

  // The clock was set back, then the container restarted: the newest lines of the container before are read, and they do
  // not hold the last line read, so a part before them may be missed. It is dated at the newest time read or at the clock
  // when the answer came, whichever is later: lines written before the step are dated up to it.
  it('a restart while the clock is back keeps a missed part when the newest lines of the container before do not hold the last line read', async () => {
    const lists = [{ pods: before }, { pods: before }, { pods: restarted() }];
    const run = await polledOver(3, lists, (poll) => ({
      [POD]:
        poll === 0
          ? { running: [Z(T('10:00:05.000'))] }
          : poll === 1
            ? { running: [Z(T('10:00:05.000')), Z(T('10:00:01.000')), Z(T('10:00:02.000'))] }
            : { ended: [Z(T('10:00:05.000')), Z(T('10:00:01.000')), Z(T('10:00:02.000')), ...ZAPS(T('10:00:03.000'), 999), Z(T('10:00:06.000'))], running: [Z(RUNNING_12.at)] },
    }));

    expect([run.readsOf(2), gapsOf(run.sent[2])]).toStrictEqual([
      [tailOf(POD, 1000, true), podPath(POD), sinceOf(POD, '2026-12-05T10:00:05Z')],
      [[{ cause: 'clock-back', at: '2026-12-05T10:00:30.000Z' }]],
    ]);
  });
});

// A container can restart after the list and before its log is read: the log read is then the new container's, and the
// end of the old one is lost unless the next poll reads it from where the read before had ended.
describe('a container that restarts after the list and before its log is read', () => {
  const FIRST = '2026-12-05T09:00:00Z';
  const listed = podList(pod(POD, 'u1', { runningSince: FIRST }));
  const restarted = podList(pod(POD, 'u1', { runningSince: '2026-12-05T10:00:20Z', lastTerminated: { startedAt: FIRST, finishedAt: '2026-12-05T10:00:15Z' } }));
  const AFTER_RESTART = { running: [Z(T('10:00:20.000')), Z(T('10:00:25.000'))], ended: [R(T('10:00:00.100')), R(T('10:00:05.000'))] };

  it('has the end of its log read at the next poll', async () => {
    const run = await polledOver(3, [{ pods: listed }, { pods: listed }, { pods: restarted }], (poll) => ({ [POD]: poll === 0 ? { running: [R(T('10:00:00.100'))] } : AFTER_RESTART }));

    expect([run.sent.slice(0, 3).map(alertsOf), run.readsOf(2), gapsOf(run.sent[2])]).toStrictEqual([
      [[CP], [], [CP]],
      [sinceOf(POD, '2026-12-05T09:59:59Z', true), podPath(POD), sinceOf(POD, '2026-12-05T10:00:24Z'), tailOf(POD, 1)],
      [[]],
    ]);
  });

  // The kubelet moved the log to a new file (the lines of the poll before are in the one it no longer reads), then the
  // container restarted. Reading the container before from the cursor of the read before would send the line it holds again.
  it('a log the kubelet moved to a new file, then a restart, sends each alert once', async () => {
    const ended = [Z(T('10:00:03.000')), R(T('10:00:04.000')), R(T('10:00:10.000'))];
    const run = await polledOver(3, [{ pods: listed }, { pods: listed }, { pods: restarted }], (poll) => ({
      [POD]: poll === 0 ? { running: [R(T('10:00:00.100'))] } : poll === 1 ? { running: [Z(T('10:00:03.000')), R(T('10:00:04.000'))] } : { running: [Z(T('10:00:20.000'))], ended },
    }));

    expect([run.sent.slice(0, 3).map(alertsOf), run.readsOf(2)]).toStrictEqual([
      [[CP], [CP], [CP]],
      [sinceOf(POD, '2026-12-05T09:59:59Z', true), podPath(POD), sinceOf(POD, '2026-12-05T10:00:09Z')],
    ]);
  });

  // The cursor from before a read that did not find its place is only for the poll after it: a restart one poll later
  // reads the container before from the cursor the last read left.
  it('the cursor kept from before a read that did not find its place is kept for one poll only', async () => {
    const run = await polledOver(4, [{ pods: listed }, { pods: listed }, { pods: listed }, { pods: restarted }], (poll) => ({
      [POD]:
        poll === 0
          ? { running: [R(T('10:00:00.100'))] }
          : poll === 1
            ? { running: [Z(T('10:00:03.000')), R(T('10:00:04.000'))] }
            : poll === 2
              ? { running: [Z(T('10:00:03.000')), R(T('10:00:04.000')), R(T('10:00:10.000'))] }
              : { running: [Z(T('10:00:20.000'))], ended: [Z(T('10:00:03.000')), R(T('10:00:04.000')), R(T('10:00:10.000')), R(T('10:00:12.000'))] },
    }));

    expect([run.readsOf(3)[0], run.sent.slice(0, 4).map(alertsOf)]).toStrictEqual([sinceOf(POD, '2026-12-05T10:00:09Z', true), [[CP], [CP], [CP], [CP]]]);
  });

  // A pod that is not Running is not read, and what it was kept for does not outlast the poll that skipped it: the
  // restart seen after it reads the container before from the cursor of the last read.
  it('a pod that is not Running between two polls drops the earlier cursor kept for a restart', async () => {
    const pending = podList(pod(POD, 'u1', { runningSince: FIRST, phase: 'Pending' }));
    const moved = [Z(T('10:00:03.000')), R(T('10:00:04.000'))];
    const run = await polledOver(4, [{ pods: listed }, { pods: listed }, { pods: pending }, { pods: restarted }], (poll): Record<string, KubeletLogs> => ({
      [POD]: poll === 0 ? { running: [R(T('10:00:00.100'))] } : poll < 3 ? { running: moved } : { running: [Z(T('10:00:20.000'))], ended: [...moved, R(T('10:00:10.000'))] },
    }));

    expect([run.sent.slice(0, 4).map(alertsOf), run.readsOf(3)[0]]).toStrictEqual([[[CP], [CP], [], [CP]], sinceOf(POD, '2026-12-05T10:00:03Z', true)]);
  });

  // The reads stand at the second after a skipped one, where a read from a time has no line to find and takes whatever it
  // gets as its place: the earlier cursor is kept all the same, so a restart that came after the list has the end of the
  // old container read at the poll that sees it.
  it('while the reads stand at the second after a skipped one has the end of its log read at the poll that sees the restart', async () => {
    const polls = [{ pods: listed }, { pods: listed }, { pods: listed }, { pods: listed }, { pods: listed }, { pods: restarted }];
    const run = await polledOver(6, polls, (poll): Record<string, KubeletLogs> => ({
      [POD]: poll <= 3 ? { running: CUT_LOG } : { running: [Z(T('10:00:20.000')), Z(T('10:00:25.000'))], ended: [...CUT_LOG, R(T('10:00:05.000'))] },
    }));

    expect([run.sent.slice(0, 6).map(alertsOf), run.readsOf(5), gapsOf(run.sent[5])]).toStrictEqual([
      [[CP], [], [], [], [], [CP]],
      [sinceOf(POD, '2026-12-05T10:00:01Z', true), podPath(POD), sinceOf(POD, '2026-12-05T10:00:24Z'), tailOf(POD, 1)],
      [SKIP],
    ]);
  });

  // The reads stand at the second of a cut line that came after the cursor's, with no line of that second read yet. The old
  // container's line of more than 4 MiB at that second is cut in the read of its end, so what lies behind it is lost, and
  // the part says so, dated at the end of that container.
  it('while the reads stand at a cut line\'s second keeps the missed part for the container before the restart that reached 4 MiB, dated at its end', async () => {
    const old = [filler(3 * 1024 * 1024)(T('09:59:59.500')), R(T('10:00:00.500')), BIG(T('10:00:03.000'))];
    const polls = [{ pods: listed }, { pods: listed }, { pods: listed }, { pods: listed }, { pods: restarted }];
    const run = await polledOver(5, polls, (poll): Record<string, KubeletLogs> => ({
      [POD]: poll <= 2 ? { running: old } : { running: [Z(T('10:00:20.000')), Z(T('10:00:25.000'))], ended: [...old, R(T('10:00:10.000'))] },
    }));

    expect([run.sent.slice(0, 5).map(alertsOf), run.readsOf(4), gapsOf(run.sent[4]), skippedOf(run.sent[4])]).toStrictEqual([
      [[CP], [], [], [], []],
      [sinceOf(POD, '2026-12-05T10:00:03Z', true), podPath(POD), sinceOf(POD, '2026-12-05T10:00:24Z'), tailOf(POD, 1)],
      [[{ cause: 'previous-cut', at: '2026-12-05T10:00:15.000Z' }]],
      [0],
    ]);
  });

  // Two seconds skipped in a row: the second read took no line and moved the cursor past the second burst, so asking again
  // from before that burst can only meet it again. The cursor kept for a restart is the one before the read that took
  // lines, so the log of the container that ended is read from the second after the last skip and reaches the alert
  // written after both bursts.
  it('two skipped seconds in a row, then a restart between two polls, read the log before the restart from the second after the last skip', async () => {
    const twoBursts = [R(T('10:00:00.100')), BIG(T('10:00:00.200')), BIG(T('10:00:01.200'))];
    const polls = [{ pods: listed }, { pods: listed }, { pods: listed }, { pods: listed }, { pods: restarted }];
    const run = await polledOver(5, polls, (poll): Record<string, KubeletLogs> => ({
      [POD]: poll <= 3 ? { running: twoBursts } : { running: [Z(T('10:00:20.000'))], ended: [...twoBursts, R(T('10:00:05.000'))] },
    }));

    expect([run.sent.slice(0, 5).map(alertsOf), run.readsOf(4), gapsOf(run.sent[4]), skippedOf(run.sent[4])]).toStrictEqual([
      [[CP], [], [], [], [CP]],
      [sinceOf(POD, '2026-12-05T10:00:02Z', true), podPath(POD), sinceOf(POD, '2026-12-05T10:00:04Z')],
      [[{ cause: 'skip', at: '2026-12-05T10:00:01.999Z' }]],
      [2],
    ]);
  });
});

// A pod that names a container that ended within the 24 hours has more log than its running container holds: the first
// read reads that one too, and says so when containers before it may hold lines of the 24 hours.
describe('the first read of a node agent pod that names a container that ended', () => {
  const FINISHED = '2026-12-05T08:59:59Z';
  const named = (startedAt: string, finishedAt = FINISHED, restartCount?: number) =>
    podList(pod(POD, 'u1', { runningSince: '2026-12-05T09:00:00Z', lastTerminated: { startedAt, finishedAt }, ...(restartCount === undefined ? {} : { restartCount }) }));
  const kubeletLogs = (): Record<string, KubeletLogs> => ({ [POD]: { running: [Z(T('09:30:00.000'))], ended: [R(T('08:00:00.000'))] } });

  it("reads that container's log first, from 24 hours back", async () => {
    const run = await polledOver(1, [{ pods: named('2026-12-04T20:00:00Z', FINISHED, 1) }], kubeletLogs);

    expect([run.readsOf(0), alertsOf(run.sent[0]), gapsOf(run.sent[0])]).toStrictEqual([
      [sinceOf(POD, '2026-12-04T10:00:30Z', true), podPath(POD), sinceOf(POD, '2026-12-05T07:59:59Z')],
      [CP],
      [[]],
    ]);
  });

  it.each<[string, number | undefined, string, string[]]>([
    ['twice, started within the 24 hours', 2, '2026-12-04T20:00:00Z', ['2026-12-04T20:00:00.000Z']],
    ['once', 1, '2026-12-04T20:00:00Z', []],
    ['a pod that does not say how often', undefined, '2026-12-04T20:00:00Z', ['2026-12-04T20:00:00.000Z']],
    ['twice, started at the start of the 24 hours', 2, '2026-12-04T10:00:30Z', ['2026-12-04T10:00:30.000Z']],
    ['twice, started a second before', 2, '2026-12-04T10:00:29Z', []],
  ])("keeps a missed part at the ended container's start only when it started within the 24 hours and the container restarted more than once: %s", async (_case, restartCount, startedAt, parts) => {
    const run = await polledOver(1, [{ pods: named(startedAt, FINISHED, restartCount) }], kubeletLogs);

    expect(gapsOf(run.sent[0])).toStrictEqual([parts.map((at) => ({ cause: 'restarts', at }))]);
  });

  it.each<[string, string, string[]]>([
    ['a container that finished a second before the 24 hours', '2026-12-04T10:00:29Z', [firstRead(POD)]],
    ['a container that finished at the start of the 24 hours', '2026-12-04T10:00:30Z', [sinceOf(POD, '2026-12-04T10:00:30Z', true), podPath(POD), firstRead(POD)]],
  ])('asks for the ended container only when it finished within the 24 hours: %s', async (_case, finishedAt, reads) => {
    const run = await polledOver(1, [{ pods: named('2026-12-03T10:00:00Z', finishedAt) }], () => ({ [POD]: { running: [], ended: [] } }));

    expect(run.readsOf(0)).toStrictEqual(reads);
  });
});

// A pod whose container waits (a crash loop's back-off) names no running container, and the kubelet answers a read of it
// from the container that ended. The pod's own answer saying the same is no news: nothing restarted while its log was read.
describe('a node agent whose container waits', () => {
  const FIRST_ENDED = { startedAt: '2026-12-05T09:00:00Z', finishedAt: '2026-12-05T09:59:00Z' };
  const waiting = podList(pod(POD, 'u1', { lastTerminated: FIRST_ENDED, restartCount: 1 }));

  it('keeps no missed part at the first read when the pod still names no running container, at that poll and the next', async () => {
    const run = await polledOver(2, [{ pods: waiting }], () => ({ [POD]: { ended: [R(T('09:30:00.000'))] } }));

    expect([run.readsOf(0), alertsOf(run.sent[0]), gapsOf(run.sent[0]), gapsOf(run.sent[1])]).toStrictEqual([
      [sinceOf(POD, '2026-12-04T10:00:30Z', true), podPath(POD), sinceOf(POD, '2026-12-05T09:29:59Z'), tailOf(POD, 1)],
      [CP],
      [[]],
      [[]],
    ]);
  });

  // Two containers ran and ended between the polls: the first poll left the start of the container it read as the one read
  // last, so the second poll sees the restart and reads the container that ended last. The first of the two is not in the
  // kubelet's files, and netatlas cannot tell that only one ran, so the part for containers it may have missed is kept at
  // the start of the one it reads.
  it('has the log of a container that ran and ended before the next poll read at that poll, and keeps a missed part at its start', async () => {
    const second = { startedAt: '2026-12-05T10:00:40Z', finishedAt: '2026-12-05T10:00:55Z' };
    const next = podList(pod(POD, 'u1', { runningSince: '2026-12-05T10:01:10Z', lastTerminated: second, restartCount: 2 }));
    const clock = (poll: number) => (poll === 0 ? NOW : '2026-12-05T10:01:30.000Z');
    const run = await polledOver(2, [{ pods: waiting }, { pods: next }], (poll): Record<string, KubeletLogs> => ({ [POD]: poll === 0 ? { ended: [R(T('09:30:00.000'))] } : { running: [Z(T('10:01:10.000'))], ended: [R(T('10:00:45.000'))] } }), { clock });

    expect([run.readsOf(1), alertsOf(run.sent[1]), gapsOf(run.sent[1])]).toStrictEqual([
      [sinceOf(POD, '2026-12-05T09:29:59Z', true), podPath(POD), sinceOf(POD, '2026-12-05T10:00:44Z')],
      [CP],
      [[{ cause: 'restarts', at: '2026-12-05T10:00:40.000Z' }]],
    ]);
  });

  // The list names the container that ran 09:00 to 09:59; before the log is read another one runs and ends, and the
  // kubelet keeps only that one. The pod's answer names no running container either, so it agrees with the list on that,
  // but it names another ended container than the list did: the one the list named is gone unread, and the part says so,
  // dated when the pod answered. The row above, where the pod's answer names the same ended container, keeps no part.
  it('a first read of a waiting pod whose next container ran and ended before its log was read keeps a missed part dated when the pod answered', async () => {
    const next = { startedAt: '2026-12-05T10:00:10Z', finishedAt: '2026-12-05T10:00:20Z' };
    const answered = ok(pod(POD, 'u1', { lastTerminated: next, restartCount: 2 }));
    const run = await polledOver(1, [{ pods: waiting, podGets: { [POD]: answered } }], () => ({ [POD]: { ended: [R(T('10:00:15.000'))] } }));

    expect([run.readsOf(0), alertsOf(run.sent[0]), gapsOf(run.sent[0])]).toStrictEqual([
      [sinceOf(POD, '2026-12-04T10:00:30Z', true), podPath(POD), sinceOf(POD, '2026-12-05T10:00:14Z'), tailOf(POD, 1)],
      [CP],
      [[{ cause: 'restart-during-read', at: '2026-12-05T10:00:30.000Z' }]],
    ]);
  });
});

// The node's clock stepped back: its lines are dated before the last line read, which a read since that line never
// returns. A read that brings nothing new asks for the newest line to see it, then for the newest 1,000 lines.
describe('a node agent whose clock went back', () => {
  /** The line written after the step, ten minutes before the last line read. */
  const AFTER_STEP = R(T('10:00:05.000'));
  const NEWEST = Z(T('10:10:00.000'));
  /** The log: the newest line before the step, and after it what `more` adds. */
  const log =
    (more: (poll: number) => LogRecord[]) =>
    (poll: number): Record<string, KubeletLogs> => ({ [POD]: { running: poll === 0 ? [NEWEST] : [NEWEST, AFTER_STEP, ...more(poll)] } });

  it('reads the newest 1,000 lines in the same poll when the newest line is dated before the last one read, and sends the line after the step once', async () => {
    const run = await polledOver(2, [{ pods: ONE_AGENT }], log(() => []));

    expect([run.readsOf(1), alertsOf(run.sent[1]), gapsOf(run.sent[1])]).toStrictEqual([
      [sinceOf(POD, '2026-12-05T10:09:59Z'), tailOf(POD, 1), tailOf(POD, 1000)],
      [CP],
      [[]],
    ]);
  });

  // The cursor is now ten minutes before the newest time read: the next read takes the newest lines at once, with no
  // line to ask for first, until the clock passes it.
  it('goes on reading the newest 1,000 lines at the next poll, asking for no single line first', async () => {
    const run = await polledOver(3, [{ pods: ONE_AGENT }], log(() => []));

    expect([run.readsOf(2), alertsOf(run.sent[2])]).toStrictEqual([[tailOf(POD, 1000)], []]);
  });

  // More than 1,000 lines were written since the last read, so the newest 1,000 may not reach back to the line the cursor
  // stands at. The lines are all after it, and the part before them is a missed one, dated at the newest time read: the
  // lines written before the step are dated up to it, so the first line taken is no bound on what was missed. The log
  // here is ten minutes ahead of the clock when the answer came, and no alert it holds is counted later than 5 minutes
  // after that clock (a later one is left out as dated ahead), so the part is dated there.
  it('sends every line of the newest 1,000 lines when they do not hold the last line read, at the first read after the step, and keeps a missed part dated at the newest time read, no later than 5 minutes after the clock at the answer', async () => {
    const run = await polledOver(2, [{ pods: ONE_AGENT }], log(() => ZAPS(T('10:00:06.000'), 999)));

    expect([run.readsOf(1), alertsOf(run.sent[1]), gapsOf(run.sent[1])]).toStrictEqual([
      [sinceOf(POD, '2026-12-05T10:09:59Z'), tailOf(POD, 1), tailOf(POD, 1000)],
      [CP],
      [[{ cause: 'clock-back', at: '2026-12-05T10:05:30.000Z' }]],
    ]);
  });

  // The kubelet started a new file: the line the cursor stands at is in the old one, which it no longer reads. The
  // number of lines says nothing about whether the log's start was reached, so a part is kept all the same.
  it('sends every line of newest lines that do not hold the last line read, also when they are fewer than 1,000, and keeps a missed part dated at the newest time read, no later than 5 minutes after the clock at the answer', async () => {
    const run = await polledOver(2, [{ pods: ONE_AGENT }], (poll) => ({ [POD]: { running: poll === 0 ? [NEWEST] : [AFTER_STEP] } }));

    expect([alertsOf(run.sent[1]), gapsOf(run.sent[1])]).toStrictEqual([[CP], [[{ cause: 'clock-back', at: '2026-12-05T10:05:30.000Z' }]]]);
  });

  // More than 1,000 lines were written since the last read: the line the cursor stands at is not among the newest.
  it('keeps a missed part dated at the newest time read, no later than 5 minutes after the clock at the answer, when the newest lines do not hold the last line read', async () => {
    const run = await polledOver(3, [{ pods: ONE_AGENT }], log((poll) => (poll >= 2 ? [R(T('10:00:07.000')), ...ZAPS(T('10:00:08.000'), 999)] : [])));

    expect([gapsOf(run.sent[2]), alertsOf(run.sent[2])]).toStrictEqual([[[{ cause: 'clock-back', at: '2026-12-05T10:05:30.000Z' }]], [CP]]);
  });

  // A clock that steps back mostly stepped back because it ran ahead. Every line the read missed was written before the
  // answer came, and an alert dated more than 5 minutes after netatlas's clock is left out, so no missed alert that counts
  // is dated later than the answer's clock plus 5 minutes: a node whose clock ran 30 days ahead does not keep every count
  // of the cluster saying `or more` for 30 days.
  it('a node whose clock ran 30 days ahead and was set right keeps a missed part dated 5 minutes after the clock at the answer', async () => {
    const ahead = Z('2027-01-04T10:00:00.000000000Z');
    // Each reading after the poll's first is 10:02:00 in the second poll: the answers come at that time.
    const clock = (poll: number, call: number) => (poll === 0 || call === 0 ? NOW : '2026-12-05T10:02:00.000Z');
    const run = await polledOver(2, [{ pods: ONE_AGENT }], (poll) => ({ [POD]: { running: poll === 0 ? [ahead] : [ahead, R(T('10:00:05.000')), ...ZAPS(T('10:00:06.000'), 999)] } }), { clock });

    expect([alertsOf(run.sent[1]), gapsOf(run.sent[1])]).toStrictEqual([[CP], [[{ cause: 'clock-back', at: '2026-12-05T10:07:00.000Z' }]]]);
  });

  // The kubelet counts the records of its file, and a line longer than the runtime's line size is several records: the
  // newest 1,000 records can join into fewer lines, and still not reach the line the cursor stands at.
  it('newest lines whose records join into fewer than 1,000 lines, without the last line read, keep a missed part dated no later than 5 minutes after the clock at the answer', async () => {
    const joined: LogRecord[] = [
      R(T('10:00:04.000')),
      { at: T('10:00:05.000'), text: 'part-one ', partial: true },
      { at: T('10:00:05.001'), text: 'part-two ', partial: true },
      { at: T('10:00:05.002'), text: 'part-three' },
      ...ZAPS(T('10:00:06.000'), 997),
    ];
    const run = await polledOver(2, [{ pods: ONE_AGENT }], (poll) => ({ [POD]: { running: poll === 0 ? [NEWEST] : [NEWEST, ...joined] } }));

    expect([run.readsOf(1), alertsOf(run.sent[1]), gapsOf(run.sent[1])]).toStrictEqual([
      [sinceOf(POD, '2026-12-05T10:09:59Z'), tailOf(POD, 1), tailOf(POD, 1000)],
      [],
      [[{ cause: 'clock-back', at: '2026-12-05T10:05:30.000Z' }]],
    ]);
  });
});

// The kubelet leaves out a record older than the second a read asks from and still counts it as read: the rest of a line
// whose first part was left out comes with no time, as the kubelet's own code writes it. netatlas takes a line only when it
// starts with a time, so the rest of a line that began before the second asked for is no line, and no alert (the rest here
// is a whole alert line by itself, so a read that took it as a line would send an alert the line it belongs to is not).
it('the rest of a line that began before the second a read asks from is not read as a line of its own', async () => {
  const day = '2026-12-04';
  const log: LogRecord[] = [{ at: T('10:00:29.900', day), text: 'the start of a long line ', partial: true }, R(T('10:00:30.100', day)), Z(T('10:00:31.000', day))];
  const run = await polledOver(2, [{ pods: ONE_AGENT }], () => ({ [POD]: { running: log } }));

  expect([alertsOf(run.sent[0]), unreadOf(run.sent[0]), alertsOf(run.sent[1]), run.readsOf(1)]).toStrictEqual([[], [], [], [sinceOf(POD, '2026-12-04T10:00:30Z'), tailOf(POD, 1)]]);
});

// A node's clock keeps no alert in the future: an alert dated more than 5 minutes after the clock when its log answered
// is left out and counted, so one line cannot hold a place among the 2,000 kept.
describe('alert lines dated ahead of the poll', () => {
  const lines = (...times: string[]) => times.map((at, i) => kubeletLine(`2026-12-05T10:00:00.${i + 1}00000000Z`, alertAt(at))).join('');

  it('keeps an alert 5 minutes less 1 s and exactly 5 minutes ahead, and leaves out one 5 minutes and 1 s ahead, counting it', async () => {
    const answered = lines('2026-12-05T10:05:29.000Z', '2026-12-05T10:05:30.000Z', '2026-12-05T10:05:31.000Z');
    const run = await polled(1, [{ pods: ONE_AGENT, logs: { 'node-agent-abcde': text(answered) } }]);

    expect([alertsOf(run.sent[0]), aheadOf(run.sent[0])]).toStrictEqual([
      [DATED('2026-12-05T10:05:30.000Z'), DATED('2026-12-05T10:05:29.000Z')],
      [{ count: 1, newest: '2026-12-05T10:00:30.000Z' }],
    ]);
  });

  it('adds the lines of a later poll to the count', async () => {
    const run = await polled(2, [
      { pods: ONE_AGENT, logs: { 'node-agent-abcde': text(lines('2026-12-05T10:05:31.000Z')) } },
      { pods: ONE_AGENT, logs: { 'node-agent-abcde': text(lines('2026-12-05T10:05:31.000Z') + kubeletLine('2026-12-05T10:00:00.800000000Z', alertAt('2026-12-05T10:06:00.000Z'))) } },
    ]);

    expect(run.sent.slice(0, 2).map(aheadOf)).toStrictEqual([[{ count: 1, newest: '2026-12-05T10:00:30.000Z' }], [{ count: 2, newest: '2026-12-05T10:00:30.000Z' }]]);
  });

  // The log answers minutes after the poll began, so a line is judged against the clock when its answer came: a node that
  // keeps good time is not blamed for the minutes its own reads took.
  it.each<[string, string, unknown[], unknown]>([
    ['4 minutes after the read', '2026-12-05T10:10:30.000Z', [DATED('2026-12-05T10:10:30.000Z')], null],
    ['5 minutes and 1 s after the read', '2026-12-05T10:11:31.000Z', [], { count: 1, newest: '2026-12-05T10:06:30.000Z' }],
  ])('an alert read 6 minutes after the poll began, dated %s, is judged against the clock at the read', async (_case, at, alerts, ahead) => {
    const run = await polled(1, [{ pods: ONE_AGENT, logs: { [POD]: text(lines(at)) } }], { clock: (_poll, call) => (call === 0 ? NOW : '2026-12-05T10:06:30.000Z') });

    expect([run.sent[0]?.at, alertsOf(run.sent[0]), aheadOf(run.sent[0])]).toStrictEqual([NOW, alerts, [ahead]]);
  });

  it('an agent that read nothing ahead has none to count', async () => {
    const run = await polled(1, [{ pods: ONE_AGENT, logs: { 'node-agent-abcde': text(R0001_AT_10) } }]);

    expect(aheadOf(run.sent[0])).toStrictEqual([null]);
  });
});

// The lines a node's log could not give are the node's, not a pod's: a pod replaced on the node, or a node that runs no pod
// for a while, does not lose them. A node that ran no pod for over a day is forgotten, for what it missed is out of the 24
// hours the page counts.
describe('the misses of a node', () => {
  const agentRows = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.agents : p);
  const UNREAD_AT_100 = [{ field: 'RuntimeK8sDetails.namespace', count: 1, newest: '2026-12-05T10:00:00.100Z' }];
  /** What a poll keeps of node-1 once its node agent pod is gone, after a read that could not read one line. */
  const GONE = { node: 'node-1', unread: UNREAD_AT_100, skipped: 0, gaps: [], ahead: null };
  const unreadLine = kubeletLine(T('10:00:00.100'), NO_NAMESPACE);
  const NEW_POD = 'node-agent-fghij';

  it('a pod replaced on the same node keeps the unread lines and the lines dated ahead of the pod before it', async () => {
    const run = await polled(2, [
      { pods: ONE_AGENT, logs: { [POD]: text(unreadLine + kubeletLine(T('10:00:00.200'), alertAt('2026-12-05T10:05:31.000Z'))) } },
      { pods: podList(pod(NEW_POD, 'u2')), logs: { [NEW_POD]: text('') } },
    ]);

    expect(agentRows(run.sent[1])).toStrictEqual([{ pod: NEW_POD, node: 'node-1', read: { state: 'read' }, unread: UNREAD_AT_100, skipped: 0, gaps: [], ahead: { count: 1, newest: NOW }, waiting: false }]);
  });

  it('a pod replaced on the same node keeps the skipped second of the pod before it', async () => {
    const polls = [{ pods: ONE_AGENT }, { pods: ONE_AGENT }, { pods: ONE_AGENT }, { pods: podList(pod(NEW_POD, 'u2')) }];
    const run = await polledOver(4, polls, (poll): Record<string, KubeletLogs> => (poll < 3 ? { [POD]: { running: CUT_LOG } } : { [NEW_POD]: { running: [Z(T('10:00:20.000'))] } }));

    expect(agentRows(run.sent[3])).toStrictEqual([{ pod: NEW_POD, node: 'node-1', read: { state: 'read' }, unread: [], skipped: 1, gaps: SKIP, ahead: null, waiting: false }]);
  });

  // The 24 hours are counted from the clock of the poll that lists the node.
  it.each<[string, string, unknown]>([
    ['24 hours after it', '2026-12-06T10:00:00.100Z', [GONE]],
    ['a millisecond later', '2026-12-06T10:00:00.101Z', undefined],
  ])('a node whose pod is gone keeps its missed parts in the poll while their newest time is within the 24 hours: %s', async (_case, later, kept) => {
    const run = await polled(3, [{ pods: ONE_AGENT, logs: { [POD]: text(unreadLine) } }, { pods: podList() }], { clock: (poll) => (poll < 2 ? NOW : later) });

    expect([goneOf(run.sent[1]), goneOf(run.sent[2])]).toStrictEqual([[GONE], kept]);
  });

  // Each part of a gone node's misses has its own time: the part whose time left the 24 hours goes, the others stay.
  it.each<[string, string, unknown]>([
    ['exactly 24 hours old', '2026-12-06T10:00:00.100Z', [{ node: 'node-1', unread: UNREAD_AT_100, skipped: 0, gaps: [], ahead: { count: 1, newest: NOW } }]],
    ['a millisecond older', '2026-12-06T10:00:00.101Z', [{ node: 'node-1', unread: [], skipped: 0, gaps: [], ahead: { count: 1, newest: NOW } }]],
  ])('a node whose pod is gone keeps the parts of its misses that are within the 24 hours and drops those that left them: an unread field %s', async (_case, later, expected) => {
    const logs = { [POD]: text(unreadLine + kubeletLine(T('10:00:00.200'), alertAt('2026-12-05T10:05:31.000Z'))) };
    const run = await polled(3, [{ pods: ONE_AGENT, logs }, { pods: podList() }], { clock: (poll) => (poll < 2 ? NOW : later) });

    expect(goneOf(run.sent[2])).toStrictEqual(expected);
  });

  // The nodes gone before come first, then those gone at this poll, each in the order of the poll that listed them last.
  it('lists the nodes gone before first, then those gone at the poll, each in the order of the poll that listed them', async () => {
    const onNodes = (...nodes: string[]) => podList(...nodes.map((node) => pod(`node-agent-${node}`, `uid-${node}`, { node })));
    const logs = Object.fromEntries(['node-1', 'node-2', 'node-3'].map((node) => [`node-agent-${node}`, text(unreadLine)]));
    const run = await polled(3, [{ pods: onNodes('node-2', 'node-1'), logs }, { pods: onNodes('node-3'), logs }, { pods: podList() }]);

    const namesOf = (p: AlertsPoll | undefined) => {
      const gone = goneOf(p);
      return Array.isArray(gone) ? gone.map((g: GoneNode) => g.node) : gone;
    };

    expect([namesOf(run.sent[1]), namesOf(run.sent[2])]).toStrictEqual([
      ['node-2', 'node-1'],
      ['node-2', 'node-1', 'node-3'],
    ]);
  });

  // The most nodes kept is the most node agents the source lists, so a cut needs more gone nodes than one poll lists: two
  // polls of 3,000 nodes each, then a poll that lists none. Of two nodes whose misses have one time, the one gone first stays.
  it('keeps at most 5,000 gone nodes, dropping those gone last when their times are equal', async () => {
    const onNodes = (from: number, to: number) => podList(...Array.from({ length: to - from }, (_, i) => pod(`node-agent-${from + i}`, `uid-${from + i}`, { node: `node-${from + i}` })));
    const logs = (from: number, to: number) => Object.fromEntries(Array.from({ length: to - from }, (_, i) => [`node-agent-${from + i}`, text(unreadLine)]));
    const run = await polled(3, [{ pods: onNodes(1, 3001), logs: logs(1, 3001) }, { pods: onNodes(3001, 6001), logs: logs(3001, 6001) }, { pods: podList() }]);
    const gone = goneOf(run.sent[2]);

    expect(Array.isArray(gone) ? [gone.length, gone[0]?.node, gone[4999]?.node] : gone).toStrictEqual([5000, 'node-1', 'node-5000']);
  });

  it('a node whose pod comes back gets its missed parts back', async () => {
    const run = await polled(3, [{ pods: ONE_AGENT, logs: { [POD]: text(unreadLine) } }, { pods: podList() }, { pods: podList(pod(NEW_POD, 'u2')), logs: { [NEW_POD]: text('') } }]);

    expect([goneOf(run.sent[1]), unreadOf(run.sent[2]), goneOf(run.sent[2])]).toStrictEqual([[GONE], UNREAD_AT_100, undefined]);
  });

  it("two pods listed on one node carry that node's misses once, on the first, with both reads added", async () => {
    const run = await polled(1, [
      {
        pods: podList(pod('node-agent-aaaaa', 'u1'), pod('node-agent-bbbbb', 'u2')),
        logs: { 'node-agent-aaaaa': text(unreadLine), 'node-agent-bbbbb': text(kubeletLine(T('10:00:00.200'), NO_NAMESPACE)) },
      },
    ]);

    expect(agentRows(run.sent[0])).toStrictEqual([
      { ...READ_AGENT, pod: 'node-agent-aaaaa', unread: [{ field: 'RuntimeK8sDetails.namespace', count: 2, newest: '2026-12-05T10:00:00.200Z' }] },
      { ...READ_AGENT, pod: 'node-agent-bbbbb' },
    ]);
  });
});

// What a node keeps of what it may have missed lasts only while its own time is within the 24 hours the page counts, with a
// pod or without one: a part older than that hides no alert of the 24 hours, so a node does not carry a note, and a count does
// not say `or more`, for a part from weeks ago. The start of the 24 hours counts, as it does for the alerts dropped at the limit.
describe('how long a node with a pod keeps what it may have missed', () => {
  const NO_PARTS = { unread: [], skipped: 0, gaps: [], ahead: null };
  /** What the first node agent of a poll carries of its node's misses. */
  const partsOf = (p: AlertsPoll | undefined) => {
    const agent = p?.kind === 'read' ? p.agents[0] : undefined;
    return agent === undefined ? p : { unread: agent.unread, skipped: agent.skipped, gaps: agent.gaps, ahead: agent.ahead };
  };
  /** The clock reads `NOW` until poll `from` and `later` from it. */
  const clockFrom = (from: number, later: string) => ({ clock: (poll: number) => (poll < from ? NOW : later) });
  const restarted = podList(
    pod(POD, 'u1', { runningSince: '2026-12-05T10:00:00Z', lastTerminated: { startedAt: '2026-12-05T09:00:00Z', finishedAt: '2026-12-05T09:59:00Z' }, restartCount: 2 }),
  );
  const staticLog = (line: string) => [{ pods: ONE_AGENT, logs: { [POD]: text(line) } }];

  /** Each row: the run to the last poll, the misses it has before they leave, and the times 24 hours after the part's own time and a millisecond later. */
  it.each<[string, (later: string) => Promise<AlertsPoll | undefined>, unknown, string, string]>([
    [
      'a missed part',
      async (later) => (await polledOver(3, [{ pods: restarted }], () => ({ [POD]: { running: [], ended: [] } }), clockFrom(1, later))).sent[2],
      { unread: [], skipped: 0, gaps: [{ cause: 'restarts', at: '2026-12-05T09:00:00.000Z' }], ahead: null },
      '2026-12-06T09:00:00.000Z',
      '2026-12-06T09:00:00.001Z',
    ],
    [
      'a skipped second',
      async (later) => (await polledOver(5, [{ pods: ONE_AGENT }], afterBurst(), clockFrom(3, later))).sent[4],
      { unread: [], skipped: 1, gaps: SKIP, ahead: null },
      '2026-12-06T10:00:00.999Z',
      '2026-12-06T10:00:01.000Z',
    ],
    [
      'lines dated ahead',
      async (later) => (await polled(3, staticLog(kubeletLine(T('10:00:00.100'), alertAt('2026-12-05T10:05:31.000Z'))), clockFrom(1, later))).sent[2],
      { unread: [], skipped: 0, gaps: [], ahead: { count: 1, newest: NOW } },
      '2026-12-06T10:00:30.000Z',
      '2026-12-06T10:00:30.001Z',
    ],
    [
      'an unread field',
      async (later) => (await polled(3, staticLog(kubeletLine(T('10:00:00.100'), NO_NAMESPACE)), clockFrom(1, later))).sent[2],
      { unread: [{ field: 'RuntimeK8sDetails.namespace', count: 1, newest: '2026-12-05T10:00:00.100Z' }], skipped: 0, gaps: [], ahead: null },
      '2026-12-06T10:00:00.100Z',
      '2026-12-06T10:00:00.101Z',
    ],
  ])('keeps %s while its time is within the 24 hours, and no longer after it left them', async (_kind, run, kept, exactly, over) => {
    expect([partsOf(await run(exactly)), partsOf(await run(over))]).toStrictEqual([kept, NO_PARTS]);
  });
});

// A poll keeps the newest 2,000 alerts however many nodes answered, newest first, and says when it dropped some.
it('a poll of three pods whose reads hold 1,500 alerts each sends the newest 2,000, newest first, and says some were cut', async () => {
  const names = ['node-agent-p1', 'node-agent-p2', 'node-agent-p3'];
  const bases = ['2026-12-05T10:00:00.000Z', '2026-12-05T10:00:01.500Z', '2026-12-05T10:00:03.000Z'];
  // Each alert is dated its own millisecond after its pod's base; the kubelet's time of the line is the same millisecond.
  const logOfPod = (base: string) =>
    text(Array.from({ length: 1500 }, (_, i) => new Date(Date.parse(base) + i).toISOString()).map((at) => kubeletLine(at.replace('Z', '000000Z'), alertAt(at))).join(''));
  const run = await polled(1, [{ pods: agentPods('p', 3), logs: Object.fromEntries(names.map((n, i) => [n, logOfPod(bases[i] ?? '')])) }]);
  const poll = run.sent[0];
  const alerts = poll?.kind === 'read' ? poll.alerts : [];

  expect([alerts.length, alerts[0]?.at, alerts.at(-1)?.at, cutOf(poll)]).toStrictEqual([2000, '2026-12-05T10:00:04.499Z', '2026-12-05T10:00:02.500Z', true]);
});

// A 404 on the node agent list shows what it always showed, but the list is not known to be complete, so the cursors and the
// misses of the poll before are kept: read again from the last 24 hours, each alert of the 24 hours would be kept twice.
it('a poll whose node agent list answers 404 keeps every cursor, so the poll after asks from the cursor and the store holds the alert once', async () => {
  const run = await polled(3, [
    { pods: ONE_AGENT, logs: { [POD]: text(R0001_AT_10) } },
    { pods: status(404) },
    { pods: ONE_AGENT, logs: { [POD]: text(R0001_AT_10) } },
  ]);
  let store: ClusterAlerts | undefined;
  for (const poll of run.sent.slice(0, 3)) store = reduceAlerts(store, poll);

  expect([withoutAt(run.sent[1]), run.logPaths(2), store?.alerts]).toStrictEqual([
    { kind: 'read', agents: [], rules: NONE_SERVED, alerts: [] },
    // The read from the cursor gets back the one line it already has and brings nothing new, so the newest line is asked for.
    [sinceOf(POD, '2026-12-05T09:59:59Z'), tailOf(POD, 1)],
    [CP],
  ]);
});

// The node agent list is asked 100 pods a page, so a cluster of hundreds of nodes does not fail the 8 MiB cap of one answer.
describe('the node agents listed in pages', () => {
  /** A page of a node agent list holding the node agent pods named `names`, with the token of the page after it. */
  const podPage = (names: readonly string[], next?: string): KubeAnswer =>
    ok({ apiVersion: 'v1', kind: 'PodList', metadata: { resourceVersion: '1', ...(next === undefined ? {} : { continue: next }) }, items: names.map((name, i) => pod(name, `${name}-u${i}`)) });
  /** The pod list's paths a run asked, in order. */
  const listsAsked = (run: ReturnType<typeof start>) => run.asked.filter((a) => a.path.startsWith(PODS_BASE)).map((a) => a.path);
  const agentsOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.agents.map((a) => a.pod) : p);
  const emptyLogs = (...names: string[]) => Object.fromEntries(names.map((n) => [n, text('')]));
  const HUGE = 'x'.repeat(70 * 1024 * 1024);
  /** A page whose one item's name is `name`, with the token of the page after it when there is one. */
  const hugePage = (name: string, next?: string): KubeAnswer => ok({ apiVersion: 'v1', kind: 'PodList', metadata: { resourceVersion: '1', ...(next === undefined ? {} : { continue: next }) }, items: [{ metadata: { name } }] });

  it('three node agents over two pages are all read, and each log is asked once', async () => {
    const run = await polled(1, [
      {
        pages: { [listPath(2)]: [podPage(['node-agent-a1', 'node-agent-a2'], 't1')], [listPath(2, 't1')]: [podPage(['node-agent-a3'])] },
        logs: emptyLogs('node-agent-a1', 'node-agent-a2', 'node-agent-a3'),
      },
    ], { pageLimit: 2 });

    expect([run.sent[0]?.kind, agentsOf(run.sent[0]), listsAsked(run), run.logPaths(0)]).toStrictEqual([
      'read',
      ['node-agent-a1', 'node-agent-a2', 'node-agent-a3'],
      [listPath(2), listPath(2, 't1')],
      [firstRead('node-agent-a1'), firstRead('node-agent-a2'), firstRead('node-agent-a3')],
    ]);
  });

  // A page that fails fails the whole listing, and the cursors of the poll before are kept: read again from the last 24
  // hours, each alert would be kept twice.
  it('a page that fails is a failed listing, and the next poll reads each log from where the last read ended', async () => {
    const names = ['node-agent-a1', 'node-agent-a2', 'node-agent-a3'];
    const lists = { [listPath(2)]: [podPage(names.slice(0, 2), 't1')], [listPath(2, 't1')]: [podPage(names.slice(2))] };
    const firstLogs = Object.fromEntries(names.map((n) => [n, text(R0001_AT_10)]));
    const thirdLogs = Object.fromEntries(names.map((n) => [n, text(R0001_AT_10 + kubeletLine('2026-12-05T10:00:20.000000000Z', LINE.zap))]));
    const run = start([{ pages: lists, logs: firstLogs }, { pages: { ...lists, [listPath(2, 't1')]: [status(500)] } }, { pages: lists, logs: thirdLogs }], QUICK, undefined, { pageLimit: 2 });
    await vi.waitFor(() => expect(run.sent.length).toBeGreaterThanOrEqual(3));
    await run.stop();

    expect([withoutAt(run.sent[1]), run.logPaths(1), run.logPaths(2)]).toStrictEqual([
      { kind: 'agents-failed', reason: 'the API server answered 500' },
      [],
      names.map((n) => sinceOf(n, '2026-12-05T09:59:59Z')),
    ]);
  });

  // The second page's 404 is not an absent namespace (the first page answered): the list is incomplete, so it fails, and the
  // cursors of the poll before are kept for the next one.
  it('a later page that answers 404 is a failed listing, and the next poll reads each log from where the last read ended', async () => {
    const names = ['node-agent-a1', 'node-agent-a2'];
    const lists = { [listPath(2)]: [podPage(names.slice(0, 1), 't1')], [listPath(2, 't1')]: [podPage(names.slice(1))] };
    const firstLogs = Object.fromEntries(names.map((n) => [n, text(R0001_AT_10)]));
    const thirdLogs = Object.fromEntries(names.map((n) => [n, text(R0001_AT_10 + kubeletLine(T('10:00:20.000'), LINE.zap))]));
    const run = start([{ pages: lists, logs: firstLogs }, { pages: { ...lists, [listPath(2, 't1')]: [status(404)] } }, { pages: lists, logs: thirdLogs }], QUICK, undefined, { pageLimit: 2 });
    await vi.waitFor(() => expect(run.sent.length).toBeGreaterThanOrEqual(3), { timeout: HANG });
    await run.stop();

    expect([withoutAt(run.sent[1]), run.logPaths(1), run.logPaths(2)]).toStrictEqual([
      { kind: 'agents-failed', reason: 'the API server answered 404' },
      [],
      names.map((n) => sinceOf(n, '2026-12-05T09:59:59Z')),
    ]);
  });

  // The continue token expired: the list is asked again from its first page, and a pod of the second listing is read once.
  it('a token that expired is asked again from the first page, and every pod of the second listing is read once', async () => {
    const run = start(
      [
        {
          pages: {
            [listPath(2)]: [podPage(['node-agent-a1', 'node-agent-a2'], 't1'), podPage(['node-agent-a1', 'node-agent-a2'], 't2')],
            [listPath(2, 't1')]: [status(410)],
            [listPath(2, 't2')]: [podPage(['node-agent-a3', 'node-agent-a4'])],
          },
          logs: emptyLogs('node-agent-a1', 'node-agent-a2', 'node-agent-a3', 'node-agent-a4'),
        },
      ],
      ONCE,
      undefined,
      { pageLimit: 2 },
    );
    await vi.waitFor(() => expect(run.sent.length).toBeGreaterThanOrEqual(1));
    await run.stop();

    expect([agentsOf(run.sent[0]), listsAsked(run), run.logPaths(0)]).toStrictEqual([
      ['node-agent-a1', 'node-agent-a2', 'node-agent-a3', 'node-agent-a4'],
      [listPath(2), listPath(2, 't1'), listPath(2), listPath(2, 't2')],
      [firstRead('node-agent-a1'), firstRead('node-agent-a2'), firstRead('node-agent-a3'), firstRead('node-agent-a4')],
    ]);
  });

  it.each<[string, readonly KubeAnswer[], string]>([
    ['a page that repeats a token', [podPage(['node-agent-a1'], 't1'), podPage(['node-agent-a2'], 't1')], 'the API server repeated a page'],
    ['more than 50 pages', Array.from({ length: 51 }, (_, i) => podPage([`node-agent-a${i}`], `t${i + 1}`)), 'the API server answered more than 50 pages'],
    // One string of 70 MiB serves both pages: together they pass the 128 MiB a walk may take.
    ['pages of more than 128 MiB', [hugePage(HUGE, 't1'), hugePage(HUGE)], "the API server's pages of node agents came to more than 128 MiB"],
    ['more than 5,000 node agents', [podPage(Array.from({ length: 5001 }, (_, i) => `node-agent-n${i}`))], 'the API server listed more than 5,000 node agents'],
  ])('%s fails the listing with its reason', async (_case, answers, reason) => {
    // Page n of the list asks for the token page n - 1 gave.
    const pages = Object.fromEntries(answers.map((a, i) => [listPath(2, i === 0 ? undefined : `t${i}`), [a]]));
    const run = await polled(1, [{ pages }], { pageLimit: 2 });

    expect([withoutAt(run.sent[0]), run.logPaths(0)]).toStrictEqual([{ kind: 'agents-failed', reason }, []]);
  });
});
