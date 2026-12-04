import type { Answer } from '@/model/prometheus-answer';
import { spanQueries, type SpanQueries } from '@/model/promql';
import { spanOf, type SpanKey } from '@/model/span';
import { spanDue, type SpanAnswer } from '@/model/traffic-status';
import type { PrometheusConfig } from './registry';
import { prometheusClient, type PrometheusClient } from './sources/prometheus-client';
import type { Store } from './store';
import { trafficSink } from './traffic';

/** A rate over 7 days makes Prometheus read far more than the poll's 5 minutes, so the poll's 10 s would fail most of them. */
export const SPAN_TIMEOUT_MS = 60_000;

const isFailed = (a: Answer): a is Extract<Answer, { ok: false }> => !a.ok;

/** An answer's samples; called only once no answer failed. */
const samplesOf = (a: Answer) => (a.ok ? a.samples : []);

/** Whether Prometheus sent a warning beside an answer; only that it did is kept, never its text. */
const warnedOf = (a: Answer): boolean => a.ok && a.warnings !== undefined && a.warnings.length > 0;

/**
 * Asks the five queries of a chosen time in parallel. A failure says more than a short history, so it wins over `short`,
 * and the first query that failed, in the order asked, names it; a failed start query is a failure too, since netatlas
 * then does not know whether Prometheus holds the start. Figures are given only when Prometheus holds Istio's series
 * from the time's start, since figures from a Prometheus younger than the time would be an average over less time,
 * shown as the time chosen. A warning on any of the five marks the answer, so the page can say so.
 */
export async function readSpan(client: PrometheusClient, queries: SpanQueries, at: Date, signal?: AbortSignal): Promise<SpanAnswer> {
  const ask = (k: keyof SpanQueries) => client.query(queries[k], signal);
  const [requests, requestBytes, responseBytes, closed, start] = await Promise.all([ask('requests'), ask('requestBytes'), ask('responseBytes'), ask('closed'), ask('start')]);
  const answers = [requests, requestBytes, responseBytes, closed, start];
  const failure = answers.find(isFailed);
  if (failure) return { type: 'failed', at, reason: failure.reason };
  if (samplesOf(start).length === 0) return { type: 'short', at };
  return {
    type: 'ok',
    figures: { at, requests: samplesOf(requests), requestBytes: samplesOf(requestBytes), responseBytes: samplesOf(responseBytes), closed: samplesOf(closed) },
    ...(answers.some(warnedOf) && { warned: true }),
  };
}

// On globalThis for the reason store.ts gives: Next.js loads server modules more than once, and one client per cluster
// must hold for the whole process.
const KEY = Symbol.for('netatlas.span-clients');
const holder = globalThis as typeof globalThis & { [KEY]?: Map<string, { readonly config: string; readonly client: PrometheusClient }> };

/**
 * The cluster's client for chosen times, made at its first use. Its own client, not the poll's, for the longer timeout.
 * A cluster set up again with another Prometheus gets a new client in place of the old one.
 */
function clientFor(name: string, p: PrometheusConfig, make: (p: PrometheusConfig) => PrometheusClient): PrometheusClient {
  const clients = (holder[KEY] ??= new Map());
  const config = JSON.stringify(p);
  const kept = clients.get(name);
  if (kept?.config === config) return kept.client;
  const client = make(p);
  clients.set(name, { config, client });
  return client;
}

const timedClient = (p: PrometheusConfig) => prometheusClient(p, { timeoutMs: SPAN_TIMEOUT_MS });

/**
 * Asks the cluster's Prometheus for a chosen time when its answer is due, and returns at once: a page never waits for
 * Prometheus, and the answer reaches it as a traffic change, which renders every page that shows traffic again. Nothing
 * is asked for the last 5 minutes, which the poll reads, or for a cluster that names no Prometheus. Each write goes
 * through the traffic sink, which reads the cluster's snapshot as it is at that moment, so a poll that came in between
 * is kept.
 */
export function askSpan(
  store: Store,
  name: string,
  span: SpanKey,
  opts: { readonly now?: Date; readonly clientOf?: (p: PrometheusConfig) => PrometheusClient } = {},
): void {
  const entry = store.clusters.get(name);
  const prometheus = entry?.config.prometheus;
  const now = opts.now ?? new Date();
  // The store gives every cluster that names a Prometheus a traffic entry when it is made or set up again, so a missing
  // one never comes with a Prometheus: the check is there for the type, which cannot say so.
  if (span === '5m' || !prometheus || !entry.traffic || !spanDue(entry.traffic, span, now)) return;
  const sink = trafficSink(store, name);
  sink.update({ kind: 'traffic', poll: { type: 'span-asked', span, at: now } });
  const client = clientFor(name, prometheus, opts.clientOf ?? timedClient);
  const warn = (reason: string) => console.warn(`netatlas: traffic for ${name}: ${spanOf(span).phrase}: ${reason}`);
  // A failed answer's reason comes from the client, which never puts a header, token or file path in one, and the
  // client never throws. Anything thrown here is another error, whose message could carry any of those, so the log
  // says only that the answer was lost.
  void readSpan(client, spanQueries(prometheus.clusterLabel, span), now)
    .then((answer) => {
      if (answer.type === 'failed') warn(answer.reason);
      sink.update({ kind: 'traffic', poll: { type: 'span', span, answer } });
    })
    .catch(() => warn('the answer could not be read or kept'));
}
