import type { SpanKey } from './span';

/** The PromQL netatlas asks a cluster's Prometheus: one query per figure, fixed in code. */
export interface TrafficQueries {
  readonly requests: string;
  readonly requestBytes: string;
  readonly responseBytes: string;
  readonly closed: string;
  readonly recent: string;
}

/** The labels a call is grouped by: who called whom, as each reporter names both ends. */
const CALL = [
  'reporter',
  'source_workload',
  'source_workload_namespace',
  'source_cluster',
  'destination_workload',
  'destination_workload_namespace',
  'destination_service',
  'destination_service_name',
  'destination_cluster',
];

/** The labels a pair of workloads is grouped by in the 24-hour query. */
const PAIR = ['reporter', 'source_workload', 'source_workload_namespace', 'destination_workload', 'destination_workload_namespace'];

/** PromQL reads `\` and `"` inside a double-quoted string as escapes, so a label value escapes both. */
const quoted = (value: string) => `"${value.replace(/[\\"]/g, (ch) => `\\${ch}`)}"`;

/** A cluster label picks this cluster's series out of a Prometheus several clusters share. */
type ClusterLabel = { readonly name: string; readonly value: string } | undefined;

/** The matcher keeps the sidecars' and ztunnel's reports (`source` and `destination`) and leaves the waypoint's out; the model counts each call once. */
const matcherOf = (label: ClusterLabel) => `{reporter=~"source|destination"${label ? `, ${label.name}=${quoted(label.value)}` : ''}}`;

/** The four figure queries, each a rate over `window`: the average per second over that time. */
function figureQueries(matcher: string, window: SpanKey): Omit<TrafficQueries, 'recent'> {
  const rate = (metric: string, by: readonly string[] = []) => `sum by (${[...CALL, ...by].join(', ')}) (rate(${metric}${matcher}[${window}])) > 0`;
  return {
    requests: rate('istio_requests_total', ['response_code', 'response_flags']),
    requestBytes: rate('istio_tcp_received_bytes_total'),
    responseBytes: rate('istio_tcp_sent_bytes_total'),
    closed: rate('istio_tcp_connections_closed_total', ['response_flags']),
  };
}

/**
 * The five queries of the poll. A series whose 5-minute rate is 0 was seen earlier and is idle now, not a call: `> 0`
 * leaves it out, and only the 24-hour pairs tell that a pair was seen recently.
 */
export function trafficQueries(label?: ClusterLabel): TrafficQueries {
  const matcher = matcherOf(label);
  const seen = (metric: string) => `sum by (${PAIR.join(', ')}) (increase(${metric}${matcher}[24h])) > 0`;
  return {
    ...figureQueries(matcher, '5m'),
    recent: `${seen('istio_requests_total')} or ${seen('istio_tcp_connections_opened_total')}`,
  };
}

/** The queries for a chosen time: its four figures, and whether Prometheus holds Istio's series from its start. */
export interface SpanQueries {
  readonly requests: string;
  readonly requestBytes: string;
  readonly responseBytes: string;
  readonly closed: string;
  readonly start: string;
}

/**
 * Each is an instant query asked at the moment it is sent, with the whole time as its rate window, so no step or range
 * query is needed. The 24-hour pairs are the poll's whatever the time. A Prometheus younger than the time would give an
 * average over less time, so `start` counts Istio's series at the time's start: an empty answer means it cannot answer
 * for the whole time. A gap in the middle is not seen.
 */
export function spanQueries(label: ClusterLabel, span: SpanKey): SpanQueries {
  const matcher = matcherOf(label);
  const atStart = (metric: string) => `count(${metric}${matcher} offset ${span})`;
  return {
    ...figureQueries(matcher, span),
    start: `${atStart('istio_requests_total')} or ${atStart('istio_tcp_connections_opened_total')}`,
  };
}
