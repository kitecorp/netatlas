import { afterEach, expect, it, vi } from 'vitest';
import type { AlertsPoll } from '@/model/alerts-status';
import { CP_ALERT, READ_RULES, RULES } from '@/model/fixtures/alerts';
import { LINE } from '@/model/fixtures/node-agent-lines';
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
/** The source's clock: every poll reads this time. */
const NOW = '2026-12-05T10:00:30.000Z';

/** The node agent pods of Kubescape's namespace, by the labels Kubescape's chart gives every node agent DaemonSet. */
const PODS = '/api/v1/namespaces/kubescape/pods?labelSelector=app.kubernetes.io%2Fpart-of%3Dkubescape%2Capp.kubernetes.io%2Fcomponent%3Dnode-agent';
const RULES_PATH = '/apis/kubescape.io/v1/rules';
const BINDINGS_PATH = '/apis/kubescape.io/v1/runtimerulealertbindings';
/** Where a read of node agent `pod`'s log starts its path. */
const logOf = (pod: string) => `/api/v1/namespaces/kubescape/pods/${pod}/log?container=node-agent&timestamps=true&limitBytes=4194304`;
/** The first read of a node agent pod's log: its last 1000 lines. */
const firstRead = (pod: string) => `${logOf(pod)}&tailLines=1000`;

const ok = (body: unknown): KubeAnswer => ({ type: 'ok', status: 200, body });
const status = (s: number): KubeAnswer => ({ type: 'status', status: s });
/** A log's answer of 200 with text `t`, of `bytes` received: by default as many as `t` takes in UTF-8. */
const text = (t: string, bytes = Buffer.byteLength(t)): KubeTextAnswer => ({ type: 'text', status: 200, text: t, bytes });

/**
 * A pod of Kubescape's namespace with the node agent's labels: by default one the node agent DaemonSet owns, with a
 * container named node-agent, on node-1 and Running. `node: null` gives a pod the scheduler has not placed yet.
 */
function pod(name: string, uid: string, o: { owner?: string; container?: string; node?: string | null; phase?: string } = {}) {
  const node = o.node === undefined ? 'node-1' : o.node;
  return {
    metadata: {
      name,
      namespace: 'kubescape',
      uid,
      labels: { 'app.kubernetes.io/part-of': 'kubescape', 'app.kubernetes.io/component': 'node-agent' },
      ownerReferences: [{ apiVersion: 'apps/v1', kind: o.owner ?? 'DaemonSet', name: 'node-agent', uid: 'uid-of-the-owner', controller: true, blockOwnerDeletion: true }],
    },
    spec: { ...(node === null ? {} : { nodeName: node }), containers: [{ name: o.container ?? 'node-agent', image: 'quay.io/kubescape/node-agent:v0.3.310' }] },
    status: { phase: o.phase ?? 'Running' },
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

/** What the fake API server answers in one poll; a rules list it does not name answers 404. */
interface PollAnswers {
  readonly pods: KubeAnswer;
  readonly rules?: KubeAnswer;
  readonly bindings?: KubeAnswer;
  /** Each node agent pod's log, by the pod's name. */
  readonly logs?: Readonly<Record<string, KubeTextAnswer>>;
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
 * `textAnswer`, when given, answers the log GETs in place of `polls`. `o.cluster` starts another cluster's source, and
 * `o.limiter` gives the source its own bound on log reads.
 */
function start(
  polls: readonly PollAnswers[],
  every = ONCE,
  textAnswer?: (path: string) => Promise<KubeTextAnswer>,
  o: { cluster?: ClusterConfig; limiter?: <T>(run: () => Promise<T>) => Promise<T> } = {},
) {
  const asked: Asked[] = [];
  const sent: AlertsPoll[] = [];
  const logged: string[] = [];
  const answers = (): PollAnswers => polls[Math.min(sent.length, polls.length - 1)] ?? { pods: status(500) };
  const get: KubeGet = {
    get: async (path) => {
      asked.push({ path, poll: sent.length, text: false });
      const a = answers();
      if (path === PODS) return a.pods;
      if (path === RULES_PATH) return a.rules ?? status(404);
      if (path === BINDINGS_PATH) return a.bindings ?? status(404);
      return { type: 'failed', reason: `the fake has no answer for ${path}` };
    },
  };
  const textGet: KubeTextGet = {
    get: async (path) => {
      asked.push({ path, poll: sent.length, text: true });
      if (textAnswer) return textAnswer(path);
      const name = /\/pods\/([^/]+)\/log\?/.exec(path)?.[1] ?? '';
      return answers().logs?.[name] ?? { type: 'failed', reason: `the fake has no log for ${path}` };
    },
  };
  const source = alertsSource(o.cluster ?? CLUSTER, get, textGet, {
    namespace: 'kubescape',
    every,
    log: (line) => void logged.push(line),
    now: () => new Date(NOW),
    ...(o.limiter ? { limiter: o.limiter } : {}),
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
  return { asked, sent, logged, stop, logPaths };
}

/** The first `n` polls the source sends with `polls`, then stopped. */
async function polled(n: number, polls: readonly PollAnswers[]) {
  const run = start(polls, n === 1 ? ONCE : QUICK);
  await vi.waitFor(() => expect(run.sent.length).toBeGreaterThanOrEqual(n));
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
const READ_AGENT = { pod: 'node-agent-abcde', node: 'node-1', read: { state: 'read' }, unread: [], skipped: 0, from: null };
const R0001_AT_10 = kubeletLine('2026-12-05T10:00:00.100000000Z', LINE.r0001);

// Kubescape's node agent is a DaemonSet whose pods run a container named node-agent. A pod of another owner, or without
// that container, wears the labels without being the node agent, and its log is not read.
it("keeps only the pods the node agent DaemonSet owns that run a node-agent container, and reads only those pods' logs", async () => {
  const list = podList(pod('node-agent-abcde', 'u1'), pod('look-alike', 'u2', { owner: 'ReplicaSet' }), pod('no-container', 'u3', { container: 'agent' }));
  const run = await polled(1, [{ pods: list, logs: { 'node-agent-abcde': text('') } }]);

  expect([nodeAgentPodsOf(list.type === 'ok' ? list.body : null), run.logPaths(0)]).toStrictEqual([
    [{ uid: 'u1', name: 'node-agent-abcde', node: 'node-1', phase: 'Running' }],
    [firstRead('node-agent-abcde')],
  ]);
});

it.each<[string, unknown, unknown]>([
  ['a pod the scheduler has not placed yet is on no node yet', podList(pod('node-agent-zzzzz', 'u9', { node: null, phase: 'Pending' })), [{ uid: 'u9', name: 'node-agent-zzzzz', node: 'no node yet', phase: 'Pending' }]],
  ['an answer that is not a pod list holds no pod', ok('x'), []],
])('nodeAgentPodsOf: %s', (_name, answer, expected) => {
  expect(nodeAgentPodsOf((answer as Extract<KubeAnswer, { type: 'ok' }>).body)).toStrictEqual(expected);
});

// The first read of a node agent's log takes its last 1000 lines. An alert takes the node of the node agent whose log
// held it, which the line does not name.
it("the first poll reads the node agent's last 1000 lines into its alerts, each on the node agent's node", async () => {
  const run = await polled(1, [{ pods: podList(pod('node-agent-abcde', 'u1')), logs: { 'node-agent-abcde': text(R0001_AT_10) } }]);

  expect(run.sent[0]).toStrictEqual({ kind: 'read', at: NOW, agents: [READ_AGENT], rules: NONE_SERVED, alerts: [{ ...CP_ALERT, node: 'node-1' }] });
});

/** Three polls of one node agent's log: the same line twice, then the pod replaced by node-agent-fghij. */
const THREE_POLLS: readonly PollAnswers[] = [
  { pods: podList(pod('node-agent-abcde', 'u1')), logs: { 'node-agent-abcde': text(R0001_AT_10) } },
  { pods: podList(pod('node-agent-abcde', 'u1')), logs: { 'node-agent-abcde': text(R0001_AT_10) } },
  { pods: podList(pod('node-agent-fghij', 'u2')), logs: { 'node-agent-fghij': text('') } },
];

// The kubelet reads sinceTime to the second and returns every line from that second on, so the second read returns the
// last line read again: it is not kept twice.
it('the next poll asks from the second of the last line read, and keeps no line it read before', async () => {
  const run = await polled(2, THREE_POLLS);

  expect([run.logPaths(1), withoutAt(run.sent[1])]).toStrictEqual([
    [`${logOf('node-agent-abcde')}&sinceTime=2026-12-05T10%3A00%3A00Z`],
    { kind: 'read', agents: [READ_AGENT], rules: NONE_SERVED, alerts: [] },
  ]);
});

// A node agent pod replaced is another pod with another log: its first read takes its last 1000 lines, and the pod that
// went is not asked again.
it('a node agent pod replaced between two polls is read from its last 1000 lines, and the old pod is not asked again', async () => {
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
        { pod: 'node-agent-aaaaa', node: 'node-1', read: { state: 'refused' }, unread: [], skipped: 0, from: null },
        { pod: 'node-agent-bbbbb', node: 'node-2', read: { state: 'failed', reason: 'the API server answered 500' }, unread: [], skipped: 0, from: null },
        { pod: 'node-agent-ccccc', node: 'node-3', read: { state: 'failed', reason: 'its pod is Pending' }, unread: [], skipped: 0, from: null },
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

  expect([unread(run.sent[0]), unread(run.sent[1])]).toStrictEqual([[[{ field: 'RuntimeK8sDetails.namespace', count: 2 }]], [[{ field: 'RuntimeK8sDetails.namespace', count: 3 }]]]);
});

/** The skips of each node agent a poll read. */
const skippedOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.agents.map((a) => a.skipped) : p);
/** The alerts a poll read. */
const alertsOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.alerts : p);
/** The node agent of these rows, listed alone. */
const ONE_AGENT = podList(pod('node-agent-abcde', 'u1'));
const MIB_4 = 4 * 1024 * 1024;
/** An answer the kubelet cut at the 4 MiB netatlas asks for: R0001's line whole, then a line of more than 4 MiB, cut. */
const CUT_AT_LIMIT = (R0001_AT_10 + `2026-12-05T10:00:00.200000000Z ${'x'.repeat(MIB_4)}`).slice(0, MIB_4);

// The kubelet cannot start a read inside a second. The read after the first asks from the second of R0001's line, so the
// kubelet answers the same 4 MiB again, with nothing new before the cut line: that read skips the rest of the second,
// and the read after it asks from the next second and gets what was written then.
it('a second that holds more than one read can take is skipped once, and the poll after asks from the next second', async () => {
  const run = await polled(3, [
    { pods: ONE_AGENT, logs: { 'node-agent-abcde': text(CUT_AT_LIMIT) } },
    { pods: ONE_AGENT, logs: { 'node-agent-abcde': text(CUT_AT_LIMIT) } },
    { pods: ONE_AGENT, logs: { 'node-agent-abcde': text(kubeletLine('2026-12-05T10:00:01.500000000Z', LINE.r0001)) } },
  ]);

  expect([run.sent.slice(0, 3).map(skippedOf), run.logPaths(1), run.logPaths(2), run.sent.slice(0, 3).map(alertsOf)]).toStrictEqual([
    [[0], [1], [1]],
    [`${logOf('node-agent-abcde')}&sinceTime=2026-12-05T10%3A00%3A00Z`],
    [`${logOf('node-agent-abcde')}&sinceTime=2026-12-05T10%3A00%3A01Z`],
    [[{ ...CP_ALERT, node: 'node-1' }], [], [{ ...CP_ALERT, node: 'node-1' }]],
  ]);
});

// The text GET decodes each byte that is not UTF-8 as U+FFFD, which takes three bytes in UTF-8, so the text can take more
// bytes than came. An answer of fewer bytes than the limit was not cut: its last line is still being written, and the
// next read gets it whole.
it('an answer under 4 MiB whose text takes more is no skip, and the next poll asks for the last 1000 lines again', async () => {
  // 1,500,031 bytes came; their text takes 4,500,031 bytes in UTF-8.
  const decoded = `2026-12-05T10:00:00.100000000Z ${'\ufffd'.repeat(1_500_000)}`;
  const run = await polled(2, [
    { pods: ONE_AGENT, logs: { 'node-agent-abcde': text(decoded, 1_500_031) } },
    { pods: ONE_AGENT, logs: { 'node-agent-abcde': text('') } },
  ]);

  expect([skippedOf(run.sent[0]), run.logPaths(1)]).toStrictEqual([[0], [firstRead('node-agent-abcde')]]);
});

/** How far back each node agent a poll read reaches, when its first read may not have reached the start of its log. */
const fromOf = (p: AlertsPoll | undefined) => (p?.kind === 'read' ? p.agents.map((a) => a.from) : p);

/** `n` whole lines of the node agent's own, one a millisecond, the first `skip` left out, from 09:45:07.250. */
function ownLines(n: number, skip = 0): string {
  return Array.from({ length: n }, (_, i) => {
    const at = new Date(Date.UTC(2026, 11, 5, 9, 45, 7, 250 + skip + i)).toISOString();
    return kubeletLine(at.replace('Z', '000000Z'), LINE.zap);
  }).join('');
}

// A first read takes the last 1000 lines. When all 1000 came, older lines may have been left: the read reaches back to its
// first line, and that stays known for as long as the pod runs. Fewer lines, under the limit, are the whole log. The
// second read gets the lines of the second the first one ended in again, then a new one.
it.each<[string, number, string | null]>([
  ['1000 whole lines reaches back to its first line', 1000, '2026-12-05T09:45:07.250Z'],
  ['999 whole lines is the whole log', 999, null],
])("a node agent's first read of %s, kept at the next poll", async (_name, n, from) => {
  const run = await polled(2, [
    { pods: ONE_AGENT, logs: { 'node-agent-abcde': text(ownLines(n)) } },
    { pods: ONE_AGENT, logs: { 'node-agent-abcde': text(ownLines(n - 750, 750) + kubeletLine('2026-12-05T09:45:09.100000000Z', LINE.zap)) } },
  ]);

  expect([fromOf(run.sent[0]), fromOf(run.sent[1])]).toStrictEqual([[from], [from]]);
});

// An answer that reached the limit was cut by the kubelet: lines before the first it holds may have been left.
it("a node agent's first read that reached the limit reaches back to its first whole line", async () => {
  const run = await polled(1, [{ pods: ONE_AGENT, logs: { 'node-agent-abcde': text(CUT_AT_LIMIT) } }]);

  expect(fromOf(run.sent[0])).toStrictEqual(['2026-12-05T10:00:00.100Z']);
});

// A pod replaced is another log, even under the same name: its own first read says how far back it reaches.
it('a node agent pod replaced gets its own first read, not the time of the pod before it', async () => {
  const run = await polled(2, [
    { pods: ONE_AGENT, logs: { 'node-agent-abcde': text(ownLines(1000)) } },
    { pods: podList(pod('node-agent-abcde', 'u2')), logs: { 'node-agent-abcde': text(R0001_AT_10) } },
  ]);

  expect([fromOf(run.sent[0]), fromOf(run.sent[1]), run.logPaths(1)]).toStrictEqual([['2026-12-05T09:45:07.250Z'], [null], [firstRead('node-agent-abcde')]]);
});
