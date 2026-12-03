import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SHOP } from '@/model/fixtures/shop';
import type { NetworkPolicyObject, NetworkPolicySpec } from '@/model/types';
import { applyResponse, createResponse, type ApplyDeps, type ApplyTarget } from './apply';
import type { ClusterConfig } from './registry';
import { bodyOf, signedInAs } from './session.fixture';
import type { Settings } from './settings';
import type { SignedIn } from './signed-in';
import type { ClusterEntry } from './store';

// Apply and the create with login.type proxy: only the people in login.proxy.writers may write with netatlas's own
// account, and anyone the proxy lets in may write with their own token, which Kubernetes judges. The order of the checks
// is apply.test.ts's with the person's check after the mode's: the mode viewer refusal comes first. Every log line names
// the person the proxy named. apply.test.ts holds every other check, in password mode.

// Before any module loads: requireSession reads the proxy settings NETATLAS_SETTINGS_FILE names, as the server does. The
// settings are read once per process, so proxy mode has a file of its own beside apply.test.ts.
await vi.hoisted(async () => {
  const { PROXY_LOGIN, serverSettingsFile } = await import('./session.fixture');
  serverSettingsFile({ login: PROXY_LOGIN });
});

/** The person's token in the token row: a marker that signs in to nothing. */
const TOKEN = 'token-under-test';

/** Every line the server printed while a row ran. */
const printed: string[] = [];
beforeEach(() => {
  printed.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(' '));
    });
  }
});
// The person's token is used for its one request and kept nowhere, also when the person is named.
afterEach(() => {
  vi.restoreAllMocks();
  expect(printed.filter((line) => line.includes(TOKEN))).toStrictEqual([]);
});

type ApplySettings = Pick<Settings, 'mode' | 'refusedNamespaces' | 'hosts'>;
/** The battery's settings for netatlas in its namespace netatlas, as apply.test.ts gives them. */
const WRITER: ApplySettings = {
  mode: 'writer',
  refusedNamespaces: ['kube-system', 'kube-public', 'kube-node-lease', 'netatlas-access', 'netatlas'],
  hosts: ['netatlas', 'netatlas.netatlas', 'netatlas.netatlas.svc', 'netatlas.netatlas.svc.cluster.local'],
};
const VIEWER: ApplySettings = { ...WRITER, mode: 'viewer' };

const ATLAS_A: ClusterConfig = { name: 'atlas-a', login: { type: 'inCluster' }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } };
const target: ApplyTarget = { cluster: 'atlas-a', namespace: 'shop', name: 'allow-api' };
const spec: NetworkPolicySpec = { podSelector: { matchLabels: { app: 'api' } }, policyTypes: ['Ingress'], ingress: [{ from: [{ podSelector: { matchLabels: { app: 'cart' } } }] }] };
/** allow-api in atlas-a's shop, as the store holds it. */
const STORED: NetworkPolicyObject = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name: 'allow-api', namespace: 'shop', resourceVersion: '41' },
  spec: { podSelector: { matchLabels: { app: 'api' } }, policyTypes: ['Ingress'] },
};
const ENTRY: ClusterEntry = {
  config: ATLAS_A,
  status: { state: 'reachable', since: new Date('2026-12-02T10:00:00Z'), lastSeen: new Date('2026-12-02T10:05:00Z'), kubernetesVersion: 'v1.37.0' },
  resources: { ...SHOP, networkPolicies: [STORED] },
  syncedAt: new Date('2026-12-02T10:05:00Z'),
  synced: true,
  findings: { state: 'connecting' },
  connections: { state: 'connecting' },
};

/** Each write a row's fake was asked for: which, and with whose account. */
type Write = ['replace' | 'create', 'netatlas' | 'token'];

/** A recording fake of every write in atlas-a: the store holds allow-api, and each write answers what it was given. */
function fake(settings: ApplySettings) {
  const writes: Write[] = [];
  const log: string[] = [];
  const wrote = (write: Write, body: NetworkPolicyObject): Promise<NetworkPolicyObject> => {
    writes.push(write);
    return Promise.resolve({ ...body, metadata: { ...body.metadata, resourceVersion: '43' } });
  };
  const deps: ApplyDeps = {
    settings,
    cluster: (name) => (name === ENTRY.config.name ? ENTRY : undefined),
    config: (name) => (name === ATLAS_A.name ? ATLAS_A : undefined),
    replace: (_c, _token, body) => wrote(['replace', 'token'], body),
    create: (_c, _token, body) => wrote(['create', 'token'], body),
    replaceAsNetatlas: (_c, body) => wrote(['replace', 'netatlas'], body),
    createAsNetatlas: (_c, body) => wrote(['create', 'netatlas'], body),
    log: (line) => {
      log.push(line);
    },
  };
  return { deps, writes, log };
}

const json = (method: 'PUT' | 'POST', url: string, body: Record<string, unknown>) =>
  new Request(url, { method, headers: { host: 'localhost:3000', 'content-type': 'application/json' }, body: JSON.stringify(body) });
/** A replace of allow-api as the editor sends it, with the account `as` names. */
const replace = (as: Record<string, unknown>, settings: ApplySettings, by: SignedIn) => {
  const f = fake(settings);
  const request = json('PUT', 'http://localhost:3000/api/clusters/atlas-a/namespaces/shop/networkpolicies/allow-api', { ...as, resourceVersion: '41', spec });
  return { f, answer: applyResponse(request, target, f.deps, by) };
};

const NOT_A_WRITER = { message: 'netatlas applies with its own account only for the people in login.proxy.writers. Apply with your own token.' };

it("a replace by e2e-writer with netatlas's account answers 200 and logs the person", async () => {
  const { f, answer } = replace({ as: 'netatlas' }, WRITER, await signedInAs('e2e-writer'));
  const res = await answer;
  expect([res.status, f.writes, f.log]).toStrictEqual([
    200,
    [['replace', 'netatlas']],
    ['apply {"cluster":"atlas-a","namespace":"shop","name":"allow-api","status":200,"action":"replace","as":"netatlas","user":"e2e-writer"}'],
  ]);
});

it("a replace by e2e-reader with netatlas's account answers 403, writes nothing and logs the refusal with the person", async () => {
  const { f, answer } = replace({ as: 'netatlas' }, WRITER, await signedInAs('e2e-reader'));
  const res = await answer;
  expect([res.status, await bodyOf(res), f.writes, f.log]).toStrictEqual([
    403,
    NOT_A_WRITER,
    [],
    ['apply {"cluster":"atlas-a","namespace":"shop","name":"allow-api","status":403,"action":"replace","as":"netatlas","user":"e2e-reader"}'],
  ]);
});

it("a create by e2e-reader with netatlas's account answers the same 403 and creates nothing", async () => {
  const f = fake(WRITER);
  const request = json('POST', 'http://localhost:3000/api/clusters/atlas-a/namespaces/shop/networkpolicies', { as: 'netatlas', name: 'allow-api', spec });
  const res = await createResponse(request, { cluster: 'atlas-a', namespace: 'shop' }, f.deps, await signedInAs('e2e-reader'));
  expect([res.status, await bodyOf(res), f.writes, f.log]).toStrictEqual([
    403,
    NOT_A_WRITER,
    [],
    ['apply {"cluster":"atlas-a","namespace":"shop","name":"allow-api","status":403,"action":"create","as":"netatlas","user":"e2e-reader"}'],
  ]);
});

// The list covers netatlas's own account only: what the person's token may do, Kubernetes decides.
it('a replace by e2e-reader with their own token reaches the token write and answers 200', async () => {
  const { f, answer } = replace({ as: 'token', token: TOKEN }, WRITER, await signedInAs('e2e-reader'));
  const res = await answer;
  expect([res.status, f.writes, f.log]).toStrictEqual([
    200,
    [['replace', 'token']],
    ['apply {"cluster":"atlas-a","namespace":"shop","name":"allow-api","status":200,"action":"replace","as":"token","user":"e2e-reader"}'],
  ]);
});

// In mode viewer netatlas's account applies for nobody, so the mode's refusal answers before the person's.
it("in mode viewer, a replace by e2e-reader with netatlas's account answers the mode's refusal", async () => {
  const { f, answer } = replace({ as: 'netatlas' }, VIEWER, await signedInAs('e2e-reader'));
  const res = await answer;
  expect([res.status, await bodyOf(res), f.writes, f.log]).toStrictEqual([
    403,
    { message: 'This netatlas is installed in mode viewer: Apply takes your own token.' },
    [],
    ['apply {"cluster":"atlas-a","namespace":"shop","name":"allow-api","status":403,"action":"replace","as":"netatlas","user":"e2e-reader"}'],
  ]);
});
