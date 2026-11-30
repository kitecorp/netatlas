import { createServer, type Socket } from 'node:net';
import { ApiException } from '@kubernetes/client-node';
import { describe, expect, it } from 'vitest';
import { SHOP } from '@/model/fixtures/shop';
import { PROBE_TIMEOUT_CODE, type ClusterStatus } from '@/model/status';
import type { NetworkPolicyObject, NetworkPolicySpec } from '@/model/types';
import {
  applyPolicy,
  applyResponse,
  createInCluster,
  createResponse,
  noAnswerInTime,
  parseApplyRequest,
  parseCreateRequest,
  type ApplyDeps,
  type ApplyRequest,
  type CreateRequest,
} from './apply';
import { kubeConfigWithToken } from './logins/kubeconfig';
import { replacePolicy } from './policy-writes';
import type { ClusterConfig } from './registry';
import type { ClusterEntry } from './store';

const istio = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };
const target = { cluster: 'atlas-a', namespace: 'shop', name: 'cart-allow' };
const spec: NetworkPolicySpec = { podSelector: { matchLabels: { app: 'cart' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: { matchLabels: { app: 'frontend' } } }] }] };
const request = (over: Partial<ApplyRequest> = {}): ApplyRequest => ({ token: 'person-token', resourceVersion: '41', spec, ...over });

const REACHABLE: ClusterStatus = { state: 'reachable', since: new Date('2026-11-27T10:00:00Z'), lastSeen: new Date('2026-11-27T10:05:00Z'), kubernetesVersion: 'v1.37.0' };

/** What the store keeps of cart-allow's metadata, every field of it the editor never models. */
const KEPT = {
  name: 'cart-allow',
  namespace: 'shop',
  uid: '6f1c2d3e-0000-4000-8000-000000000001',
  resourceVersion: '41',
  generation: 3,
  creationTimestamp: '2026-11-01T09:00:00Z',
  labels: { team: 'shop' },
  annotations: { 'netatlas.example/owner': 'cart-team' },
};

/** cart-allow as the cluster sends it, with managedFields and status. */
const stored = (resourceVersion = '41'): NetworkPolicyObject => ({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { ...KEPT, resourceVersion, managedFields: [{ manager: 'kubectl', operation: 'Apply' }] },
  spec: { podSelector: { matchLabels: { app: 'cart' } }, policyTypes: ['Ingress', 'Egress'] },
  status: { conditions: [] },
});

const entry = (status: ClusterStatus = REACHABLE, policy: NetworkPolicyObject = stored()): ClusterEntry => ({
  config: { name: 'atlas-a', login: { type: 'inCluster' }, istio },
  status,
  resources: { ...SHOP, networkPolicies: [policy] },
  syncedAt: new Date('2026-11-27T10:05:00Z'),
  synced: true,
  findings: { state: 'connecting' },
  connections: { state: 'connecting' },
});

const v1Status = (code: number, message: string, reason: string) => JSON.stringify({ kind: 'Status', apiVersion: 'v1', status: 'Failure', message, reason, code });
const apiError = (code: number, message?: string, reason = 'Forbidden') =>
  new ApiException(code, code === 401 ? 'Unauthorized' : 'Unknown API Status Code!', message === undefined ? undefined : v1Status(code, message, reason), {});

/** A recording fake for the one write: what it was sent, and what it answers or throws. */
function fake(opts: { entry?: ClusterEntry; fails?: unknown } = {}) {
  const calls: { cluster: string; token: string; body: NetworkPolicyObject }[] = [];
  const log: string[] = [];
  const deps: ApplyDeps = {
    cluster: (name) => (name === 'atlas-a' ? (opts.entry ?? entry()) : undefined),
    async replace(c, token, body) {
      calls.push({ cluster: c.name, token, body });
      if (opts.fails !== undefined) throw opts.fails;
      return { ...body, metadata: { ...body.metadata, resourceVersion: '43', managedFields: [{ manager: 'netatlas' }] }, status: {} };
    },
    config: (name) => (name === 'atlas-a' ? (opts.entry ?? entry()).config : undefined),
    // A replace that turned into a create would answer 503 here, which no row expects.
    create: () => Promise.reject(new Error('the replace path created a policy')),
    log: (line) => log.push(line),
  };
  return { deps, calls, log };
}

const CHANGED = "The policy changed in the cluster after you opened it, so nothing was written. Copy your YAML, then reload to start from the cluster's version.";
const MALFORMED = 'The request needs a token, a resourceVersion and a spec.';
const TOO_LONG = 'The token is longer than any Kubernetes token.';
const UNREACHABLE = 'netatlas cannot reach this cluster now, so it cannot apply. Copy YAML still works.';
const FORBIDDEN =
  'networkpolicies.networking.k8s.io "cart-allow" is forbidden: User "system:serviceaccount:shop:policy-reader" cannot update resource "networkpolicies" in API group "networking.k8s.io" in the namespace "shop"';
const NOT_JSON = 'netatlas takes the policy as application/json.';
const TOO_LARGE = 'The request is larger than netatlas takes.';

/**
 * `body` as JSON text of exactly `bytes` bytes, padded with U+00E9, two bytes in UTF-8, so a count of
 * characters stays under the cap where the count of bytes passes it. Both parses drop the pad.
 */
function padded(body: Record<string, unknown>, bytes: number): string {
  const text = (pad: string) => JSON.stringify({ ...body, pad });
  const missing = bytes - Buffer.byteLength(text(''), 'utf8');
  return text('\u00e9'.repeat(Math.floor(missing / 2)) + 'a'.repeat(missing % 2));
}

describe('parseApplyRequest', () => {
  it('accepts a pasted token with its trailing newline', () => {
    expect(parseApplyRequest({ token: 'eyJ.abc\n', resourceVersion: '41', spec })).toStrictEqual({ token: 'eyJ.abc', resourceVersion: '41', spec });
  });

  it.each<[string, unknown, { status: 400; message: string } | ApplyRequest]>([
    ['a 16 384-byte token, the longest there is', { token: `${'a'.repeat(16_384)}\n`, resourceVersion: '41', spec }, { token: 'a'.repeat(16_384), resourceVersion: '41', spec }],
    ['a 16 385-byte token', { token: 'a'.repeat(16_385), resourceVersion: '41', spec }, { status: 400, message: TOO_LONG }],
    ['no body', null, { status: 400, message: MALFORMED }],
    ['a body that is not an object', 'token', { status: 400, message: MALFORMED }],
    ['no token', { resourceVersion: '41', spec }, { status: 400, message: MALFORMED }],
    ['a token of only white space', { token: ' \n', resourceVersion: '41', spec }, { status: 400, message: MALFORMED }],
    ['a token that is not text', { token: 42, resourceVersion: '41', spec }, { status: 400, message: MALFORMED }],
    ['a token with a space inside, which no header carries', { token: 'eyJ abc', resourceVersion: '41', spec }, { status: 400, message: MALFORMED }],
    ['no resourceVersion', { token: 't', spec }, { status: 400, message: MALFORMED }],
    ['an empty resourceVersion', { token: 't', resourceVersion: '', spec }, { status: 400, message: MALFORMED }],
    ['no spec', { token: 't', resourceVersion: '41' }, { status: 400, message: MALFORMED }],
    ['a spec that is a list', { token: 't', resourceVersion: '41', spec: [] }, { status: 400, message: MALFORMED }],
    ['a spec without a podSelector', { token: 't', resourceVersion: '41', spec: { policyTypes: ['Ingress'] } }, { status: 400, message: MALFORMED }],
  ])('parses %s', (_name, body, expected) => {
    expect(parseApplyRequest(body)).toStrictEqual(expected);
  });
});

describe('applyPolicy', () => {
  it('writes nothing when the policy changed since the draft began', async () => {
    const { deps, calls } = fake({ entry: entry(REACHABLE, stored('42')) });

    expect([await applyPolicy(target, request({ resourceVersion: '41' }), deps), calls]).toStrictEqual([{ status: 409, message: CHANGED }, []]);
  });

  it("keeps the cluster's metadata and replaces only the spec", async () => {
    const { deps, calls } = fake();
    const newSpec: NetworkPolicySpec = { podSelector: { matchLabels: { app: 'cart' } }, policyTypes: ['Ingress'], ingress: [] };

    const result = await applyPolicy(target, request({ spec: newSpec }), deps);

    expect([calls, result]).toStrictEqual([
      [{ cluster: 'atlas-a', token: 'person-token', body: { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: KEPT, spec: newSpec } }],
      { status: 200, policy: { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { ...KEPT, resourceVersion: '43' }, spec: newSpec } },
    ]);
  });

  it.each<[string, typeof target, ClusterEntry, { status: number; message: string }]>([
    ['a cluster netatlas does not know', { ...target, cluster: 'atlas-x' }, entry(), { status: 404, message: 'netatlas does not know a cluster named atlas-x.' }],
    ['an unreachable cluster', target, entry({ state: 'unreachable', since: new Date('2026-11-27T10:00:00Z'), reason: 'the API server refused the connection' }), { status: 503, message: UNREACHABLE }],
    ['a cluster netatlas has not reached yet', target, entry({ state: 'connecting' }), { status: 503, message: UNREACHABLE }],
    ['a policy no longer in the store', { ...target, name: 'cart-gone' }, entry(), { status: 404, message: 'This policy is no longer in the cluster.' }],
  ])('refuses before any write: %s', async (_name, t, e, expected) => {
    const { deps, calls } = fake({ entry: e });

    expect([await applyPolicy(t, request(), deps), calls.length]).toStrictEqual([expected, 0]);
  });

  it('answers 504 with its message when the cluster accepts the request and never answers', async () => {
    // Accepts the connection and never writes. Over https the TLS handshake never completes, so only
    // Apply's time limit can end the request; an http address is refused before it connects.
    const sockets: Socket[] = [];
    const silent = createServer((socket) => void sockets.push(socket));
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
    const silentCluster: ClusterConfig = { name: 'atlas-a', server: `https://127.0.0.1:${(silent.address() as { port: number }).port}`, login: { type: 'token', tokenFile: '/var/run/netatlas/atlas-a/token' }, istio };
    const { deps, log } = fake();

    try {
      const result = await applyPolicy(target, request(), { ...deps, replace: (_c, token, body) => replacePolicy(kubeConfigWithToken(silentCluster, token), body, { timeoutMs: 200 }) });

      expect(result).toStrictEqual({ status: 504, message: "The cluster did not answer within 10 seconds, so netatlas cannot tell whether the change was applied. Copy your YAML, then reload to see the cluster's version." });
      expect(log.join('\n')).not.toContain('person-token');
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((r) => silent.close(() => r()));
    }
  });

  it("shows Kubernetes' message when the token may not write", async () => {
    const { deps } = fake({ fails: apiError(403, FORBIDDEN) });

    expect(await applyPolicy(target, request(), deps)).toStrictEqual({ status: 403, message: `Kubernetes refused the change: ${FORBIDDEN}` });
  });

  it.each<[string, unknown, { status: number; message: string }]>([
    ['401', apiError(401), { status: 401, message: 'Kubernetes did not accept this token. Check that it is for atlas-a and has not expired.' }],
    ['409', apiError(409, 'Operation cannot be fulfilled on networkpolicies.networking.k8s.io "cart-allow": the object has been modified'), { status: 409, message: CHANGED }],
    ['404', apiError(404, 'networkpolicies.networking.k8s.io "cart-allow" not found'), { status: 404, message: 'This policy is no longer in the cluster.' }],
    ['422', apiError(422, 'NetworkPolicy.networking.k8s.io "cart-allow" is invalid: spec.ingress[0].ports[0].port: Invalid value: 70000'), { status: 422, message: 'Kubernetes refused the change: NetworkPolicy.networking.k8s.io "cart-allow" is invalid: spec.ingress[0].ports[0].port: Invalid value: 70000' }],
    ['400', apiError(400, 'the body of the request was in an unknown format'), { status: 400, message: 'Kubernetes refused the change: the body of the request was in an unknown format' }],
    ['500', apiError(500, 'etcdserver: request timed out'), { status: 503, message: UNREACHABLE }],
    ['a refused connection', Object.assign(new Error('connect ECONNREFUSED 10.96.0.1:443'), { code: 'ECONNREFUSED' }), { status: 503, message: UNREACHABLE }],
    ['a 403 whose body is not a Status', new ApiException(403, 'Unknown API Status Code!', '<html>forbidden</html>', {}), { status: 403, message: 'Kubernetes refused the change: Forbidden' }],
  ])("maps Kubernetes' answer %s", async (_name, error, expected) => {
    const { deps } = fake({ fails: error });

    expect(await applyPolicy(target, request(), deps)).toStrictEqual(expected);
  });

  it.each<[string, unknown, number]>([
    ['a write that succeeds', undefined, 200],
    ['a 403 whose message repeats the token', apiError(403, 'token SECRET-TOKEN-123 may not update networkpolicies'), 403],
    ['a 401', apiError(401), 401],
    ['a connection error that names the token', new Error('request with Bearer SECRET-TOKEN-123 failed'), 503],
  ])('never puts the token in a result or a log line: %s', async (_name, error, status) => {
    const { deps, calls, log } = fake({ fails: error });

    const result = await applyPolicy(target, request({ token: 'SECRET-TOKEN-123' }), deps);

    expect([result.status, log, calls.map((c) => c.token)]).toStrictEqual([status, [`apply ${JSON.stringify({ cluster: 'atlas-a', namespace: 'shop', name: 'cart-allow', status, action: 'replace' })}`], ['SECRET-TOKEN-123']]);
    expect(JSON.stringify(result).includes('SECRET-TOKEN-123')).toBe(false);
  });

  it('never puts the token in the message of a 403 that repeats it', async () => {
    const { deps } = fake({ fails: apiError(403, 'token SECRET-TOKEN-123 may not update networkpolicies') });

    expect(await applyPolicy(target, request({ token: 'SECRET-TOKEN-123' }), deps)).toStrictEqual({ status: 403, message: 'Kubernetes refused the change: token [token] may not update networkpolicies' });
  });
});

describe('applyResponse', () => {
  const put = (body: string, contentType = 'application/json') => new Request('http://netatlas.local/api/clusters/atlas-a/namespaces/shop/networkpolicies/cart-allow', { method: 'PUT', headers: { 'content-type': contentType }, body });

  it.each<[string, Request, unknown, number, unknown]>([
    ['a JSON body that applies', put(JSON.stringify({ token: 'person-token\n', resourceVersion: '41', spec })), undefined, 200, { policy: { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { ...KEPT, resourceVersion: '43' }, spec } }],
    ['JSON with a charset', put(JSON.stringify({ token: 'person-token', resourceVersion: '41', spec }), 'application/json; charset=utf-8'), apiError(403, FORBIDDEN), 403, { message: `Kubernetes refused the change: ${FORBIDDEN}` }],
    ['a body that is not JSON', put('token=t'), undefined, 400, { message: MALFORMED }],
    ['a JSON body without a token, before any write', put(JSON.stringify({ resourceVersion: '41', spec })), undefined, 400, { message: MALFORMED }],
    ['a form', put('token=t', 'application/x-www-form-urlencoded'), undefined, 415, { message: 'netatlas takes the policy as application/json.' }],
    ['a body one byte over 256 KiB, before it is parsed', put(padded({ token: 'person-token', resourceVersion: '41', spec }, 262_145)), undefined, 413, { message: TOO_LARGE }],
  ])('answers %s', async (_name, req, fails, status, body) => {
    const { deps, calls, log } = fake({ fails });

    const res = await applyResponse(req, target, deps);

    expect([res.status, await res.json(), log, calls.length]).toStrictEqual([
      status,
      body,
      [`apply ${JSON.stringify({ cluster: 'atlas-a', namespace: 'shop', name: 'cart-allow', status, action: 'replace' })}`],
      status === 200 || status === 403 ? 1 : 0,
    ]);
  });
});

// Next.js decodes the path, so an encoded newline in it would otherwise start a forged line in the log.
it('keeps a name with a newline on one log line', async () => {
  const { deps, log } = fake({});
  const forged = { cluster: 'x: 404\napply atlas-a/shop/cart-allow: 200\napply y', namespace: 'z', name: 'w' };
  await applyResponse(new Request('http://netatlas.local/', { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: 'x' }), forged, deps);
  expect(log).toStrictEqual(['apply {"cluster":"x: 404\\napply atlas-a/shop/cart-allow: 200\\napply y","namespace":"z","name":"w","status":415,"action":"replace"}']);
});

// JSON.stringify leaves U+0085, U+2028 and U+2029 as they are, and a log reader may start a line at each.
it('keeps a name with a line or paragraph separator on one log line', async () => {
  const { deps, log } = fake({});
  const forged = { cluster: 'x\u2028apply atlas-a/shop/cart-allow: 200', namespace: 'z\u2029apply y', name: 'w\u0085apply v' };
  await applyResponse(new Request('http://netatlas.local/', { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: 'x' }), forged, deps);
  expect(log).toStrictEqual(['apply {"cluster":"x\\u2028apply atlas-a/shop/cart-allow: 200","namespace":"z\\u2029apply y","name":"w\\u0085apply v","status":415,"action":"replace"}']);
});

// The sentence is built from the time limit, so a limit changed alone cannot leave it naming the old one.
it.each<[number, string]>([
  [10_000, "The cluster did not answer within 10 seconds, so netatlas cannot tell whether the change was applied. Copy your YAML, then reload to see the cluster's version."],
  [1_000, "The cluster did not answer within 1 second, so netatlas cannot tell whether the change was applied. Copy your YAML, then reload to see the cluster's version."],
])('no answer within %i ms', (ms, expected) => expect(noAnswerInTime(ms)).toBe(expected));

/** atlas-b as the registry holds it: the only place the create path takes a cluster's address from. */
const ATLAS_B: ClusterConfig = { name: 'atlas-b', server: 'https://172.18.0.3:6443', ca: { data: 'LS0t' }, login: { type: 'token', tokenFile: '/var/run/netatlas/atlas-b/token' }, istio };
const createTarget = { cluster: 'atlas-b', namespace: 'traffic' };
const createRequest = (over: Partial<CreateRequest> = {}): CreateRequest => ({ token: 't0ken-under-test', name: 'deployment-client', spec, ...over });
/** What a create writes: the type, the name and namespace, and the spec, and nothing else. */
const BODY: NetworkPolicyObject = { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'deployment-client', namespace: 'traffic' }, spec };

const MALFORMED_CREATE = 'The request needs a token, a name and a spec.';
const NOT_A_NAME = "Use lower case letters, digits, '-' and '.', starting and ending with a letter or digit, at most 253 characters.";
const NOT_A_NAMESPACE = 'That is not a namespace name.';
const EXISTS = 'A NetworkPolicy named deployment-client already exists in traffic. Nothing was changed. Choose another name, or open that policy.';
const NO_NAMESPACE = 'There is no namespace named traffic in atlas-b. Nothing was created.';
// A policy being created has no version in the cluster yet, and its button is Create policy, so the create route's own
// words say so; noAnswerInTime's rows hold Apply's.
const CREATE_NO_ANSWER = 'The cluster did not answer within 10 seconds, so netatlas cannot tell whether the policy was created. Copy your YAML, then reload to see whether the cluster has it.';
const CREATE_UNREACHABLE = 'netatlas cannot reach this cluster now, so it cannot create the policy. Copy YAML still works.';

/** The create path's log line once the name passed its check. */
const createdLine = (status: number) => `apply {"cluster":"atlas-b","namespace":"traffic","name":"deployment-client","status":${status},"action":"create"}`;
/** The create path's log line for a request refused before its name passed the check: no value of the body. */
const refusedLine = (status: number) => `apply {"cluster":"atlas-b","namespace":"traffic","name":null,"status":${status},"action":"create"}`;

/**
 * A recording fake for the create path. Reading the store throws, so a create that looks at the store's
 * entries fails every row; replace records its calls, so a create that turns into a replace shows.
 */
function createFake(opts: { fails?: unknown } = {}) {
  const configCalls: string[] = [];
  const createCalls: { config: ClusterConfig; token: string; body: NetworkPolicyObject }[] = [];
  const replaceCalls: { config: ClusterConfig; token: string; body: NetworkPolicyObject }[] = [];
  const logged: string[] = [];
  const deps: ApplyDeps = {
    cluster: () => {
      throw new Error('the create path read the store');
    },
    async replace(config, token, body) {
      replaceCalls.push({ config, token, body });
      return body;
    },
    config: (name) => {
      configCalls.push(name);
      return name === 'atlas-b' ? ATLAS_B : undefined;
    },
    async create(config, token, body) {
      createCalls.push({ config, token, body });
      if (opts.fails !== undefined) throw opts.fails;
      // What the API server adds to a policy it makes, none of which the page is sent.
      return {
        ...body,
        metadata: { ...body.metadata, uid: '0b7e7f52-0000-4000-8000-000000000014', resourceVersion: '1', annotations: { 'netatlas.example/note': 'set by the cluster' }, managedFields: [{ manager: 'netatlas' }] },
        status: {},
      };
    },
    log: (line) => logged.push(line),
  };
  return { deps, configCalls, createCalls, replaceCalls, logged };
}

describe('parseCreateRequest', () => {
  const body = (over: Record<string, unknown> = {}) => ({ token: 't0ken-under-test', name: 'deployment-client', spec, ...over });

  it.each<[string, unknown, CreateRequest | { status: 400; message: string }]>([
    ['a token, a name and a spec', body(), { token: 't0ken-under-test', name: 'deployment-client', spec }],
    [
      'a body that carries more, keeping only the token, the name and the spec',
      body({
        apiVersion: 'v1',
        kind: 'Secret',
        namespace: 'kube-system',
        resourceVersion: '41',
        server: 'https://elsewhere.example',
        metadata: { namespace: 'kube-system', labels: { a: 'b' }, ownerReferences: [{ kind: 'Deployment', name: 'x' }] },
      }),
      { token: 't0ken-under-test', name: 'deployment-client', spec },
    ],
    ['no token', { name: 'deployment-client', spec }, { status: 400, message: MALFORMED_CREATE }],
    ['a token longer than any Kubernetes token', body({ token: 'a'.repeat(16_385) }), { status: 400, message: TOO_LONG }],
    ['a token with a line break inside', body({ token: 't0ken\r\nX-Injected: 1' }), { status: 400, message: MALFORMED_CREATE }],
    ['a name with capitals', body({ name: 'Deployment-Client' }), { status: 400, message: NOT_A_NAME }],
    ['a name of 253 characters, the longest', body({ name: 'a'.repeat(253) }), { token: 't0ken-under-test', name: 'a'.repeat(253), spec }],
    ['a name of 254 characters', body({ name: 'a'.repeat(254) }), { status: 400, message: NOT_A_NAME }],
    ['an empty name', body({ name: '' }), { status: 400, message: NOT_A_NAME }],
    ['the name ..', body({ name: '..' }), { status: 400, message: NOT_A_NAME }],
    ['a name with a slash', body({ name: 'a/b' }), { status: 400, message: NOT_A_NAME }],
    ['a name that starts with a dash', body({ name: '-a' }), { status: 400, message: NOT_A_NAME }],
    ['a name that ends with a dot', body({ name: 'a.' }), { status: 400, message: NOT_A_NAME }],
    ['the name __proto__', body({ name: '__proto__' }), { status: 400, message: NOT_A_NAME }],
    ['a name that is not text', body({ name: 42 }), { status: 400, message: NOT_A_NAME }],
    ['no name', { token: 't0ken-under-test', spec }, { status: 400, message: NOT_A_NAME }],
    ['a spec without a podSelector', body({ spec: { policyTypes: ['Ingress'] } }), { status: 400, message: MALFORMED_CREATE }],
  ])('parses %s', (_name, input, expected) => {
    expect(parseCreateRequest(input)).toStrictEqual(expected);
  });
});

describe('createInCluster', () => {
  it("creates the policy in the registry's cluster with the person's token, and logs only its name and status", async () => {
    const { deps, createCalls, logged } = createFake();
    // A field a CreateRequest does not have, as a caller could add it: the address stays the registry's.
    const carried = { ...createRequest(), server: 'https://elsewhere.example' };

    const result = await createInCluster(createTarget, carried, deps);

    expect([result, createCalls, logged]).toStrictEqual([
      { status: 201, name: 'deployment-client', namespace: 'traffic' },
      [{ config: ATLAS_B, token: 't0ken-under-test', body: BODY }],
      ['apply {"cluster":"atlas-b","namespace":"traffic","name":"deployment-client","status":201,"action":"create"}'],
    ]);
    expect(createCalls[0]?.config).toBe(ATLAS_B);
    expect(logged.join('\n').includes('t0ken-under-test')).toBe(false);
  });

  it('creates in a namespace of 63 characters, the longest name a namespace takes', async () => {
    const { deps } = createFake();

    expect(await createInCluster({ ...createTarget, namespace: 'a'.repeat(63) }, createRequest(), deps)).toStrictEqual({ status: 201, name: 'deployment-client', namespace: 'a'.repeat(63) });
  });

  // Next.js decodes each path parameter, so %2e%2e arrives as "..", and client-node would then send the
  // person's token to another path of the API server than the namespace's policies.
  it.each<[string, { cluster: string; namespace: string }, { status: number; message: string }, string[]]>([
    ['an empty namespace', { ...createTarget, namespace: '' }, { status: 400, message: NOT_A_NAMESPACE }, []],
    ['the namespace ..', { ...createTarget, namespace: '..' }, { status: 400, message: NOT_A_NAMESPACE }, []],
    ['the namespace .', { ...createTarget, namespace: '.' }, { status: 400, message: NOT_A_NAMESPACE }, []],
    ['a namespace with a slash', { ...createTarget, namespace: 'a/b' }, { status: 400, message: NOT_A_NAMESPACE }, []],
    ['a namespace with capitals', { ...createTarget, namespace: 'Traffic' }, { status: 400, message: NOT_A_NAMESPACE }, []],
    ['a namespace with a dot', { ...createTarget, namespace: 'a.b' }, { status: 400, message: NOT_A_NAMESPACE }, []],
    ['a namespace of 64 characters', { ...createTarget, namespace: 'a'.repeat(64) }, { status: 400, message: NOT_A_NAMESPACE }, []],
    ['a cluster the registry does not hold', { ...createTarget, cluster: 'atlas-z' }, { status: 404, message: 'netatlas does not know a cluster named atlas-z.' }, ['atlas-z']],
  ])('sends nothing for %s', async (_name, t, expected, asked) => {
    const { deps, configCalls, createCalls } = createFake();

    expect([await createInCluster(t, createRequest(), deps), configCalls, createCalls]).toStrictEqual([expected, asked, []]);
  });

  it.each<[string, unknown, { status: number; message: string }]>([
    ['409 AlreadyExists', apiError(409, 'networkpolicies.networking.k8s.io "deployment-client" already exists', 'AlreadyExists'), { status: 409, message: EXISTS }],
    [
      '409 Conflict',
      apiError(409, 'Operation cannot be fulfilled on networkpolicies.networking.k8s.io "deployment-client": the object has been modified', 'Conflict'),
      { status: 409, message: CHANGED },
    ],
    ['404, a namespace the cluster does not hold', apiError(404, 'namespaces "traffic" not found', 'NotFound'), { status: 404, message: NO_NAMESPACE }],
    ['a time out', Object.assign(new Error('the cluster did not answer in time'), { code: PROBE_TIMEOUT_CODE }), { status: 504, message: CREATE_NO_ANSWER }],
    ['422 whose message repeats the token', apiError(422, 'token t0ken-under-test is not valid here', 'Invalid'), { status: 422, message: 'Kubernetes refused the change: token [token] is not valid here' }],
    ['a connection error that names the token', new Error('request with Bearer t0ken-under-test failed'), { status: 503, message: CREATE_UNREACHABLE }],
    ['401', apiError(401), { status: 401, message: 'Kubernetes did not accept this token. Check that it is for atlas-b and has not expired.' }],
  ])('answers a refused create (%s) with one write, no replace and no token in the answer or the log', async (_name, error, expected) => {
    const { deps, createCalls, replaceCalls, logged } = createFake({ fails: error });

    const result = await createInCluster(createTarget, createRequest(), deps);

    expect([result, createCalls.length, replaceCalls, logged]).toStrictEqual([expected, 1, [], [createdLine(expected.status)]]);
    expect(JSON.stringify([result, logged]).includes('t0ken-under-test')).toBe(false);
  });

  // Kubernetes answers 403 for more than the token's rights. The forms, read at v1.37.0, the minor of the
  // battery's kind node (scripts/e2e/images.sh), in kubernetes/kubernetes:
  // - the authorizer's: staging/src/k8s.io/apiserver/pkg/endpoints/handlers/responsewriters/errors.go,
  //   forbiddenMessage, "User %q cannot %s resource %q in API group %q in the namespace %q", wrapped by
  //   NewForbidden of staging/src/k8s.io/apimachinery/pkg/api/errors/errors.go as "%s is forbidden: %v"
  //   (a create's URL names no object, so the message has no name);
  // - a namespace being deleted: staging/src/k8s.io/apiserver/pkg/admission/plugin/namespace/lifecycle/admission.go,
  //   "unable to create new content in namespace %s because it is being terminated", wrapped as
  //   "%s %q is forbidden: %v" with the object's name;
  // - an admission webhook: staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/errors/statuserror.go,
  //   "admission webhook %q denied the request", then "%s: %s" with the webhook's own message.
  // Only the authorizer's form says the token lacks a right, so it and a 403 without a message keep the
  // sentence about the verb; every other 403 shows Kubernetes' own reason.
  const FORBIDDEN_403S: [string, unknown, { status: number; message: string }][] = [
    [
      'the authorizer refused the token',
      apiError(
        403,
        'networkpolicies.networking.k8s.io is forbidden: User "system:serviceaccount:traffic:policy-viewer" cannot create resource "networkpolicies" in API group "networking.k8s.io" in the namespace "traffic"',
      ),
      { status: 403, message: 'Your token may not create NetworkPolicies in traffic. It needs the verb create on networkpolicies there.' },
    ],
    [
      'the namespace is being deleted',
      apiError(403, 'networkpolicies.networking.k8s.io "deployment-client" is forbidden: unable to create new content in namespace traffic because it is being terminated'),
      {
        status: 403,
        message: 'Kubernetes refused the change: networkpolicies.networking.k8s.io "deployment-client" is forbidden: unable to create new content in namespace traffic because it is being terminated',
      },
    ],
    [
      'an admission webhook denied it',
      apiError(403, 'admission webhook "policy.example" denied the request: no new policies today'),
      { status: 403, message: 'Kubernetes refused the change: admission webhook "policy.example" denied the request: no new policies today' },
    ],
    ['the answer has no body', apiError(403), { status: 403, message: 'Your token may not create NetworkPolicies in traffic. It needs the verb create on networkpolicies there.' }],
    [
      "Kubernetes' message holds the token",
      apiError(403, 'admission webhook "policy.example" denied the request: token t0ken-under-test may not create here'),
      { status: 403, message: 'Kubernetes refused the change: admission webhook "policy.example" denied the request: token [token] may not create here' },
    ],
  ];

  it.each(FORBIDDEN_403S)('answers a 403 on a create where %s', async (_name, error, expected) => {
    const { deps } = createFake({ fails: error });

    expect(await createInCluster(createTarget, createRequest(), deps)).toStrictEqual(expected);
  });

  it('logs each of those 403s as a 403 of a create, with no token', async () => {
    const lines: string[] = [];
    for (const [, error] of FORBIDDEN_403S) {
      const { deps, logged } = createFake({ fails: error });
      await createInCluster(createTarget, createRequest(), deps);
      lines.push(...logged);
    }

    // One line for each of the five.
    expect(lines).toStrictEqual(Array<string>(5).fill('apply {"cluster":"atlas-b","namespace":"traffic","name":"deployment-client","status":403,"action":"create"}'));
    expect(lines.join('\n').includes('t0ken-under-test')).toBe(false);
  });
});

describe('createResponse', () => {
  const URL_B = 'http://netatlas.local/api/clusters/atlas-b/namespaces/traffic/networkpolicies';
  const createBody = (over: Record<string, unknown> = {}) => ({ token: 't0ken-under-test', name: 'deployment-client', spec, ...over });
  const post = (body: BodyInit, headers: Record<string, string> = { 'content-type': 'application/json' }, url = URL_B) => new Request(url, { method: 'POST', headers, body });

  /**
   * A POST whose body carries no Content-Length and goes on. It fails once more than 1 MiB is read from
   * it, so a reader that takes the whole body before it counts fails this row instead of filling memory.
   */
  function endless(): Request {
    let read = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (read >= 1_048_576) controller.error(new Error('read past 1 MiB'));
        else {
          read += 65_536;
          controller.enqueue(new Uint8Array(65_536).fill(0x20));
        }
      },
    });
    return new Request(URL_B, { method: 'POST', headers: { 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit);
  }

  it.each<[string, Request]>([
    ['a JSON body', post(JSON.stringify(createBody()))],
    ['a body of exactly 256 KiB, the most netatlas takes', post(padded(createBody(), 262_144))],
  ])('answers %s with 201 and only the name and namespace', async (_name, req) => {
    const { deps } = createFake();

    const res = await createResponse(req, createTarget, deps);

    expect([res.status, await res.json()]).toStrictEqual([201, { name: 'deployment-client', namespace: 'traffic' }]);
  });

  // POST is a method another site's page can send here without a preflight, with these three media
  // types or none, so for a create the media type is the check that keeps those pages out.
  it.each<[string, Request, number, unknown]>([
    ['text/plain', post(JSON.stringify(createBody()), { 'content-type': 'text/plain' }), 415, { message: NOT_JSON }],
    ['a form', post(JSON.stringify(createBody()), { 'content-type': 'application/x-www-form-urlencoded' }), 415, { message: NOT_JSON }],
    ['multipart', post(JSON.stringify(createBody()), { 'content-type': 'multipart/form-data; boundary=x' }), 415, { message: NOT_JSON }],
    ['a body with no Content-Type', post(new TextEncoder().encode(JSON.stringify(createBody())), {}), 415, { message: NOT_JSON }],
    ['a body one byte over 256 KiB', post(padded(createBody(), 262_145)), 413, { message: TOO_LARGE }],
    ['a Content-Length over 256 KiB', post(JSON.stringify(createBody()), { 'content-type': 'application/json', 'content-length': '262145' }), 413, { message: TOO_LARGE }],
    ['a body with no Content-Length that goes on past 256 KiB', endless(), 413, { message: TOO_LARGE }],
    ['a name that is a pasted token', post(JSON.stringify(createBody({ name: 'eyJ.T0KEN-pasted' }))), 400, { message: NOT_A_NAME }],
    ['a token in the query string only', post(JSON.stringify(createBody({ token: undefined })), undefined, `${URL_B}?token=t0ken-under-test`), 400, { message: MALFORMED_CREATE }],
  ])('refuses %s before it reads the registry, and logs no value of the body', async (_name, req, status, body) => {
    const { deps, configCalls, createCalls, logged } = createFake();

    const res = await createResponse(req, createTarget, deps);

    expect([res.status, await res.json(), configCalls, createCalls, logged]).toStrictEqual([status, body, [], [], [refusedLine(status)]]);
  });

  // One row for the three, because only null tells the object check apart: without it, reading the fields
  // of null throws and the route answers 500, while a list and a text read as a body with no fields.
  it('refuses a JSON body that is not an object: a list, a text and null', async () => {
    const answers: unknown[] = [];
    for (const text of ['[]', '"deployment-client"', 'null']) {
      const { deps } = createFake();
      const res = await createResponse(post(text), createTarget, deps);
      answers.push([res.status, await res.json()]);
    }

    expect(answers).toStrictEqual([
      [400, { message: 'The request needs a token, a name and a spec.' }],
      [400, { message: 'The request needs a token, a name and a spec.' }],
      [400, { message: 'The request needs a token, a name and a spec.' }],
    ]);
  });

  // A namespace the check refused is logged as null, as a refused name is. The body is parsed before the
  // namespace is checked (createInCluster takes a parsed request), so a refused name answers first, and a
  // good body's name is logged.
  const REFUSED_NAMESPACE = `Refused-${'n'.repeat(62)}`;
  it.each<[string, Record<string, unknown>, unknown, string]>([
    ['a good body', createBody(), { message: NOT_A_NAMESPACE }, 'apply {"cluster":"atlas-b","namespace":null,"name":"deployment-client","status":400,"action":"create"}'],
    ['a refused name', createBody({ name: 'Deployment-Client' }), { message: NOT_A_NAME }, 'apply {"cluster":"atlas-b","namespace":null,"name":null,"status":400,"action":"create"}'],
  ])('logs a refused namespace as null, with %s', async (_name, body, answer, line) => {
    const { deps, configCalls, createCalls, logged } = createFake();
    const req = post(JSON.stringify(body), undefined, `http://netatlas.local/api/clusters/atlas-b/namespaces/${REFUSED_NAMESPACE}/networkpolicies`);

    const res = await createResponse(req, { cluster: 'atlas-b', namespace: REFUSED_NAMESPACE }, deps);

    expect([res.status, await res.json(), configCalls, createCalls, logged]).toStrictEqual([400, answer, [], [], [line]]);
    expect(logged.join('\n').includes(REFUSED_NAMESPACE)).toBe(false);
  });
});
