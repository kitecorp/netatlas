import { mkdtempSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { ONE_SAMPLE } from '@/model/fixtures/prometheus';
import type { ClusterConfig } from './registry';
import { serverSettingsFile } from './session.fixture';
import { fakePrometheus, secretFile, testCertificates } from './sources/fake-prometheus.fixture';
import { registeredCluster, start, startCluster } from './start';
import { createStore } from './store';

// Undone last first: the cluster stops before the fake Prometheus closes.
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const ISTIO = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };

it('the traffic source keeps running when the cluster reader fails', async () => {
  const fake = await fakePrometheus(() => ({ status: 200, body: ONE_SAMPLE }));
  cleanups.push(() => fake.close());
  // A token cluster, as runner.test.ts builds one, whose API server refuses the connection.
  const c: ClusterConfig = {
    name: 'b',
    server: 'https://127.0.0.1:2',
    ca: { data: 'LS0t' },
    login: { type: 'token', tokenFile: secretFile('token', 'cluster-token-fixture\n') },
    istio: ISTIO,
    prometheus: { url: fake.url, auth: { type: 'none' } },
  };
  const store = createStore({ clusters: [c] });

  const cluster = startCluster(c, store, { traffic: 50, recent: 10_000, recentRetry: 10_000 });
  cleanups.push(() => cluster.stop());
  await sleep(500);

  const entry = store.clusters.get('b');
  const status = entry?.status;
  // More than two polls' four queries: the polling went on after the API server refused.
  expect([status?.state, status?.state === 'unreachable' ? status.reason : undefined, entry?.traffic?.status.state, fake.seen.length > 8]).toStrictEqual([
    'unreachable',
    'the API server refused the connection',
    'reachable',
    true,
  ]);
});

const KUBESCAPE_API = '/apis/spdx.softwarecomposition.kubescape.io/v1beta1';

/**
 * An API server over TLS on 127.0.0.1, with `tls`'s certificate, that answers the probe, serves no API
 * group, lists no object of any kind and holds each watch open, and answers 503 for Kubescape's API, as
 * the aggregated API does while Kubescape's storage is down. Resolves with its address.
 */
async function fakeApiServer(tls: { cert: string; key: string }): Promise<string> {
  const watches: ServerResponse[] = [];
  const server = createTlsServer(tls, (req, res) => {
    const url = new URL(req.url ?? '/', 'https://127.0.0.1');
    const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (url.pathname === '/version') return json(200, { major: '1', minor: '34', gitVersion: 'v1.34.0', platform: 'linux/amd64' });
    if (url.pathname === '/apis') return json(200, { kind: 'APIGroupList', apiVersion: 'v1', groups: [] });
    if (url.pathname === KUBESCAPE_API) return json(503, { kind: 'Status', apiVersion: 'v1', status: 'Failure', reason: 'ServiceUnavailable', code: 503 });
    if (url.searchParams.get('watch') === 'true') {
      res.writeHead(200, { 'content-type': 'application/json' }).flushHeaders();
      watches.push(res);
      return;
    }
    json(200, { kind: 'List', apiVersion: 'v1', metadata: { resourceVersion: '1' }, items: [] });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    for (const w of watches) w.destroy();
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return `https://127.0.0.1:${(server.address() as { port: number }).port}`;
}

it('a cluster whose Kubescape storage does not answer stays reachable, its findings unavailable', async () => {
  const certs = testCertificates();
  const c: ClusterConfig = {
    name: 'b',
    server: await fakeApiServer(certs),
    ca: { data: Buffer.from(certs.ca).toString('base64') },
    login: { type: 'token', tokenFile: secretFile('token', 'cluster-token-fixture\n') },
    istio: ISTIO,
  };
  const store = createStore({ clusters: [c] });

  const cluster = startCluster(c, store);
  cleanups.push(() => cluster.stop());
  const entry = () => store.clusters.get('b');
  await vi.waitFor(() => expect([entry()?.status.state, entry()?.findings?.state].includes('connecting')).toBe(false), { timeout: 5000 });

  expect({ status: entry()?.status.state, findings: entry()?.findings?.state }).toStrictEqual({ status: 'reachable', findings: 'unavailable' });
});

// One test, because the registry start() loads lives on globalThis for the whole worker, as the store
// does, and start() runs once. Next.js loads the server's modules twice (store.ts), so the second load of
// start.ts must answer from the registry the first one loaded. start() gives no way to stop the cluster
// it starts; its API server refuses the connection, and the worker ends with the file.
it('answers the config of a cluster the registry holds and nothing for any other name, also before start() and from a second load', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'netatlas-start-'));
  const tokenFile = secretFile('token', 'cluster-token-fixture\n');
  writeFileSync(join(dir, 'clusters.yaml'), `clusters:\n  - name: atlas-b\n    server: https://127.0.0.1:2\n    caData: LS0t\n    login:\n      type: token\n      tokenFile: ${tokenFile}\n`);
  vi.stubEnv('NETATLAS_CLUSTERS_FILE', join(dir, 'clusters.yaml'));
  // start() reads the settings too, and a file it cannot read stops it, as a bad registry does.
  serverSettingsFile();
  cleanups.push(() => void vi.unstubAllEnvs());

  const before = registeredCluster('atlas-b');
  start();
  vi.resetModules();
  const secondLoad = await import('./start');

  const atlasB = { name: 'atlas-b', server: 'https://127.0.0.1:2', ca: { data: 'LS0t' }, login: { type: 'token', tokenFile }, istio: ISTIO };
  expect([
    before,
    registeredCluster('__proto__'),
    registeredCluster('constructor'),
    registeredCluster('toString'),
    registeredCluster('atlas-b'),
    secondLoad.registeredCluster('atlas-b'),
    // A second load, not the first one again: without it the row above would hold whatever the module keeps.
    secondLoad.registeredCluster === registeredCluster,
  ]).toStrictEqual([undefined, undefined, undefined, undefined, atlasB, atlasB, false]);
});
