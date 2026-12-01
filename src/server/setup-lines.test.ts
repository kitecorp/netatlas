import { createServer } from 'node:http';
import { KubeConfig } from '@kubernetes/client-node';
import { afterEach, expect, it } from 'vitest';
import { kubeRequester } from './kube-request';
import { noteLine, resultLine, stepLine } from './setup-lines';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

/**
 * An API server on 127.0.0.1 that answers every request with `status`, `headers` and `body` (`secret-under-test` unless
 * given), counting the requests, and a KubeConfig that reaches it with no address check.
 */
async function apiServer(status: number, headers: Record<string, string>, body = 'secret-under-test'): Promise<{ kc: KubeConfig; requests: () => number }> {
  let requests = 0;
  const server = createServer((_req, res) => {
    requests += 1;
    res.writeHead(status, { 'content-type': 'text/plain', ...headers }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const kc = new KubeConfig();
  // client-node speaks plain HTTP only with TLS verification off; the fake server has no TLS to verify.
  kc.loadFromClusterAndUser(
    { name: 'pasted', server: `http://127.0.0.1:${(server.address() as { port: number }).port}`, skipTLSVerify: true },
    { name: 'pasted', token: 'paste-under-test' },
  );
  return { kc, requests: () => requests };
}

// What a hostile server sends back must not reach a step line: a redirect would carry the next request where the
// server says, and a body could hold what that server read from another address.
it.each<[string, number, Record<string, string>, string]>([
  ['a redirect, which is not followed', 302, { location: '/api/v1/namespaces/kube-public' }, '{"step":"get Namespace kube-system","status":302}'],
  ['a server error, whose body is not repeated', 500, {}, '{"step":"get Namespace kube-system","status":500}'],
])('the step line of %s', async (_name, status, headers, expected) => {
  const api = await apiServer(status, headers);

  const line = stepLine('get Namespace kube-system', await kubeRequester(api.kc).request('GET', '/api/v1/namespaces/kube-system'));

  // The server counted the request before it answered, so the count is final once the answer is in.
  expect([line, api.requests(), line.includes('secret-under-test')]).toStrictEqual([expected, 1, false]);
});

// A create answers 201 where a read answers 200, and the line names the status the API server gave. kube-get's tests pin
// the 200 of a read.
it('the step line of a create carries the 201 the API server answered', async () => {
  const api = await apiServer(201, { 'content-type': 'application/json' }, '{"kind":"ClusterRole","metadata":{"name":"netatlas-writer"}}');

  const answer = await kubeRequester(api.kc).request('POST', '/apis/rbac.authorization.k8s.io/v1/clusterroles', {
    body: { kind: 'ClusterRole', metadata: { name: 'netatlas-writer' } },
  });

  expect([answer, stepLine('create ClusterRole netatlas-writer', answer)]).toStrictEqual([
    { type: 'ok', status: 201, body: { kind: 'ClusterRole', metadata: { name: 'netatlas-writer' } } },
    '{"step":"create ClusterRole netatlas-writer","status":201}',
  ]);
});

it('a step with no answer gives its reason in place of a status', () => {
  expect(stepLine('create ServiceAccount netatlas in netatlas-access', { type: 'failed', reason: 'the API server refused the connection' })).toBe(
    '{"step":"create ServiceAccount netatlas in netatlas-access","reason":"the API server refused the connection"}',
  );
});

const HOST = `${'a'.repeat(50)}.${'b'.repeat(50)}.${'c'.repeat(50)}.example`;
/** 400 characters: `https://`, the 160 of HOST, `:6443`, and a path of 227. */
const LONG_SERVER = `https://${HOST}:6443/k8s/clusters/${'p'.repeat(213)}`;
/** The first 100 characters of HOST. */
const HOST_CUT = `${'a'.repeat(50)}.${'b'.repeat(49)}`;

it.each<[string, { ok: true } | { failed: string }, string]>([
  ['a setup that ended', { ok: true }, '{"result":"set up"}'],
  ['a refusal', { failed: 'the kubeconfig is not YAML netatlas can read.' }, '{"result":"setup failed: the kubeconfig is not YAML netatlas can read."}'],
  [
    'a server named whole',
    { failed: 'netatlas cannot reach https://h:6443/k8s/clusters/c-1 from its pod: the API server stopped answering.' },
    '{"result":"setup failed: netatlas cannot reach https://h:6443/k8s/clusters/c-1 from its pod: the API server stopped answering."}',
  ],
  [
    'a 400-character server, by its host cut at 100',
    { failed: `netatlas cannot reach ${LONG_SERVER} from its pod: the API server stopped answering.` },
    `{"result":"setup failed: netatlas cannot reach ${HOST_CUT} from its pod: the API server stopped answering."}`,
  ],
])('the result line of %s', (_name, result, expected) => {
  const line = resultLine(result);

  expect([line, line.length <= 300]).toStrictEqual([expected, true]);
});

// A text made so that naming servers by their hosts leaves it too long is cut from its end until the line fits, counting
// the line as JSON writes it: a quote takes two characters there.
it.each<[string, string, string]>([
  ['short words', 'word '.repeat(100), `{"result":"setup failed: ${'word '.repeat(54)}wor"}`],
  ['quoted words', '"a" '.repeat(100), JSON.stringify({ result: `setup failed: ${'"a" '.repeat(45)}"a` })],
])('the result line of a crafted text of %s is cut to 300 characters', (_name, failed, expected) => {
  const line = resultLine({ failed });

  expect([line, line.length]).toStrictEqual([expected, 300]);
});

// A note sits among the step lines and the setup goes on: an access release of an older chart lacks a rule this release
// needs. It is held to the same 300 characters as every other line, cut from its end as a result line is.
it.each<[string, string, string, number]>([
  ['an older access release', 'upgrade the access release in atlas-b-added', '{"note":"upgrade the access release in atlas-b-added"}', 54],
  ['a note made to be too long, cut from its end', 'word '.repeat(100), `{"note":"${'word '.repeat(57)}word"}`, 300],
])('the note line of %s', (_name, note, expected, length) => {
  const line = noteLine(note);

  expect([line, line.length]).toStrictEqual([expected, length]);
});
