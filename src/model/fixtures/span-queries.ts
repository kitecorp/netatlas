// The five queries netatlas asks a Prometheus with no cluster label for the last hour, written out: the queries' own
// rows read them, and so do the rows that ask Prometheus for a chosen time, to name what was sent.
export const HOUR_QUERIES = {
  requests:
    'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_code, response_flags) (rate(istio_requests_total{reporter=~"source|destination"}[1h])) > 0',
  requestBytes:
    'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_received_bytes_total{reporter=~"source|destination"}[1h])) > 0',
  responseBytes:
    'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_sent_bytes_total{reporter=~"source|destination"}[1h])) > 0',
  closed:
    'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_flags) (rate(istio_tcp_connections_closed_total{reporter=~"source|destination"}[1h])) > 0',
  start: 'count(istio_requests_total{reporter=~"source|destination"} offset 1h) or count(istio_tcp_connections_opened_total{reporter=~"source|destination"} offset 1h)',
} as const;

// The same five for cluster `b` on a Prometheus several clusters share, whose series carry the label `cluster="b"`.
export const HOUR_QUERIES_OF_B = {
  requests:
    'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_code, response_flags) (rate(istio_requests_total{reporter=~"source|destination", cluster="b"}[1h])) > 0',
  requestBytes:
    'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_received_bytes_total{reporter=~"source|destination", cluster="b"}[1h])) > 0',
  responseBytes:
    'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster) (rate(istio_tcp_sent_bytes_total{reporter=~"source|destination", cluster="b"}[1h])) > 0',
  closed:
    'sum by (reporter, source_workload, source_workload_namespace, source_cluster, destination_workload, destination_workload_namespace, destination_service, destination_service_name, destination_cluster, response_flags) (rate(istio_tcp_connections_closed_total{reporter=~"source|destination", cluster="b"}[1h])) > 0',
  start:
    'count(istio_requests_total{reporter=~"source|destination", cluster="b"} offset 1h) or count(istio_tcp_connections_opened_total{reporter=~"source|destination", cluster="b"} offset 1h)',
} as const;
