import { setImmediate as nextTurn } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { NO_SAMPLES } from '@/model/fixtures/prometheus';
import { HOUR_QUERIES, HOUR_QUERIES_OF_B } from '@/model/fixtures/span-queries';
import type { Answer, PromSample } from '@/model/prometheus-answer';
import type { TrafficFigures } from '@/model/traffic-status';
import type { ClusterConfig, PrometheusConfig } from './registry';
import { fakePrometheus } from './sources/fake-prometheus.fixture';
import type { PrometheusClient } from './sources/prometheus-client';
import { askSpan, readSpan } from './spans';
import { createStore, type ChangeKind, type Store } from './store';

const ISTIO = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };
const AT = new Date('2026-11-28T10:00:00Z');
const NOW = new Date('2026-11-28T11:00:00Z');
const A_MINUTE_LATER = new Date('2026-11-28T11:01:00Z');

const sample = (destination: string, value: number): PromSample => ({ labels: { source_workload: 'frontend', destination_workload: destination }, value });
const ok = (...samples: PromSample[]): Answer => ({ ok: true, samples });
const failed = (reason: string): Answer => ({ ok: false, reason });

const REQUESTS = sample('cart', 12);
const REQUEST_BYTES = sample('postgres', 9000);
const RESPONSE_BYTES = sample('postgres', 18000);
const CLOSED = sample('postgres', 0.2);
/** One of Istio's series at the time's start: Prometheus holds figures for the whole time. */
const AT_THE_START = sample('cart', 3);

/** A Prometheus that answers each query by its text, and keeps every query it was asked, in order. */
function prometheus(answers: Readonly<Record<string, Answer>>, otherwise: Answer = ok()) {
  const asked: string[] = [];
  const client: PrometheusClient = {
    query: async (promql) => {
      asked.push(promql);
      return answers[promql] ?? otherwise;
    },
  };
  return { asked, client, clientOf: (_p: PrometheusConfig) => client };
}

/** Answers for the last hour: each figure query its own sample, and `start` as given. */
const hourAnswers = (start: Answer, given: Partial<Record<keyof typeof HOUR_QUERIES, Answer>> = {}): Record<string, Answer> => ({
  [HOUR_QUERIES.requests]: given.requests ?? ok(REQUESTS),
  [HOUR_QUERIES.requestBytes]: given.requestBytes ?? ok(REQUEST_BYTES),
  [HOUR_QUERIES.responseBytes]: given.responseBytes ?? ok(RESPONSE_BYTES),
  [HOUR_QUERIES.closed]: given.closed ?? ok(CLOSED),
  [HOUR_QUERIES.start]: start,
});

it('reads the figures of a time Prometheus holds from its start', async () => {
  const { client } = prometheus(hourAnswers(ok(AT_THE_START)));
  expect(await readSpan(client, HOUR_QUERIES, AT)).toStrictEqual({
    type: 'ok',
    figures: { at: AT, requests: [REQUESTS], requestBytes: [REQUEST_BYTES], responseBytes: [RESPONSE_BYTES], closed: [CLOSED] },
  });
});

// Figures from a Prometheus younger than the time would be an average over less time, shown as the time chosen.
it('reads no figures when Prometheus holds none from the start of the time', async () => {
  const { client } = prometheus(hourAnswers(ok()));
  expect(await readSpan(client, HOUR_QUERIES, AT)).toStrictEqual({ type: 'short', at: AT });
});

// A failure says more than a short history, and the first query that failed, in the order asked, names it.
it.each<[string, Record<string, Answer>, string]>([
  ['a failed query and an empty start', hourAnswers(ok(), { requests: failed('Prometheus did not answer in time') }), 'Prometheus did not answer in time'],
  [
    'two failed queries',
    hourAnswers(ok(AT_THE_START), { requests: failed('Prometheus did not answer in time'), closed: failed('Prometheus answered with HTTP 503') }),
    'Prometheus did not answer in time',
  ],
  // The start query failed, so netatlas does not know whether Prometheus holds the start: a failure, not a short history.
  ['a failed start query and figures for the rest', hourAnswers(failed('Prometheus stopped answering')), 'Prometheus stopped answering'],
])('reads a failure when a query fails %#: %s', async (_name, answers, reason) => {
  const { client } = prometheus(answers);
  expect(await readSpan(client, HOUR_QUERIES, AT)).toStrictEqual({ type: 'failed', at: AT, reason });
});

/** What a querier over several stores sends beside its result when one store did not answer; it names a host. */
const STORE_DOWN = 'store 10.0.0.7:10901 did not answer';
const warned = (...samples: PromSample[]): Answer => ({ ok: true, samples, warnings: [STORE_DOWN] });

// The answer may hold less than the time had, so its figures are read as answered with a warning; the warning's own text
// is not kept, since it can name hosts of the Prometheus setup.
it.each<[string, Record<string, Answer>]>([
  ['the closed connections', hourAnswers(ok(AT_THE_START), { closed: warned(CLOSED) })],
  ['the start of the time', hourAnswers(warned(AT_THE_START))],
])('reads figures answered with a warning when Prometheus sent one with %s', async (_name, answers) => {
  const { client } = prometheus(answers);
  expect(await readSpan(client, HOUR_QUERIES, AT)).toStrictEqual({
    type: 'ok',
    figures: { at: AT, requests: [REQUESTS], requestBytes: [REQUEST_BYTES], responseBytes: [RESPONSE_BYTES], closed: [CLOSED] },
    warned: true,
  });
});

/** The 5-minute figures the poll gave the cluster before any time was chosen. */
const POLLED: TrafficFigures = { at: AT, requests: [sample('cart', 6)], requestBytes: [], responseBytes: [], closed: [] };

const cluster = (name: string, prometheus?: PrometheusConfig): ClusterConfig => ({ name, login: { type: 'inCluster' }, istio: ISTIO, ...(prometheus && { prometheus }) });

/**
 * A store whose clusters are measured, each with the poll's 5-minute figures, and every change it announces after that.
 * Each test names its own clusters and Prometheus addresses: a client is kept per cluster and Prometheus for the
 * process, so a name another test used would reach that test's Prometheus.
 */
function measured(names: readonly string[], unmeasured: readonly string[] = []) {
  const store: Store = createStore({ clusters: [...names.map((n) => cluster(n, { url: `http://prometheus.${n}:9090`, auth: { type: 'none' } })), ...unmeasured.map((n) => cluster(n))] });
  for (const n of names) store.updateTraffic(n, { status: { state: 'reachable', since: AT, lastSeen: AT }, clusterDomain: 'cluster.local', figures: POLLED });
  const heard: [string, ChangeKind][] = [];
  store.on((c, kind) => heard.push([c, kind]));
  return { store, heard };
}

const hourOf = (store: Store, name: string) => store.clusters.get(name)?.traffic?.spans?.['1h'];
const HOUR_SENT = Object.values(HOUR_QUERIES).toSorted();

// Two pages opened at the same moment ask Prometheus once; the answer is kept a minute for the last hour.
it('asks Prometheus for the last hour once while its answer is kept, and again a minute later', async () => {
  const name = 'asked-twice';
  const { store, heard } = measured([name]);
  const { asked, clientOf } = prometheus(hourAnswers(ok(AT_THE_START)));

  askSpan(store, name, '1h', { now: NOW, clientOf });
  askSpan(store, name, '1h', { now: NOW, clientOf });
  await vi.waitFor(() => expect(hourOf(store, name)?.answer?.type).toBe('ok'));
  const first = { sent: asked.toSorted(), heard: [...heard] };
  askSpan(store, name, '1h', { now: A_MINUTE_LATER, clientOf });
  await vi.waitFor(() => expect(heard).toHaveLength(4));

  expect({ first, sent: asked.length, asked: hourOf(store, name)?.asked }).toStrictEqual({
    first: { sent: HOUR_SENT, heard: [[name, 'traffic'], [name, 'traffic']] },
    sent: 10,
    asked: A_MINUTE_LATER,
  });
});

// The last hour asked after it is the proof that the calls before it were heard and asked nothing.
it('asks nothing for the last 5 minutes, which the poll reads', async () => {
  const name = 'five-minutes';
  const { store, heard } = measured([name]);
  const { asked, clientOf } = prometheus(hourAnswers(ok(AT_THE_START)));

  askSpan(store, name, '5m', { now: NOW, clientOf });
  askSpan(store, name, '1h', { now: NOW, clientOf });
  await vi.waitFor(() => expect(hourOf(store, name)?.answer?.type).toBe('ok'));

  expect({ sent: asked.toSorted(), heard }).toStrictEqual({ sent: HOUR_SENT, heard: [[name, 'traffic'], [name, 'traffic']] });
});

it('asks nothing for a cluster that names no Prometheus', async () => {
  const { store, heard } = measured(['with-prometheus'], ['without-prometheus']);
  const { asked, clientOf } = prometheus(hourAnswers(ok(AT_THE_START)));

  askSpan(store, 'without-prometheus', '1h', { now: NOW, clientOf });
  askSpan(store, 'with-prometheus', '1h', { now: NOW, clientOf });
  await vi.waitFor(() => expect(hourOf(store, 'with-prometheus')?.answer?.type).toBe('ok'));

  expect({ sent: asked.toSorted(), heard, traffic: store.clusters.get('without-prometheus')?.traffic }).toStrictEqual({
    sent: HOUR_SENT,
    heard: [['with-prometheus', 'traffic'], ['with-prometheus', 'traffic']],
    traffic: undefined,
  });
});

// Every page that shows traffic refreshes on a traffic change: once when the time is asked, and once with its answer.
it("writes the last hour's answer beside the polled figures, and tells the pages twice", async () => {
  const name = 'answered';
  const { store, heard } = measured([name]);
  const { clientOf } = prometheus(hourAnswers(ok(AT_THE_START)));

  askSpan(store, name, '1h', { now: NOW, clientOf });
  await vi.waitFor(() => expect(hourOf(store, name)?.answer?.type).toBe('ok'));

  expect({ answer: hourOf(store, name)?.answer?.type, figures: store.clusters.get(name)?.traffic?.figures, heard }).toStrictEqual({
    answer: 'ok',
    figures: POLLED,
    heard: [[name, 'traffic'], [name, 'traffic']],
  });
});

/** A store holding one cluster with the Prometheus given and the poll's 5-minute figures, and every change it announces after that. */
function measuredWith(name: string, p: PrometheusConfig) {
  const store: Store = createStore({ clusters: [cluster(name, p)] });
  store.updateTraffic(name, { status: { state: 'reachable', since: AT, lastSeen: AT }, clusterDomain: 'cluster.local', figures: POLLED });
  const heard: [string, ChangeKind][] = [];
  store.on((c, kind) => heard.push([c, kind]));
  return { store, heard };
}

// On a Prometheus several clusters share, a chosen time without the cluster label would show every cluster's traffic as
// this one's.
it("asks with the cluster's label when its Prometheus is shared", async () => {
  const name = 'labelled';
  const { store } = measuredWith(name, { url: 'http://prometheus.shared:9090', auth: { type: 'none' }, clusterLabel: { name: 'cluster', value: 'b' } });
  const { asked, clientOf } = prometheus({}, ok(AT_THE_START));

  askSpan(store, name, '1h', { now: NOW, clientOf });
  await vi.waitFor(() => expect(hourOf(store, name)?.answer?.type).toBe('ok'));

  expect(asked.toSorted()).toStrictEqual(Object.values(HOUR_QUERIES_OF_B).toSorted());
});

// A client is kept per cluster for the process, so a cluster set up again with another Prometheus must not keep asking
// the old one.
it('makes a client for a cluster once, and a new one when the cluster is set up again with another Prometheus', async () => {
  const name = 'set-up-again';
  const made: string[] = [];
  const { client } = prometheus(hourAnswers(ok(AT_THE_START)));
  const clientOf = (p: PrometheusConfig): PrometheusClient => {
    made.push(p.url);
    return client;
  };
  const before = measuredWith(name, { url: 'http://prometheus.before:9090', auth: { type: 'none' } });
  askSpan(before.store, name, '1h', { now: NOW, clientOf });
  await vi.waitFor(() => expect(before.heard).toHaveLength(2));
  askSpan(before.store, name, '1h', { now: A_MINUTE_LATER, clientOf });
  await vi.waitFor(() => expect(before.heard).toHaveLength(4));
  const after = measuredWith(name, { url: 'http://prometheus.after:9090', auth: { type: 'none' } });
  askSpan(after.store, name, '1h', { now: NOW, clientOf });
  await vi.waitFor(() => expect(after.heard).toHaveLength(2));

  expect(made).toStrictEqual(['http://prometheus.before:9090', 'http://prometheus.after:9090']);
});

// A name the store does not hold, such as a cluster removed while its page was open, asks nothing and throws nothing.
// The last hour of a cluster it holds, asked after it, is the proof that the call before it was heard.
it('asks nothing for a cluster the store does not hold', async () => {
  const { store, heard } = measured(['held']);
  const { asked, clientOf } = prometheus(hourAnswers(ok(AT_THE_START)));

  askSpan(store, 'removed', '1h', { now: NOW, clientOf });
  askSpan(store, 'held', '1h', { now: NOW, clientOf });
  await vi.waitFor(() => expect(hourOf(store, 'held')?.answer?.type).toBe('ok'));

  expect({ sent: asked.toSorted(), heard }).toStrictEqual({ sent: HOUR_SENT, heard: [['held', 'traffic'], ['held', 'traffic']] });
});

describe('the log of a chosen time', () => {
  let warn: MockInstance<Console['warn']>;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs the reason a query for the time failed', async () => {
    const name = 'logged';
    const { store } = measured([name]);
    const { clientOf } = prometheus(hourAnswers(ok(AT_THE_START), { requests: failed('Prometheus refused the connection') }));

    askSpan(store, name, '1h', { now: NOW, clientOf });
    await vi.waitFor(() => expect(hourOf(store, name)?.answer?.type).toBe('failed'));

    expect(warn.mock.calls).toStrictEqual([['netatlas: traffic for logged: the last hour: Prometheus refused the connection']]);
  });

  // The warning can name hosts of the Prometheus setup, so it reaches neither the log nor the answer kept for the pages.
  it('logs nothing of an answer with a warning, and keeps none of its text', async () => {
    const name = 'with-a-warning';
    const { store } = measured([name]);
    const { clientOf } = prometheus(hourAnswers(ok(AT_THE_START), { requests: warned(REQUESTS) }));

    askSpan(store, name, '1h', { now: NOW, clientOf });
    await vi.waitFor(() => expect(hourOf(store, name)?.answer?.type).toBe('ok'));

    expect({ answer: hourOf(store, name)?.answer, warned: warn.mock.calls }).toStrictEqual({
      answer: { type: 'ok', figures: { at: NOW, requests: [REQUESTS], requestBytes: [REQUEST_BYTES], responseBytes: [RESPONSE_BYTES], closed: [CLOSED] }, warned: true },
      warned: [],
    });
  });

  // The client's reasons are built to be logged; any other error's message could carry a token, a header or a path, so
  // the log says only that the answer was lost.
  it('logs a fixed reason, and not its message, for an error that is not one of the client', async () => {
    const name = 'thrown';
    const { store } = measured([name]);
    const client: PrometheusClient = {
      query: async () => {
        throw new Error('could not read /etc/netatlas/prometheus/token: token-under-test');
      },
    };

    askSpan(store, name, '1h', { now: NOW, clientOf: () => client });
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));

    expect(warn.mock.calls).toStrictEqual([['netatlas: traffic for thrown: the last hour: the answer could not be read or kept']]);
  });
});

/** Waits for `check` by letting Node handle its sockets in between, with no timer: the timers of this test are fake. */
async function until(check: () => boolean): Promise<void> {
  const deadline = performance.now() + 4_000;
  while (!check()) {
    if (performance.now() > deadline) throw new Error('the condition did not come in 4 seconds');
    await nextTurn();
  }
}

// A rate over 7 days makes Prometheus read far more than the poll's 5 minutes, so a chosen time waits 60 seconds where
// the poll waits 10. The real client asks a Prometheus that holds every query; the clock is fake.
describe('a chosen time asked of a Prometheus that does not answer', () => {
  const cleanups: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    for (const c of cleanups.splice(0).reverse()) await c();
  });

  it('fails after 60 seconds, and not before', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    cleanups.push(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });
    const fake = await fakePrometheus(() => ({ status: 200, body: NO_SAMPLES }), { holdMs: 3_600_000 });
    cleanups.push(() => fake.close());
    const name = 'held-a-minute';
    const { store } = measuredWith(name, { url: fake.url, auth: { type: 'none' } });

    askSpan(store, name, '1h', { now: NOW });
    await until(() => fake.seen.length === 5);
    await vi.advanceTimersByTimeAsync(59_999);
    // Turns enough for a failure the clock started to reach the store.
    for (let i = 0; i < 20; i += 1) await nextTurn();
    const at59999 = hourOf(store, name)?.answer;
    await vi.advanceTimersByTimeAsync(1);
    await until(() => hourOf(store, name)?.answer !== undefined);

    expect({ at59999, at60000: hourOf(store, name)?.answer, warned: warn.mock.calls }).toStrictEqual({
      at59999: undefined,
      at60000: { type: 'failed', at: NOW, reason: 'Prometheus stopped answering' },
      warned: [['netatlas: traffic for held-a-minute: the last hour: Prometheus stopped answering']],
    });
  });
});
