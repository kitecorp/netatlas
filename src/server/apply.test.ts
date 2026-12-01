import { randomBytes } from 'node:crypto';
import { createServer as createHttpsServer } from 'node:https';
import { createServer, type Socket } from 'node:net';
import { ApiException } from '@kubernetes/client-node';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as createRoute } from '@/app/api/clusters/[cluster]/namespaces/[namespace]/networkpolicies/route';
import { PUT as applyRoute } from '@/app/api/clusters/[cluster]/namespaces/[namespace]/networkpolicies/[name]/route';
import { POST as signInRoute } from '@/app/api/session/route';
import { SHOP } from '@/model/fixtures/shop';
import { PROBE_TIMEOUT_CODE, type ClusterStatus } from '@/model/status';
import type { NetworkPolicyObject, NetworkPolicySpec } from '@/model/types';
import { applyResponse, createResponse, noAnswerInTime, parseApplyRequest, parseCreateRequest, type ApplyDeps, type ApplyRequest, type ApplyTarget, type CreateRequest } from './apply';
import { applyDepsFor } from './apply-deps';
import { kubeConfigWithToken } from './logins/kubeconfig';
import { replacePolicy } from './policy-writes';
import type { ClusterConfig } from './registry';
import { bodyOf, cookieOf, signInRequest, tagOf, withSession } from './session.fixture';
import type { Settings } from './settings';
import { RECORD } from './setup.fixture';
import { secretFile, testCertificates, type TestCertificates } from './sources/fake-prometheus.fixture';
import { requireSession, type SignedIn } from './signed-in';
import type { ClusterEntry } from './store';

// Apply, which replaces a policy, and the create are the writes netatlas makes, each for a session. A write names whose
// account it uses: netatlas's own ("as": "netatlas"), which netatlas refuses in mode viewer and in the namespaces of
// apply.refusedNamespaces, or the person's token ("as": "token"), which is used for its one request and kept nowhere.
// Both write only in the namespace of the address.

// Before any module loads: the sign-in route and requireSession read the settings NETATLAS_SETTINGS_FILE names, as the
// server does, so every write below is made for a session the real sign-in made.
const server = await vi.hoisted(async () => {
  const { serverSettingsFile } = await import('./session.fixture');
  return serverSettingsFile();
});

let signedIn: SignedIn;
let tag = '';
beforeAll(async () => {
  const cookie = cookieOf(await signInRoute(signInRequest({ password: server.password() })));
  const made = await requireSession(withSession('http://localhost:3000/api/clusters', cookie));
  if (made instanceof Response) throw new Error(`requireSession answered ${made.status} to a live session`);
  signedIn = made;
  tag = tagOf(cookie);
});

/** Log lines as a row expects them, with the session's tag for `<tag>`. */
const tagged = (lines: readonly string[]) => lines.map((line) => line.replace('<tag>', tag));

/** The person's token in every row: a marker that signs in to nothing. */
const TOKEN = 'token-under-test';

/** Every line a row's fakes were given to log, and every line the server printed while the row ran. */
const printed: string[] = [];
beforeEach(() => {
  printed.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(' '));
    });
  }
});
// The person's token is used for its one request and kept nowhere: no line of any row, a refusal's included, holds it.
afterEach(() => {
  vi.restoreAllMocks();
  expect(printed.filter((line) => line.includes(TOKEN))).toStrictEqual([]);
});

type ApplySettings = Pick<Settings, 'mode' | 'refusedNamespaces' | 'hosts'>;
/**
 * The settings the chart writes for the battery's release, netatlas in the namespace netatlas: it adds its own
 * namespace to the refused ones, and its hosts are the names of its Service, as the battery sets no ingress. None of
 * them is in the server's settings file (session.fixture.ts), so a row answered for one shows the Host check read these.
 */
const WRITER: ApplySettings = {
  mode: 'writer',
  refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'netatlas'],
  hosts: ['netatlas', 'netatlas.netatlas', 'netatlas.netatlas.svc', 'netatlas.netatlas.svc.cluster.local'],
};
const VIEWER: ApplySettings = { ...WRITER, mode: 'viewer' };

const istio = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };
/** netatlas's own cluster, read with its pod's account. */
const ATLAS_A: ClusterConfig = { name: 'atlas-a', login: { type: 'inCluster' }, istio };
/** A cluster the values list with a token login: the registry is the only place a write takes its address from. */
const ATLAS_B: ClusterConfig = { name: 'atlas-b', server: 'https://172.18.0.3:6443', ca: { data: 'LS0t' }, login: { type: 'token', tokenFile: '/var/run/netatlas/atlas-b/token' }, istio };
/** A cluster added on the page, read with netatlas's own token there, which its record keeps. */
const ADDED: ClusterConfig = { name: 'atlas-b-added', server: 'https://172.18.0.3:6443', ca: { data: RECORD.caData }, login: { type: 'added', token: RECORD.token }, istio };

const target: ApplyTarget = { cluster: 'atlas-a', namespace: 'shop', name: 'cart-allow' };
const at = (cluster: string, namespace: string): ApplyTarget => ({ cluster, namespace, name: 'cart-allow' });
const spec: NetworkPolicySpec = { podSelector: { matchLabels: { app: 'cart' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: { matchLabels: { app: 'frontend' } } }] }] };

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
const stored = (o: { namespace?: string; resourceVersion?: string } = {}): NetworkPolicyObject => ({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { ...KEPT, namespace: o.namespace ?? 'shop', resourceVersion: o.resourceVersion ?? '41', managedFields: [{ manager: 'kubectl', operation: 'Apply' }] },
  spec: { podSelector: { matchLabels: { app: 'cart' } }, policyTypes: ['Ingress', 'Egress'] },
  status: { conditions: [] },
});

/** cart-allow as a replace sends it: the cluster's metadata, and the request's spec. */
const sent = (namespace = 'shop', newSpec = spec): NetworkPolicyObject => ({ apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { ...KEPT, namespace }, spec: newSpec });
/** A replace's 200 answer: the policy the cluster gave back, without its managedFields and status. */
const applied = (namespace = 'shop', newSpec = spec) => ({ policy: { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { ...KEPT, namespace, resourceVersion: '43' }, spec: newSpec } });

const entry = (config: ClusterConfig, o: { status?: ClusterStatus; policies?: NetworkPolicyObject[] } = {}): ClusterEntry => ({
  config,
  status: o.status ?? REACHABLE,
  resources: { ...SHOP, networkPolicies: o.policies ?? [stored()] },
  syncedAt: new Date('2026-11-27T10:05:00Z'),
  synced: true,
  findings: { state: 'connecting' },
  connections: { state: 'connecting' },
});

/**
 * The store the replace rows read: cart-allow in each namespace a row names, so that a refusal a row expects shows as a
 * write when its check is missing, never as a policy the store does not hold.
 */
const STORE = (): ClusterEntry[] => [
  entry(ATLAS_A, { policies: ['shop', 'kube-system', 'netatlas-access'].map((namespace) => stored({ namespace })) }),
  entry(ATLAS_B),
  entry(ADDED, { policies: ['shop', 'netatlas'].map((namespace) => stored({ namespace })) }),
];

const v1Status = (code: number, message: string, reason: string) => JSON.stringify({ kind: 'Status', apiVersion: 'v1', status: 'Failure', message, reason, code });
const apiError = (code: number, message?: string, reason = 'Forbidden') =>
  new ApiException(code, code === 401 ? 'Unauthorized' : 'Unknown API Status Code!', message === undefined ? undefined : v1Status(code, message, reason), {});

/** One write a fake was asked for: which, with whose account, in which cluster, and what. */
type Write =
  | { write: 'replace' | 'create'; as: 'netatlas'; config: ClusterConfig; body: NetworkPolicyObject }
  | { write: 'replace' | 'create'; as: 'token'; config: ClusterConfig; token: string; body: NetworkPolicyObject };

/** A recording fake for the replace path: the store holds STORE() unless a row gives entries; a create answers 503. */
function fake(o: { settings?: ApplySettings; entries?: ClusterEntry[]; fails?: unknown } = {}) {
  const writes: Write[] = [];
  const log: string[] = [];
  const entries = o.entries ?? STORE();
  async function wrote(w: Write): Promise<NetworkPolicyObject> {
    writes.push(w);
    if (o.fails !== undefined) throw o.fails;
    return { ...w.body, metadata: { ...w.body.metadata, resourceVersion: '43', managedFields: [{ manager: 'netatlas' }] }, status: {} };
  }
  const deps: ApplyDeps = {
    settings: o.settings ?? WRITER,
    cluster: (name) => entries.find((e) => e.config.name === name),
    config: (name) => entries.find((e) => e.config.name === name)?.config,
    replace: (config, token, body) => wrote({ write: 'replace', as: 'token', config, token, body }),
    replaceAsNetatlas: (config: ClusterConfig, body: NetworkPolicyObject) => wrote({ write: 'replace', as: 'netatlas', config, body }),
    // A replace that turned into a create would answer 503 here, which no row expects.
    create: () => Promise.reject(new Error('the replace path created a policy')),
    createAsNetatlas: () => Promise.reject(new Error('the replace path created a policy')),
    log: (line) => {
      log.push(line);
      printed.push(line);
    },
  };
  return { deps, writes, log };
}

const CHANGED = "The policy changed in the cluster after you opened it, so nothing was written. Copy your YAML, then reload to start from the cluster's version.";
const MALFORMED = 'The request needs a token, a resourceVersion and a spec.';
const AS_NEEDED = 'The request needs "as": "netatlas" or "token".';
const OTHER_NAMESPACE = "The policy's namespace is not the one in the address. Nothing was written.";
const VIEWER_ONLY = 'This netatlas is installed in mode viewer: Apply takes your own token.';
const REFUSED_KUBE_SYSTEM = 'netatlas does not apply with its own account in kube-system (apply.refusedNamespaces). Apply with your own token.';
const REFUSED_NETATLAS_ACCESS = 'netatlas does not apply with its own account in netatlas-access (apply.refusedNamespaces). Apply with your own token.';
const REFUSED_NETATLAS = 'netatlas does not apply with its own account in netatlas (apply.refusedNamespaces). Apply with your own token.';
const READ_ACCESS_ONLY_ATLAS_B = "netatlas's account may not change NetworkPolicies in atlas-b: it was given read access only. Apply with your own token.";
const READ_ACCESS_ONLY_ADDED = "netatlas's account may not change NetworkPolicies in atlas-b-added: it was given read access only. Apply with your own token.";
const LOGIN_NOT_ACCEPTED_ATLAS_B = "atlas-b did not accept netatlas's own login. Apply with your own token.";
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

/** A write's answer, as the editor reads it: the status and the JSON body. */
const answered = async (res: Response): Promise<[number, unknown]> => [res.status, await bodyOf(res)];

/** What one write did: its answer, the writes it asked of the fake, and its log lines, each with <tag> for the session's. */
interface Outcome {
  answer: [number, unknown];
  writes: Write[];
  logged: string[];
}
const refusal = (status: number, message: string, line: string): Outcome => ({ answer: [status, { message }], writes: [], logged: [line] });

// The session is checked before anything is read: without one, neither write reads a byte of its body.
it.each<[string, string, string, (request: Request) => Promise<Response>]>([
  [
    'the PUT that applies',
    'PUT',
    'http://localhost:3000/api/clusters/atlas-a/namespaces/shop/networkpolicies/cart-allow',
    (r) => applyRoute(r, { params: Promise.resolve({ cluster: 'atlas-a', namespace: 'shop', name: 'cart-allow' }) }),
  ],
  ['the POST that creates', 'POST', 'http://localhost:3000/api/clusters/atlas-b/namespaces/traffic/networkpolicies', (r) => createRoute(r, { params: Promise.resolve({ cluster: 'atlas-b', namespace: 'traffic' }) })],
])('%s answers 401 to a request without a session, before it reads the body', async (_name, method, url, route) => {
  const request = new Request(url, { method, headers: { host: 'localhost:3000', 'content-type': 'application/json' }, body: JSON.stringify({ as: 'netatlas', resourceVersion: '41', name: 'deployment-client', spec }) });

  const answer = await route(request);

  expect([answer.status, await answer.text(), request.bodyUsed]).toStrictEqual([401, '{"message":"Sign in first."}', false]);
});

describe('parseApplyRequest', () => {
  it.each<[string, unknown, ApplyRequest | { status: 400; message: string }]>([
    ['a pasted token with its trailing newline', { as: 'token', token: `${TOKEN}\n`, resourceVersion: '41', spec }, { credential: { as: 'token', token: TOKEN }, resourceVersion: '41', spec, namespace: null }],
    [
      'a 16 384-byte token, the longest there is',
      { as: 'token', token: `${'a'.repeat(16_384)}\n`, resourceVersion: '41', spec },
      { credential: { as: 'token', token: 'a'.repeat(16_384) }, resourceVersion: '41', spec, namespace: null },
    ],
    ['a 16 385-byte token', { as: 'token', token: 'a'.repeat(16_385), resourceVersion: '41', spec }, { status: 400, message: TOO_LONG }],
    ['no body', null, { status: 400, message: MALFORMED }],
    ['a body that is not an object', 'token', { status: 400, message: MALFORMED }],
    ['no token', { as: 'token', resourceVersion: '41', spec }, { status: 400, message: MALFORMED }],
    ['a token of only white space', { as: 'token', token: ' \n', resourceVersion: '41', spec }, { status: 400, message: MALFORMED }],
    ['a token that is not text', { as: 'token', token: 42, resourceVersion: '41', spec }, { status: 400, message: MALFORMED }],
    ['a token with a space inside, which no header carries', { as: 'token', token: 'eyJ abc', resourceVersion: '41', spec }, { status: 400, message: MALFORMED }],
    ['no resourceVersion', { as: 'token', token: 't', spec }, { status: 400, message: MALFORMED }],
    ['an empty resourceVersion', { as: 'token', token: 't', resourceVersion: '', spec }, { status: 400, message: MALFORMED }],
    ['no spec', { as: 'token', token: 't', resourceVersion: '41' }, { status: 400, message: MALFORMED }],
    ['a spec that is a list', { as: 'token', token: 't', resourceVersion: '41', spec: [] }, { status: 400, message: MALFORMED }],
    ['a spec without a podSelector', { as: 'token', token: 't', resourceVersion: '41', spec: { policyTypes: ['Ingress'] } }, { status: 400, message: MALFORMED }],
    ["netatlas's account, with no token", { as: 'netatlas', resourceVersion: '41', spec }, { credential: { as: 'netatlas' }, resourceVersion: '41', spec, namespace: null }],
    ["netatlas's account, keeping no token the body also carries", { as: 'netatlas', token: TOKEN, resourceVersion: '41', spec }, { credential: { as: 'netatlas' }, resourceVersion: '41', spec, namespace: null }],
    [
      "a body whose policy names its namespace in metadata, the one place netatlas reads it",
      { as: 'netatlas', resourceVersion: '41', spec, namespace: 'payments', metadata: { namespace: 'kube-system' } },
      { credential: { as: 'netatlas' }, resourceVersion: '41', spec, namespace: 'kube-system' },
    ],
    ['no "as"', { token: TOKEN, resourceVersion: '41', spec }, { status: 400, message: AS_NEEDED }],
    ['an "as" that names neither', { as: 'admin', token: TOKEN, resourceVersion: '41', spec }, { status: 400, message: AS_NEEDED }],
  ])('parses %s', (_name, body, expected) => {
    expect(parseApplyRequest(body)).toStrictEqual(expected);
  });
});

/** Apply's one log line for cart-allow in atlas-a's shop: `as` as JSON writes it, and <tag> for the session's tag. */
const replaceLine = (status: number, as: '"netatlas"' | '"token"' | 'null') =>
  `apply {"cluster":"atlas-a","namespace":"shop","name":"cart-allow","status":${status},"action":"replace","as":${as},"session":"<tag>"}`;

/** A PUT as the editor sends it; its address is cart-allow's in atlas-a's shop, and the row gives the target. */
const put = (body: string, contentType = 'application/json', host = 'localhost:3000') =>
  new Request('http://localhost:3000/api/clusters/atlas-a/namespaces/shop/networkpolicies/cart-allow', { method: 'PUT', headers: { host, 'content-type': contentType }, body });
const asToken = (over: Record<string, unknown> = {}) => JSON.stringify({ as: 'token', token: TOKEN, resourceVersion: '41', spec, ...over });
const asNetatlas = (over: Record<string, unknown> = {}) => JSON.stringify({ as: 'netatlas', resourceVersion: '41', spec, ...over });

describe('applyResponse', () => {
  // The order of design section 9, each check before the next: a body without "as"; a policy that names another
  // namespace than the address, for either account; netatlas's account in mode viewer; a namespace netatlas refuses its
  // account in, the one named like its own namespace in every cluster; only then the write, with the cluster's own login
  // for netatlas's account. A refusal writes nothing. The person's token is refused by none of these: Kubernetes decides.
  it.each<[string, ApplySettings, ApplyTarget, string, Outcome]>([
    ['a body with no "as"', WRITER, target, JSON.stringify({ token: TOKEN, resourceVersion: '41', spec }), refusal(400, AS_NEEDED, replaceLine(400, 'null'))],
    ['an "as" that names neither', WRITER, target, JSON.stringify({ as: 'admin', token: TOKEN, resourceVersion: '41', spec }), refusal(400, AS_NEEDED, replaceLine(400, 'null'))],
    [
      "netatlas's account, with a policy that names kube-system on the address of shop",
      WRITER,
      target,
      asNetatlas({ metadata: { namespace: 'kube-system' } }),
      refusal(400, OTHER_NAMESPACE, replaceLine(400, '"netatlas"')),
    ],
    ["the person's token, with a policy that names kube-system on the address of shop", WRITER, target, asToken({ metadata: { namespace: 'kube-system' } }), refusal(400, OTHER_NAMESPACE, replaceLine(400, '"token"'))],
    [
      "netatlas's account on the address of kube-system, with a policy that names shop: the address's namespace before the refused ones",
      WRITER,
      at('atlas-a', 'kube-system'),
      asNetatlas({ metadata: { namespace: 'shop' } }),
      refusal(400, OTHER_NAMESPACE, 'apply {"cluster":"atlas-a","namespace":"kube-system","name":"cart-allow","status":400,"action":"replace","as":"netatlas","session":"<tag>"}'),
    ],
    // Only an absent or null metadata.namespace names no namespace; any other value is compared with the address's.
    [
      "netatlas's account on the address of kube-system, with a policy whose namespace is the number 42: before the refused ones",
      WRITER,
      at('atlas-a', 'kube-system'),
      asNetatlas({ metadata: { namespace: 42 } }),
      refusal(400, OTHER_NAMESPACE, 'apply {"cluster":"atlas-a","namespace":"kube-system","name":"cart-allow","status":400,"action":"replace","as":"netatlas","session":"<tag>"}'),
    ],
    [
      "netatlas's account on the address of kube-system, with a policy whose namespace is empty: before the refused ones",
      WRITER,
      at('atlas-a', 'kube-system'),
      asNetatlas({ metadata: { namespace: '' } }),
      refusal(400, OTHER_NAMESPACE, 'apply {"cluster":"atlas-a","namespace":"kube-system","name":"cart-allow","status":400,"action":"replace","as":"netatlas","session":"<tag>"}'),
    ],
    ["the person's token, with a policy whose namespace is the number 42", WRITER, target, asToken({ metadata: { namespace: 42 } }), refusal(400, OTHER_NAMESPACE, replaceLine(400, '"token"'))],
    ["the person's token, with a policy whose namespace is empty", WRITER, target, asToken({ metadata: { namespace: '' } }), refusal(400, OTHER_NAMESPACE, replaceLine(400, '"token"'))],
    [
      "netatlas's account, with a policy whose namespace is null, which names none",
      WRITER,
      target,
      asNetatlas({ metadata: { namespace: null } }),
      { answer: [200, applied()], writes: [{ write: 'replace', as: 'netatlas', config: ATLAS_A, body: sent() }], logged: [replaceLine(200, '"netatlas"')] },
    ],
    ["netatlas's account in mode viewer", VIEWER, target, asNetatlas(), refusal(403, VIEWER_ONLY, replaceLine(403, '"netatlas"'))],
    [
      "netatlas's account in mode viewer, in kube-system: the mode before the refused namespaces",
      VIEWER,
      at('atlas-a', 'kube-system'),
      asNetatlas(),
      refusal(403, VIEWER_ONLY, 'apply {"cluster":"atlas-a","namespace":"kube-system","name":"cart-allow","status":403,"action":"replace","as":"netatlas","session":"<tag>"}'),
    ],
    [
      "netatlas's account in kube-system",
      WRITER,
      at('atlas-a', 'kube-system'),
      asNetatlas(),
      refusal(403, REFUSED_KUBE_SYSTEM, 'apply {"cluster":"atlas-a","namespace":"kube-system","name":"cart-allow","status":403,"action":"replace","as":"netatlas","session":"<tag>"}'),
    ],
    [
      "netatlas's account in netatlas-access",
      WRITER,
      at('atlas-a', 'netatlas-access'),
      asNetatlas(),
      refusal(403, REFUSED_NETATLAS_ACCESS, 'apply {"cluster":"atlas-a","namespace":"netatlas-access","name":"cart-allow","status":403,"action":"replace","as":"netatlas","session":"<tag>"}'),
    ],
    [
      "netatlas's account in netatlas, named like netatlas's own namespace, in a cluster added on the page",
      WRITER,
      at('atlas-b-added', 'netatlas'),
      asNetatlas(),
      refusal(403, REFUSED_NETATLAS, 'apply {"cluster":"atlas-b-added","namespace":"netatlas","name":"cart-allow","status":403,"action":"replace","as":"netatlas","session":"<tag>"}'),
    ],
    [
      "netatlas's account in mode writer, which writes with the cluster's own login",
      WRITER,
      target,
      asNetatlas(),
      { answer: [200, applied()], writes: [{ write: 'replace', as: 'netatlas', config: ATLAS_A, body: sent() }], logged: [replaceLine(200, '"netatlas"')] },
    ],
    [
      "netatlas's account in a cluster added on the page, which writes with that cluster's login",
      WRITER,
      at('atlas-b-added', 'shop'),
      asNetatlas(),
      {
        answer: [200, applied()],
        writes: [{ write: 'replace', as: 'netatlas', config: ADDED, body: sent() }],
        logged: ['apply {"cluster":"atlas-b-added","namespace":"shop","name":"cart-allow","status":200,"action":"replace","as":"netatlas","session":"<tag>"}'],
      },
    ],
    [
      "netatlas's account, with a policy that names the address's own namespace",
      WRITER,
      target,
      asNetatlas({ metadata: { namespace: 'shop' } }),
      { answer: [200, applied()], writes: [{ write: 'replace', as: 'netatlas', config: ATLAS_A, body: sent() }], logged: [replaceLine(200, '"netatlas"')] },
    ],
    [
      "the person's token in mode viewer",
      VIEWER,
      target,
      asToken(),
      { answer: [200, applied()], writes: [{ write: 'replace', as: 'token', config: ATLAS_A, token: TOKEN, body: sent() }], logged: [replaceLine(200, '"token"')] },
    ],
    [
      "the person's token in kube-system, where Kubernetes decides",
      WRITER,
      at('atlas-a', 'kube-system'),
      asToken(),
      {
        answer: [200, applied('kube-system')],
        writes: [{ write: 'replace', as: 'token', config: ATLAS_A, token: TOKEN, body: sent('kube-system') }],
        logged: ['apply {"cluster":"atlas-a","namespace":"kube-system","name":"cart-allow","status":200,"action":"replace","as":"token","session":"<tag>"}'],
      },
    ],
  ])('Apply, in the order of its checks: %s', async (_name, settings, t, body, expected) => {
    const { deps, writes, log } = fake({ settings });

    const res = await applyResponse(put(body), t, deps, signedIn);

    expect({ answer: await answered(res), writes, logged: log }).toStrictEqual({ ...expected, logged: tagged(expected.logged) });
  });

  it('writes nothing when the policy changed since the draft began', async () => {
    const { deps, writes, log } = fake({ entries: [entry(ATLAS_A, { policies: [stored({ resourceVersion: '42' })] })] });

    const res = await applyResponse(put(asToken({ resourceVersion: '41' })), target, deps, signedIn);

    expect([await answered(res), writes, log]).toStrictEqual([[409, { message: CHANGED }], [], tagged([replaceLine(409, '"token"')])]);
  });

  it("keeps the cluster's metadata and replaces only the spec", async () => {
    const { deps, writes } = fake();
    const newSpec: NetworkPolicySpec = { podSelector: { matchLabels: { app: 'cart' } }, policyTypes: ['Ingress'], ingress: [] };

    const res = await applyResponse(put(asToken({ spec: newSpec })), target, deps, signedIn);

    expect([writes, await answered(res)]).toStrictEqual([[{ write: 'replace', as: 'token', config: ATLAS_A, token: TOKEN, body: sent('shop', newSpec) }], [200, applied('shop', newSpec)]]);
  });

  it.each<[string, ApplyTarget, ClusterEntry, [number, unknown]]>([
    ['a cluster netatlas does not know', at('atlas-x', 'shop'), entry(ATLAS_A), [404, { message: 'netatlas does not know a cluster named atlas-x.' }]],
    [
      'an unreachable cluster',
      target,
      entry(ATLAS_A, { status: { state: 'unreachable', since: new Date('2026-11-27T10:00:00Z'), reason: 'the API server refused the connection' } }),
      [503, { message: UNREACHABLE }],
    ],
    ['a cluster netatlas has not reached yet', target, entry(ATLAS_A, { status: { state: 'connecting' } }), [503, { message: UNREACHABLE }]],
    ['a policy no longer in the store', { ...target, name: 'cart-gone' }, entry(ATLAS_A), [404, { message: 'This policy is no longer in the cluster.' }]],
  ])('refuses before any write: %s', async (_name, t, e, expected) => {
    const { deps, writes } = fake({ entries: [e] });

    expect([await answered(await applyResponse(put(asToken()), t, deps, signedIn)), writes.length]).toStrictEqual([expected, 0]);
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
      const res = await applyResponse(put(asToken()), target, { ...deps, replace: (_c, token, body) => replacePolicy(kubeConfigWithToken(silentCluster, token), body, { timeoutMs: 200 }) }, signedIn);

      expect([await answered(res), log]).toStrictEqual([
        [504, { message: "The cluster did not answer within 10 seconds, so netatlas cannot tell whether the change was applied. Copy your YAML, then reload to see the cluster's version." }],
        tagged([replaceLine(504, '"token"')]),
      ]);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((r) => silent.close(() => r()));
    }
  });

  it("shows Kubernetes' message when the person's token may not write", async () => {
    const { deps } = fake({ fails: apiError(403, FORBIDDEN) });

    expect(await answered(await applyResponse(put(asToken()), target, deps, signedIn))).toStrictEqual([403, { message: `Kubernetes refused the change: ${FORBIDDEN}` }]);
  });

  it.each<[string, unknown, [number, unknown]]>([
    ['401', apiError(401), [401, { message: 'Kubernetes did not accept this token. Check that it is for atlas-a and has not expired.' }]],
    ['409', apiError(409, 'Operation cannot be fulfilled on networkpolicies.networking.k8s.io "cart-allow": the object has been modified'), [409, { message: CHANGED }]],
    ['404', apiError(404, 'networkpolicies.networking.k8s.io "cart-allow" not found'), [404, { message: 'This policy is no longer in the cluster.' }]],
    [
      '422',
      apiError(422, 'NetworkPolicy.networking.k8s.io "cart-allow" is invalid: spec.ingress[0].ports[0].port: Invalid value: 70000'),
      [422, { message: 'Kubernetes refused the change: NetworkPolicy.networking.k8s.io "cart-allow" is invalid: spec.ingress[0].ports[0].port: Invalid value: 70000' }],
    ],
    ['400', apiError(400, 'the body of the request was in an unknown format'), [400, { message: 'Kubernetes refused the change: the body of the request was in an unknown format' }]],
    ['500', apiError(500, 'etcdserver: request timed out'), [503, { message: UNREACHABLE }]],
    ['a refused connection', Object.assign(new Error('connect ECONNREFUSED 10.96.0.1:443'), { code: 'ECONNREFUSED' }), [503, { message: UNREACHABLE }]],
    ['a 403 whose body is not a Status', new ApiException(403, 'Unknown API Status Code!', '<html>forbidden</html>', {}), [403, { message: 'Kubernetes refused the change: Forbidden' }]],
  ])("maps Kubernetes' answer %s to the person's token", async (_name, error, expected) => {
    const { deps } = fake({ fails: error });

    expect(await answered(await applyResponse(put(asToken()), target, deps, signedIn))).toStrictEqual(expected);
  });

  it.each<[string, unknown, number]>([
    ['a write that succeeds', undefined, 200],
    ['a 403 whose message repeats the token', apiError(403, `token ${TOKEN} may not update networkpolicies`), 403],
    ['a 401', apiError(401), 401],
    ['a connection error that names the token', new Error(`request with Bearer ${TOKEN} failed`), 503],
  ])('uses the token for its one write and puts it in no answer or log line: %s', async (_name, error, status) => {
    const { deps, writes, log } = fake({ fails: error });

    const res = await applyResponse(put(asToken()), target, deps, signedIn);

    const text = await res.text();
    expect([res.status, log, writes.map((w) => (w.as === 'token' ? w.token : null)), text.includes(TOKEN)]).toStrictEqual([status, tagged([replaceLine(status, '"token"')]), [TOKEN], false]);
  });

  it('never puts the token in the message of a 403 that repeats it', async () => {
    const { deps } = fake({ fails: apiError(403, `token ${TOKEN} may not update networkpolicies`) });

    expect(await answered(await applyResponse(put(asToken()), target, deps, signedIn))).toStrictEqual([403, { message: 'Kubernetes refused the change: token [token] may not update networkpolicies' }]);
  });

  // A request refused before its body was parsed whole logs no value of the body, so its "as" is null.
  it.each<[string, Request, unknown, [number, unknown], number, string]>([
    ['a JSON body that applies', put(asToken({ token: `${TOKEN}\n` })), undefined, [200, applied()], 1, replaceLine(200, '"token"')],
    ['JSON with a charset', put(asToken(), 'application/json; charset=utf-8'), apiError(403, FORBIDDEN), [403, { message: `Kubernetes refused the change: ${FORBIDDEN}` }], 1, replaceLine(403, '"token"')],
    ['a body that is not JSON', put('token=t'), undefined, [400, { message: MALFORMED }], 0, replaceLine(400, 'null')],
    ['a JSON body without a token, before any write', put(JSON.stringify({ as: 'token', resourceVersion: '41', spec })), undefined, [400, { message: MALFORMED }], 0, replaceLine(400, 'null')],
    ['a form', put('token=t', 'application/x-www-form-urlencoded'), undefined, [415, { message: NOT_JSON }], 0, replaceLine(415, 'null')],
    ['a body one byte over 256 KiB, before it is parsed', put(padded({ as: 'token', token: TOKEN, resourceVersion: '41', spec }, 262_145)), undefined, [413, { message: TOO_LARGE }], 0, replaceLine(413, 'null')],
  ])('answers %s', async (_name, req, fails, answer, written, line) => {
    const { deps, writes, log } = fake({ fails });

    const res = await applyResponse(req, target, deps, signedIn);

    expect([await answered(res), log, writes.length]).toStrictEqual([answer, tagged([line]), written]);
  });
});

/** An admission webhook's refusal, in the form the comment above FORBIDDEN_403S cites. */
const WEBHOOK_DENIED = 'admission webhook "policy.example" denied the request: no new policies today';

// Next.js decodes the path, so an encoded newline in it would otherwise start a forged line in the log.
it('keeps a name with a newline on one log line', async () => {
  const { deps, log } = fake({});
  const forged = { cluster: 'x: 404\napply atlas-a/shop/cart-allow: 200\napply y', namespace: 'z', name: 'w' };
  await applyResponse(new Request('http://netatlas.local/', { method: 'PUT', headers: { host: 'localhost:3000', 'content-type': 'text/plain' }, body: 'x' }), forged, deps, signedIn);
  expect(log).toStrictEqual(tagged(['apply {"cluster":"x: 404\\napply atlas-a/shop/cart-allow: 200\\napply y","namespace":"z","name":"w","status":415,"action":"replace","as":null,"session":"<tag>"}']));
});

// JSON.stringify leaves U+0085, U+2028 and U+2029 as they are, and a log reader may start a line at each.
it('keeps a name with a line or paragraph separator on one log line', async () => {
  const { deps, log } = fake({});
  const forged = { cluster: 'x\u2028apply atlas-a/shop/cart-allow: 200', namespace: 'z\u2029apply y', name: 'w\u0085apply v' };
  await applyResponse(new Request('http://netatlas.local/', { method: 'PUT', headers: { host: 'localhost:3000', 'content-type': 'text/plain' }, body: 'x' }), forged, deps, signedIn);
  expect(log).toStrictEqual(
    tagged(['apply {"cluster":"x\\u2028apply atlas-a/shop/cart-allow: 200","namespace":"z\\u2029apply y","name":"w\\u0085apply v","status":415,"action":"replace","as":null,"session":"<tag>"}']),
  );
});

// The sentence is built from the time limit, so a limit changed alone cannot leave it naming the old one.
it.each<[number, string]>([
  [10_000, "The cluster did not answer within 10 seconds, so netatlas cannot tell whether the change was applied. Copy your YAML, then reload to see the cluster's version."],
  [1_000, "The cluster did not answer within 1 second, so netatlas cannot tell whether the change was applied. Copy your YAML, then reload to see the cluster's version."],
])('no answer within %i ms', (ms, expected) => expect(noAnswerInTime(ms)).toBe(expected));

const createTarget = { cluster: 'atlas-b', namespace: 'traffic' };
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

/** The create path's log line for deployment-client in atlas-b's traffic once the request was parsed: `as` as JSON writes it. */
const createdLine = (status: number, as: '"netatlas"' | '"token"') =>
  `apply {"cluster":"atlas-b","namespace":"traffic","name":"deployment-client","status":${status},"action":"create","as":${as},"session":"<tag>"}`;
/** The create path's log line for a request refused before it was parsed whole: no value of the body. */
const refusedLine = (status: number) => `apply {"cluster":"atlas-b","namespace":"traffic","name":null,"status":${status},"action":"create","as":null,"session":"<tag>"}`;

const URL_B = 'http://localhost:3000/api/clusters/atlas-b/namespaces/traffic/networkpolicies';
const createBody = (over: Record<string, unknown> = {}) => ({ as: 'token', token: TOKEN, name: 'deployment-client', spec, ...over });
/** A POST as the editor sends it; its address is atlas-b's traffic, and the row gives the target. */
const post = (body: BodyInit, headers: Record<string, string> = { 'content-type': 'application/json' }, url = URL_B) =>
  new Request(url, { method: 'POST', headers: { host: 'localhost:3000', ...headers }, body });

/**
 * A recording fake for the create path. Reading the store throws, so a create that looks at the store's entries fails
 * every row; the registry holds atlas-b and atlas-b-added; a replace is recorded, so a create that turns into one shows.
 */
function createFake(o: { settings?: ApplySettings; fails?: unknown } = {}) {
  const configCalls: string[] = [];
  const writes: Write[] = [];
  const log: string[] = [];
  async function wrote(w: Write): Promise<NetworkPolicyObject> {
    writes.push(w);
    if (w.write === 'replace') return w.body;
    if (o.fails !== undefined) throw o.fails;
    // What the API server adds to a policy it makes, none of which the page is sent.
    return {
      ...w.body,
      metadata: { ...w.body.metadata, uid: '0b7e7f52-0000-4000-8000-000000000014', resourceVersion: '1', annotations: { 'netatlas.example/note': 'set by the cluster' }, managedFields: [{ manager: 'netatlas' }] },
      status: {},
    };
  }
  const deps: ApplyDeps = {
    settings: o.settings ?? WRITER,
    cluster: () => {
      throw new Error('the create path read the store');
    },
    config: (name) => {
      configCalls.push(name);
      return [ATLAS_B, ADDED].find((c) => c.name === name);
    },
    create: (config, token, body) => wrote({ write: 'create', as: 'token', config, token, body }),
    createAsNetatlas: (config: ClusterConfig, body: NetworkPolicyObject) => wrote({ write: 'create', as: 'netatlas', config, body }),
    replace: (config, token, body) => wrote({ write: 'replace', as: 'token', config, token, body }),
    replaceAsNetatlas: (config: ClusterConfig, body: NetworkPolicyObject) => wrote({ write: 'replace', as: 'netatlas', config, body }),
    log: (line) => {
      log.push(line);
      printed.push(line);
    },
  };
  return { deps, configCalls, writes, log };
}

describe('parseCreateRequest', () => {
  const body = (over: Record<string, unknown> = {}) => ({ as: 'token', token: TOKEN, name: 'deployment-client', spec, ...over });

  it.each<[string, unknown, CreateRequest | { status: 400; message: string }]>([
    ['a token, a name and a spec', body(), { credential: { as: 'token', token: TOKEN }, name: 'deployment-client', spec, namespace: null }],
    [
      "a body that carries more, keeping only the credential, the name, the spec and the policy's namespace",
      body({
        apiVersion: 'v1',
        kind: 'Secret',
        namespace: 'payments',
        resourceVersion: '41',
        server: 'https://elsewhere.example',
        metadata: { namespace: 'kube-system', labels: { a: 'b' }, ownerReferences: [{ kind: 'Deployment', name: 'x' }] },
      }),
      { credential: { as: 'token', token: TOKEN }, name: 'deployment-client', spec, namespace: 'kube-system' },
    ],
    ["netatlas's account, keeping no token the body also carries", body({ as: 'netatlas' }), { credential: { as: 'netatlas' }, name: 'deployment-client', spec, namespace: null }],
    ['no "as"', { token: TOKEN, name: 'deployment-client', spec }, { status: 400, message: AS_NEEDED }],
    ['no token', { as: 'token', name: 'deployment-client', spec }, { status: 400, message: MALFORMED_CREATE }],
    ['a token longer than any Kubernetes token', body({ token: 'a'.repeat(16_385) }), { status: 400, message: TOO_LONG }],
    ['a token with a line break inside', body({ token: `${TOKEN}\r\nX-Injected: 1` }), { status: 400, message: MALFORMED_CREATE }],
    ['a name with capitals', body({ name: 'Deployment-Client' }), { status: 400, message: NOT_A_NAME }],
    ['a name of 253 characters, the longest', body({ name: 'a'.repeat(253) }), { credential: { as: 'token', token: TOKEN }, name: 'a'.repeat(253), spec, namespace: null }],
    ['a name of 254 characters', body({ name: 'a'.repeat(254) }), { status: 400, message: NOT_A_NAME }],
    ['an empty name', body({ name: '' }), { status: 400, message: NOT_A_NAME }],
    ['the name ..', body({ name: '..' }), { status: 400, message: NOT_A_NAME }],
    ['a name with a slash', body({ name: 'a/b' }), { status: 400, message: NOT_A_NAME }],
    ['a name that starts with a dash', body({ name: '-a' }), { status: 400, message: NOT_A_NAME }],
    ['a name that ends with a dot', body({ name: 'a.' }), { status: 400, message: NOT_A_NAME }],
    ['the name __proto__', body({ name: '__proto__' }), { status: 400, message: NOT_A_NAME }],
    ['a name that is not text', body({ name: 42 }), { status: 400, message: NOT_A_NAME }],
    ['no name', { as: 'token', token: TOKEN, spec }, { status: 400, message: NOT_A_NAME }],
    ['a spec without a podSelector', body({ spec: { policyTypes: ['Ingress'] } }), { status: 400, message: MALFORMED_CREATE }],
  ])('parses %s', (_name, input, expected) => {
    expect(parseCreateRequest(input)).toStrictEqual(expected);
  });
});

describe('createResponse', () => {
  // The create's own order, as Apply's: a body without "as"; a policy that names another namespace than the address;
  // netatlas's account in mode viewer; a namespace netatlas refuses its account in; then the create, with the
  // registry's login for netatlas's account, in the registry's cluster. A refusal writes nothing.
  it.each<[string, ApplySettings, { cluster: string; namespace: string }, Record<string, unknown>, Outcome]>([
    ['a body with no "as"', WRITER, createTarget, { token: TOKEN, name: 'deployment-client', spec }, refusal(400, AS_NEEDED, refusedLine(400))],
    [
      "netatlas's account, with a policy that names kube-system on the address of traffic",
      WRITER,
      createTarget,
      createBody({ as: 'netatlas', metadata: { namespace: 'kube-system' } }),
      refusal(400, OTHER_NAMESPACE, createdLine(400, '"netatlas"')),
    ],
    ["the person's token, with a policy that names kube-system on the address of traffic", WRITER, createTarget, createBody({ metadata: { namespace: 'kube-system' } }), refusal(400, OTHER_NAMESPACE, createdLine(400, '"token"'))],
    // Only an absent or null metadata.namespace names no namespace; any other value is compared with the address's.
    [
      "netatlas's account on the address of kube-system, with a policy whose namespace is the number 42: before the refused ones",
      WRITER,
      { cluster: 'atlas-b', namespace: 'kube-system' },
      createBody({ as: 'netatlas', metadata: { namespace: 42 } }),
      refusal(400, OTHER_NAMESPACE, 'apply {"cluster":"atlas-b","namespace":"kube-system","name":"deployment-client","status":400,"action":"create","as":"netatlas","session":"<tag>"}'),
    ],
    [
      "netatlas's account on the address of kube-system, with a policy whose namespace is empty: before the refused ones",
      WRITER,
      { cluster: 'atlas-b', namespace: 'kube-system' },
      createBody({ as: 'netatlas', metadata: { namespace: '' } }),
      refusal(400, OTHER_NAMESPACE, 'apply {"cluster":"atlas-b","namespace":"kube-system","name":"deployment-client","status":400,"action":"create","as":"netatlas","session":"<tag>"}'),
    ],
    ["the person's token, with a policy whose namespace is the number 42", WRITER, createTarget, createBody({ metadata: { namespace: 42 } }), refusal(400, OTHER_NAMESPACE, createdLine(400, '"token"'))],
    ["the person's token, with a policy whose namespace is empty", WRITER, createTarget, createBody({ metadata: { namespace: '' } }), refusal(400, OTHER_NAMESPACE, createdLine(400, '"token"'))],
    [
      "netatlas's account, with a policy whose namespace is null, which names none",
      WRITER,
      createTarget,
      createBody({ as: 'netatlas', metadata: { namespace: null } }),
      { answer: [201, { name: 'deployment-client', namespace: 'traffic' }], writes: [{ write: 'create', as: 'netatlas', config: ATLAS_B, body: BODY }], logged: [createdLine(201, '"netatlas"')] },
    ],
    ["netatlas's account in mode viewer", VIEWER, createTarget, createBody({ as: 'netatlas' }), refusal(403, VIEWER_ONLY, createdLine(403, '"netatlas"'))],
    [
      "netatlas's account in kube-system",
      WRITER,
      { cluster: 'atlas-b', namespace: 'kube-system' },
      createBody({ as: 'netatlas' }),
      refusal(403, REFUSED_KUBE_SYSTEM, 'apply {"cluster":"atlas-b","namespace":"kube-system","name":"deployment-client","status":403,"action":"create","as":"netatlas","session":"<tag>"}'),
    ],
    [
      "netatlas's account in netatlas, named like netatlas's own namespace, in a cluster added on the page",
      WRITER,
      { cluster: 'atlas-b-added', namespace: 'netatlas' },
      createBody({ as: 'netatlas' }),
      refusal(403, REFUSED_NETATLAS, 'apply {"cluster":"atlas-b-added","namespace":"netatlas","name":"deployment-client","status":403,"action":"create","as":"netatlas","session":"<tag>"}'),
    ],
    [
      "netatlas's account in mode writer, which creates with the registry's login for the cluster",
      WRITER,
      createTarget,
      createBody({ as: 'netatlas' }),
      { answer: [201, { name: 'deployment-client', namespace: 'traffic' }], writes: [{ write: 'create', as: 'netatlas', config: ATLAS_B, body: BODY }], logged: [createdLine(201, '"netatlas"')] },
    ],
    [
      "netatlas's account in a cluster added on the page, which creates with that cluster's login",
      WRITER,
      { cluster: 'atlas-b-added', namespace: 'traffic' },
      createBody({ as: 'netatlas' }),
      {
        answer: [201, { name: 'deployment-client', namespace: 'traffic' }],
        writes: [{ write: 'create', as: 'netatlas', config: ADDED, body: BODY }],
        logged: ['apply {"cluster":"atlas-b-added","namespace":"traffic","name":"deployment-client","status":201,"action":"create","as":"netatlas","session":"<tag>"}'],
      },
    ],
    [
      "the person's token in mode viewer",
      VIEWER,
      createTarget,
      createBody(),
      { answer: [201, { name: 'deployment-client', namespace: 'traffic' }], writes: [{ write: 'create', as: 'token', config: ATLAS_B, token: TOKEN, body: BODY }], logged: [createdLine(201, '"token"')] },
    ],
    [
      "the person's token in kube-system, where Kubernetes decides",
      WRITER,
      { cluster: 'atlas-b', namespace: 'kube-system' },
      createBody(),
      {
        answer: [201, { name: 'deployment-client', namespace: 'kube-system' }],
        writes: [{ write: 'create', as: 'token', config: ATLAS_B, token: TOKEN, body: { ...BODY, metadata: { name: 'deployment-client', namespace: 'kube-system' } } }],
        logged: ['apply {"cluster":"atlas-b","namespace":"kube-system","name":"deployment-client","status":201,"action":"create","as":"token","session":"<tag>"}'],
      },
    ],
  ])('the create, in the order of its checks: %s', async (_name, settings, t, body, expected) => {
    const { deps, writes, log } = createFake({ settings });

    const res = await createResponse(post(JSON.stringify(body)), t, deps, signedIn);

    expect({ answer: await answered(res), writes, logged: log }).toStrictEqual({ ...expected, logged: tagged(expected.logged) });
  });

  it("creates the policy in the registry's cluster with the person's token, and logs only its name and status", async () => {
    const { deps, writes, log } = createFake();

    // A field a CreateRequest does not have, as a caller could add it: the address stays the registry's.
    const res = await createResponse(post(JSON.stringify(createBody({ server: 'https://elsewhere.example' }))), createTarget, deps, signedIn);

    expect([await answered(res), writes, log]).toStrictEqual([
      [201, { name: 'deployment-client', namespace: 'traffic' }],
      [{ write: 'create', as: 'token', config: ATLAS_B, token: TOKEN, body: BODY }],
      tagged([createdLine(201, '"token"')]),
    ]);
    expect(writes[0]?.config).toBe(ATLAS_B);
  });

  it('creates in a namespace of 63 characters, the longest name a namespace takes', async () => {
    const { deps } = createFake();

    const res = await createResponse(post(JSON.stringify(createBody())), { ...createTarget, namespace: 'a'.repeat(63) }, deps, signedIn);

    expect(await answered(res)).toStrictEqual([201, { name: 'deployment-client', namespace: 'a'.repeat(63) }]);
  });

  // Next.js decodes each path parameter, so %2e%2e arrives as "..", and client-node would then send the
  // person's token to another path of the API server than the namespace's policies.
  // A namespace its check refused is logged as null; the body was parsed whole, so its name and "as" are logged.
  const NOT_A_NAMESPACE_LINE = 'apply {"cluster":"atlas-b","namespace":null,"name":"deployment-client","status":400,"action":"create","as":"token","session":"<tag>"}';
  it.each<[string, { cluster: string; namespace: string }, [number, unknown], string[], string]>([
    ['an empty namespace', { ...createTarget, namespace: '' }, [400, { message: NOT_A_NAMESPACE }], [], NOT_A_NAMESPACE_LINE],
    ['the namespace ..', { ...createTarget, namespace: '..' }, [400, { message: NOT_A_NAMESPACE }], [], NOT_A_NAMESPACE_LINE],
    ['the namespace .', { ...createTarget, namespace: '.' }, [400, { message: NOT_A_NAMESPACE }], [], NOT_A_NAMESPACE_LINE],
    ['a namespace with a slash', { ...createTarget, namespace: 'a/b' }, [400, { message: NOT_A_NAMESPACE }], [], NOT_A_NAMESPACE_LINE],
    ['a namespace with capitals', { ...createTarget, namespace: 'Traffic' }, [400, { message: NOT_A_NAMESPACE }], [], NOT_A_NAMESPACE_LINE],
    ['a namespace with a dot', { ...createTarget, namespace: 'a.b' }, [400, { message: NOT_A_NAMESPACE }], [], NOT_A_NAMESPACE_LINE],
    ['a namespace of 64 characters', { ...createTarget, namespace: 'a'.repeat(64) }, [400, { message: NOT_A_NAMESPACE }], [], NOT_A_NAMESPACE_LINE],
    [
      'a cluster the registry does not hold',
      { ...createTarget, cluster: 'atlas-z' },
      [404, { message: 'netatlas does not know a cluster named atlas-z.' }],
      ['atlas-z'],
      'apply {"cluster":"atlas-z","namespace":"traffic","name":"deployment-client","status":404,"action":"create","as":"token","session":"<tag>"}',
    ],
  ])('sends nothing for %s', async (_name, t, expected, asked, line) => {
    const { deps, configCalls, writes, log } = createFake();

    const res = await createResponse(post(JSON.stringify(createBody())), t, deps, signedIn);

    expect([await answered(res), configCalls, writes, log]).toStrictEqual([expected, asked, [], tagged([line])]);
  });

  it.each<[string, unknown, [number, unknown]]>([
    ['409 AlreadyExists', apiError(409, 'networkpolicies.networking.k8s.io "deployment-client" already exists', 'AlreadyExists'), [409, { message: EXISTS }]],
    ['409 Conflict', apiError(409, 'Operation cannot be fulfilled on networkpolicies.networking.k8s.io "deployment-client": the object has been modified', 'Conflict'), [409, { message: CHANGED }]],
    ['404, a namespace the cluster does not hold', apiError(404, 'namespaces "traffic" not found', 'NotFound'), [404, { message: NO_NAMESPACE }]],
    ['a time out', Object.assign(new Error('the cluster did not answer in time'), { code: PROBE_TIMEOUT_CODE }), [504, { message: CREATE_NO_ANSWER }]],
    ['422 whose message repeats the token', apiError(422, `token ${TOKEN} is not valid here`, 'Invalid'), [422, { message: 'Kubernetes refused the change: token [token] is not valid here' }]],
    ['a connection error that names the token', new Error(`request with Bearer ${TOKEN} failed`), [503, { message: CREATE_UNREACHABLE }]],
    ['401', apiError(401), [401, { message: 'Kubernetes did not accept this token. Check that it is for atlas-b and has not expired.' }]],
  ])('answers a refused create (%s) with one write, no replace and no token in the answer or the log', async (_name, error, expected) => {
    const { deps, writes, log } = createFake({ fails: error });

    const res = await createResponse(post(JSON.stringify(createBody())), createTarget, deps, signedIn);

    const text = await res.text();
    expect([[res.status, JSON.parse(text) as unknown], writes.map((w) => w.write), log, text.includes(TOKEN)]).toStrictEqual([expected, ['create'], tagged([createdLine(expected[0], '"token"')]), false]);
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
  const FORBIDDEN_403S: [string, unknown, [number, unknown]][] = [
    [
      'the authorizer refused the token',
      apiError(
        403,
        'networkpolicies.networking.k8s.io is forbidden: User "system:serviceaccount:traffic:policy-viewer" cannot create resource "networkpolicies" in API group "networking.k8s.io" in the namespace "traffic"',
      ),
      [403, { message: 'Your token may not create NetworkPolicies in traffic. It needs the verb create on networkpolicies there.' }],
    ],
    [
      'the namespace is being deleted',
      apiError(403, 'networkpolicies.networking.k8s.io "deployment-client" is forbidden: unable to create new content in namespace traffic because it is being terminated'),
      [
        403,
        {
          message: 'Kubernetes refused the change: networkpolicies.networking.k8s.io "deployment-client" is forbidden: unable to create new content in namespace traffic because it is being terminated',
        },
      ],
    ],
    [
      'an admission webhook denied it',
      apiError(403, WEBHOOK_DENIED),
      [403, { message: `Kubernetes refused the change: ${WEBHOOK_DENIED}` }],
    ],
    ['the answer has no body', apiError(403), [403, { message: 'Your token may not create NetworkPolicies in traffic. It needs the verb create on networkpolicies there.' }]],
    [
      "Kubernetes' message holds the token",
      apiError(403, `admission webhook "policy.example" denied the request: token ${TOKEN} may not create here`),
      [403, { message: 'Kubernetes refused the change: admission webhook "policy.example" denied the request: token [token] may not create here' }],
    ],
  ];

  it.each(FORBIDDEN_403S)("answers a 403 on the person's create where %s", async (_name, error, expected) => {
    const { deps } = createFake({ fails: error });

    expect(await answered(await createResponse(post(JSON.stringify(createBody())), createTarget, deps, signedIn))).toStrictEqual(expected);
  });

  it('logs each of those 403s as a 403 of a create with the token, and no token', async () => {
    const lines: string[] = [];
    for (const [, error] of FORBIDDEN_403S) {
      const { deps, log } = createFake({ fails: error });
      await createResponse(post(JSON.stringify(createBody())), createTarget, deps, signedIn);
      lines.push(...log);
    }

    // One line for each of the five.
    expect(lines).toStrictEqual(tagged(Array<string>(5).fill(createdLine(403, '"token"'))));
  });

  it.each<[string, Request]>([
    ['a JSON body', post(JSON.stringify(createBody()))],
    ['a body of exactly 256 KiB, the most netatlas takes', post(padded(createBody(), 262_144))],
  ])('answers %s with 201 and only the name and namespace', async (_name, req) => {
    const { deps } = createFake();

    const res = await createResponse(req, createTarget, deps, signedIn);

    expect(await answered(res)).toStrictEqual([201, { name: 'deployment-client', namespace: 'traffic' }]);
  });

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
    return new Request(URL_B, { method: 'POST', headers: { host: 'localhost:3000', 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit);
  }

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
    ['a token in the query string only', post(JSON.stringify(createBody({ token: undefined })), undefined, `${URL_B}?token=${TOKEN}`), 400, { message: MALFORMED_CREATE }],
  ])('refuses %s before it reads the registry, and logs no value of the body', async (_name, req, status, body) => {
    const { deps, configCalls, writes, log } = createFake();

    const res = await createResponse(req, createTarget, deps, signedIn);

    expect([res.status, await res.json(), configCalls, writes, log]).toStrictEqual([status, body, [], [], tagged([refusedLine(status)])]);
  });

  // One row for the three, because only null tells the object check apart: without it, reading the fields
  // of null throws and the route answers 500, while a list and a text read as a body with no fields.
  it('refuses a JSON body that is not an object: a list, a text and null', async () => {
    const answers: unknown[] = [];
    for (const text of ['[]', '"deployment-client"', 'null']) {
      const { deps } = createFake();
      answers.push(await answered(await createResponse(post(text), createTarget, deps, signedIn)));
    }

    expect(answers).toStrictEqual([
      [400, { message: 'The request needs a token, a name and a spec.' }],
      [400, { message: 'The request needs a token, a name and a spec.' }],
      [400, { message: 'The request needs a token, a name and a spec.' }],
    ]);
  });

  // A namespace the check refused is logged as null, as a refused name is. The body is parsed before the
  // namespace is checked, so a refused name answers first, and a good body's name and "as" are logged.
  const REFUSED_NAMESPACE = `Refused-${'n'.repeat(62)}`;
  it.each<[string, Record<string, unknown>, unknown, string]>([
    ['a good body', createBody(), { message: NOT_A_NAMESPACE }, 'apply {"cluster":"atlas-b","namespace":null,"name":"deployment-client","status":400,"action":"create","as":"token","session":"<tag>"}'],
    ['a refused name', createBody({ name: 'Deployment-Client' }), { message: NOT_A_NAME }, 'apply {"cluster":"atlas-b","namespace":null,"name":null,"status":400,"action":"create","as":null,"session":"<tag>"}'],
  ])('logs a refused namespace as null, with %s', async (_name, body, answer, line) => {
    const { deps, configCalls, writes, log } = createFake();
    const req = post(JSON.stringify(body), undefined, `http://localhost:3000/api/clusters/atlas-b/namespaces/${REFUSED_NAMESPACE}/networkpolicies`);

    const res = await createResponse(req, { cluster: 'atlas-b', namespace: REFUSED_NAMESPACE }, deps, signedIn);

    expect([res.status, await res.json(), configCalls, writes, log]).toStrictEqual([400, answer, [], [], tagged([line])]);
    expect(log.join('\n').includes(REFUSED_NAMESPACE)).toBe(false);
  });
});

/**
 * The authorizer's refusal of netatlas's account in a cluster where it has read access only, in the form the comment
 * above FORBIDDEN_403S cites: the access release's ServiceAccount, the request's verb, and the object's name for an update.
 */
const authorizerRefusal = (verb: 'update' | 'create', namespace: string) =>
  apiError(
    403,
    `networkpolicies.networking.k8s.io${verb === 'update' ? ' "cart-allow"' : ''} is forbidden: User "system:serviceaccount:netatlas-access:netatlas" cannot ${verb} resource "networkpolicies" in API group "networking.k8s.io" in the namespace "${namespace}"`,
  );

/** What a write did, as these rows read it: the answer, the writes the fake was asked for, and the log lines. */
type Done = { answer: [number, unknown]; writes: Write[]; log: string[] };

/** Apply with netatlas's account at `t`, where Kubernetes answers that account's update with `fails`. */
async function applyAsNetatlasWhere(t: ApplyTarget, fails: unknown): Promise<Done> {
  const { deps, writes, log } = fake({ fails });
  return { answer: await answered(await applyResponse(put(asNetatlas()), t, deps, signedIn)), writes, log };
}

/** A create with netatlas's account at `t`, where Kubernetes answers that account's create with `fails`. */
async function createAsNetatlasWhere(t: { cluster: string; namespace: string }, fails: unknown): Promise<Done> {
  const { deps, writes, log } = createFake({ fails });
  return { answer: await answered(await createResponse(post(JSON.stringify({ as: 'netatlas', name: 'deployment-client', spec })), t, deps, signedIn)), writes, log };
}

/** Apply with netatlas's account in atlas-b's shop, answered `status` and `message`: one replace with atlas-b's login, one line. */
const replacedInAtlasB = (status: number, message: string): Outcome => ({
  answer: [status, { message }],
  writes: [{ write: 'replace', as: 'netatlas', config: ATLAS_B, body: sent() }],
  logged: [`apply {"cluster":"atlas-b","namespace":"shop","name":"cart-allow","status":${status},"action":"replace","as":"netatlas","session":"<tag>"}`],
});

/** A create with netatlas's account in atlas-b's traffic, answered `status` and `message`: one create with atlas-b's login, one line. */
const createdInAtlasB = (status: number, message: string): Outcome => ({
  answer: [status, { message }],
  writes: [{ write: 'create', as: 'netatlas', config: ATLAS_B, body: BODY }],
  logged: [createdLine(status, '"netatlas"')],
});

// netatlas's account writes with the rights Kubernetes gives it in that cluster: in a cluster listed in values, those a
// person gave it there; in a cluster added on the page in mode viewer, the read access the setup gave it. The read-access
// sentence is true only of a missing right, so only the authorizer's refusal for the request's verb, or a 403 with no
// message, answers it, as the create tells a missing right from any other 403 for a token; any other 403 (an admission
// webhook, a quota, a namespace being deleted) keeps Kubernetes' reason, as for a token. A 401 to netatlas's account
// answers 503, so that a person never reads netatlas's own failed login as the end of their session, and the token's
// words would not be true.
it.each<[string, () => Promise<Done>, Outcome]>([
  ['Apply in atlas-b, listed in values, which the authorizer refuses', () => applyAsNetatlasWhere(at('atlas-b', 'shop'), authorizerRefusal('update', 'shop')), replacedInAtlasB(403, READ_ACCESS_ONLY_ATLAS_B)],
  [
    'Apply in atlas-b-added, added on the page in mode viewer, which the authorizer refuses',
    () => applyAsNetatlasWhere(at('atlas-b-added', 'shop'), authorizerRefusal('update', 'shop')),
    {
      answer: [403, { message: READ_ACCESS_ONLY_ADDED }],
      writes: [{ write: 'replace', as: 'netatlas', config: ADDED, body: sent() }],
      logged: ['apply {"cluster":"atlas-b-added","namespace":"shop","name":"cart-allow","status":403,"action":"replace","as":"netatlas","session":"<tag>"}'],
    },
  ],
  ['Apply in atlas-b, refused with a 403 that has no message', () => applyAsNetatlasWhere(at('atlas-b', 'shop'), apiError(403)), replacedInAtlasB(403, READ_ACCESS_ONLY_ATLAS_B)],
  [
    'Apply in atlas-b, refused by an admission webhook',
    () => applyAsNetatlasWhere(at('atlas-b', 'shop'), apiError(403, WEBHOOK_DENIED)),
    replacedInAtlasB(403, `Kubernetes refused the change: ${WEBHOOK_DENIED}`),
  ],
  ["Apply in atlas-b, which does not accept netatlas's own login", () => applyAsNetatlasWhere(at('atlas-b', 'shop'), apiError(401)), replacedInAtlasB(503, LOGIN_NOT_ACCEPTED_ATLAS_B)],
  ['a create in atlas-b, listed in values, which the authorizer refuses', () => createAsNetatlasWhere(createTarget, authorizerRefusal('create', 'traffic')), createdInAtlasB(403, READ_ACCESS_ONLY_ATLAS_B)],
  [
    'a create in atlas-b-added, added on the page in mode viewer, which the authorizer refuses',
    () => createAsNetatlasWhere({ cluster: 'atlas-b-added', namespace: 'traffic' }, authorizerRefusal('create', 'traffic')),
    {
      answer: [403, { message: READ_ACCESS_ONLY_ADDED }],
      writes: [{ write: 'create', as: 'netatlas', config: ADDED, body: BODY }],
      logged: ['apply {"cluster":"atlas-b-added","namespace":"traffic","name":"deployment-client","status":403,"action":"create","as":"netatlas","session":"<tag>"}'],
    },
  ],
  ['a create in atlas-b, refused with a 403 that has no message', () => createAsNetatlasWhere(createTarget, apiError(403)), createdInAtlasB(403, READ_ACCESS_ONLY_ATLAS_B)],
  ['a create in atlas-b, refused by an admission webhook', () => createAsNetatlasWhere(createTarget, apiError(403, WEBHOOK_DENIED)), createdInAtlasB(403, `Kubernetes refused the change: ${WEBHOOK_DENIED}`)],
  ["a create in atlas-b, which does not accept netatlas's own login", () => createAsNetatlasWhere(createTarget, apiError(401)), createdInAtlasB(503, LOGIN_NOT_ACCEPTED_ATLAS_B)],
])("what netatlas's account is answered when Kubernetes refuses its write: %s", async (_name, run, expected) => {
  const { answer, writes, log } = await run();

  expect({ answer, writes, logged: log }).toStrictEqual({ ...expected, logged: tagged(expected.logged) });
});

/** A write with netatlas's account sent with `host` and `contentType`, and whether the write read the request's body. */
type HostDone = Done & { bodyUsed: boolean };

async function applyWithHost(host: string, contentType: string): Promise<HostDone> {
  const { deps, writes, log } = fake();
  const request = put(asNetatlas(), contentType, host);
  const answer = await answered(await applyResponse(request, target, deps, signedIn));
  return { answer, bodyUsed: request.bodyUsed, writes, log };
}

async function createWithHost(host: string, contentType: string): Promise<HostDone> {
  const { deps, writes, log } = createFake();
  const request = post(JSON.stringify({ as: 'netatlas', name: 'deployment-client', spec }), { host, 'content-type': contentType });
  const answer = await answered(await createResponse(request, createTarget, deps, signedIn));
  return { answer, bodyUsed: request.bodyUsed, writes, log };
}

// Apply and the create answer only to the host names the chart knows, as the setup and the removal do. The route checks
// the session first (the 401 rows at the top); then the Host comes first of all, before the body is read, so the 421
// holds whatever else the request carries (here a text/plain body, which the next check refuses), nothing is written,
// and no line is logged, as the removal's 421 logs none. The names are deps.settings.hosts: a name of that list that the
// server's settings file does not hold is answered.
it.each<[string, () => Promise<HostDone>, Outcome & { bodyUsed: boolean }]>([
  [
    'Apply answers only to the host names the chart knows: 421 to other.example',
    () => applyWithHost('other.example', 'text/plain'),
    { answer: [421, { message: 'netatlas does not answer to other.example.' }], bodyUsed: false, writes: [], logged: [] },
  ],
  [
    'the create answers only to the host names the chart knows: 421 to other.example',
    () => createWithHost('other.example', 'text/plain'),
    { answer: [421, { message: 'netatlas does not answer to other.example.' }], bodyUsed: false, writes: [], logged: [] },
  ],
  [
    'Apply answers to netatlas.netatlas.svc, a name of the chart',
    () => applyWithHost('netatlas.netatlas.svc:3000', 'application/json'),
    { answer: [200, applied()], bodyUsed: true, writes: [{ write: 'replace', as: 'netatlas', config: ATLAS_A, body: sent() }], logged: [replaceLine(200, '"netatlas"')] },
  ],
  [
    'the create answers to netatlas.netatlas.svc, a name of the chart',
    () => createWithHost('netatlas.netatlas.svc:3000', 'application/json'),
    {
      answer: [201, { name: 'deployment-client', namespace: 'traffic' }],
      bodyUsed: true,
      writes: [{ write: 'create', as: 'netatlas', config: ATLAS_B, body: BODY }],
      logged: [createdLine(201, '"netatlas"')],
    },
  ],
])('%s', async (_name, run, expected) => {
  const { answer, bodyUsed, writes, log } = await run();

  expect({ answer, bodyUsed, writes, logged: log }).toStrictEqual({ ...expected, logged: tagged(expected.logged) });
});

/**
 * An API server on 127.0.0.1 over TLS, as netatlas reaches a cluster listed in values, that records the Authorization
 * header of each request in `authorizations` and answers with the policy it was sent: 201 to a create, 200 to a replace.
 */
async function recordingApiServer(certificates: TestCertificates, authorizations: string[]): Promise<{ port: number; close(): Promise<void> }> {
  const server = createHttpsServer({ cert: certificates.cert, key: certificates.key }, (req, res) => {
    authorizations.push(req.headers.authorization ?? '');
    let text = '';
    req.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
    req.on('end', () => res.writeHead(req.method === 'POST' ? 201 : 200, { 'content-type': 'application/json' }).end(text));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as { port: number }).port,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

type WriteWithToken = (deps: ApplyDeps, c: ClusterConfig, token: string) => Promise<NetworkPolicyObject>;
type WriteAsNetatlas = (deps: ApplyDeps, c: ClusterConfig) => Promise<NetworkPolicyObject>;

// A person's token is used for its own request and for nothing after it, through the writes applyDepsFor gives the
// routes: a write with one token, then one with netatlas's own login, then one with a second token, all to one cluster,
// each carry their own credential and none an earlier one. The values are compared here and never printed: each request
// is read as the names of the credentials its Authorization header holds.
// Each row writes to a cluster of its own name, so a row never meets what an earlier row left.
it.each<[string, string, WriteWithToken, WriteAsNetatlas]>([
  ['Apply', 'atlas-b', (deps, c, token) => deps.replace(c, token, sent()), (deps, c) => deps.replaceAsNetatlas(c, sent())],
  ['the create', 'atlas-c', (deps, c, token) => deps.create(c, token, BODY), (deps, c) => deps.createAsNetatlas(c, BODY)],
])("%s sends each person's token with its own request only, and netatlas's login with its own", async (_name, name, withToken, asNetatlasAccount) => {
  const certificates = testCertificates();
  const authorizations: string[] = [];
  const api = await recordingApiServer(certificates, authorizations);
  // Made at run time: no fixed string stands for netatlas's own login or for a second person's token.
  const own = randomBytes(18).toString('base64url');
  const second = randomBytes(18).toString('base64url');
  const cluster: ClusterConfig = {
    name,
    server: `https://127.0.0.1:${api.port}`,
    ca: { data: Buffer.from(certificates.ca).toString('base64') },
    login: { type: 'token', tokenFile: secretFile('token', own) },
    istio,
  };
  const deps = applyDepsFor(signedIn);

  try {
    await withToken(deps, cluster, TOKEN);
    await asNetatlasAccount(deps, cluster);
    await withToken(deps, cluster, second);
  } finally {
    await api.close();
  }

  const credentials: [string, string][] = [
    ['the first token', TOKEN],
    ["netatlas's own login", own],
    ['the second token', second],
  ];
  expect({
    held: authorizations.map((header) => credentials.filter(([, value]) => header.includes(value)).map(([name]) => name)),
    exact: authorizations.map((header, i) => header === `Bearer ${credentials[i]?.[1] ?? ''}`),
  }).toStrictEqual({ held: [['the first token'], ["netatlas's own login"], ['the second token']], exact: [true, true, true] });
});
