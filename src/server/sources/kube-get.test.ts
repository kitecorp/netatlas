import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { KubeConfig } from '@kubernetes/client-node';
import { afterEach, expect, it, vi } from 'vitest';
import { kubeGetter, type KubeAnswer } from './kube-get';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

/** What the fake API server answers: a status and a body, or nothing at all. */
type Answer = { status: number; body: string } | 'silent';

interface Seen {
  path: string;
  authorization: string | undefined;
  accept: string | undefined;
}

/**
 * An API server on 127.0.0.1 whose address ends `/prefix`, as a server behind a proxy path has it,
 * and a KubeConfig that reaches it with the token `reader-token-fixture`.
 */
async function fakeApiServer(answer: Answer, seen: Seen[] = []): Promise<KubeConfig> {
  const server = createServer((req, res) => {
    seen.push({ path: req.url ?? '', authorization: req.headers.authorization, accept: req.headers.accept });
    if (answer === 'silent') return;
    res.writeHead(answer.status, { 'content-type': 'application/json' }).end(answer.body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const kc = new KubeConfig();
  // client-node speaks plain HTTP only with TLS verification off; the fake server has no TLS to verify.
  kc.loadFromClusterAndUser(
    { name: 'atlas-b', server: `http://127.0.0.1:${(server.address() as { port: number }).port}/prefix`, skipTLSVerify: true },
    { name: 'atlas-b', token: 'reader-token-fixture' },
  );
  return kc;
}

const MANIFEST = '/apis/spdx.softwarecomposition.kubescape.io/v1beta1/namespaces/kubescape/vulnerabilitymanifests/docker.io-fortio-fortio-1.76.0';

const getOnce = async (answer: Answer, opts: { timeoutMs?: number; maxBytes?: number }): Promise<KubeAnswer> => kubeGetter(await fakeApiServer(answer), opts).get(MANIFEST);

const requestSeen = async (path: string): Promise<Seen | undefined> => {
  const seen: Seen[] = [];
  await kubeGetter(await fakeApiServer({ status: 200, body: '{}' }, seen)).get(path);
  return seen[0];
};

const fortio = readFileSync(new URL('../../model/fixtures/kubescape/vulnerabilitymanifests.fortio-few-findings.get.json', import.meta.url), 'utf8'); // 38,010 bytes

it.each<[string, Answer, { timeoutMs?: number; maxBytes?: number }, KubeAnswer]>([
  ['a JSON answer', { status: 200, body: '{"kind":"APIResourceList"}' }, {}, { type: 'ok', status: 200, body: { kind: 'APIResourceList' } }],
  ['a refusal', { status: 403, body: '{}' }, {}, { type: 'status', status: 403 }],
  ['a group the server does not serve', { status: 404, body: '{}' }, {}, { type: 'status', status: 404 }],
  ['an aggregated API that is down', { status: 503, body: '{}' }, {}, { type: 'status', status: 503 }],
  ['a body above the cap', { status: 200, body: fortio }, { maxBytes: 32_768 }, { type: 'too-large' }],
  ['not JSON', { status: 200, body: 'not json' }, {}, { type: 'failed', reason: "the API server's answer was not JSON" }],
  ['no answer in time', 'silent', { timeoutMs: 200 }, { type: 'failed', reason: 'the API server stopped answering' }],
])('get %#: %s', async (_name, answer, opts, expected) => expect(await getOnce(answer, opts)).toStrictEqual(expected));

// What protects the pod's memory is that the read stops at the cap, not that a whole body is measured after it
// ends: this server sends one byte past the cap and then holds the answer open.
it('stops reading at the cap and closes the connection, without waiting for the body to end', async () => {
  let closed = false;
  const server = createServer((req, res) => {
    req.socket.on('close', () => {
      closed = true;
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write(Buffer.alloc(32_769, 0x20));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const kc = new KubeConfig();
  kc.loadFromClusterAndUser({ name: 'atlas-b', server: `http://127.0.0.1:${(server.address() as { port: number }).port}`, skipTLSVerify: true }, { name: 'atlas-b', token: 'reader-token-fixture' });
  const started = Date.now();
  const answer = await kubeGetter(kc, { maxBytes: 32_768, timeoutMs: 5_000 }).get(MANIFEST);
  const tookMs = Date.now() - started;
  await vi.waitFor(() => expect(closed).toBe(true));
  expect([answer, tookMs < 1_000]).toStrictEqual([{ type: 'too-large' }, true]);
});

it('a body under the cap comes back whole', async () => {
  const a = await getOnce({ status: 200, body: fortio }, { maxBytes: 65_536 });
  expect(a.type === 'ok' && (a.body as { metadata: { name: string } }).metadata.name).toBe('docker.io-fortio-fortio-1.76.0-sha256-3dd31ddeb4f962a1dae8cc2a0bce62c408ac830c8435bbea51b1e0fd4c8f7181-8f7181');
});

it('signs the request with the login and keeps the server address path', async () => {
  expect(await requestSeen('/apis/spdx.softwarecomposition.kubescape.io/v1beta1?limit=1')).toStrictEqual({
    path: '/prefix/apis/spdx.softwarecomposition.kubescape.io/v1beta1?limit=1',
    authorization: 'Bearer reader-token-fixture',
    accept: 'application/json',
  });
});
