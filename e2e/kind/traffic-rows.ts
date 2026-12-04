import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { parseAllDocuments } from 'yaml';
import { applyObject, ATLAS_B, kubectl } from './kube';

/** The namespace of the fixture: six alike callers of server, the kind of namespace the Traffic map draws in rows. */
export const ROWS_NAMESPACE = 'rows';

/** The callers, in the order of their names. */
export const CALLERS = ['caller-1', 'caller-2', 'caller-3', 'caller-4', 'caller-5', 'caller-6'];

// Playwright loads this file as CommonJS, so __dirname is this folder.
const TEMPLATE = join(__dirname, '../manifests/traffic-rows.template.yaml');

/** The image traffic/client runs: fortio, which up.sh chose, so the callers start without a pull. */
const fortioImage = () => kubectl(ATLAS_B, '--namespace', 'traffic', 'get', 'deployment', 'client', '--output', 'jsonpath={.spec.template.spec.containers[0].image}').trim();

/**
 * How long, after the callers are available, atlas-b's Prometheus may take to hold a rate of each one's calls: a caller
 * makes its first call within 2 s (one call every 2 s, -qps 0.5 in traffic-rows.template.yaml), Prometheus starts to
 * scrape a new pod within 5 s (its discovery sends new targets at most every 5 s, updatert in Prometheus's
 * discovery/manager.go), and a rate needs two samples of the call's series, the first scrape after the call and the
 * next, each up to 15 s apart (scrape_interval of the sample Prometheus scripts/e2e/up.sh applies): 2 + 5 + 15 + 15 =
 * 37 s. The margin is one more scrape with its 10 s scrape_timeout, 25 s, for a battery that loads the cluster.
 */
export const CALLER_RATES_WAIT = 62_000;

/** Where the API server's proxy reaches the sample Prometheus, as scripts/e2e/wait-traffic.sh asks it. */
const PROMETHEUS_QUERY = '/api/v1/namespaces/istio-system/services/prometheus:9090/proxy/api/v1/query?query=';

/**
 * The rates the Traffic map draws the callers' line from. netatlas asks for both reporters, but counts a call from a
 * caller with a sidecar by the caller's own report alone, `reporter="source"`; the callee's report counts only for a
 * caller with no proxy or in another cluster of the mesh (countOnce, src/model/samples.ts). The callers run sidecars in
 * this cluster, so their reports are the figures, and server's sidecar need not report them at all.
 */
const CALLER_RATES = `sum by (source_workload, reporter) (rate(istio_requests_total{reporter="source", source_workload_namespace="${ROWS_NAMESPACE}", destination_workload="server", destination_workload_namespace="traffic"}[5m])) > 0`;

/**
 * Each caller whose rate Prometheus holds now, with its reporter, as `caller-1 source`, sorted; or the answer that held
 * none, so a wait that ends without them prints what Prometheus said.
 */
function callerRates(): readonly string[] | string {
  let answer: string;
  try {
    answer = kubectl(ATLAS_B, 'get', '--raw', `${PROMETHEUS_QUERY}${encodeURIComponent(CALLER_RATES)}`, '--request-timeout=10s');
  } catch (err) {
    return `no answer: ${err instanceof Error ? err.message : String(err)}`;
  }
  const result = (JSON.parse(answer) as { data?: { result?: { metric?: { source_workload?: string; reporter?: string } }[] } }).data?.result ?? [];
  return result.map(({ metric }) => `${metric?.source_workload ?? '?'} ${metric?.reporter ?? '?'}`).toSorted();
}

/**
 * Applies the namespace and the six callers to atlas-b, waits until every caller is available, and then until
 * Prometheus holds a rate of every caller's calls to server as the caller's sidecar reports them: the figures the
 * Traffic map draws on the callers' line. Waiting for the rates here, not for the line on the page, tells a failure in Prometheus's scrapes
 * from one in netatlas. It applies, so a run stopped before its cleanup leaves nothing that makes a second call fail.
 */
export async function ensureTrafficRows(): Promise<void> {
  const template = readFileSync(TEMPLATE, 'utf8').replaceAll('FORTIO_IMAGE', fortioImage());
  const [namespace] = parseAllDocuments(template).map((d) => d.toJS() as object);
  if (namespace === undefined) throw new Error(`${TEMPLATE} holds no namespace`);
  const callers = CALLERS.map((name) => parseAllDocuments(template.replaceAll('CALLER', name))[1]?.toJS() as object);
  applyObject(ATLAS_B, namespace);
  applyObject(ATLAS_B, { apiVersion: 'v1', kind: 'List', items: callers });
  kubectl(ATLAS_B, 'wait', '--for=condition=Available', 'deployment', '--all', '-n', ROWS_NAMESPACE, '--timeout=180s');
  await expect
    .poll(callerRates, { timeout: CALLER_RATES_WAIT, intervals: [5_000] })
    .toStrictEqual(CALLERS.map((caller) => `${caller} source`));
}

/**
 * Deletes the namespace and waits until it is gone. The callers' calls stay in Prometheus's figures for the last 5
 * minutes, so atlas-b's Traffic map still draws them, as workloads not running now, until their last 5 minutes have
 * passed: only then does a later journey see atlas-b as before.
 */
export function removeTrafficRows(): void {
  kubectl(ATLAS_B, 'delete', 'namespace', ROWS_NAMESPACE, '--ignore-not-found', '--wait=true', '--timeout=120s');
}
