import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { secretFile } from './sources/fake-prometheus.fixture';
import { registeredCluster, start } from './start';

// start() with login.type proxy. The proxy in netatlas's pod names the person, so netatlas must take requests from it
// alone: it starts only while it listens on 127.0.0.1, where only the pod's own containers reach it, and stops before
// anything else otherwise, so an install that turns the mode on while listening on the pod's address never runs. In
// proxy mode there is no password, so start() never asks for one.

// Before any module loads: start() reads the proxy settings NETATLAS_SETTINGS_FILE names, as the server does. The
// settings are read once per process, so proxy mode has a file of its own beside start.test.ts.
await vi.hoisted(async () => {
  const { PROXY_LOGIN, serverSettingsFile } = await import('./session.fixture');
  serverSettingsFile({ login: PROXY_LOGIN });
});

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

// The registry these rows name does not exist: the check comes before anything else start() reads, so the
// registry never gets to answer. start() runs once per worker, so the row that starts comes last.
it.each<[string, string | undefined, string]>([
  ['0.0.0.0', '0.0.0.0', 'netatlas takes the signed-in person from the proxy in its pod only while it listens on 127.0.0.1, and HOSTNAME is 0.0.0.0.'],
  ['not set', undefined, 'netatlas takes the signed-in person from the proxy in its pod only while it listens on 127.0.0.1, and HOSTNAME is not set.'],
])('in proxy mode with HOSTNAME %s, start() stops with the reason', (_name, hostname, reason) => {
  vi.stubEnv('NETATLAS_CLUSTERS_FILE', join(mkdtempSync(join(tmpdir(), 'netatlas-start-proxy-')), 'clusters.yaml'));
  vi.stubEnv('HOSTNAME', hostname);
  expect(() => start()).toThrow(new Error(reason));
});

// The registry's cluster refuses the connection, and start() gives no way to stop it: the worker ends with the file.
it('in proxy mode with HOSTNAME 127.0.0.1, start() reads the registry and asks for no password', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'netatlas-start-proxy-'));
  const tokenFile = secretFile('token', 'cluster-token-fixture\n');
  writeFileSync(join(dir, 'clusters.yaml'), `clusters:\n  - name: atlas-b\n    server: https://127.0.0.1:2\n    caData: LS0t\n    login:\n      type: token\n      tokenFile: ${tokenFile}\n`);
  vi.stubEnv('NETATLAS_CLUSTERS_FILE', join(dir, 'clusters.yaml'));
  vi.stubEnv('HOSTNAME', '127.0.0.1');
  // A password asked for with a proxy login stops with passwordLoginOf's reason, in a promise nothing awaits: the
  // process would end on it.
  const unhandled: string[] = [];
  const onRejection = (reason: unknown) => unhandled.push(String(reason));
  process.on('unhandledRejection', onRejection);
  try {
    start();
    await nextTurn();
  } finally {
    process.off('unhandledRejection', onRejection);
  }
  expect([registeredCluster('atlas-b'), unhandled]).toStrictEqual([
    { name: 'atlas-b', server: 'https://127.0.0.1:2', ca: { data: 'LS0t' }, login: { type: 'token', tokenFile }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } },
    [],
  ]);
});
