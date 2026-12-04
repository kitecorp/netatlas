import { expect, it } from 'vitest';
import { HOUR_QUERIES } from './fixtures/span-queries';
import { spanQueries, trafficQueries, type SpanQueries } from './promql';
import type { SpanKey } from './span';

// A series whose 5-minute rate is 0 is no call now, so `> 0` leaves it out, as the 24-hour query leaves out
// the pairs it did not see.
it('asks the fixed queries, without the waypoint reporter and without a series at rate 0', () => {
  expect(trafficQueries()).toStrictEqual({
    requests:
      'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_code, response_flags) (rate(istio_requests_total{reporter=~"source|destination"}[5m])) > 0',
    requestBytes:
      'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_received_bytes_total{reporter=~"source|destination"}[5m])) > 0',
    responseBytes:
      'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_sent_bytes_total{reporter=~"source|destination"}[5m])) > 0',
    closed:
      'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_flags) (rate(istio_tcp_connections_closed_total{reporter=~"source|destination"}[5m])) > 0',
    recent:
      'sum by (reporter, source_workload, source_workload_namespace, destination_workload, destination_workload_namespace) (increase(istio_requests_total{reporter=~"source|destination"}[24h])) > 0 or sum by (reporter, source_workload, source_workload_namespace, destination_workload, destination_workload_namespace) (increase(istio_tcp_connections_opened_total{reporter=~"source|destination"}[24h])) > 0',
  });
});

it("adds the cluster label to the matcher, with the value's quotes and backslashes escaped", () => {
  // The value is `prod "eu" \1`; PromQL reads `\"` as a quote and `\\` as one backslash.
  expect(trafficQueries({ name: 'cluster', value: 'prod "eu" \\1' }).requests).toBe(
    String.raw`sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_code, response_flags) (rate(istio_requests_total{reporter=~"source|destination", cluster="prod \"eu\" \\1"}[5m])) > 0`,
  );
});

// Each figure is an instant query whose rate window is the whole time chosen, so a figure is the average per second over
// that time. The start query asks whether Prometheus holds Istio's series as far back as the time starts.
it.each<[SpanKey, SpanQueries]>([
  [
    '15m',
    {
      requests:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_code, response_flags) (rate(istio_requests_total{reporter=~"source|destination"}[15m])) > 0',
      requestBytes:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_received_bytes_total{reporter=~"source|destination"}[15m])) > 0',
      responseBytes:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_sent_bytes_total{reporter=~"source|destination"}[15m])) > 0',
      closed:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_flags) (rate(istio_tcp_connections_closed_total{reporter=~"source|destination"}[15m])) > 0',
      start: 'count(istio_requests_total{reporter=~"source|destination"} offset 15m) or count(istio_tcp_connections_opened_total{reporter=~"source|destination"} offset 15m)',
    },
  ],
  ['1h', HOUR_QUERIES],
  [
    '6h',
    {
      requests:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_code, response_flags) (rate(istio_requests_total{reporter=~"source|destination"}[6h])) > 0',
      requestBytes:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_received_bytes_total{reporter=~"source|destination"}[6h])) > 0',
      responseBytes:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_sent_bytes_total{reporter=~"source|destination"}[6h])) > 0',
      closed:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_flags) (rate(istio_tcp_connections_closed_total{reporter=~"source|destination"}[6h])) > 0',
      start: 'count(istio_requests_total{reporter=~"source|destination"} offset 6h) or count(istio_tcp_connections_opened_total{reporter=~"source|destination"} offset 6h)',
    },
  ],
  [
    '24h',
    {
      requests:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_code, response_flags) (rate(istio_requests_total{reporter=~"source|destination"}[24h])) > 0',
      requestBytes:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_received_bytes_total{reporter=~"source|destination"}[24h])) > 0',
      responseBytes:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_sent_bytes_total{reporter=~"source|destination"}[24h])) > 0',
      closed:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_flags) (rate(istio_tcp_connections_closed_total{reporter=~"source|destination"}[24h])) > 0',
      start: 'count(istio_requests_total{reporter=~"source|destination"} offset 24h) or count(istio_tcp_connections_opened_total{reporter=~"source|destination"} offset 24h)',
    },
  ],
  [
    '7d',
    {
      requests:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_code, response_flags) (rate(istio_requests_total{reporter=~"source|destination"}[7d])) > 0',
      requestBytes:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_received_bytes_total{reporter=~"source|destination"}[7d])) > 0',
      responseBytes:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_sent_bytes_total{reporter=~"source|destination"}[7d])) > 0',
      closed:
        'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_flags) (rate(istio_tcp_connections_closed_total{reporter=~"source|destination"}[7d])) > 0',
      start: 'count(istio_requests_total{reporter=~"source|destination"} offset 7d) or count(istio_tcp_connections_opened_total{reporter=~"source|destination"} offset 7d)',
    },
  ],
])('asks the figures over the time chosen, and whether Prometheus holds them from its start %#: %s', (span, expected) => {
  expect(spanQueries(undefined, span)).toStrictEqual(expected);
});

// The last 5 minutes keeps the poll's queries byte for byte, so a page with no time chosen asks what it asked before.
it("asks the poll's four figure queries for the last 5 minutes, and its start", () => {
  expect(spanQueries(undefined, '5m')).toStrictEqual({
    requests:
      'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_code, response_flags) (rate(istio_requests_total{reporter=~"source|destination"}[5m])) > 0',
    requestBytes:
      'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_received_bytes_total{reporter=~"source|destination"}[5m])) > 0',
    responseBytes:
      'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_sent_bytes_total{reporter=~"source|destination"}[5m])) > 0',
    closed:
      'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_flags) (rate(istio_tcp_connections_closed_total{reporter=~"source|destination"}[5m])) > 0',
    start: 'count(istio_requests_total{reporter=~"source|destination"} offset 5m) or count(istio_tcp_connections_opened_total{reporter=~"source|destination"} offset 5m)',
  });
});

it("adds the cluster label to the start query, with the value's quotes and backslashes escaped", () => {
  expect(spanQueries({ name: 'cluster', value: 'prod "eu" \\1' }, '7d').start).toBe(
    String.raw`count(istio_requests_total{reporter=~"source|destination", cluster="prod \"eu\" \\1"} offset 7d) or count(istio_tcp_connections_opened_total{reporter=~"source|destination", cluster="prod \"eu\" \\1"} offset 7d)`,
  );
});
