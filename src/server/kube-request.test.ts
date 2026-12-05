import type { RequestListener } from 'node:http';
import { KubeConfig } from '@kubernetes/client-node';
import { afterEach, expect, it } from 'vitest';
import { countingServer } from './counting-server.fixture';
import { answerReason, kubeRequester, kubeTextRequester, type KubeAnswer, type KubeTextAnswer } from './kube-request';
import { GuardedKubeConfig, pastedKubeConfig } from './logins/kubeconfig';
import { kubeTextGetter } from './sources/kube-get';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

/** A counting server on `host`, answering with `answer` when given, closed after the test. */
async function serverOn(host: string, answer?: RequestListener): Promise<{ port: number; connections: () => number }> {
  const server = await countingServer(host, answer);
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

/** What a text GET sent: the path it asked, the form it asked for, and the login it sent. */
interface Sent {
  path: string;
  accept: string;
  authorization: string;
}

/**
 * An API server on 127.0.0.1 that records each request in `sent` and answers `status` with `body` as text, and a
 * KubeConfig that reaches it with the token `token-under-test` and no address check.
 */
async function textServer(status: number, body: string | Buffer, sent: Sent[] = []): Promise<KubeConfig> {
  const api = await serverOn('127.0.0.1', (req, res) => {
    const accept = req.headers.accept ?? '';
    sent.push({ path: req.url ?? '', accept, authorization: req.headers.authorization ?? '' });
    // A real API server settles the form of its answer among the forms of its objects (JSON, YAML, protobuf) before it
    // serves a log, so it refuses an Accept that admits none of them, although the log then comes as text.
    const admitsAnObjectForm = accept.split(',').some((value) => ['application/json', '*/*'].includes(value.split(';')[0]?.trim() ?? ''));
    if (new URL(req.url ?? '', 'http://api.test').pathname.endsWith('/log') && !admitsAnObjectForm) {
      res.writeHead(406, { 'content-type': 'application/json' }).end(JSON.stringify({ kind: 'Status', apiVersion: 'v1', status: 'Failure', reason: 'NotAcceptable', code: 406 }));
      return;
    }
    res.writeHead(status, { 'content-type': 'text/plain' }).end(body);
  });
  const kc = new KubeConfig();
  // client-node speaks plain HTTP only with TLS verification off; the fake server has no TLS to verify.
  kc.loadFromClusterAndUser({ name: 'listed', server: `http://127.0.0.1:${api.port}`, skipTLSVerify: true }, { name: 'listed', token: 'token-under-test' });
  return kc;
}

const MIB = 1024 * 1024;
const LOG_PATH = '/api/v1/namespaces/kubescape/pods/node-agent-abcde/log?container=node-agent&timestamps=true';

// A pod's log is text, which the JSON requester reads as a failed answer. The text GET asks for text with the same login
// and keeps the body as the API server sent it, line breaks and all.
it('a text GET keeps the text of a 200, asking as kubectl asks with the same login', async () => {
  const sent: Sent[] = [];
  const kc = await textServer(200, 'a\nb\n', sent);

  const answer = await kubeTextRequester(kc).get(LOG_PATH);

  expect([answer, sent]).toStrictEqual([{ type: 'text', status: 200, text: 'a\nb\n', bytes: 4 }, [{ path: LOG_PATH, accept: 'application/json, */*', authorization: 'Bearer token-under-test' }]]);
});

// The API server answers 406 to a log asked for as text/plain alone, so a text GET that did so would never read a log.
it("a text GET of a pod's log is answered 200 with the log's text by a server that refuses text/plain alone", async () => {
  const kc = await textServer(200, 'a\nb\n');

  expect(await kubeTextRequester(kc).get(LOG_PATH)).toStrictEqual({ type: 'text', status: 200, text: 'a\nb\n', bytes: 4 });
});

// Whether an answer reached the limit netatlas asks the kubelet for is a count of what came over the wire. The text is
// decoded as UTF-8, where a character can take several bytes and a byte that is not UTF-8 becomes U+FFFD, three bytes,
// so the length of the text cannot tell it.
it.each<[string, Buffer, KubeTextAnswer]>([
  ['a character of more than one byte', Buffer.from('\u00e9\u20ac\n', 'utf8'), { type: 'text', status: 200, text: '\u00e9\u20ac\n', bytes: 6 }],
  ['a byte that is not UTF-8', Buffer.from([0x61, 0xff, 0x0a]), { type: 'text', status: 200, text: 'a\ufffd\n', bytes: 3 }],
])('a text answer holding %s counts the bytes it received', async (_name, body, expected) => {
  const kc = await textServer(200, body);

  expect(await kubeTextRequester(kc).get(LOG_PATH)).toStrictEqual(expected);
});

// The cap is counted while the answer streams, so a log larger than netatlas reads at once is never held whole.
it('a text GET of 6 MiB with a cap of 5 MiB answers too large', async () => {
  const kc = await textServer(200, Buffer.alloc(6 * MIB, 'x'));

  expect(await kubeTextRequester(kc, { maxBytes: 5 * MIB }).get(LOG_PATH)).toStrictEqual({ type: 'too-large' });
});

// A log line can hold anything a process was started with, and so can the body of an error answer: the reason is the
// status alone.
it('a 403 whose body holds a secret answers its status alone, and its reason is the status', async () => {
  const kc = await textServer(403, 'secret-value-in-arguments');

  const answer = await kubeTextRequester(kc).get(LOG_PATH);

  expect([answer, answerReason(answer)]).toStrictEqual([{ type: 'status', status: 403 }, 'the API server answered 403']);
});

// A text answer read where a reason is wanted, as a status that was not the one asked for, is named by its status, as
// an `ok` answer is, never by its text.
it('the reason of a text answer is its status, never its text', () => {
  const answer: KubeTextAnswer = { type: 'text', status: 200, text: 'secret-value-in-arguments', bytes: 25 };

  expect(answerReason(answer)).toBe('the API server answered 200');
});

// The kubelet may return a little more than the limitBytes netatlas asks for (4 MiB), so the getter's cap sits 1 MiB
// above it: an answer of exactly 5 MiB is read, and one byte more is not.
it.each<[string, number, KubeTextAnswer['type']]>([
  ['exactly 5 MiB is read', 5 * MIB, 'text'],
  ['5 MiB and one byte is too large', 5 * MIB + 1, 'too-large'],
])("the text getter's answer of %s", async (_name, bytes, expected) => {
  const kc = await textServer(200, Buffer.alloc(bytes, 'x'));

  expect((await kubeTextGetter(kc).get(LOG_PATH)).type).toBe(expected);
});

// The text GET goes through the same guarded path as every other request, so a pasted cluster's address check holds for
// it too.
it('a text GET connects to nothing for a pasted server written as a loopback address', async () => {
  const listening = await serverOn('127.0.0.1');

  const answer = await kubeTextRequester(pasted(`https://127.0.0.1:${listening.port}`)).get(LOG_PATH);

  expect([listening.connections(), answer]).toStrictEqual([0, { type: 'failed', reason: '127.0.0.1 is a loopback or metadata address, which netatlas never connects to' }]);
});
