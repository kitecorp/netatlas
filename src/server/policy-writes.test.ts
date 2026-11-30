import { createServer } from 'node:http';
import { ApiException, KubeConfig } from '@kubernetes/client-node';
import { afterEach, expect, it } from 'vitest';
import type { NetworkPolicyObject } from '@/model/types';
import { createPolicy, replacePolicy } from './policy-writes';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

interface Received {
  method: string;
  path: string;
  authorization: string;
  body: unknown;
}

/** A KubeConfig for a fake API server on 127.0.0.1 at `port`, with the person's token as its one credential. */
function kubeConfigAt(port: number): KubeConfig {
  const kc = new KubeConfig();
  // client-node speaks plain HTTP only with TLS verification off; the fake server has no TLS to verify.
  kc.loadFromClusterAndUser({ name: 'shop', server: `http://127.0.0.1:${port}`, skipTLSVerify: true }, { name: 'shop', token: 'person-token' });
  return kc;
}

/**
 * An API server that records each request and answers with `status`: with `answer` when it is given,
 * else with the body it was sent, and with a Conflict Status for a status of 300 or more.
 */
async function fakeApiServer(status: number, received: Received[], answer?: unknown): Promise<KubeConfig> {
  const server = createServer((req, res) => {
    let text = '';
    req.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
    req.on('end', () => {
      received.push({ method: req.method ?? '', path: req.url ?? '', authorization: req.headers.authorization ?? '', body: JSON.parse(text) });
      const reply =
        status >= 300
          ? JSON.stringify({ kind: 'Status', apiVersion: 'v1', status: 'Failure', reason: 'Conflict', code: status, message: 'the object has been modified' })
          : answer === undefined
            ? text
            : JSON.stringify(answer);
      res.writeHead(status, { 'content-type': 'application/json' }).end(reply);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return kubeConfigAt((server.address() as { port: number }).port);
}

/** An API server that takes each request and never answers it. */
async function silentApiServer(): Promise<KubeConfig> {
  const server = createServer(() => undefined);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return kubeConfigAt((server.address() as { port: number }).port);
}

/** cart-allow with a spec field no client-node model knows, as a newer Kubernetes could add. */
const policy = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name: 'cart-allow', namespace: 'shop', resourceVersion: '41' },
  spec: { podSelector: { matchLabels: { app: 'cart' } }, policyTypes: ['Ingress'], futureField: 'kept' },
} as unknown as NetworkPolicyObject;

/** A policy to create: no resourceVersion, and a spec field no client-node model knows, as Kubescape's suggestion could carry. */
const newPolicy = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name: 'deployment-client', namespace: 'traffic' },
  spec: { podSelector: { matchLabels: { app: 'client' } }, policyTypes: ['Egress'], egress: [], futureField: 'kept' },
} as unknown as NetworkPolicyObject;

/** What the API server answers a create with: the policy as it made it, which differs from what was sent. */
const made = {
  ...newPolicy,
  metadata: { ...newPolicy.metadata, uid: '0b7e7f52-0000-4000-8000-000000000014', resourceVersion: '1', generation: 1, creationTimestamp: '2026-11-30T09:00:00Z' },
};

it('sends the policy as plain JSON, so a field the client does not model arrives and comes back unchanged', async () => {
  const received: Received[] = [];
  const kc = await fakeApiServer(200, received);

  const returned = await replacePolicy(kc, policy);

  expect([received, returned]).toStrictEqual([
    [{ method: 'PUT', path: '/apis/networking.k8s.io/v1/namespaces/shop/networkpolicies/cart-allow', authorization: 'Bearer person-token', body: policy }],
    policy,
  ]);
});

it('throws the status of a refusal, which Apply turns into its message', async () => {
  const kc = await fakeApiServer(409, []);

  const code = await replacePolicy(kc, policy).then(
    () => 'written',
    (err: unknown) => (err instanceof ApiException ? err.code : 'another error'),
  );

  expect(code).toBe(409);
});

// The literal path holds no query, so no dryRun or fieldManager is sent with the create.
it("creates with one POST to the namespace's policies, carrying the person's token, and returns the policy the cluster made", async () => {
  const received: Received[] = [];
  const kc = await fakeApiServer(201, received, made);

  const returned = await createPolicy(kc, newPolicy);

  expect([received, returned]).toStrictEqual([
    [{ method: 'POST', path: '/apis/networking.k8s.io/v1/namespaces/traffic/networkpolicies', authorization: 'Bearer person-token', body: newPolicy }],
    made,
  ]);
});

// Vitest gives up on a test after 5 s, so a create that waited for the default 10 s fails here too.
it('gives up on a create the cluster never answers once the time it is given has passed', async () => {
  const kc = await silentApiServer();

  const code = await createPolicy(kc, newPolicy, { timeoutMs: 50 }).then(
    () => 'written',
    (err: unknown) => (err as { code?: unknown }).code,
  );

  expect(code).toBe('ProbeTimeout');
});
