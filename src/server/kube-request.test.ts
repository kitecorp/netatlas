import { KubeConfig } from '@kubernetes/client-node';
import { afterEach, expect, it } from 'vitest';
import { countingServer } from './counting-server.fixture';
import { kubeRequester, type KubeAnswer } from './kube-request';
import { GuardedKubeConfig, pastedKubeConfig } from './logins/kubeconfig';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

/** A counting server on `host`, closed after the test. */
async function serverOn(host: string): Promise<{ port: number; connections: () => number }> {
  const server = await countingServer(host);
  cleanups.push(server.close);
  return server;
}

const PATH = '/api/v1/namespaces/kube-system';

const pasted = (server: string): GuardedKubeConfig => pastedKubeConfig('pasted', { server, caData: 'LS0t', user: { token: 'paste-under-test' } });

/** A guarded cluster whose requests would go through a proxy at `port` on 127.0.0.1. */
function proxied(port: number): GuardedKubeConfig {
  const kc = new GuardedKubeConfig();
  kc.loadFromClusterAndUser(
    { name: 'proxied', server: 'https://h.example:6443', caData: 'LS0t', skipTLSVerify: false, proxyUrl: `http://127.0.0.1:${port}` },
    { name: 'proxied', token: 'paste-under-test' },
  );
  return kc;
}

// netatlas reaches an API server two ways: client-node's own clients, which connect with the options
// createDispatcherOptions returns, and kubeRequester, which sends through node:https. A pasted cluster's address check
// must hold on this second path too. `localhost` resolves to a loopback address on every machine, so nothing but that
// check stands between the request and the server. The first test shows the server is reached when nothing checks,
// which is what makes the 0 of the others mean something.
it("reaches a listed cluster's server on a name that resolves to a loopback address", async () => {
  const api = await serverOn('localhost');
  const kc = new KubeConfig();
  kc.loadFromClusterAndUser(
    { name: 'listed', server: `https://localhost:${api.port}`, caData: 'LS0t', skipTLSVerify: false },
    { name: 'listed', token: 'token-under-test' },
  );

  await kubeRequester(kc).request('GET', PATH);

  // The request fails only after the server took the connection, so the count is final once the answer is in.
  expect(api.connections()).toBe(1);
});

// node:net connects to an address written in the server without a lookup, so the config refuses that server itself. A
// proxy would resolve the server's name where netatlas cannot check it, so a guarded cluster never goes through one.
it.each<[string, string, (port: number) => KubeConfig, KubeAnswer]>([
  [
    'a pasted server whose name resolves to a loopback address',
    'localhost',
    (port) => pasted(`https://localhost:${port}`),
    { type: 'failed', reason: 'localhost is a loopback or metadata address, which netatlas never connects to' },
  ],
  [
    'a pasted server written as a loopback address',
    '127.0.0.1',
    (port) => pasted(`https://127.0.0.1:${port}`),
    { type: 'failed', reason: '127.0.0.1 is a loopback or metadata address, which netatlas never connects to' },
  ],
  ['a proxy', '127.0.0.1', proxied, { type: 'failed', reason: 'the API server could not be reached' }],
])('connects to nothing for %s', async (_name, host, config, expected) => {
  const listening = await serverOn(host);

  const answer = await kubeRequester(config(listening.port)).request('GET', PATH);

  // The answer is in, so no connection of this request can come later.
  expect([listening.connections(), answer]).toStrictEqual([0, expected]);
});
