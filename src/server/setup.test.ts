import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { POST as signInPOST } from '@/app/api/session/route';
import type { KubeAnswer, KubeRequester } from './kube-request';
import type { ClusterConfig } from './registry';
import { bodyOf, cookieOf, SETTINGS, signInRequest, tagOf, withSession } from './session.fixture';
import { decideObject, plannedObjects, recordOf, rulesHash, setupResponse, type AddedRecord, type SetupObject } from './setup';
import { setupDepsFor } from './setup-deps';
import {
  fakeCluster,
  fakeOwn,
  fakeClock,
  fakeSetupDeps,
  PATHS,
  pastedKubeconfig,
  RECORD,
  reviewsIn,
  RULES,
  RULES_HASH,
  SET_UP_BY,
  SETUP_CA,
  SETUP_LABELS,
  setupRequest,
  writesIn,
  type FakeClock,
  type FakeCluster,
  type FakeClusterOptions,
} from './setup.fixture';
import { heldSleep } from './sign-in.fixture';
import { requireSession, type SignedIn } from './signed-in';

// Before any module loads: the session routes read the settings NETATLAS_SETTINGS_FILE names, and setupDepsFor reads
// the two rules files beside them, as the chart mounts all three from netatlas's ConfigMap into /etc/netatlas.
const server = await vi.hoisted(async () => {
  const { serverSettingsFile } = await import('./session.fixture');
  const { writeRulesFiles } = await import('./setup.fixture');
  const { dirname } = await import('node:path');
  const made = serverSettingsFile();
  writeRulesFiles(dirname(process.env.NETATLAS_SETTINGS_FILE ?? ''));
  return made;
});

/** What the server's own requester was asked, in place of netatlas's API server: each request's arguments. */
const requested = vi.hoisted((): unknown[][] => []);
vi.mock('./kube-request', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./kube-request')>()),
  kubeRequester: (): KubeRequester => ({
    request: (...args) => {
      requested.push(args);
      return Promise.resolve({ type: 'ok', status: 200, body: { kind: 'Secret' } });
    },
  }),
}));

// The registry a setupDepsFor row gives, and the store built from it, in place of the ones start() makes, which would
// start reading every cluster they list; with none, there is no store, as before start().
const registry = vi.hoisted((): { clusters: ClusterConfig[] | undefined } => ({ clusters: undefined }));
vi.mock('./store', async (importOriginal) => {
  const real = await importOriginal<typeof import('./store')>();
  return { ...real, getStore: () => (registry.clusters === undefined ? undefined : real.createStore({ clusters: registry.clusters })) };
});
vi.mock('./start', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./start')>()),
  registeredCluster: (name: string) => registry.clusters?.find((c) => c.name === name),
}));

// One session for the file, signed in through the real route, so the setup gets the SignedIn requireSession makes.
let signedIn: SignedIn;
let tag: string;
beforeAll(async () => {
  const cookie = cookieOf(await signInPOST(signInRequest({ password: server.password() })));
  const made = await requireSession(withSession('http://localhost:3000/api/clusters', cookie));
  if (made instanceof Response) throw new Error(`requireSession answered ${made.status} to a live session`);
  signedIn = made;
  tag = tagOf(cookie);
});

// What anything printed while a row ran: no line, log line or error may hold the paste's login or netatlas's token.
const printed: string[] = [];
beforeEach(() => {
  printed.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(' '));
    });
  }
});

// The setups a row leaves running hold the install's two places and their names: each ends with its request, as a
// browser that leaves the page ends it.
const running: { controller: AbortController; release(): void }[] = [];
afterEach(() => {
  for (const r of running.splice(0)) {
    r.controller.abort();
    r.release();
  }
  registry.clusters = undefined;
  vi.restoreAllMocks();
});

/** What a row changes in the setup's deps; the fake cluster is the row's own. */
type DepsOptions = Omit<Parameters<typeof fakeSetupDeps>[0], 'cluster'>;
/** What a row reads from its cluster and clock once the setup has ended. */
type After = (c: FakeCluster, clock: FakeClock) => unknown;

const MARKERS = /paste-under-test|token-under-test/;
const BODY = { name: 'atlas-b-added', kubeconfig: pastedKubeconfig() };
/** Resolves after one macrotask: a setup whose fakes all answer at once has then done all it was going to do. */
const macrotask = <T>(value: T): Promise<T> => new Promise((resolve) => setImmediate(() => resolve(value)));

interface Ran {
  status: number;
  text: string;
  /** The result lines: each starts `{"result":`. */
  results: string[];
  /** Every line, log line and printed line that holds the paste's login or netatlas's token. */
  leaks: string[];
}

/** Sends `request` to the setup with the deps `f` and reads its answer to the end. */
async function run(f: ReturnType<typeof fakeSetupDeps>, request: Request = setupRequest(BODY)): Promise<Ran> {
  const response: Response = await setupResponse(request, signedIn, f.deps);
  const text = await response.text();
  return {
    status: response.status,
    text,
    results: text.split('\n').filter((line) => line.startsWith('{"result":')),
    leaks: [text, ...f.logs, ...printed].filter((line) => MARKERS.test(line)),
  };
}

/** The lines a held setup has sent so far: each read waits one macrotask at most, since a held setup sends no more. */
async function linesSoFar(response: Response): Promise<string[]> {
  const reader = response.body?.getReader();
  let text = '';
  const decoder = new TextDecoder();
  for (;;) {
    const next = await Promise.race([reader?.read(), macrotask('nothing yet' as const)]);
    if (next === 'nothing yet' || next === undefined || next.done) break;
    text += decoder.decode(next.value, { stream: true });
  }
  return text.split('\n').filter((line) => line !== '');
}

/**
 * Starts a setup of `name` that waits for its token, which Kubernetes never fills, and holds at its first wait; it ends
 * after the row. The sleep's `called` settles once it waits. Its answer is read in the background, as a browser reads it.
 */
function heldSetup(name: string): ReturnType<typeof heldSleep> {
  const held = heldSleep();
  const controller = new AbortController();
  running.push({ controller, release: held.release });
  const f = fakeSetupDeps({ cluster: fakeCluster({ fillsToken: false }), sleep: held.sleep });
  const answer = setupResponse(setupRequest({ ...BODY, name }, { signal: controller.signal }), signedIn, f.deps);
  void answer.then((r: Response) => r.text()).catch(() => undefined);
  return held;
}

const failedLog = () => `cluster {"event":"setup-failed","cluster":"atlas-b-added","server":"h","session":"${tag}"}`;

/** What a new setup of atlas-b-added answers, read to its end: 200 once the name can be used again. */
async function nextSetupStatus(): Promise<number> {
  const response: Response = await setupResponse(setupRequest(BODY), signedIn, fakeSetupDeps({ cluster: fakeCluster() }).deps);
  await response.text();
  return response.status;
}

// The objects a setup makes, in the order it makes them. Each carries the setup's label and the annotation naming the
// release that set it up, so the removal commands of docs/clusters.md find them and a later setup knows them as its own.
const ACCOUNT = [{ kind: 'ServiceAccount', name: 'netatlas', namespace: 'netatlas-access' }];
const PLANNED: SetupObject[] = [
  {
    kind: 'Namespace',
    name: 'netatlas-access',
    body: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'netatlas-access', labels: SETUP_LABELS, annotations: SET_UP_BY } },
  },
  {
    kind: 'ServiceAccount',
    name: 'netatlas',
    namespace: 'netatlas-access',
    body: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'netatlas', namespace: 'netatlas-access', labels: SETUP_LABELS, annotations: SET_UP_BY } },
  },
  {
    kind: 'Secret',
    name: 'netatlas-token',
    namespace: 'netatlas-access',
    body: {
      apiVersion: 'v1',
      kind: 'Secret',
      type: 'kubernetes.io/service-account-token',
      metadata: {
        name: 'netatlas-token',
        namespace: 'netatlas-access',
        labels: SETUP_LABELS,
        annotations: { 'kubernetes.io/service-account.name': 'netatlas', 'netatlas.dev/set-up-by': 't.default' },
      },
    },
  },
  {
    kind: 'ClusterRole',
    name: 'netatlas-reader',
    body: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name: 'netatlas-reader', labels: SETUP_LABELS, annotations: SET_UP_BY }, rules: RULES.reader },
  },
  {
    kind: 'ClusterRoleBinding',
    name: 'netatlas-reader',
    body: {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'ClusterRoleBinding',
      metadata: { name: 'netatlas-reader', labels: SETUP_LABELS, annotations: SET_UP_BY },
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'netatlas-reader' },
      subjects: ACCOUNT,
    },
  },
  {
    kind: 'ClusterRole',
    name: 'netatlas-writer',
    body: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name: 'netatlas-writer', labels: SETUP_LABELS, annotations: SET_UP_BY }, rules: RULES.writer },
  },
  {
    kind: 'ClusterRoleBinding',
    name: 'netatlas-writer',
    body: {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'ClusterRoleBinding',
      metadata: { name: 'netatlas-writer', labels: SETUP_LABELS, annotations: SET_UP_BY },
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'netatlas-writer' },
      subjects: ACCOUNT,
    },
  },
];
const [NAMESPACE, SERVICE_ACCOUNT, , READER_ROLE] = PLANNED as [SetupObject, SetupObject, SetupObject, SetupObject];

// The account is bound by name only: netatlas reads an added cluster with that ServiceAccount's token, so the group of
// an access release is never bound here. viewer gets no writer role or binding.
it.each<[string, 'writer' | 'viewer', SetupObject[]]>([
  ['writer', 'writer', PLANNED],
  ['viewer', 'viewer', PLANNED.slice(0, 5)],
])('the objects a setup in %s plans, in their order', (_name, mode, expected) => {
  expect(plannedObjects(mode, RULES, 't.default')).toStrictEqual(expected);
});

it('the rules hash is the SHA-256 of both rule lists as JSON', () => {
  expect(rulesHash(RULES.reader, RULES.writer)).toBe(RULES_HASH);
});

const madeByChart = (rules: unknown[]): KubeAnswer => ({
  type: 'ok',
  status: 200,
  body: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name: 'netatlas-reader', labels: { 'helm.sh/chart': 'netatlas-0.5.0' } }, rules },
});

// What the setup does with an object it finds: it changes only what carries its own label, uses what an access release
// of this chart made, and stops at anything else. A 403 names the verb the paste lacks.
it.each<[string, SetupObject, KubeAnswer, ReturnType<typeof decideObject>]>([
  ['an absent object is created', SERVICE_ACCOUNT, { type: 'status', status: 404 }, { action: 'create' }],
  [
    'an object with the setup label is updated',
    SERVICE_ACCOUNT,
    { type: 'ok', status: 200, body: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'netatlas', namespace: 'netatlas-access', labels: SETUP_LABELS } } },
    { action: 'update' },
  ],
  ['an object an access release of the chart made, with every rule, is used', READER_ROLE, madeByChart(RULES.reader), { action: 'use' }],
  ['the same without the networkpolicies rule is used, lacking', READER_ROLE, madeByChart([RULES.reader[0]]), { action: 'use', lacking: true }],
  [
    'an object of another chart stops the setup',
    READER_ROLE,
    { type: 'ok', status: 200, body: { kind: 'ClusterRole', metadata: { name: 'netatlas-reader', labels: { 'helm.sh/chart': 'kubescape-operator-1.30.2' } }, rules: RULES.reader } },
    { action: 'stop', reason: 'ClusterRole netatlas-reader in atlas-b-added was not made by netatlas. Delete it, or list this cluster in values with a login you made.' },
  ],
  [
    'an object with no label stops the setup',
    SERVICE_ACCOUNT,
    { type: 'ok', status: 200, body: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'netatlas', namespace: 'netatlas-access' } } },
    { action: 'stop', reason: 'ServiceAccount netatlas in atlas-b-added was not made by netatlas. Delete it, or list this cluster in values with a login you made.' },
  ],
  ['a Namespace with no label is used as it is', NAMESPACE, { type: 'ok', status: 200, body: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'netatlas-access' } } }, { action: 'use' }],
  ['a Namespace whose create answered 409 is used', NAMESPACE, { type: 'status', status: 409 }, { action: 'use' }],
  [
    'a 403 to the read of an object stops the setup',
    SERVICE_ACCOUNT,
    { type: 'status', status: 403 },
    { action: 'stop', reason: 'the pasted kubeconfig may not get ServiceAccount netatlas in atlas-b-added. Paste one with cluster-admin, or the rights docs/clusters.md lists.' },
  ],
  [
    "a 403 to the Namespace's create stops the setup",
    NAMESPACE,
    { type: 'status', status: 403 },
    { action: 'stop', reason: 'the pasted kubeconfig may not create Namespace netatlas-access in atlas-b-added. Paste one with cluster-admin, or the rights docs/clusters.md lists.' },
  ],
])('%s', (_name, obj, found, expected) => {
  expect(decideObject('atlas-b-added', obj, found)).toStrictEqual(expected);
});

/** A body of exactly `bytes` bytes: BODY as JSON, then spaces, which JSON allows after a value. */
const bodyOfBytes = (bytes: number): string => JSON.stringify(BODY).padEnd(bytes, ' ');
/** A record of atlas-b-added, set up earlier for `server`. */
const addedFor = (server: string): AddedRecord => ({ server, caData: SETUP_CA, token: 'token-under-test', mode: 'writer', rules: RULES_HASH, version: '0.5.0', at: '2026-11-29T12:00:00.000Z' });

// Refused before a step runs: the Host check before the body is read, then the body, then the name. None of these
// connects to anything.
it.each<[string, Request, DepsOptions, number, unknown]>([
  [
    'a Host netatlas does not answer to, before the body is read',
    setupRequest(undefined, { host: 'other.example', raw: bodyOfBytes(262_145) }),
    {},
    421,
    { message: 'netatlas does not answer to other.example.' },
  ],
  ['a body that is not application/json', setupRequest(BODY, { contentType: 'text/plain' }), {}, 415, { message: 'netatlas takes the kubeconfig as application/json.' }],
  ['a body of 262,145 bytes', setupRequest(undefined, { raw: bodyOfBytes(262_145) }), {}, 413, { message: 'The request is larger than netatlas takes.' }],
  ['a body that is not JSON', setupRequest(undefined, { raw: '{' }), {}, 400, { message: 'The request needs a name and a kubeconfig.' }],
  ['a body without a name', setupRequest({ kubeconfig: BODY.kubeconfig }), {}, 400, { message: 'The request needs a name and a kubeconfig.' }],
  ['a body without a kubeconfig', setupRequest({ name: 'atlas-b-added' }), {}, 400, { message: 'The request needs a name and a kubeconfig.' }],
  ['a kubeconfig that is not text', setupRequest({ name: 'atlas-b-added', kubeconfig: 5 }), {}, 400, { message: 'The request needs a name and a kubeconfig.' }],
  [
    'a name with capital letters',
    setupRequest({ ...BODY, name: 'Atlas-B' }),
    {},
    400,
    { message: "A cluster name is a DNS label: lower case letters, digits and '-', at most 63 characters." },
  ],
  [
    'a name of 64 characters',
    setupRequest({ ...BODY, name: 'a'.repeat(64) }),
    {},
    400,
    { message: "A cluster name is a DNS label: lower case letters, digits and '-', at most 63 characters." },
  ],
  ['the name of a cluster in the values', setupRequest({ ...BODY, name: 'local' }), {}, 409, { message: 'netatlas already reads a cluster named local from its values.' }],
  [
    'the name of a cluster set up for another server',
    setupRequest(BODY),
    { added: { 'atlas-b-added': addedFor('https://172.18.0.9:6443') } },
    409,
    { message: 'atlas-b-added is set up for 172.18.0.9. Remove it first to set it up with another server.' },
  ],
])('refuses %s, connecting to nothing', async (_name, request, options, expectedStatus, expectedBody) => {
  const cluster = fakeCluster();
  const f = fakeSetupDeps({ cluster, ...options });

  const response = await setupResponse(request, signedIn, f.deps);

  expect([response.status, await bodyOf(response), f.calls().length, cluster.connects()]).toStrictEqual([expectedStatus, expectedBody, 0, 0]);
});

const KUBE_SYSTEM = '{"step":"get Namespace kube-system","status":200}';
const CREATED = [
  '{"step":"create Namespace netatlas-access","status":201}',
  '{"step":"create ServiceAccount netatlas in netatlas-access","status":201}',
  '{"step":"create Secret netatlas-token in netatlas-access","status":201}',
  '{"step":"create ClusterRole netatlas-reader","status":201}',
  '{"step":"create ClusterRoleBinding netatlas-reader","status":201}',
];
const WRITER_CREATED = ['{"step":"create ClusterRole netatlas-writer","status":201}', '{"step":"create ClusterRoleBinding netatlas-writer","status":201}'];
const CHECKED = [
  '{"step":"get Secret netatlas-token in netatlas-access","status":200}',
  '{"step":"create SelfSubjectReview","status":201}',
  '{"step":"create SelfSubjectAccessReview list pods","status":201}',
  '{"step":"create SelfSubjectAccessReview get secrets","status":201}',
  '{"step":"create SelfSubjectAccessReview list secrets","status":201}',
  '{"step":"create SelfSubjectAccessReview watch secrets","status":201}',
  '{"step":"create SelfSubjectAccessReview update networkpolicies","status":201}',
];
const RECORDED = '{"step":"patch Secret t-clusters in default","status":200}';
const SET_UP = '{"result":"set up"}';
const text = (lines: readonly string[]): string => `${lines.join('\n')}\n`;

// The whole setup in writer: one line per step as it happens, the record of netatlas's own token, the start of the
// cluster's reads and one log line. The checks of the new account ask cluster-wide, with no namespace, so a grant in one
// namespace is not mistaken for none.
it("sets a cluster up in writer, one line per step, keeping only netatlas's own token", async () => {
  const cluster = fakeCluster();
  const f = fakeSetupDeps({ cluster });

  const response = await setupResponse(setupRequest(BODY), signedIn, f.deps);
  const body = await response.text();

  expect({
    status: response.status,
    headers: [response.headers.get('content-type'), response.headers.get('cache-control'), response.headers.get('x-accel-buffering')],
    body,
    records: f.records,
    starts: f.starts,
    logs: f.logs,
    reviews: reviewsIn(cluster.calls),
    leaks: [body, ...f.logs, ...printed].filter((line) => MARKERS.test(line)),
  }).toStrictEqual({
    status: 200,
    headers: ['application/x-ndjson; charset=utf-8', 'no-store', 'no'],
    body: text([KUBE_SYSTEM, ...CREATED, ...WRITER_CREATED, ...CHECKED, RECORDED, SET_UP]),
    records: [['atlas-b-added', RECORD]],
    starts: [['atlas-b-added', RECORD]],
    logs: [`cluster {"event":"set-up","cluster":"atlas-b-added","server":"h","session":"${tag}"}`],
    reviews: ['list pods', 'get secrets', 'list secrets', 'watch secrets', 'update networking.k8s.io/networkpolicies'],
    leaks: [],
  });
});

/** A Namespace netatlas-access that someone made before netatlas: it has no label of netatlas's. */
const THEIR_NAMESPACE = { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'netatlas-access', labels: { team: 'platform' } } };

// Other ways a setup ends with `set up`. A paste whose user runs a program sets up with a token pasted in the box; with
// no inCluster entry the own-cluster check is skipped; a cluster set up before for the same server is set up again; a
// body of exactly 262,144 bytes is read; and a Namespace someone else made is used and never changed.
it.each<[string, Request, DepsOptions, FakeClusterOptions, After, unknown]>([
  [
    'a paste that runs a program, with a token in the box',
    setupRequest({
      ...BODY,
      kubeconfig: pastedKubeconfig({ user: ['exec:', '  apiVersion: client.authentication.k8s.io/v1beta1', '  command: /usr/local/bin/aws', '  args: [eks, get-token, --cluster-name, prod]'] }),
      token: 'paste-under-test',
    }),
    {},
    {},
    () => null,
    null,
  ],
  ['no inCluster entry', setupRequest(BODY), { own: null }, {}, () => null, null],
  ['a cluster set up before for the same server', setupRequest(BODY), { added: { 'atlas-b-added': addedFor('https://h:6443') } }, {}, () => null, null],
  ['a body of exactly 262,144 bytes', setupRequest(undefined, { raw: bodyOfBytes(262_144) }), {}, {}, () => null, null],
  [
    'a Namespace someone else made, used as it is',
    setupRequest(BODY),
    {},
    { objects: { [PATHS.namespace]: THEIR_NAMESPACE } },
    (c) => [c.objects.get(PATHS.namespace), writesIn(c.calls).filter((w) => w.endsWith(PATHS.namespace))],
    [THEIR_NAMESPACE, []],
  ],
])('sets up with %s', async (_name, request, options, clusterOptions, after, expectedAfter) => {
  const cluster = fakeCluster(clusterOptions);
  const f = fakeSetupDeps({ cluster, ...options });

  const ran = await run(f, request);

  expect({ status: ran.status, results: ran.results, records: f.records.map(([name, r]) => [name, r?.token]), after: after(cluster, f.clock), leaks: ran.leaks }).toStrictEqual({
    status: 200,
    results: [SET_UP],
    records: [['atlas-b-added', 'token-under-test']],
    after: expectedAfter,
    leaks: [],
  });
});

// Refused before the setup connects anywhere: the paste is read field by field, and its server must pass the address
// check before any requester is built for it, so a refused paste or server makes no request at all.
it.each<[string, string, string]>([
  [
    'a paste that names a token file',
    pastedKubeconfig({ user: ['token-file: /var/run/secrets/kubernetes.io/serviceaccount/token'] }),
    '{"result":"setup failed: the kubeconfig names a file (token-file), which netatlas cannot read from its pod. Paste one with the data inline: kubectl config view --minify --flatten"}',
  ],
  [
    'a paste that runs a program, with no token in the box',
    pastedKubeconfig({ user: ['exec:', '  apiVersion: client.authentication.k8s.io/v1beta1', '  command: /usr/local/bin/aws', '  args: [eks, get-token, --cluster-name, prod]'] }),
    '{"result":"setup failed: the kubeconfig runs a program (aws) for its credential, which netatlas cannot run. Paste a token from it in the token box, or a kubeconfig with a token or a client certificate."}',
  ],
  ['a paste that is not YAML', '{', '{"result":"setup failed: the kubeconfig is not YAML netatlas can read."}'],
  [
    'a server on plain http',
    pastedKubeconfig({ server: 'http://api.example' }),
    '{"result":"setup failed: the server must be an https:// address with no user, password, query or fragment."}',
  ],
  [
    'a server written as a loopback address',
    pastedKubeconfig({ server: 'https://127.0.0.1:6443' }),
    '{"result":"setup failed: https://127.0.0.1:6443 is a loopback or metadata address, which netatlas never connects to."}',
  ],
])('stops at %s, connecting to nothing', async (_name, kubeconfig, expected) => {
  const cluster = fakeCluster();
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f, setupRequest({ ...BODY, kubeconfig }));

  expect([ran.status, ran.results, f.calls().length, cluster.connects(), f.records, ran.leaks]).toStrictEqual([200, [expected], 0, 0, [], []]);
});

/** A netatlas-token made in advance with the setup's label, for another account, holding that account's token. */
const THEIR_TOKEN = {
  apiVersion: 'v1',
  kind: 'Secret',
  type: 'kubernetes.io/service-account-token',
  metadata: { name: 'netatlas-token', namespace: 'netatlas-access', labels: SETUP_LABELS, annotations: { 'kubernetes.io/service-account.name': 'other' } },
  data: { token: Buffer.from('token-under-test').toString('base64') },
};
/** A ClusterRole and ClusterRoleBinding netatlas-writer, binding netatlas's account, with `labels`. */
const writerObjects = (labels: Record<string, string> | undefined) => ({
  [PATHS.writerRole]: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name: 'netatlas-writer', ...(labels ? { labels } : {}) }, rules: RULES.writer },
  [PATHS.writerBinding]: {
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind: 'ClusterRoleBinding',
    metadata: { name: 'netatlas-writer', ...(labels ? { labels } : {}) },
    roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'netatlas-writer' },
    subjects: ACCOUNT,
  },
});
const VIEWER = { ...SETTINGS, mode: 'viewer' as const };
const writerWrites = (c: FakeCluster): string[] => writesIn(c.calls).filter((w) => w.includes('netatlas-writer'));

// Stops once it has connected: what it found in the cluster, or in its new account, is not what netatlas may use. None
// keeps a record or starts reading; each logs one setup-failed line naming the session, and gives its name back.
it.each<[string, DepsOptions, FakeClusterOptions, string, After, unknown]>([
  [
    "netatlas's own cluster, whose kube-system has the UID the pod's account reads",
    { own: fakeOwn('uid-of-atlas-b') },
    {},
    "setup failed: this is netatlas's own cluster, which netatlas reads as local.",
    (c) => writesIn(c.calls),
    [],
  ],
  [
    'a paste that may not read kube-system',
    {},
    { answers: { [`GET ${PATHS.kubeSystem}`]: { type: 'status', status: 403 } } },
    'setup failed: the pasted kubeconfig may not get Namespace kube-system in atlas-b-added. Paste one with cluster-admin, or the rights docs/clusters.md lists.',
    (c) => writesIn(c.calls),
    [],
  ],
  // Without its own kube-system, netatlas cannot tell whether the paste is its own cluster, so it changes nothing.
  [
    "netatlas's own account refused its own kube-system",
    { own: fakeOwn('uid-of-atlas-a', 'local', { type: 'status', status: 403 }) },
    {},
    'setup failed: netatlas cannot reach local from its pod: the API server answered 403.',
    (c) => writesIn(c.calls),
    [],
  ],
  [
    "netatlas's own account with no answer for its own kube-system",
    { own: fakeOwn('uid-of-atlas-a', 'local', { type: 'failed', reason: 'the API server stopped answering' }) },
    {},
    'setup failed: netatlas cannot reach local from its pod: the API server stopped answering.',
    (c) => writesIn(c.calls),
    [],
  ],
  [
    'a ServiceAccount netatlas someone else made',
    {},
    { objects: { [PATHS.serviceAccount]: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'netatlas', namespace: 'netatlas-access' } } } },
    'setup failed: ServiceAccount netatlas in atlas-b-added was not made by netatlas. Delete it, or list this cluster in values with a login you made.',
    (c) => writesIn(c.calls).filter((w) => w.includes('serviceaccounts')),
    [],
  ],
  [
    'a paste that may not create the ServiceAccount',
    {},
    { answers: { [`POST ${PATHS.namespace}/serviceaccounts`]: { type: 'status', status: 403 } } },
    'setup failed: the pasted kubeconfig may not create ServiceAccount netatlas in atlas-b-added. Paste one with cluster-admin, or the rights docs/clusters.md lists.',
    () => null,
    null,
  ],
  // An answer no step expects is named by its status alone, never by its body.
  [
    'a 500 to the create of the ServiceAccount',
    {},
    { answers: { [`POST ${PATHS.namespace}/serviceaccounts`]: { type: 'status', status: 500 } } },
    'setup failed: netatlas cannot create ServiceAccount netatlas in atlas-b-added: the API server answered 500.',
    () => null,
    null,
  ],
  // A change made between the read and the write: the update carries the resourceVersion it read, and a 409 stops it.
  [
    'a 409 to the update of the reader role',
    {},
    {
      objects: { [PATHS.readerRole]: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name: 'netatlas-reader', labels: SETUP_LABELS }, rules: RULES.reader } },
      answers: { [`PUT ${PATHS.readerRole}`]: { type: 'status', status: 409 } },
    },
    'setup failed: netatlas cannot update ClusterRole netatlas-reader in atlas-b-added: the API server answered 409.',
    () => null,
    null,
  ],
  [
    'a netatlas-token annotated for another account',
    {},
    { objects: { [PATHS.token]: THEIR_TOKEN }, answers: { [`GET ${PATHS.token}`]: { type: 'ok', status: 200, body: THEIR_TOKEN } } },
    'setup failed: netatlas-token in atlas-b-added belongs to another account.',
    () => null,
    null,
  ],
  [
    'a token whose SelfSubjectReview names another account',
    {},
    { reviewedUser: 'system:serviceaccount:default:other' },
    'setup failed: netatlas-token in atlas-b-added belongs to another account.',
    () => null,
    null,
  ],
  // The API server chooses the token it fills in, so the token is held to what a header can carry, as a pasted one is.
  [
    'a filled token longer than 16 KiB',
    {},
    { filledToken: 'x'.repeat(16_385) },
    'setup failed: the token is longer than any Kubernetes token.',
    () => null,
    null,
  ],
  [
    'a filled token holding a character a header cannot carry',
    {},
    { filledToken: 'token-under test' },
    'setup failed: the token holds a character an Authorization header cannot carry.',
    () => null,
    null,
  ],
  ...(['get', 'list', 'watch'] as const).map((verb): [string, DepsOptions, FakeClusterOptions, string, After, unknown] => [
    `an account that may ${verb} Secrets through another binding`,
    {},
    { allows: [`${verb} secrets`] },
    "setup failed: netatlas's account in atlas-b-added may read Secrets through another binding (checked cluster-wide); netatlas will not use it.",
    () => null,
    null,
  ]),
  // A right netatlas's account must have, and lacks: it could not read the cluster, or in writer apply.
  [
    'an account that may not list pods',
    {},
    { refuses: ['list pods'] },
    "setup failed: netatlas's account in atlas-b-added may not list pods (checked cluster-wide).",
    () => null,
    null,
  ],
  [
    'an account in writer that may not update networkpolicies',
    {},
    { refuses: ['update networking.k8s.io/networkpolicies'] },
    "setup failed: netatlas's account in atlas-b-added may not update networkpolicies (checked cluster-wide).",
    () => null,
    null,
  ],
  [
    'a token Kubernetes never fills, after 30 waits of one second',
    {},
    { fillsToken: false },
    'setup failed: Kubernetes did not fill netatlas-token in atlas-b-added within 30 seconds.',
    (_c, clock) => clock.sleeps,
    Array.from({ length: 30 }, () => 1000),
  ],
  [
    'a viewer setup beside a netatlas-writer someone else made, which it leaves as it is',
    { settings: VIEWER },
    { objects: writerObjects(undefined) },
    "setup failed: netatlas's account in atlas-b-added may still change NetworkPolicies through another binding.",
    (c) => [writerWrites(c), c.objects.has(PATHS.writerRole), c.objects.has(PATHS.writerBinding)],
    [[], true, true],
  ],
])('stops at %s', async (_name, options, clusterOptions, expected, after, expectedAfter) => {
  const cluster = fakeCluster(clusterOptions);
  const f = fakeSetupDeps({ cluster, ...options });

  const ran = await run(f);
  const again = await nextSetupStatus();

  expect({ results: ran.results, records: f.records, starts: f.starts, logs: f.logs, after: after(cluster, f.clock), again, leaks: ran.leaks }).toStrictEqual({
    results: [JSON.stringify({ result: expected })],
    records: [],
    starts: [],
    logs: [failedLog()],
    after: expectedAfter,
    again: 200,
    leaks: [],
  });
});

// In viewer the setup takes back the write access an earlier writer setup gave: it deletes the netatlas-writer binding
// and role that carry its label, binding first, so the account never holds a binding to a role that is gone.
it('a viewer setup deletes the netatlas-writer binding and role it made', async () => {
  const cluster = fakeCluster({ objects: writerObjects(SETUP_LABELS) });
  const f = fakeSetupDeps({ cluster, settings: VIEWER });

  const ran = await run(f);

  expect({
    text: ran.text,
    left: [cluster.objects.has(PATHS.writerRole), cluster.objects.has(PATHS.writerBinding)],
    record: f.records.map(([name, r]) => [name, r?.mode]),
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      KUBE_SYSTEM,
      ...CREATED,
      '{"step":"delete ClusterRoleBinding netatlas-writer","status":200}',
      '{"step":"delete ClusterRole netatlas-writer","status":200}',
      ...CHECKED,
      RECORDED,
      SET_UP,
    ]),
    left: [false, false],
    record: [['atlas-b-added', 'viewer']],
    leaks: [],
  });
});

const CHART = { 'helm.sh/chart': 'netatlas-0.5.0' };
const NOTE = '{"note":"upgrade the access release in atlas-b-added"}';
/**
 * What an access release of the chart made in a cluster, labelled by Helm and not by the setup: the Namespace (with no
 * label of netatlas's), the account, its token Secret, filled, and the reader role, holding `reader`, and its binding;
 * with `writer`, also a writer role holding `writer` and its binding. The bindings also name the release's group.
 */
function accessRelease(reader: unknown[], writer?: unknown[]): Record<string, unknown> {
  const role = (name: string, rules: unknown[]) => ({ apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name, labels: CHART }, rules });
  const binding = (name: string) => ({
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind: 'ClusterRoleBinding',
    metadata: { name, labels: CHART },
    roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name },
    subjects: [...ACCOUNT, { kind: 'Group', apiGroup: 'rbac.authorization.k8s.io', name: 'netatlas.dev:netatlas' }],
  });
  return {
    [PATHS.namespace]: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'netatlas-access' } },
    [PATHS.serviceAccount]: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'netatlas', namespace: 'netatlas-access', labels: CHART } },
    [PATHS.token]: {
      apiVersion: 'v1',
      kind: 'Secret',
      type: 'kubernetes.io/service-account-token',
      metadata: { name: 'netatlas-token', namespace: 'netatlas-access', labels: CHART, annotations: { 'kubernetes.io/service-account.name': 'netatlas' } },
      data: { token: Buffer.from('token-under-test').toString('base64') },
    },
    [PATHS.readerRole]: role('netatlas-reader', reader),
    [PATHS.readerBinding]: binding('netatlas-reader'),
    ...(writer === undefined ? {} : { [PATHS.writerRole]: role('netatlas-writer', writer), [PATHS.writerBinding]: binding('netatlas-writer') }),
  };
}
const USED = [
  KUBE_SYSTEM,
  '{"step":"use Namespace netatlas-access","status":409}',
  '{"step":"use ServiceAccount netatlas in netatlas-access","status":200}',
  '{"step":"use Secret netatlas-token in netatlas-access","status":200}',
  '{"step":"use ClusterRole netatlas-reader","status":200}',
];
const USED_READER_BINDING = '{"step":"use ClusterRoleBinding netatlas-reader","status":200}';
const USED_WRITER_ROLE = '{"step":"use ClusterRole netatlas-writer","status":200}';
const USED_WRITER_BINDING = '{"step":"use ClusterRoleBinding netatlas-writer","status":200}';
const MAY_NOT_UPDATE = `{"result":"setup failed: netatlas's account in atlas-b-added may not update networkpolicies (checked cluster-wide)."}`;

// What an access release of the chart made is used as it is. One that lacks a rule this release needs does not stop the
// setup: right after its step line comes one note, once per setup however many objects lack, and nothing of it is kept
// in the record. A writer role that lacks the networkpolicies rule then leaves the account without that right, which
// stops the setup. The fake grants by binding, so `refuses` says what the API server answers for a role without the rule.
it.each<[string, Record<string, unknown>, readonly string[], string, AddedRecord | null, 'set-up' | 'setup-failed']>([
  [
    'a reader role lacking a rule, whose checks all pass',
    accessRelease([RULES.reader[0]]),
    [],
    text([...USED, NOTE, USED_READER_BINDING, ...WRITER_CREATED, ...CHECKED, RECORDED, SET_UP]),
    RECORD,
    'set-up',
  ],
  [
    'a writer role lacking the networkpolicies rule',
    accessRelease(RULES.reader, []),
    ['update networking.k8s.io/networkpolicies'],
    text([...USED, USED_READER_BINDING, USED_WRITER_ROLE, NOTE, USED_WRITER_BINDING, ...CHECKED, MAY_NOT_UPDATE]),
    null,
    'setup-failed',
  ],
  [
    'both roles lacking a rule, with one note',
    accessRelease([RULES.reader[0]], []),
    ['update networking.k8s.io/networkpolicies'],
    text([...USED, NOTE, USED_READER_BINDING, USED_WRITER_ROLE, USED_WRITER_BINDING, ...CHECKED, MAY_NOT_UPDATE]),
    null,
    'setup-failed',
  ],
])('a writer setup over an access release of the chart with %s', async (_name, objects, refuses, expected, expectedRecord, event) => {
  const f = fakeSetupDeps({ cluster: fakeCluster({ objects, refuses }) });

  const ran = await run(f);
  const again = await nextSetupStatus();

  const kept = expectedRecord === null ? [] : [['atlas-b-added', expectedRecord]];
  expect({ text: ran.text, records: f.records, starts: f.starts, logs: f.logs, again, leaks: ran.leaks }).toStrictEqual({
    text: expected,
    records: kept,
    starts: kept,
    logs: [`cluster {"event":"${event}","cluster":"atlas-b-added","server":"h","session":"${tag}"}`],
    again: 200,
    leaks: [],
  });
});

// One setup per name and two at once for the install, so a flood of pastes cannot keep the pod connecting everywhere.
// Each refusal comes before the setup connects.
it('a second setup of a name being set up answers 409, and a third setup while two run answers 429', async () => {
  const first = heldSetup('atlas-b-added');
  await first.called;
  const sameName = fakeSetupDeps({ cluster: fakeCluster() });
  const sameNameAnswer = await setupResponse(setupRequest(BODY), signedIn, sameName.deps);
  const second = heldSetup('atlas-c-added');
  await second.called;
  const third = fakeSetupDeps({ cluster: fakeCluster() });
  const thirdAnswer = await setupResponse(setupRequest({ ...BODY, name: 'atlas-d-added' }), signedIn, third.deps);

  expect([
    [sameNameAnswer.status, await bodyOf(sameNameAnswer), sameName.calls().length],
    [thirdAnswer.status, await bodyOf(thirdAnswer), third.calls().length],
  ]).toStrictEqual([
    [409, { message: 'atlas-b-added is being set up.' }, 0],
    [429, { message: 'netatlas sets up two clusters at a time. Try again when one is done.' }, 0],
  ]);
});

// A browser that leaves the page aborts the request. The setup then gives its name back at once, even while it waits, keeps
// no record, and logs its failure, since it had made objects in the cluster; what it made stays labelled, so the next
// setup of the name updates it. The lines it sent before the abort show that each line is sent as its step happens.
it('a setup aborted while it waits for its token gives its name back at once, keeps no record and logs its failure; the next setup updates what it made', async () => {
  const cluster = fakeCluster({ fillsToken: false });
  const held = heldSleep();
  const controller = new AbortController();
  running.push({ controller, release: held.release });
  const aborted = fakeSetupDeps({ cluster, sleep: held.sleep });
  const answer = setupResponse(setupRequest(BODY, { signal: controller.signal }), signedIn, aborted.deps);
  await held.called;
  const response = await Promise.race([answer, macrotask('no answer while the setup runs' as const)]);
  const sent = typeof response === 'string' ? response : await linesSoFar(response);
  const callsAtAbort = aborted.calls().length;

  controller.abort();
  cluster.fillTokens();
  const next = fakeSetupDeps({ cluster });
  const nextAnswer = await setupResponse(setupRequest({ ...BODY, name: 'atlas-b-added' }), signedIn, next.deps);
  const nextText = await nextAnswer.text();
  held.release();
  // The aborted setup's fakes answer at once, so whatever it does after its wait has run before this macrotask.
  await macrotask(null);

  expect({
    sent,
    callsAfterAbort: aborted.calls().slice(callsAtAbort),
    abortedRecords: aborted.records,
    abortedLogs: aborted.logs,
    next: [nextAnswer.status, nextText],
    nextRecords: next.records.map(([name]) => name),
  }).toStrictEqual({
    sent: [KUBE_SYSTEM, ...CREATED, ...WRITER_CREATED],
    callsAfterAbort: [],
    abortedRecords: [],
    abortedLogs: [failedLog()],
    next: [
      200,
      text([
        KUBE_SYSTEM,
        '{"step":"use Namespace netatlas-access","status":409}',
        '{"step":"update ServiceAccount netatlas in netatlas-access","status":200}',
        '{"step":"update Secret netatlas-token in netatlas-access","status":200}',
        '{"step":"update ClusterRole netatlas-reader","status":200}',
        '{"step":"update ClusterRoleBinding netatlas-reader","status":200}',
        '{"step":"update ClusterRole netatlas-writer","status":200}',
        '{"step":"update ClusterRoleBinding netatlas-writer","status":200}',
        ...CHECKED,
        RECORDED,
        SET_UP,
      ]),
    ],
    nextRecords: ['atlas-b-added'],
  });
});

// A request can be aborted before its setup connects anywhere. The setup then makes no request and logs nothing, since
// it did nothing in any cluster, and its name can be used again. What it answers is not read by anyone, so the row does not pin it.
it('a request aborted before its setup connects makes no request, logs nothing, keeps no record and gives its name back', async () => {
  const controller = new AbortController();
  controller.abort();
  const cluster = fakeCluster();
  const f = fakeSetupDeps({ cluster });

  await setupResponse(setupRequest(BODY, { signal: controller.signal }), signedIn, f.deps).then(
    // Read as a browser would read it: a setup that went on anyway would now run to its end.
    (response: Response) => void response.text().catch(() => undefined),
    () => undefined,
  );
  // The fakes answer at once and fill the token at its create, so a setup that went on has ended before this macrotask.
  await macrotask(null);

  expect({ calls: f.calls().length, connects: cluster.connects(), logs: f.logs, records: f.records, again: await nextSetupStatus() }).toStrictEqual({
    calls: 0,
    connects: 0,
    logs: [],
    records: [],
    again: 200,
  });
});

// The whole setup has 60 seconds on its clock. One slow step past that ends it with its sentence, before the record,
// and gives its name back.
it('a setup whose clock passes 60 seconds ends with its sentence, keeps no record and gives its name back', async () => {
  const clock = fakeClock();
  const cluster = fakeCluster({
    before: (call) => {
      if (call.path === PATHS.selfSubjectReviews) clock.advance(61_000);
    },
  });
  const f = fakeSetupDeps({ cluster, clock });

  const ran = await run(f);
  const again = await nextSetupStatus();

  expect({ results: ran.results, records: f.records, logs: f.logs, again, leaks: ran.leaks }).toStrictEqual({
    results: ['{"result":"setup failed: the setup took longer than 60 seconds."}'],
    records: [],
    logs: [failedLog()],
    again: 200,
    leaks: [],
  });
});

// The record is the last step: one netatlas cannot keep ends the setup with its sentence, and nothing starts reading.
it('a record the API server refuses to keep stops the setup, starts nothing and gives its name back', async () => {
  const f = fakeSetupDeps({ cluster: fakeCluster(), patchAnswer: { type: 'status', status: 403 } });

  const ran = await run(f);
  const again = await nextSetupStatus();

  expect({ results: ran.results, tried: f.records.map(([name]) => name), starts: f.starts, logs: f.logs, again, leaks: ran.leaks }).toStrictEqual({
    results: ['{"result":"setup failed: netatlas could not keep the record of atlas-b-added in t-clusters: the API server answered 403."}'],
    tried: ['atlas-b-added'],
    starts: [],
    logs: [failedLog()],
    again: 200,
    leaks: [],
  });
});

/**
 * A reader role an earlier setup made, which someone has since labelled and annotated, with a rule fewer than the plan
 * and an aggregationRule, which would have the control plane write the rules of every ClusterRole it selects over the
 * planned ones (Kubernetes' RBAC docs, "Aggregated ClusterRoles").
 */
const EARLIER_ROLE = {
  apiVersion: 'rbac.authorization.k8s.io/v1',
  kind: 'ClusterRole',
  metadata: {
    name: 'netatlas-reader',
    resourceVersion: '41',
    labels: { ...SETUP_LABELS, team: 'platform' },
    annotations: { 'netatlas.dev/set-up-by': 'u.other', note: 'kept' },
  },
  aggregationRule: { clusterRoleSelectors: [{ matchLabels: { 'rbac.authorization.k8s.io/aggregate-to-admin': 'true' } }] },
  rules: [RULES.reader[0]],
};
/** The token Secret an earlier setup made, as Kubernetes filled it. */
const FILLED = {
  token: Buffer.from('token-under-test').toString('base64'),
  'ca.crt': SETUP_CA,
  namespace: Buffer.from('netatlas-access').toString('base64'),
};
const EARLIER_TOKEN = {
  apiVersion: 'v1',
  kind: 'Secret',
  type: 'kubernetes.io/service-account-token',
  metadata: {
    name: 'netatlas-token',
    namespace: 'netatlas-access',
    resourceVersion: '7',
    labels: SETUP_LABELS,
    annotations: { 'kubernetes.io/service-account.name': 'netatlas', 'kubernetes.io/service-account.uid': 'uid-of-the-account' },
  },
  data: FILLED,
};

// An update keeps the object's metadata as it was read: the resourceVersion it was read with, so a change made since
// fails, and the labels and annotations it had, with the plan's set over them, so a label someone added stays, and so
// does Kubernetes' own service-account.uid on the token Secret. The token Secret keeps the data Kubernetes filled in.
// Every other field comes from the plan alone, so one the plan does not have, such as the earlier role's
// aggregationRule, is not sent.
it("an update keeps the object's metadata with the plan's labels and annotations over it, the token Secret's data, and sends no field the plan lacks", async () => {
  const cluster = fakeCluster({ objects: { [PATHS.readerRole]: EARLIER_ROLE, [PATHS.token]: EARLIER_TOKEN } });

  const ran = await run(fakeSetupDeps({ cluster }));

  expect({ results: ran.results, puts: cluster.calls.filter((c) => c.method === 'PUT').map((c) => [c.path, c.body]) }).toStrictEqual({
    results: [SET_UP],
    puts: [
      [
        PATHS.token,
        {
          apiVersion: 'v1',
          kind: 'Secret',
          type: 'kubernetes.io/service-account-token',
          metadata: {
            name: 'netatlas-token',
            namespace: 'netatlas-access',
            resourceVersion: '7',
            labels: SETUP_LABELS,
            annotations: {
              'kubernetes.io/service-account.name': 'netatlas',
              'kubernetes.io/service-account.uid': 'uid-of-the-account',
              'netatlas.dev/set-up-by': 't.default',
            },
          },
          data: FILLED,
        },
      ],
      [
        PATHS.readerRole,
        {
          apiVersion: 'rbac.authorization.k8s.io/v1',
          kind: 'ClusterRole',
          metadata: {
            name: 'netatlas-reader',
            resourceVersion: '41',
            labels: { 'app.kubernetes.io/managed-by': 'netatlas-setup', team: 'platform' },
            annotations: { 'netatlas.dev/set-up-by': 't.default', note: 'kept' },
          },
          rules: RULES.reader,
        },
      ],
    ],
  });
});

/** RECORD without `key`, as JSON. */
const recordWithout = (key: keyof AddedRecord): string => JSON.stringify(Object.fromEntries(Object.entries(RECORD).filter(([k]) => k !== key)));

// A kept record as <release>-clusters holds it, read back: anything that is not a whole record is no record, so a
// damaged key never becomes a cluster netatlas reads with half a login.
it.each<[string, string, AddedRecord | undefined]>([
  ['a whole record', JSON.stringify(RECORD), RECORD],
  ['a whole record in viewer', JSON.stringify({ ...RECORD, mode: 'viewer' }), { ...RECORD, mode: 'viewer' }],
  ['text that is not JSON', '{"server":', undefined],
  ...(['server', 'caData', 'token', 'mode', 'rules', 'version', 'at'] as const).map((key): [string, string, undefined] => [`a record without ${key}`, recordWithout(key), undefined]),
  ['a record whose mode is access', JSON.stringify({ ...RECORD, mode: 'access' }), undefined],
])('recordOf reads %s', (_name, json, expected) => {
  expect(recordOf(json)).toStrictEqual(expected);
});

const ISTIO = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };
const ATLAS_B: ClusterConfig = { name: 'atlas-b', server: 'https://h:6443', ca: { data: SETUP_CA }, login: { type: 'token', tokenFile: '/var/run/atlas-b/token' }, istio: ISTIO };
const HOME: ClusterConfig = { name: 'home', login: { type: 'inCluster' }, istio: ISTIO };

// The server's own account in a setup is its inCluster entry's, named as the store names it; with none, the own-cluster
// check is skipped.
it.each<[string, ClusterConfig[], string | null]>([
  ['the name of its inCluster entry', [ATLAS_B, HOME], 'home'],
  ['nothing when the store lists no inCluster entry', [ATLAS_B], null],
])("the server's own account for a setup carries %s", (_name, clusters, expected) => {
  registry.clusters = clusters;

  const own = setupDepsFor(signedIn).own;

  expect(own === null ? null : own.name).toBe(expected);
});

it.each<[string, boolean]>([
  ['atlas-b', true],
  ['atlas-b-added', false],
])('the server reads %s from its values: %s', (name, expected) => {
  registry.clusters = [ATLAS_B, HOME];

  expect(setupDepsFor(signedIn).listed(name)).toBe(expected);
});

// Before start() has made the store, netatlas cannot tell whether a pasted cluster is its own (setupDepsFor reads its
// own cluster from the store), so a setup answers 503 starting, as GET /api/clusters does then, and asks no cluster
// anything. The Add cluster page shows an answer's message, so this one carries one beside its status. The row's
// request leaves at once, as a browser that closes the page does, should a setup start anyway.
it('a setup before start() has made the store answers 503 starting with a message the page shows, and asks no cluster anything', async () => {
  requested.length = 0;
  const leave = new AbortController();

  const answer = await setupResponse(setupRequest(BODY, { signal: leave.signal }), signedIn, setupDepsFor(signedIn));
  leave.abort();

  expect({ status: answer.status, body: await answer.text(), asked: requested.length }).toStrictEqual({
    status: 503,
    body: '{"status":"starting","message":"netatlas is starting. Try again in a moment."}',
    asked: 0,
  });
});

// The server's deps, as the route builds them: the rules come from the two files beside settings.json, parsed, so a
// comment in them changes nothing.
it('the server reads the rules from reader-rules.yaml and writer-rules.yaml beside its settings', () => {
  expect(setupDepsFor(signedIn).rules).toStrictEqual(RULES);
});

// The record goes into t-clusters with netatlas's own account, as a JSON merge patch of the cluster's one key, so two
// setups never overwrite each other and the rest of the Secret stays as Helm made it. A null record removes the key.
it.each<[string, AddedRecord | null, unknown]>([
  ['a record', RECORD, RECORD],
  ['no record', null, null],
])('the server patches %s into t-clusters as a merge patch of its one key', async (_name, r, expected) => {
  requested.length = 0;

  const answer = await setupDepsFor(signedIn).patchRecord('atlas-b-added', r);

  const [method, path, o] = (requested[0] ?? []) as [string, string, { body?: { data?: Record<string, string | null> }; contentType?: string }];
  const data = o?.body?.data ?? {};
  const kept = data['atlas-b-added'];
  expect({
    calls: requested.length,
    method,
    path,
    keys: Object.keys(data),
    value: typeof kept === 'string' ? (JSON.parse(Buffer.from(kept, 'base64').toString('utf8')) as unknown) : kept,
    contentType: o?.contentType,
    answer,
  }).toStrictEqual({
    calls: 1,
    method: 'PATCH',
    path: '/api/v1/namespaces/default/secrets/t-clusters',
    keys: ['atlas-b-added'],
    value: expected,
    contentType: 'application/merge-patch+json',
    answer: { type: 'ok', status: 200, body: { kind: 'Secret' } },
  });
});
