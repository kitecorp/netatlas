import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { POST as signInPOST } from '@/app/api/session/route';
import { setupNote } from './added';
import type { KubeAnswer, KubeRequester } from './kube-request';
import type { ClusterConfig } from './registry';
import { bodyOf, cookieOf, SETTINGS, signInRequest, tagOf, withSession } from './session.fixture';
import { decideObject, plannedObjects, rulesHash, setupResponse, type AddedRecord, type SetupObject } from './setup';
import { setupDepsFor } from './setup-deps';
import {
  fakeCluster,
  fakeOwn,
  fakeClock,
  fakeSetupDeps,
  NETATLAS_USER,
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
import { requireSession, type SignedIn } from './signed-in';

// Before any module loads: the session routes read the settings NETATLAS_SETTINGS_FILE names, and setupDepsFor reads
// the four rules files beside them, as the chart mounts all five from netatlas's ConfigMap into /etc/netatlas.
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
// The registry's clusters here are the values' entries, so the login a name is listed with is its entry's.
vi.mock('./start', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./start')>()),
  registeredCluster: (name: string) => registry.clusters?.find((c) => c.name === name),
  listedLogin: (name: string) => registry.clusters?.find((c) => c.name === name)?.login.type,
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

const MARKERS = /paste-under-test|token-under-test|tr-token/;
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
 * A fake cluster's options that hold the answer to its first TokenRequest until `release`; every other request answers
 * at once. `called` settles once that TokenRequest was sent.
 */
function heldTokenRequest(): { options: Pick<FakeClusterOptions, 'before' | 'hold'>; called: Promise<void>; release(): void } {
  const called = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  let holding = false;
  return {
    called: called.promise,
    release: () => released.resolve(),
    options: {
      before: (call) => {
        if (call.path === PATHS.tokenRequest) called.resolve();
      },
      hold: (call) => {
        if (holding || call.path !== PATHS.tokenRequest) return undefined;
        holding = true;
        return released.promise;
      },
    },
  };
}

/**
 * Starts a setup of `name` whose TokenRequest is never answered while the row runs, so it holds its name; it ends after
 * the row. Its answer is read in the background, as a browser reads it. `waits` settles once the setup waits for its
 * TokenRequest's answer, or once its answer ended without one, saying which.
 */
function heldSetup(name: string): { waits: Promise<string> } {
  const held = heldTokenRequest();
  const controller = new AbortController();
  running.push({ controller, release: held.release });
  const f = fakeSetupDeps({ cluster: fakeCluster(held.options) });
  const answer = setupResponse(setupRequest({ ...BODY, name }, { signal: controller.signal }), signedIn, f.deps);
  const ended = answer.then((r: Response) => r.text()).catch(() => undefined);
  return { waits: Promise.race([held.called.then(() => 'waiting for its token'), ended.then(() => 'ended without asking for a token')]) };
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
  // The one rule that lets the account make tokens of itself, by its own name, so the token netatlas keeps can expire.
  {
    kind: 'Role',
    name: 'netatlas-renew',
    namespace: 'netatlas-access',
    body: {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'Role',
      metadata: { name: 'netatlas-renew', namespace: 'netatlas-access', labels: SETUP_LABELS, annotations: SET_UP_BY },
      rules: [{ apiGroups: [''], resources: ['serviceaccounts/token'], verbs: ['create'], resourceNames: ['netatlas'] }],
    },
  },
  {
    kind: 'RoleBinding',
    name: 'netatlas-renew',
    namespace: 'netatlas-access',
    body: {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'RoleBinding',
      metadata: { name: 'netatlas-renew', namespace: 'netatlas-access', labels: SETUP_LABELS, annotations: SET_UP_BY },
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'netatlas-renew' },
      subjects: ACCOUNT,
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
  // The log of the node agent, in Kubescape's namespace only: a Role there, never a ClusterRole, because the log of every
  // other application may hold anything.
  {
    kind: 'Role',
    name: 'netatlas-logs',
    namespace: 'kubescape',
    body: {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'Role',
      metadata: { name: 'netatlas-logs', namespace: 'kubescape', labels: SETUP_LABELS, annotations: SET_UP_BY },
      rules: [{ apiGroups: [''], resources: ['pods/log'], verbs: ['get'] }],
    },
  },
  {
    kind: 'RoleBinding',
    name: 'netatlas-logs',
    namespace: 'kubescape',
    body: {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'RoleBinding',
      metadata: { name: 'netatlas-logs', namespace: 'kubescape', labels: SETUP_LABELS, annotations: SET_UP_BY },
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'netatlas-logs' },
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
const [NAMESPACE, SERVICE_ACCOUNT, , , READER_ROLE, , LOGS_ROLE, LOGS_BINDING, WRITER_ROLE] = PLANNED as [
  SetupObject,
  SetupObject,
  SetupObject,
  SetupObject,
  SetupObject,
  SetupObject,
  SetupObject,
  SetupObject,
  SetupObject,
];
/** Where each object of PLANNED is, in its order. */
const PLANNED_PATHS = [
  PATHS.namespace,
  PATHS.serviceAccount,
  PATHS.renewRole,
  PATHS.renewBinding,
  PATHS.readerRole,
  PATHS.readerBinding,
  PATHS.logsRole,
  PATHS.logsBinding,
  PATHS.writerRole,
  PATHS.writerBinding,
];
/** What an earlier writer setup left in a cluster with no access release: every object of PLANNED, by its path. */
const EARLIER_SETUP: Record<string, unknown> = Object.fromEntries(PLANNED_PATHS.map((path, i) => [path, PLANNED[i]?.body]));
/** `obj` with the labels `labels` in place of its own. */
const relabelled = (obj: unknown, labels: Record<string, string>): unknown => {
  const o = obj as { metadata: Record<string, unknown> };
  return { ...o, metadata: { ...o.metadata, labels } };
};
/** The label an access release of the chart gives its objects, as Helm writes it. */
const CHART_LABEL = { 'helm.sh/chart': 'netatlas-0.15.0' };

// The account is bound by name only: netatlas reads an added cluster with that ServiceAccount's token, so the group of
// an access release is never bound here. No token Secret: netatlas asks the cluster for a token that expires. viewer
// gets no writer role or binding. The log Role and its binding sit in Kubescape's namespace, the one the settings name.
it.each<[string, 'writer' | 'viewer', SetupObject[]]>([
  ['writer', 'writer', PLANNED],
  ['viewer', 'viewer', PLANNED.slice(0, 8)],
])('the objects a setup in %s plans, in their order', (_name, mode, expected) => {
  expect(plannedObjects(mode, RULES, 't.default', 'kubescape')).toStrictEqual(expected);
});

// A later change of the renew or the log rule asks for a new setup, as a change of the other two does. The hash of the
// first three lists alone, which a record of a release without the log rules keeps, is another (setup.fixture.ts).
it('the rules hash is the SHA-256 of the four rule lists as JSON', () => {
  expect(rulesHash(RULES.reader, RULES.writer, RULES.renew, RULES.logs)).toBe(RULES_HASH);
});

const madeByChart = (rules: unknown[]): KubeAnswer => ({
  type: 'ok',
  status: 200,
  body: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name: 'netatlas-reader', labels: { 'helm.sh/chart': 'netatlas-0.5.0' } }, rules },
});

// What the setup does with an object it finds depends on who owns netatlas's objects in the cluster. Where the setup owns
// them, it changes only what carries its own label, uses what an access release of this chart made, and stops at
// anything else. Where an access release made netatlas's account, the release owns them all: the setup makes nothing,
// deletes what an earlier setup made there, since Helm refuses to take over an object of another owner and the
// release's upgrade would stop at it, and still stops at what neither made. A 403 names the verb the paste lacks.
it.each<[string, SetupObject, KubeAnswer, 'setup' | 'release', ReturnType<typeof decideObject>]>([
  ['an absent object is created', SERVICE_ACCOUNT, { type: 'status', status: 404 }, 'setup', { action: 'create' }],
  [
    'an object with the setup label is updated',
    SERVICE_ACCOUNT,
    { type: 'ok', status: 200, body: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'netatlas', namespace: 'netatlas-access', labels: SETUP_LABELS } } },
    'setup',
    { action: 'update' },
  ],
  ['an object an access release of the chart made, with every rule, is used', READER_ROLE, madeByChart(RULES.reader), 'setup', { action: 'use' }],
  ['the same without the networkpolicies rule is used, lacking', READER_ROLE, madeByChart([RULES.reader[0]]), 'setup', { action: 'use', lacking: true }],
  [
    'an object of another chart stops the setup',
    READER_ROLE,
    { type: 'ok', status: 200, body: { kind: 'ClusterRole', metadata: { name: 'netatlas-reader', labels: { 'helm.sh/chart': 'kubescape-operator-1.30.2' } }, rules: RULES.reader } },
    'setup',
    { action: 'stop', reason: 'ClusterRole netatlas-reader in atlas-b-added was not made by netatlas. Delete it, or list this cluster in values with a login you made.' },
  ],
  [
    'an object with no label stops the setup',
    SERVICE_ACCOUNT,
    { type: 'ok', status: 200, body: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'netatlas', namespace: 'netatlas-access' } } },
    'setup',
    { action: 'stop', reason: 'ServiceAccount netatlas in atlas-b-added was not made by netatlas. Delete it, or list this cluster in values with a login you made.' },
  ],
  [
    'a Namespace with no label is used as it is',
    NAMESPACE,
    { type: 'ok', status: 200, body: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'netatlas-access' } } },
    'setup',
    { action: 'use' },
  ],
  ['a Namespace whose create answered 409 is used', NAMESPACE, { type: 'status', status: 409 }, 'setup', { action: 'use' }],
  [
    'a 403 to the read of an object stops the setup',
    SERVICE_ACCOUNT,
    { type: 'status', status: 403 },
    'setup',
    { action: 'stop', reason: 'the pasted kubeconfig may not get ServiceAccount netatlas in atlas-b-added. Paste one with cluster-admin, or the rights docs/clusters.md lists.' },
  ],
  [
    "a 403 to the Namespace's create stops the setup",
    NAMESPACE,
    { type: 'status', status: 403 },
    'setup',
    { action: 'stop', reason: 'the pasted kubeconfig may not create Namespace netatlas-access in atlas-b-added. Paste one with cluster-admin, or the rights docs/clusters.md lists.' },
  ],
  ['beside an access release, an absent object is skipped', WRITER_ROLE, { type: 'status', status: 404 }, 'release', { action: 'skip' }],
  [
    'beside an access release, an object with the setup label is deleted',
    WRITER_ROLE,
    { type: 'ok', status: 200, body: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name: 'netatlas-writer', labels: SETUP_LABELS }, rules: RULES.writer } },
    'release',
    { action: 'delete' },
  ],
  [
    'beside an access release, an object the release made is used',
    WRITER_ROLE,
    {
      type: 'ok',
      status: 200,
      body: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name: 'netatlas-writer', labels: { 'helm.sh/chart': 'netatlas-0.15.0' } }, rules: RULES.writer },
    },
    'release',
    { action: 'use' },
  ],
  ['beside an access release, an object the release made without the networkpolicies rule is used, lacking', READER_ROLE, madeByChart([RULES.reader[0]]), 'release', { action: 'use', lacking: true }],
  // A 403 read as absent would skip a leftover of an earlier setup, which would then stop the release's upgrade.
  [
    'beside an access release, a 403 to the read of an object stops the setup',
    WRITER_ROLE,
    { type: 'status', status: 403 },
    'release',
    { action: 'stop', reason: 'the pasted kubeconfig may not get ClusterRole netatlas-writer in atlas-b-added. Paste one with cluster-admin, or the rights docs/clusters.md lists.' },
  ],
  [
    'beside an access release, an object with no label stops the setup',
    WRITER_ROLE,
    { type: 'ok', status: 200, body: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRole', metadata: { name: 'netatlas-writer' }, rules: RULES.writer } },
    'release',
    { action: 'stop', reason: 'ClusterRole netatlas-writer in atlas-b-added was not made by netatlas. Delete it, or list this cluster in values with a login you made.' },
  ],
  ['beside an access release, a Namespace whose create answered 409 is used', NAMESPACE, { type: 'status', status: 409 }, 'release', { action: 'use' }],
])('%s', (_name, obj, found, owner, expected) => {
  expect(decideObject('atlas-b-added', obj, found, owner)).toStrictEqual(expected);
});

/** A body of exactly `bytes` bytes: BODY as JSON, then spaces, which JSON allows after a value. */
const bodyOfBytes = (bytes: number): string => JSON.stringify(BODY).padEnd(bytes, ' ');
/** A record of atlas-b-added, set up earlier for `server`. */
const addedFor = (server: string): AddedRecord => ({ ...RECORD, server });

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
const PASTE_REVIEW = '{"step":"create SelfSubjectReview for the pasted login","status":201}';
/** The objects a setup makes up to the reader role's binding, where the cluster has none of them. */
const READ_CREATED = [
  '{"step":"create Namespace netatlas-access","status":201}',
  '{"step":"create ServiceAccount netatlas in netatlas-access","status":201}',
  '{"step":"create Role netatlas-renew in netatlas-access","status":201}',
  '{"step":"create RoleBinding netatlas-renew in netatlas-access","status":201}',
  '{"step":"create ClusterRole netatlas-reader","status":201}',
  '{"step":"create ClusterRoleBinding netatlas-reader","status":201}',
];
/** The read of Kubescape's namespace that comes before the log Role: a Role in a namespace that is not there would fail. */
const KUBESCAPE_FOUND = '{"step":"get Namespace kubescape","status":200}';
const LOGS_CREATED = ['{"step":"create Role netatlas-logs in kubescape","status":201}', '{"step":"create RoleBinding netatlas-logs in kubescape","status":201}'];
const LOGS_UPDATED = ['{"step":"update Role netatlas-logs in kubescape","status":200}', '{"step":"update RoleBinding netatlas-logs in kubescape","status":200}'];
const CREATED = [...READ_CREATED, KUBESCAPE_FOUND, ...LOGS_CREATED];
const WRITER_CREATED = ['{"step":"create ClusterRole netatlas-writer","status":201}', '{"step":"create ClusterRoleBinding netatlas-writer","status":201}'];
/** The metadata-only read of an earlier release's token Secret, when there is none. */
const NO_OLD_SECRET = '{"step":"get Secret netatlas-token in netatlas-access","status":404}';
const TOKEN_MADE = '{"step":"create token of ServiceAccount netatlas in netatlas-access","status":201}';
/** The checks of netatlas's new token up to the one that asks whether it may make its own token, where a setup may stop. */
const RENEW_CHECKED = [
  '{"step":"create SelfSubjectReview","status":201}',
  '{"step":"create SelfSubjectAccessReview list pods","status":201}',
  '{"step":"create SelfSubjectAccessReview get secrets","status":201}',
  '{"step":"create SelfSubjectAccessReview list secrets","status":201}',
  '{"step":"create SelfSubjectAccessReview watch secrets","status":201}',
  '{"step":"create SelfSubjectAccessReview create serviceaccounts/token netatlas in netatlas-access","status":201}',
];
/** The last check, whether netatlas's account may change NetworkPolicies, which the writer note follows. */
const UPDATE_CHECK = '{"step":"create SelfSubjectAccessReview update networkpolicies","status":201}';
const CHECKED = [...RENEW_CHECKED, '{"step":"create SelfSubjectAccessReview create serviceaccounts/token","status":201}', UPDATE_CHECK];
const RECORDED = '{"step":"patch Secret t-clusters in default","status":200}';
const SET_UP = '{"result":"set up"}';
const text = (lines: readonly string[]): string => `${lines.join('\n')}\n`;
/** The questions netatlas's new token asks, in the fake's words: its own token by its name in netatlas-access, and any token. */
const REVIEWS = [
  'list pods',
  'get secrets',
  'list secrets',
  'watch secrets',
  'create serviceaccounts/token netatlas in netatlas-access',
  'create serviceaccounts/token',
  'update networking.k8s.io/networkpolicies',
];

// The whole setup in writer where nothing exists: one line per step as it happens, the record of netatlas's own token,
// the start of the cluster's reads and one log line. The paste asks the cluster for a token of netatlas's account
// rather than making a token Secret, and the checks of the new account ask cluster-wide, with no namespace, so a grant
// in one namespace is not mistaken for none: it may make its own token, and no other account's.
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
    body: text([KUBE_SYSTEM, PASTE_REVIEW, ...CREATED, ...WRITER_CREATED, NO_OLD_SECRET, TOKEN_MADE, ...CHECKED, RECORDED, SET_UP]),
    records: [['atlas-b-added', RECORD]],
    starts: [['atlas-b-added', RECORD]],
    logs: [`cluster {"event":"set-up","cluster":"atlas-b-added","server":"h","session":"${tag}"}`],
    reviews: REVIEWS,
    leaks: [],
  });
});

// netatlas reads the node agent's log with a Role in Kubescape's namespace, the one the settings name, never a
// ClusterRole: the log of every other application may hold anything. The setup reads that the namespace is there, then
// makes the Role and its binding right after the reader role, before the writer role.
it("a writer setup makes the log Role and its binding in Kubescape's namespace, after the reader role and before the writer role", async () => {
  const cluster = fakeCluster();

  const ran = await run(fakeSetupDeps({ cluster }));

  expect({ results: ran.results, writes: writesIn(cluster.calls), made: [cluster.objects.get(PATHS.logsRole), cluster.objects.get(PATHS.logsBinding)], leaks: ran.leaks }).toStrictEqual({
    results: [SET_UP],
    writes: [
      'POST /api/v1/namespaces',
      'POST /api/v1/namespaces/netatlas-access/serviceaccounts',
      'POST /apis/rbac.authorization.k8s.io/v1/namespaces/netatlas-access/roles',
      'POST /apis/rbac.authorization.k8s.io/v1/namespaces/netatlas-access/rolebindings',
      'POST /apis/rbac.authorization.k8s.io/v1/clusterroles',
      'POST /apis/rbac.authorization.k8s.io/v1/clusterrolebindings',
      'POST /apis/rbac.authorization.k8s.io/v1/namespaces/kubescape/roles',
      'POST /apis/rbac.authorization.k8s.io/v1/namespaces/kubescape/rolebindings',
      'POST /apis/rbac.authorization.k8s.io/v1/clusterroles',
      'POST /apis/rbac.authorization.k8s.io/v1/clusterrolebindings',
      'POST /api/v1/namespaces/netatlas-access/serviceaccounts/netatlas/token',
    ],
    made: [LOGS_ROLE.body, LOGS_BINDING.body],
    leaks: [],
  });
});

// A Role in a namespace that is not there cannot be made, and netatlas never makes Kubescape's namespace. So in a
// cluster without it the setup makes neither the log Role nor its binding, says once what to do when Kubescape runs
// there, and sets the cluster up all the same: everything else netatlas reads does not need the log.
it("a writer setup of a cluster without Kubescape's namespace makes no log Role, notes how to get one later, and sets the cluster up", async () => {
  const cluster = fakeCluster({ kubescape: false });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f, setupRequest({ ...BODY, name: 'atlas-b' }));

  expect({ text: ran.text, writes: writesIn(cluster.calls).filter((w) => w.includes('/namespaces/kubescape')), records: f.records, leaks: ran.leaks }).toStrictEqual({
    text: text([
      KUBE_SYSTEM,
      PASTE_REVIEW,
      ...READ_CREATED,
      '{"step":"get Namespace kubescape","status":404}',
      '{"note":"atlas-b has no namespace kubescape, so netatlas may not read the logs of Kubescape\'s node agent there. Once Kubescape runs in kubescape, set atlas-b up again."}',
      ...WRITER_CREATED,
      NO_OLD_SECRET,
      TOKEN_MADE,
      ...CHECKED,
      RECORDED,
      SET_UP,
    ]),
    writes: [],
    records: [['atlas-b', RECORD]],
    leaks: [],
  });
});

// The TokenRequest asks for SETTINGS' 1440 minutes, and the record keeps the token with when it was received and when
// the cluster says it expires: the renewal counts from both.
it('keeps the token the TokenRequest answered, with the time it was received and the expiry the cluster gave', async () => {
  const f = fakeSetupDeps({ cluster: fakeCluster({ issued: { token: 'tr-token', expirationTimestamp: '2026-12-03T00:00:00Z' } }), clock: fakeClock('2026-12-02T00:00:00.000Z') });

  const ran = await run(f);

  expect({ results: ran.results, records: f.records, leaks: ran.leaks }).toStrictEqual({
    results: [SET_UP],
    records: [['atlas-b-added', { ...RECORD, token: 'tr-token', at: '2026-12-02T00:00:00.000Z', issuedAt: '2026-12-02T00:00:00.000Z', expiresAt: '2026-12-03T00:00:00.000Z' }]],
    leaks: [],
  });
});

// A cluster may cap a token's lifetime below what netatlas asked. netatlas then counts from what it got, and says once
// that a netatlas stopped for longer needs the cluster set up again.
it('a cluster that gives a shorter token than asked: one note says how long it gave, and the record keeps that expiry', async () => {
  const f = fakeSetupDeps({ cluster: fakeCluster({ issued: { expirationTimestamp: '2026-11-30T13:00:00Z' } }) });

  const ran = await run(f, setupRequest({ ...BODY, name: 'atlas-b' }));

  expect({ notes: ran.text.split('\n').filter((line) => line.startsWith('{"note":')), results: ran.results, records: f.records, leaks: ran.leaks }).toStrictEqual({
    notes: ['{"note":"atlas-b gave netatlas a token for 1 hour, not 24 hours: a netatlas stopped for longer than that needs atlas-b set up again."}'],
    results: [SET_UP],
    records: [['atlas-b', { ...RECORD, expiresAt: '2026-11-30T13:00:00.000Z' }]],
    leaks: [],
  });
});

// Every upgrader does this first: netatlas 0.5.1 kept a record whose token has no expiry, which this release does not
// read, so the record is no current one to hold the server to, and setting the name up again goes ahead.
it('a cluster netatlas 0.5.1 added is set up again with any server, and the record it keeps has its times', async () => {
  const cluster = fakeCluster();
  const f = fakeSetupDeps({ cluster, added: { 'atlas-b-added': { old: true, version: '0.5.1' } } });

  const ran = await run(f);

  expect({ first: cluster.calls.slice(0, 1).map((c) => [c.method, c.path]), results: ran.results, records: f.records, leaks: ran.leaks }).toStrictEqual({
    first: [['GET', '/api/v1/namespaces/kube-system']],
    results: [SET_UP],
    records: [['atlas-b-added', RECORD]],
    leaks: [],
  });
});

/** The values entry of `lab`, with `login`. */
const labIn = (login: ClusterConfig['login']): ClusterConfig => ({ name: 'lab', login, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } });

// A values entry with clusters[].login.type added names a cluster added on the page, so its name may be added there;
// a name the values list with another login is read from the values, and the page refuses it before it connects.
it('a name the values list with login type added is set up on the page; a name they list with another login is refused, connecting to nothing', async () => {
  registry.clusters = [labIn({ type: 'added' })];
  const waitingCluster = fakeCluster();
  const waiting = fakeSetupDeps({ cluster: waitingCluster, listed: setupDepsFor(signedIn).listed });
  const added = await run(waiting, setupRequest({ ...BODY, name: 'lab' }));
  registry.clusters = [labIn({ type: 'token', tokenFile: '/var/run/lab/token' })];
  const tokenCluster = fakeCluster();
  const token = fakeSetupDeps({ cluster: tokenCluster, listed: setupDepsFor(signedIn).listed });

  const refused = await setupResponse(setupRequest({ ...BODY, name: 'lab' }), signedIn, token.deps);

  expect({
    added: [waitingCluster.calls.slice(0, 1).map((c) => [c.method, c.path]), added.results],
    refused: [refused.status, await bodyOf(refused), token.calls().length, tokenCluster.connects()],
  }).toStrictEqual({
    added: [[['GET', '/api/v1/namespaces/kube-system']], [SET_UP]],
    refused: [
      409,
      { message: 'netatlas already reads a cluster named lab from its values. Only a values entry with clusters[].login.type: added can be added on the page.' },
      0,
      0,
    ],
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

/**
 * A Secret netatlas-token as an earlier release left it, of the type whose token has no expiry, with the UID `uid` and
 * `labels`: it holds the token Kubernetes filled in, which a setup must never read.
 */
const oldTokenSecret = (uid: string, labels?: Record<string, string>) => ({
  apiVersion: 'v1',
  kind: 'Secret',
  type: 'kubernetes.io/service-account-token',
  metadata: { name: 'netatlas-token', namespace: 'netatlas-access', uid, ...(labels ? { labels } : {}), annotations: { 'kubernetes.io/service-account.name': 'netatlas' } },
  data: { token: Buffer.from('token-under-test').toString('base64') },
});
const tokenRequestAnswer = (status: Record<string, string>): KubeAnswer => ({ type: 'ok', status: 201, body: { apiVersion: 'authentication.k8s.io/v1', kind: 'TokenRequest', status } });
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

const NOTE = '{"note":"upgrade the access release in atlas-b-added"}';
/**
 * The note a writer setup beside an access release without the writer role sends: the setup makes no writer role there,
 * so that the release, which owns netatlas's objects in that cluster, can add its own with no step by hand.
 */
const W_NOTE = '{"note":"upgrade the access release in atlas-b-added with --set access.writer=true, so that netatlas may apply NetworkPolicies there with its own account"}';
/** Where an access release of 0.5.0 made netatlas's account: it has no Role netatlas-renew, and only its upgrade adds one. */
const RELEASE_LACKS_RENEW = `{"result":"setup failed: netatlas's account in atlas-b-added may not make its own token: upgrade the access release in atlas-b-added."}`;
/** A Role and RoleBinding netatlas-renew in netatlas-access, binding netatlas's account, with `labels`. */
const renewObjects = (labels: Record<string, string>) => ({
  [PATHS.renewRole]: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'Role', metadata: { name: 'netatlas-renew', namespace: 'netatlas-access', labels }, rules: RULES.renew },
  [PATHS.renewBinding]: {
    apiVersion: 'rbac.authorization.k8s.io/v1',
    kind: 'RoleBinding',
    metadata: { name: 'netatlas-renew', namespace: 'netatlas-access', labels },
    roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'netatlas-renew' },
    subjects: ACCOUNT,
  },
});
/** What the API server wrote last in an object's metadata: the UID it gave the object, and the version of that write. */
interface Written {
  uid: string;
  resourceVersion: string;
}
/** `obj` with the metadata `written`, which the API server sets on every object it writes. */
const asWrittenBy = (obj: unknown, written: Written): unknown => {
  const o = obj as { metadata: Record<string, unknown> };
  return { ...o, metadata: { ...o.metadata, ...written } };
};
/** The UID and resourceVersion of each object of the writer pair and the renew pair, by path, for the rows that read a delete's precondition. */
const LEFT_WRITTEN: Readonly<Record<string, Written>> = {
  [PATHS.writerBinding]: { uid: 'uid-of-the-writer-binding', resourceVersion: '4101' },
  [PATHS.writerRole]: { uid: 'uid-of-the-writer-role', resourceVersion: '4102' },
  [PATHS.renewBinding]: { uid: 'uid-of-the-renew-binding', resourceVersion: '4103' },
  [PATHS.renewRole]: { uid: 'uid-of-the-renew-role', resourceVersion: '4104' },
};
/** `objects` with the metadata of LEFT_WRITTEN where it names the path. */
const asWritten = (objects: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(objects).map(([path, obj]) => {
      const written = LEFT_WRITTEN[path];
      return [path, written === undefined ? obj : asWrittenBy(obj, written)];
    }),
  );
/**
 * The body of a delete that holds only while the object is still the one read: the UID and the resourceVersion read, as
 * its precondition. The UID refuses an object made again under that name, the resourceVersion one changed since the
 * read, as an object another owner takes over is.
 */
const deleteOf = (uid: string, resourceVersion: string) => ({ apiVersion: 'v1', kind: 'DeleteOptions', preconditions: { uid, resourceVersion } });
/**
 * What an access release of the chart made in a cluster, labelled by Helm and not by the setup: the Namespace (with no
 * label of netatlas's), the account, and the reader role, holding `reader`, and its binding; with `writer`, also a writer
 * role holding `writer` and its binding. The ClusterRoleBindings also name the release's group. A release of 0.6.0 also
 * made the Role netatlas-renew and its binding, which names the account alone; one of 0.5.0 made instead a token Secret
 * of the account, filled.
 */
function accessRelease(o: { reader: unknown[]; writer?: unknown[]; release?: '0.6.0' | '0.5.0' }): Record<string, unknown> {
  const labels = { 'helm.sh/chart': `netatlas-${o.release ?? '0.6.0'}` };
  const rbac = 'rbac.authorization.k8s.io';
  const role = (name: string, rules: unknown[]) => ({ apiVersion: `${rbac}/v1`, kind: 'ClusterRole', metadata: { name, labels }, rules });
  const binding = (name: string) => ({
    apiVersion: `${rbac}/v1`,
    kind: 'ClusterRoleBinding',
    metadata: { name, labels },
    roleRef: { apiGroup: rbac, kind: 'ClusterRole', name },
    subjects: [...ACCOUNT, { kind: 'Group', apiGroup: rbac, name: 'netatlas.dev:netatlas' }],
  });
  const renewOrSecret = o.release === '0.5.0' ? { [PATHS.oldTokenSecret]: oldTokenSecret('uid-of-the-release-token', labels) } : renewObjects(labels);
  return {
    [PATHS.namespace]: { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'netatlas-access' } },
    [PATHS.serviceAccount]: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'netatlas', namespace: 'netatlas-access', labels } },
    ...renewOrSecret,
    [PATHS.readerRole]: role('netatlas-reader', o.reader),
    [PATHS.readerBinding]: binding('netatlas-reader'),
    ...(o.writer === undefined ? {} : { [PATHS.writerRole]: role('netatlas-writer', o.writer), [PATHS.writerBinding]: binding('netatlas-writer') }),
  };
}
/** A paste of a token of netatlas's own account, as access mode's notes give it, beside the cluster's kubeconfig. */
const OWN_TOKEN: Pick<FakeClusterOptions, 'pastedUser'> = { pastedUser: NETATLAS_USER };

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
    'a token whose SelfSubjectReview names another account',
    {},
    { reviewedUser: 'system:serviceaccount:default:other' },
    "setup failed: netatlas's token in atlas-b-added belongs to another account.",
    () => null,
    null,
  ],
  // A Secret of that name may hold a token of netatlas's account with no expiry: only one an earlier setup or an access
  // release made is known, and anything else is left as it is.
  [
    'a Secret netatlas-token that neither an earlier setup nor an access release made',
    {},
    { objects: { [PATHS.oldTokenSecret]: oldTokenSecret('u2') } },
    'setup failed: Secret netatlas-token in atlas-b-added was not made by netatlas. Delete it, or list this cluster in values with a login you made.',
    (c) => [c.objects.has(PATHS.oldTokenSecret), c.calls.filter((call) => call.method === 'DELETE')],
    [true, []],
  ],
  [
    'a paste that may not create a token of netatlas',
    {},
    { answers: { [`POST ${PATHS.tokenRequest}`]: { type: 'status', status: 403 } } },
    'setup failed: the pasted kubeconfig may not create token of ServiceAccount netatlas in atlas-b-added. Paste one with cluster-admin, or the rights docs/clusters.md lists.',
    () => null,
    null,
  ],
  [
    'a TokenRequest answered with no token',
    {},
    { answers: { [`POST ${PATHS.tokenRequest}`]: tokenRequestAnswer({ expirationTimestamp: '2026-12-01T12:00:00Z' }) } },
    "setup failed: the API server's answer in atlas-b-added held no token.",
    () => null,
    null,
  ],
  [
    'a TokenRequest answered with no expiry',
    {},
    { answers: { [`POST ${PATHS.tokenRequest}`]: tokenRequestAnswer({ token: 'token-under-test' }) } },
    'setup failed: atlas-b-added gave netatlas a token with no expiry time, or one that has already expired.',
    () => null,
    null,
  ],
  [
    'a TokenRequest answered with a token that expires now',
    {},
    { issued: { expirationTimestamp: '2026-11-30T12:00:00Z' } },
    'setup failed: atlas-b-added gave netatlas a token with no expiry time, or one that has already expired.',
    () => null,
    null,
  ],
  // The API server chooses the token it answers, so the token is held to what a header can carry, as a pasted one is.
  [
    'a TokenRequest token longer than 16 KiB',
    {},
    { issued: { token: `token-under-test${'x'.repeat(16_385)}` } },
    'setup failed: the token is longer than any Kubernetes token.',
    () => null,
    null,
  ],
  [
    'a TokenRequest token holding a character a header cannot carry',
    {},
    { issued: { token: 'token-under-test and more' } },
    'setup failed: the token holds a character an Authorization header cannot carry.',
    () => null,
    null,
  ],
  [
    'an account that may not make its own token',
    {},
    { refuses: ['create serviceaccounts/token netatlas in netatlas-access'] },
    "setup failed: netatlas's account in atlas-b-added may not make its own token (checked in netatlas-access).",
    () => null,
    null,
  ],
  // The right to renew must name netatlas's account: a grant that lets it make tokens of any account could make one of
  // any account in the cluster.
  [
    'an account that may make tokens of other accounts',
    {},
    { allows: ['create serviceaccounts/token'] },
    "setup failed: netatlas's account in atlas-b-added may make tokens of other accounts through another binding (checked cluster-wide); netatlas will not use it.",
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
    'a viewer setup beside a netatlas-writer someone else made, which it leaves as it is',
    { settings: VIEWER },
    { objects: writerObjects(undefined) },
    "setup failed: netatlas's account in atlas-b-added may still change NetworkPolicies through another binding.",
    (c) => [writerWrites(c), c.objects.has(PATHS.writerRole), c.objects.has(PATHS.writerBinding)],
    [[], true, true],
  ],
  // viewer beside an access release still asks that netatlas's account may change no NetworkPolicy, and the release's
  // writer role grants it: the release owns that role, so the setup leaves it.
  [
    'a viewer setup beside an access release that grants the writer role',
    { settings: VIEWER },
    { objects: accessRelease({ reader: RULES.reader, writer: RULES.writer }) },
    "setup failed: netatlas's account in atlas-b-added may still change NetworkPolicies through another binding.",
    (c) => [writerWrites(c), c.objects.has(PATHS.writerRole), c.objects.has(PATHS.writerBinding)],
    [[], true, true],
  ],
  // Beside an access release the setup deletes only what an earlier setup made: a writer role that neither made is left
  // as it is, and nothing is deleted before the stop.
  [
    'a ClusterRole netatlas-writer that neither an earlier setup nor the access release made, beside an access release',
    {},
    { objects: { ...accessRelease({ reader: RULES.reader }), ...writerObjects(undefined) } },
    'setup failed: ClusterRole netatlas-writer in atlas-b-added was not made by netatlas. Delete it, or list this cluster in values with a login you made.',
    (c) => [c.calls.filter((call) => call.method === 'DELETE'), c.objects.has(PATHS.writerRole), c.objects.has(PATHS.writerBinding)],
    [[], true, true],
  ],
  // A token of netatlas's own account, pasted for a cluster an access release gave its access: the release decides what
  // the account may do, so viewer stops where the release grants the writer role, as from an admin paste.
  [
    "netatlas's own token in viewer, where the access release has the writer role",
    { settings: VIEWER },
    { ...OWN_TOKEN, objects: accessRelease({ reader: RULES.reader, writer: RULES.writer }) },
    "setup failed: netatlas's account in atlas-b-added may still change NetworkPolicies through another binding.",
    () => null,
    null,
  ],
  // An access release of 0.5.0 has no Role netatlas-renew, so the account may not make its own token there.
  [
    "netatlas's own token, where the access release is one of 0.5.0",
    {},
    { ...OWN_TOKEN, objects: accessRelease({ reader: RULES.reader, writer: RULES.writer, release: '0.5.0' }) },
    "setup failed: netatlas's account in atlas-b-added may not make its own token: upgrade the access release in atlas-b-added.",
    () => null,
    null,
  ],
  // The ServiceAccount says who owns netatlas's objects in the cluster, a setup or an access release. One that carries
  // both labels says neither for certain: taken as the setup's, the setup would update it and then, beside the release
  // it also names, delete its own objects. So the setup stops at its read, before it changes or deletes anything; the
  // Namespace's create, sent first as in every setup, is answered 409 and makes nothing.
  [
    'a ServiceAccount netatlas that carries both the label a setup gives and the label an access release gives',
    {},
    { objects: { ...EARLIER_SETUP, [PATHS.serviceAccount]: relabelled(SERVICE_ACCOUNT.body, { ...SETUP_LABELS, ...CHART_LABEL }) } },
    "setup failed: ServiceAccount netatlas in atlas-b-added carries both a setup's label app.kubernetes.io/managed-by=netatlas-setup and an access release's label helm.sh/chart, so netatlas cannot tell which of them made it. Remove the label of the one that did not make it.",
    (c) => c.calls.map((call) => `${call.method} ${call.path}`),
    [`GET ${PATHS.kubeSystem}`, `POST ${PATHS.selfSubjectReviews}`, `POST ${PATHS.namespaces}`, `GET ${PATHS.serviceAccount}`],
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
// and role that carry its label, binding first, so the account never holds a binding to a role that is gone. Each delete
// holds only while the object is the one read, so one made again under that name, or changed, in between is never
// deleted.
it('a viewer setup deletes the netatlas-writer binding and role it made, each with the UID and resourceVersion it read as a precondition', async () => {
  const cluster = fakeCluster({ objects: asWritten(writerObjects(SETUP_LABELS)) });
  const f = fakeSetupDeps({ cluster, settings: VIEWER });

  const ran = await run(f);

  expect({
    text: ran.text,
    deletes: cluster.calls.filter((c) => c.method === 'DELETE').map((c) => [c.path, c.body]),
    left: [cluster.objects.has(PATHS.writerRole), cluster.objects.has(PATHS.writerBinding)],
    record: f.records.map(([name, r]) => [name, r?.mode]),
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      KUBE_SYSTEM,
      PASTE_REVIEW,
      ...CREATED,
      '{"step":"delete ClusterRoleBinding netatlas-writer","status":200}',
      '{"step":"delete ClusterRole netatlas-writer","status":200}',
      NO_OLD_SECRET,
      TOKEN_MADE,
      ...CHECKED,
      RECORDED,
      SET_UP,
    ]),
    deletes: [
      [PATHS.writerBinding, deleteOf('uid-of-the-writer-binding', '4101')],
      [PATHS.writerRole, deleteOf('uid-of-the-writer-role', '4102')],
    ],
    left: [false, false],
    record: [['atlas-b-added', 'viewer']],
    leaks: [],
  });
});

// The binding goes away between viewer's read and its delete, so the API server answers the delete 404: the object is
// gone, which is what the delete was for, as for every delete the setup sends. The line shows the status, the role's
// delete follows, and the setup ends as it does when the delete answers 200.
it('a viewer setup whose delete of the writer binding is answered 404, because it went away after the read, shows its status and goes on', async () => {
  const cluster = fakeCluster({
    objects: writerObjects(SETUP_LABELS),
    before: (call) => {
      if (call.method === 'DELETE' && call.path === PATHS.writerBinding) cluster.objects.delete(PATHS.writerBinding);
    },
  });
  const f = fakeSetupDeps({ cluster, settings: VIEWER });

  const ran = await run(f);

  expect({
    text: ran.text,
    deletes: cluster.calls.filter((c) => c.method === 'DELETE').map((c) => c.path),
    left: [cluster.objects.has(PATHS.writerRole), cluster.objects.has(PATHS.writerBinding)],
    record: f.records.map(([name, r]) => [name, r?.mode]),
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      KUBE_SYSTEM,
      PASTE_REVIEW,
      ...CREATED,
      '{"step":"delete ClusterRoleBinding netatlas-writer","status":404}',
      '{"step":"delete ClusterRole netatlas-writer","status":200}',
      NO_OLD_SECRET,
      TOKEN_MADE,
      ...CHECKED,
      RECORDED,
      SET_UP,
    ]),
    deletes: [PATHS.writerBinding, PATHS.writerRole],
    left: [false, false],
    record: [['atlas-b-added', 'viewer']],
    leaks: [],
  });
});

// An earlier setup's token Secret holds a token of netatlas's account with no expiry. It is read for its metadata alone,
// so its token never reaches netatlas, and deleted with a precondition on the UID and the resourceVersion that read
// gave, so a Secret made again under that name, or changed, in between is never deleted. The new token does not depend
// on it.
it('a token Secret an earlier setup made is read for its metadata alone and deleted with its UID and resourceVersion as a precondition', async () => {
  const cluster = fakeCluster({ objects: { [PATHS.oldTokenSecret]: asWrittenBy(oldTokenSecret('u1', SETUP_LABELS), { uid: 'u1', resourceVersion: '2201' }) } });

  const ran = await run(fakeSetupDeps({ cluster }));

  expect({
    text: ran.text,
    accept: cluster.calls.filter((c) => c.method === 'GET' && c.path === PATHS.oldTokenSecret).map((c) => c.accept),
    deletes: cluster.calls.filter((c) => c.method === 'DELETE').map((c) => [c.path, c.body]),
    left: cluster.objects.has(PATHS.oldTokenSecret),
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      KUBE_SYSTEM,
      PASTE_REVIEW,
      ...CREATED,
      ...WRITER_CREATED,
      '{"step":"get Secret netatlas-token in netatlas-access","status":200}',
      '{"step":"delete Secret netatlas-token in netatlas-access","status":200}',
      TOKEN_MADE,
      ...CHECKED,
      RECORDED,
      SET_UP,
    ]),
    accept: ['application/json;as=PartialObjectMetadata;g=meta.k8s.io;v=v1'],
    deletes: [[PATHS.oldTokenSecret, deleteOf('u1', '2201')]],
    left: false,
    leaks: [],
  });
});

// The Secret goes away between the setup's read and its delete, so the API server answers the delete 404. The Secret is
// gone, and its token with it, which is what the delete was for, as for every delete the setup sends: the line shows the
// status, and the setup ends as it does when the delete answers 200.
it('a token Secret an earlier setup made whose delete is answered 404, because it went away after the read, shows its status and the setup goes on', async () => {
  const cluster = fakeCluster({
    objects: { [PATHS.oldTokenSecret]: oldTokenSecret('u1', SETUP_LABELS) },
    before: (call) => {
      if (call.method === 'DELETE' && call.path === PATHS.oldTokenSecret) cluster.objects.delete(PATHS.oldTokenSecret);
    },
  });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  expect({
    text: ran.text,
    deletes: cluster.calls.filter((c) => c.method === 'DELETE').map((c) => c.path),
    left: cluster.objects.has(PATHS.oldTokenSecret),
    records: f.records,
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      KUBE_SYSTEM,
      PASTE_REVIEW,
      ...CREATED,
      ...WRITER_CREATED,
      '{"step":"get Secret netatlas-token in netatlas-access","status":200}',
      '{"step":"delete Secret netatlas-token in netatlas-access","status":404}',
      TOKEN_MADE,
      ...CHECKED,
      RECORDED,
      SET_UP,
    ]),
    deletes: [PATHS.oldTokenSecret],
    left: false,
    records: [['atlas-b-added', RECORD]],
    leaks: [],
  });
});

// An access release of 0.5.0 made its token Secret, and has no Role netatlas-renew. The release owns netatlas's objects
// there, so the setup makes no renew Role beside it (the release's upgrade would stop at one), and netatlas's account
// cannot make its own token until that upgrade: the setup stops at that check and keeps no record. The Secret is the
// release's: its upgrade deletes it, so the setup leaves it and says so once.
it('a setup beside an access release of 0.5.0 makes no renew Role, and stops: the release must be upgraded first', async () => {
  const cluster = fakeCluster({ objects: accessRelease({ reader: RULES.reader, release: '0.5.0' }) });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  expect({
    text: ran.text,
    records: f.records,
    left: cluster.objects.has(PATHS.oldTokenSecret),
    deletes: cluster.calls.filter((c) => c.method === 'DELETE'),
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      KUBE_SYSTEM,
      PASTE_REVIEW,
      '{"step":"use Namespace netatlas-access","status":409}',
      '{"step":"use ServiceAccount netatlas in netatlas-access","status":200}',
      '{"step":"use ClusterRole netatlas-reader","status":200}',
      '{"step":"use ClusterRoleBinding netatlas-reader","status":200}',
      '{"step":"get Secret netatlas-token in netatlas-access","status":200}',
      NOTE,
      TOKEN_MADE,
      ...RENEW_CHECKED,
      RELEASE_LACKS_RENEW,
    ]),
    records: [],
    left: true,
    deletes: [],
    leaks: [],
  });
});

// An earlier setup made the Role netatlas-renew and its binding beside an access release of 0.5.0, and the release's
// upgrade, which makes its own, would stop at them. So the setup deletes them, binding first, so the account never holds
// a binding to a role that is gone, and then stops as where there were none: the account cannot make its own token.
it('a setup beside an access release of 0.5.0 deletes the renew Role and binding an earlier setup made, binding first, then stops: the release must be upgraded first', async () => {
  const cluster = fakeCluster({ objects: { ...accessRelease({ reader: RULES.reader, release: '0.5.0' }), ...renewObjects(SETUP_LABELS) } });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  expect({
    text: ran.text,
    records: f.records,
    deletes: cluster.calls.filter((c) => c.method === 'DELETE').map((c) => c.path),
    left: [cluster.objects.has(PATHS.renewRole), cluster.objects.has(PATHS.renewBinding)],
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      KUBE_SYSTEM,
      PASTE_REVIEW,
      '{"step":"use Namespace netatlas-access","status":409}',
      '{"step":"use ServiceAccount netatlas in netatlas-access","status":200}',
      '{"step":"use ClusterRole netatlas-reader","status":200}',
      '{"step":"use ClusterRoleBinding netatlas-reader","status":200}',
      '{"step":"delete RoleBinding netatlas-renew in netatlas-access","status":200}',
      '{"step":"delete Role netatlas-renew in netatlas-access","status":200}',
      '{"step":"get Secret netatlas-token in netatlas-access","status":200}',
      NOTE,
      TOKEN_MADE,
      ...RENEW_CHECKED,
      RELEASE_LACKS_RENEW,
    ]),
    records: [],
    deletes: [PATHS.renewBinding, PATHS.renewRole],
    left: [false, false],
    leaks: [],
  });
});

// Both pairs an earlier setup may have left beside an access release of 0.5.0: the writer pair, and the renew pair 0.6.0
// made. The deletes run in the planned order reversed, so the writer pair goes first, and each binding before its role.
// The setup then stops at the renew check, before the writer check, so it sends no writer note. Each delete holds only
// while the object is the one read: it names the UID and the resourceVersion read as its precondition.
it('a setup beside an access release of 0.5.0 deletes the writer role and binding and the renew Role and binding an earlier setup made, each binding before its role, then stops: the release must be upgraded first', async () => {
  const cluster = fakeCluster({ objects: asWritten({ ...accessRelease({ reader: RULES.reader, release: '0.5.0' }), ...renewObjects(SETUP_LABELS), ...writerObjects(SETUP_LABELS) }) });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  expect({
    text: ran.text,
    records: f.records,
    deletes: cluster.calls.filter((c) => c.method === 'DELETE').map((c) => [c.path, c.body]),
    left: [PATHS.writerBinding, PATHS.writerRole, PATHS.renewBinding, PATHS.renewRole].map((path) => cluster.objects.has(path)),
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      KUBE_SYSTEM,
      PASTE_REVIEW,
      '{"step":"use Namespace netatlas-access","status":409}',
      '{"step":"use ServiceAccount netatlas in netatlas-access","status":200}',
      '{"step":"use ClusterRole netatlas-reader","status":200}',
      '{"step":"use ClusterRoleBinding netatlas-reader","status":200}',
      '{"step":"delete ClusterRoleBinding netatlas-writer","status":200}',
      '{"step":"delete ClusterRole netatlas-writer","status":200}',
      '{"step":"delete RoleBinding netatlas-renew in netatlas-access","status":200}',
      '{"step":"delete Role netatlas-renew in netatlas-access","status":200}',
      '{"step":"get Secret netatlas-token in netatlas-access","status":200}',
      NOTE,
      TOKEN_MADE,
      ...RENEW_CHECKED,
      RELEASE_LACKS_RENEW,
    ]),
    records: [],
    deletes: [
      [PATHS.writerBinding, deleteOf('uid-of-the-writer-binding', '4101')],
      [PATHS.writerRole, deleteOf('uid-of-the-writer-role', '4102')],
      [PATHS.renewBinding, deleteOf('uid-of-the-renew-binding', '4103')],
      [PATHS.renewRole, deleteOf('uid-of-the-renew-role', '4104')],
    ],
    left: [false, false, false, false],
    leaks: [],
  });
});

// Both causes ask for the same upgrade, so a release of 0.5.0 whose reader role also lacks a rule gets the line once,
// right after the first object that asks for it; the stop at the renew check follows as where nothing lacks.
it('a setup beside an access release of 0.5.0 that also lacks a rule notes the upgrade once, then stops: the release must be upgraded first', async () => {
  const cluster = fakeCluster({ objects: accessRelease({ reader: [RULES.reader[0]], release: '0.5.0' }) });

  const ran = await run(fakeSetupDeps({ cluster }));

  expect({ text: ran.text, leaks: ran.leaks }).toStrictEqual({
    text: text([
      KUBE_SYSTEM,
      PASTE_REVIEW,
      '{"step":"use Namespace netatlas-access","status":409}',
      '{"step":"use ServiceAccount netatlas in netatlas-access","status":200}',
      '{"step":"use ClusterRole netatlas-reader","status":200}',
      NOTE,
      '{"step":"use ClusterRoleBinding netatlas-reader","status":200}',
      '{"step":"get Secret netatlas-token in netatlas-access","status":200}',
      TOKEN_MADE,
      ...RENEW_CHECKED,
      RELEASE_LACKS_RENEW,
    ]),
    leaks: [],
  });
});

// A token of netatlas's own account pasted beside the cluster's kubeconfig, for a cluster an access release gave its
// access: the account may make no object and read no Secret, so the setup makes its own token with the pasted one and
// runs the same checks. It sends nothing that changes the cluster, and keeps the record as any setup does.
it("sets a cluster up with a token of netatlas's own account: its own token and the checks, and nothing made in the cluster", async () => {
  const cluster = fakeCluster({ ...OWN_TOKEN, objects: accessRelease({ reader: RULES.reader, writer: RULES.writer }) });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  const reviews = Array.from({ length: 7 }, () => ['POST', '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews']);
  expect({ text: ran.text, sent: cluster.calls.map((c) => [c.method, c.path]), records: f.records, starts: f.starts, leaks: ran.leaks }).toStrictEqual({
    text: text([KUBE_SYSTEM, PASTE_REVIEW, TOKEN_MADE, ...CHECKED, RECORDED, SET_UP]),
    sent: [
      ['GET', '/api/v1/namespaces/kube-system'],
      ['POST', '/apis/authentication.k8s.io/v1/selfsubjectreviews'],
      ['POST', '/api/v1/namespaces/netatlas-access/serviceaccounts/netatlas/token'],
      ['POST', '/apis/authentication.k8s.io/v1/selfsubjectreviews'],
      ...reviews,
    ],
    records: [['atlas-b-added', RECORD]],
    starts: [['atlas-b-added', RECORD]],
    leaks: [],
  });
});

const USED = [
  KUBE_SYSTEM,
  PASTE_REVIEW,
  '{"step":"use Namespace netatlas-access","status":409}',
  '{"step":"use ServiceAccount netatlas in netatlas-access","status":200}',
  '{"step":"use Role netatlas-renew in netatlas-access","status":200}',
  '{"step":"use RoleBinding netatlas-renew in netatlas-access","status":200}',
  '{"step":"use ClusterRole netatlas-reader","status":200}',
];
const USED_READER_BINDING = '{"step":"use ClusterRoleBinding netatlas-reader","status":200}';
const USED_WRITER_ROLE = '{"step":"use ClusterRole netatlas-writer","status":200}';
const USED_WRITER_BINDING = '{"step":"use ClusterRoleBinding netatlas-writer","status":200}';
/** What a setup that keeps its record logs. */
const setUpLog = () => `cluster {"event":"set-up","cluster":"atlas-b-added","server":"h","session":"${tag}"}`;

// One owner per cluster: beside an access release the release decides what netatlas's account may do, so a writer setup
// makes no writer role there. The release's upgrade with access.writer=true then adds its own, which it could not over a
// role of another owner. Until then the account may not change NetworkPolicies, and Apply says so; the setup goes on, says
// once what to upgrade, right after the check that found it, and keeps the record in writer, so that the upgrade needs no
// second setup. The paste may still create the Namespace (it answers 409) and netatlas's token; it writes no RBAC object.
it('a writer setup beside an access release without the writer role makes nothing, notes the upgrade with access.writer=true, and keeps a writer record', async () => {
  const cluster = fakeCluster({ objects: accessRelease({ reader: RULES.reader }), refuses: ['update networking.k8s.io/networkpolicies'] });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  expect({ text: ran.text, writes: writesIn(cluster.calls), records: f.records, starts: f.starts, logs: f.logs, leaks: ran.leaks }).toStrictEqual({
    text: text([...USED, USED_READER_BINDING, NO_OLD_SECRET, TOKEN_MADE, ...CHECKED, W_NOTE, RECORDED, SET_UP]),
    writes: ['POST /api/v1/namespaces', 'POST /api/v1/namespaces/netatlas-access/serviceaccounts/netatlas/token'],
    records: [['atlas-b-added', RECORD]],
    starts: [['atlas-b-added', RECORD]],
    logs: [setUpLog()],
    leaks: [],
  });
});

// An earlier setup made the writer role and binding beside the release, and the release's upgrade with access.writer=true
// would stop at them. So the setup deletes them, after the objects it reads and binding first, so the account never
// holds a binding to a role that is gone; the account then may not change NetworkPolicies, and the note says why.
it('a writer setup beside an access release deletes the writer role and binding an earlier setup made, binding first, and notes the upgrade', async () => {
  const cluster = fakeCluster({ objects: { ...accessRelease({ reader: RULES.reader }), ...writerObjects(SETUP_LABELS) } });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  expect({
    text: ran.text,
    deletes: cluster.calls.filter((c) => c.method === 'DELETE').map((c) => c.path),
    left: [cluster.objects.has(PATHS.writerRole), cluster.objects.has(PATHS.writerBinding)],
    records: f.records,
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      ...USED,
      USED_READER_BINDING,
      '{"step":"delete ClusterRoleBinding netatlas-writer","status":200}',
      '{"step":"delete ClusterRole netatlas-writer","status":200}',
      NO_OLD_SECRET,
      TOKEN_MADE,
      ...CHECKED,
      W_NOTE,
      RECORDED,
      SET_UP,
    ]),
    deletes: [PATHS.writerBinding, PATHS.writerRole],
    left: [false, false],
    records: [['atlas-b-added', RECORD]],
    leaks: [],
  });
});

// A delete is a write of the paste's: refused, it stops the setup with the verb the paste lacks, before the token, so
// no record is kept and nothing more is deleted. As for every refused write, no line is sent for it.
it('beside an access release, a refused delete of what an earlier setup made stops the setup, and keeps no record', async () => {
  const cluster = fakeCluster({
    objects: { ...accessRelease({ reader: RULES.reader }), ...writerObjects(SETUP_LABELS) },
    answers: { [`DELETE ${PATHS.writerBinding}`]: { type: 'status', status: 403 } },
  });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  expect({
    text: ran.text,
    records: f.records,
    deletes: cluster.calls.filter((c) => c.method === 'DELETE').map((c) => c.path),
    left: [cluster.objects.has(PATHS.writerBinding), cluster.objects.has(PATHS.writerRole)],
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      ...USED,
      USED_READER_BINDING,
      '{"result":"setup failed: the pasted kubeconfig may not delete ClusterRoleBinding netatlas-writer in atlas-b-added. Paste one with cluster-admin, or the rights docs/clusters.md lists."}',
    ]),
    records: [],
    deletes: [PATHS.writerBinding],
    left: [true, true],
    leaks: [],
  });
});

// The binding goes away between the setup's read and its delete, so the API server answers the delete 404. The object is
// gone, which is what the delete was for: the line shows the status as every step does, the role's delete follows, and
// the setup ends as it does when the delete answers 200.
it('beside an access release, a delete answered 404 because the object went away after the read shows its status and the setup goes on', async () => {
  const cluster = fakeCluster({
    objects: { ...accessRelease({ reader: RULES.reader }), ...writerObjects(SETUP_LABELS) },
    before: (call) => {
      if (call.method === 'DELETE' && call.path === PATHS.writerBinding) cluster.objects.delete(PATHS.writerBinding);
    },
  });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  expect({
    text: ran.text,
    deletes: cluster.calls.filter((c) => c.method === 'DELETE').map((c) => c.path),
    left: [cluster.objects.has(PATHS.writerBinding), cluster.objects.has(PATHS.writerRole)],
    records: f.records,
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      ...USED,
      USED_READER_BINDING,
      '{"step":"delete ClusterRoleBinding netatlas-writer","status":404}',
      '{"step":"delete ClusterRole netatlas-writer","status":200}',
      NO_OLD_SECRET,
      TOKEN_MADE,
      ...CHECKED,
      W_NOTE,
      RECORDED,
      SET_UP,
    ]),
    deletes: [PATHS.writerBinding, PATHS.writerRole],
    left: [false, false],
    records: [['atlas-b-added', RECORD]],
    leaks: [],
  });
});

// The binding is made again under its name between the setup's read and its delete, with another UID. The delete names
// the UID read, so the API server answers 409 and deletes nothing: the binding there is not the one the setup read, and
// netatlas changes no object it did not make. The setup stops before its next delete and keeps no record.
it('beside an access release, a delete answered 409 because the object was made again after the read stops the setup, and keeps no record', async () => {
  const cluster = fakeCluster({
    objects: asWritten({ ...accessRelease({ reader: RULES.reader }), ...writerObjects(SETUP_LABELS) }),
    before: (call) => {
      if (call.method === 'DELETE' && call.path === PATHS.writerBinding) {
        cluster.objects.set(PATHS.writerBinding, asWrittenBy(writerObjects(SETUP_LABELS)[PATHS.writerBinding], { uid: 'uid-of-a-binding-made-again', resourceVersion: '4201' }));
      }
    },
  });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  expect({
    text: ran.text,
    records: f.records,
    deletes: cluster.calls.filter((c) => c.method === 'DELETE').map((c) => c.path),
    left: [cluster.objects.has(PATHS.writerBinding), cluster.objects.has(PATHS.writerRole)],
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([
      ...USED,
      USED_READER_BINDING,
      '{"result":"setup failed: netatlas cannot delete ClusterRoleBinding netatlas-writer in atlas-b-added: the API server answered 409."}',
    ]),
    records: [],
    deletes: [PATHS.writerBinding],
    left: [true, true],
    leaks: [],
  });
});

// Where the release has the writer role, the account may change NetworkPolicies through it: nothing to upgrade.
it('a writer setup beside an access release with the writer role uses it, with no note', async () => {
  const f = fakeSetupDeps({ cluster: fakeCluster({ objects: accessRelease({ reader: RULES.reader, writer: RULES.writer }) }) });

  const ran = await run(f);

  expect({ text: ran.text, records: f.records, leaks: ran.leaks }).toStrictEqual({
    text: text([...USED, USED_READER_BINDING, USED_WRITER_ROLE, USED_WRITER_BINDING, NO_OLD_SECRET, TOKEN_MADE, ...CHECKED, RECORDED, SET_UP]),
    records: [['atlas-b-added', RECORD]],
    leaks: [],
  });
});

// An access release makes the log Role in Kubescape's namespace where that namespace is there, bound to the release's
// two subjects. Beside it the setup reads that Role and its binding as it reads the release's other objects, and uses
// them as they are; it makes nothing, so it does not ask whether the namespace is there.
it("a writer setup beside an access release that made the log Role uses it and its binding, with no read of Kubescape's namespace", async () => {
  const labels = { 'helm.sh/chart': 'netatlas-0.15.0' };
  const cluster = fakeCluster({
    objects: {
      ...accessRelease({ reader: RULES.reader, writer: RULES.writer }),
      [PATHS.logsRole]: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'Role', metadata: { name: 'netatlas-logs', namespace: 'kubescape', labels }, rules: RULES.logs },
      [PATHS.logsBinding]: {
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'RoleBinding',
        metadata: { name: 'netatlas-logs', namespace: 'kubescape', labels },
        roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'netatlas-logs' },
        subjects: [...ACCOUNT, { kind: 'Group', apiGroup: 'rbac.authorization.k8s.io', name: 'netatlas.dev:netatlas' }],
      },
    },
  });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  expect({ text: ran.text, writes: writesIn(cluster.calls), records: f.records, leaks: ran.leaks }).toStrictEqual({
    text: text([
      ...USED,
      USED_READER_BINDING,
      '{"step":"use Role netatlas-logs in kubescape","status":200}',
      '{"step":"use RoleBinding netatlas-logs in kubescape","status":200}',
      USED_WRITER_ROLE,
      USED_WRITER_BINDING,
      NO_OLD_SECRET,
      TOKEN_MADE,
      ...CHECKED,
      RECORDED,
      SET_UP,
    ]),
    writes: [`POST ${PATHS.namespaces}`, `POST ${PATHS.tokenRequest}`],
    records: [['atlas-b-added', RECORD]],
    leaks: [],
  });
});

// The two halves of a ServiceAccount that carries both labels, which stops the setup: with the setup's label alone the
// cluster is the setup's, and the setup updates what it made; with the chart's label alone it is the release's, and the
// setup uses what the release made. Neither deletes anything.
it.each<[string, Record<string, unknown>, readonly string[], readonly string[]]>([
  [
    "the setup's label alone: the setup updates every object it made",
    EARLIER_SETUP,
    [
      KUBE_SYSTEM,
      PASTE_REVIEW,
      '{"step":"use Namespace netatlas-access","status":409}',
      '{"step":"update ServiceAccount netatlas in netatlas-access","status":200}',
      '{"step":"update Role netatlas-renew in netatlas-access","status":200}',
      '{"step":"update RoleBinding netatlas-renew in netatlas-access","status":200}',
      '{"step":"update ClusterRole netatlas-reader","status":200}',
      '{"step":"update ClusterRoleBinding netatlas-reader","status":200}',
      KUBESCAPE_FOUND,
      ...LOGS_UPDATED,
      '{"step":"update ClusterRole netatlas-writer","status":200}',
      '{"step":"update ClusterRoleBinding netatlas-writer","status":200}',
      NO_OLD_SECRET,
      TOKEN_MADE,
      ...CHECKED,
      RECORDED,
      SET_UP,
    ],
    [
      `POST ${PATHS.namespaces}`,
      `PUT ${PATHS.serviceAccount}`,
      `PUT ${PATHS.renewRole}`,
      `PUT ${PATHS.renewBinding}`,
      `PUT ${PATHS.readerRole}`,
      `PUT ${PATHS.readerBinding}`,
      `PUT ${PATHS.logsRole}`,
      `PUT ${PATHS.logsBinding}`,
      `PUT ${PATHS.writerRole}`,
      `PUT ${PATHS.writerBinding}`,
      `POST ${PATHS.tokenRequest}`,
    ],
  ],
  [
    "the chart's label alone: the setup uses what the access release made",
    accessRelease({ reader: RULES.reader, writer: RULES.writer }),
    [...USED, USED_READER_BINDING, USED_WRITER_ROLE, USED_WRITER_BINDING, NO_OLD_SECRET, TOKEN_MADE, ...CHECKED, RECORDED, SET_UP],
    [`POST ${PATHS.namespaces}`, `POST ${PATHS.tokenRequest}`],
  ],
])('a ServiceAccount netatlas that carries %s', async (_name, objects, lines, writes) => {
  const cluster = fakeCluster({ objects });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  expect({ text: ran.text, writes: writesIn(cluster.calls), records: f.records, leaks: ran.leaks }).toStrictEqual({
    text: text(lines),
    writes,
    records: [['atlas-b-added', RECORD]],
    leaks: [],
  });
});

// A token of netatlas's own account makes nothing in any case: the release decides what the account may do, and the
// setup completes in writer with the same note as from an admin paste.
it('the own-token paste in writer beside a release without the writer role completes with the note', async () => {
  const f = fakeSetupDeps({ cluster: fakeCluster({ ...OWN_TOKEN, objects: accessRelease({ reader: RULES.reader }), refuses: ['update networking.k8s.io/networkpolicies'] }) });

  const ran = await run(f);

  expect({ text: ran.text, records: f.records, starts: f.starts, logs: f.logs, leaks: ran.leaks }).toStrictEqual({
    text: text([KUBE_SYSTEM, PASTE_REVIEW, TOKEN_MADE, ...CHECKED, W_NOTE, RECORDED, SET_UP]),
    records: [['atlas-b-added', RECORD]],
    starts: [['atlas-b-added', RECORD]],
    logs: [setUpLog()],
    leaks: [],
  });
});

// netatlas's own account may delete no RBAC object, so a setup with its token reads, deletes and writes none, also where
// an earlier setup left the writer pair and the renew pair beside a release of 0.5.0: a pasted kubeconfig deletes those.
// Until then the account holds what they grant: it makes its own token through the renew binding, and may update
// NetworkPolicies through the writer binding, so the setup ends set up in writer with no note.
it("a setup with a token of netatlas's account beside what an earlier setup left deletes nothing, and sends no write to those objects", async () => {
  const cluster = fakeCluster({
    ...OWN_TOKEN,
    objects: { ...accessRelease({ reader: RULES.reader, release: '0.5.0' }), ...renewObjects(SETUP_LABELS), ...writerObjects(SETUP_LABELS) },
  });
  const f = fakeSetupDeps({ cluster });

  const ran = await run(f);

  const reviews = Array.from({ length: 7 }, () => ['POST', '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews']);
  expect({
    text: ran.text,
    sent: cluster.calls.map((c) => [c.method, c.path]),
    deletes: cluster.calls.filter((c) => c.method === 'DELETE').map((c) => c.path),
    left: [PATHS.writerBinding, PATHS.writerRole, PATHS.renewBinding, PATHS.renewRole].map((path) => cluster.objects.has(path)),
    records: f.records,
    starts: f.starts,
    leaks: ran.leaks,
  }).toStrictEqual({
    text: text([KUBE_SYSTEM, PASTE_REVIEW, TOKEN_MADE, ...CHECKED, RECORDED, SET_UP]),
    sent: [
      ['GET', '/api/v1/namespaces/kube-system'],
      ['POST', '/apis/authentication.k8s.io/v1/selfsubjectreviews'],
      ['POST', '/api/v1/namespaces/netatlas-access/serviceaccounts/netatlas/token'],
      ['POST', '/apis/authentication.k8s.io/v1/selfsubjectreviews'],
      ...reviews,
    ],
    deletes: [],
    left: [true, true, true, true],
    records: [['atlas-b-added', RECORD]],
    starts: [['atlas-b-added', RECORD]],
    leaks: [],
  });
});

// What an access release of the chart made is used as it is. One that lacks a rule this release needs does not stop the
// setup: right after its step line comes one note, once per setup however many objects lack, and nothing of it is kept
// in the record. A writer role that lacks the networkpolicies rule, or no writer role at all, leaves the account without
// that right: the setup goes on, and the writer note follows the update check. The fake grants by binding, so `refuses`
// says what the API server answers for a role without the rule.
it.each<[string, Record<string, unknown>, readonly string[], string]>([
  [
    'a reader role lacking a rule, and no writer role: the release note, then the writer note, and a record',
    accessRelease({ reader: [RULES.reader[0]] }),
    [],
    text([...USED, NOTE, USED_READER_BINDING, NO_OLD_SECRET, TOKEN_MADE, ...CHECKED, W_NOTE, RECORDED, SET_UP]),
  ],
  [
    'a writer role lacking the networkpolicies rule: the release note, then the writer note, and a record',
    accessRelease({ reader: RULES.reader, writer: [] }),
    ['update networking.k8s.io/networkpolicies'],
    text([...USED, USED_READER_BINDING, USED_WRITER_ROLE, NOTE, USED_WRITER_BINDING, NO_OLD_SECRET, TOKEN_MADE, ...CHECKED, W_NOTE, RECORDED, SET_UP]),
  ],
  [
    'both roles lacking a rule: one release note, then the writer note, and a record',
    accessRelease({ reader: [RULES.reader[0]], writer: [] }),
    ['update networking.k8s.io/networkpolicies'],
    text([...USED, NOTE, USED_READER_BINDING, USED_WRITER_ROLE, USED_WRITER_BINDING, NO_OLD_SECRET, TOKEN_MADE, ...CHECKED, W_NOTE, RECORDED, SET_UP]),
  ],
])('a writer setup over an access release of the chart with %s', async (_name, objects, refuses, expected) => {
  const f = fakeSetupDeps({ cluster: fakeCluster({ objects, refuses }) });

  const ran = await run(f);
  const again = await nextSetupStatus();

  expect({ text: ran.text, records: f.records, starts: f.starts, logs: f.logs, again, leaks: ran.leaks }).toStrictEqual({
    text: expected,
    records: [['atlas-b-added', RECORD]],
    starts: [['atlas-b-added', RECORD]],
    logs: [setUpLog()],
    again: 200,
    leaks: [],
  });
});

// One setup per name and two at once for the install, so a flood of pastes cannot keep the pod connecting everywhere.
// Each refusal comes before the setup connects.
it('a second setup of a name being set up answers 409, and a third setup while two run answers 429', async () => {
  const first = await heldSetup('atlas-b-added').waits;
  const sameName = fakeSetupDeps({ cluster: fakeCluster() });
  const sameNameAnswer = await setupResponse(setupRequest(BODY), signedIn, sameName.deps);
  const second = await heldSetup('atlas-c-added').waits;
  const third = fakeSetupDeps({ cluster: fakeCluster() });
  const thirdAnswer = await setupResponse(setupRequest({ ...BODY, name: 'atlas-d-added' }), signedIn, third.deps);

  expect([
    [first, second],
    [sameNameAnswer.status, await bodyOf(sameNameAnswer), sameName.calls().length],
    [thirdAnswer.status, await bodyOf(thirdAnswer), third.calls().length],
  ]).toStrictEqual([
    ['waiting for its token', 'waiting for its token'],
    [409, { message: 'atlas-b-added is being set up.' }, 0],
    [429, { message: 'netatlas sets up two clusters at a time. Try again when one is done.' }, 0],
  ]);
});

// A browser that leaves the page aborts the request. The setup then gives its name back at once, even while its
// TokenRequest is unanswered, keeps no record, and logs its failure, since it had made objects in the cluster; what it
// made stays labelled, so the next setup of the name updates it. The lines it sent before the abort show that each line
// is sent as its step happens.
it('a setup aborted while its TokenRequest is unanswered gives its name back at once, keeps no record and logs its failure; the next setup updates what it made', async () => {
  const held = heldTokenRequest();
  const cluster = fakeCluster(held.options);
  const controller = new AbortController();
  running.push({ controller, release: held.release });
  const aborted = fakeSetupDeps({ cluster });
  const answer = setupResponse(setupRequest(BODY, { signal: controller.signal }), signedIn, aborted.deps);
  const ended = answer.then((r: Response) => r.clone().text()).catch(() => undefined);
  const waited = await Promise.race([held.called.then(() => 'waiting for its token'), ended.then(() => 'ended without asking for a token')]);
  const response = await Promise.race([answer, macrotask('no answer while the setup runs' as const)]);
  const sent = typeof response === 'string' ? response : await linesSoFar(response);
  const callsAtAbort = aborted.calls().length;

  controller.abort();
  const next = fakeSetupDeps({ cluster });
  const nextAnswer = await setupResponse(setupRequest({ ...BODY, name: 'atlas-b-added' }), signedIn, next.deps);
  const nextText = await nextAnswer.text();
  held.release();
  // The aborted setup's fakes answer at once, so whatever it does after its TokenRequest has run before this macrotask.
  await macrotask(null);

  expect({
    waited,
    sent,
    callsAfterAbort: aborted.calls().slice(callsAtAbort),
    abortedRecords: aborted.records,
    abortedLogs: aborted.logs,
    next: [nextAnswer.status, nextText],
    nextRecords: next.records.map(([name]) => name),
  }).toStrictEqual({
    waited: 'waiting for its token',
    sent: [KUBE_SYSTEM, PASTE_REVIEW, ...CREATED, ...WRITER_CREATED, NO_OLD_SECRET],
    callsAfterAbort: [],
    abortedRecords: [],
    abortedLogs: [failedLog()],
    next: [
      200,
      text([
        KUBE_SYSTEM,
        PASTE_REVIEW,
        '{"step":"use Namespace netatlas-access","status":409}',
        '{"step":"update ServiceAccount netatlas in netatlas-access","status":200}',
        '{"step":"update Role netatlas-renew in netatlas-access","status":200}',
        '{"step":"update RoleBinding netatlas-renew in netatlas-access","status":200}',
        '{"step":"update ClusterRole netatlas-reader","status":200}',
        '{"step":"update ClusterRoleBinding netatlas-reader","status":200}',
        KUBESCAPE_FOUND,
        ...LOGS_UPDATED,
        '{"step":"update ClusterRole netatlas-writer","status":200}',
        '{"step":"update ClusterRoleBinding netatlas-writer","status":200}',
        NO_OLD_SECRET,
        TOKEN_MADE,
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
  // The fakes answer at once, so a setup that went on has ended before this macrotask.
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
      // The new token's own review, after the setup made its objects: the pasted login's review comes before them.
      if (call.path === PATHS.selfSubjectReviews && call.as === 'netatlas') clock.advance(61_000);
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

// An update keeps the object's metadata as it was read: the resourceVersion it was read with, so a change made since
// fails, and the labels and annotations it had, with the plan's set over them, so a label someone added stays. Every
// other field comes from the plan alone, so one the plan does not have, such as the earlier role's aggregationRule, is
// not sent.
it("an update keeps the object's metadata with the plan's labels and annotations over it, and sends no field the plan lacks", async () => {
  const cluster = fakeCluster({ objects: { [PATHS.readerRole]: EARLIER_ROLE } });

  const ran = await run(fakeSetupDeps({ cluster }));

  expect({ results: ran.results, puts: cluster.calls.filter((c) => c.method === 'PUT').map((c) => [c.path, c.body]) }).toStrictEqual({
    results: [SET_UP],
    puts: [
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

// The server's deps, as the route builds them: the rules come from the four files beside settings.json, parsed, so a
// comment in them changes nothing.
it('the server reads the rules from reader-rules.yaml, writer-rules.yaml, renew-rules.yaml and log-rules.yaml beside its settings', () => {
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

/** One of the chart's four rules files as this release ships it, parsed as netatlas parses the ConfigMap's copy. */
const chartRules = (file: string): unknown[] => parse(readFileSync(new URL(`../../charts/netatlas/files/${file}`, import.meta.url), 'utf8')) as unknown[];

/**
 * The rules hash a record that netatlas 0.12.0 made keeps: rulesHash of that release's four rules files, measured once
 * on them. A record keeps the hash of the rules it was set up with, so a release whose rules differ asks for a new setup.
 */
const RULES_OF_0_12_0 = '7b3f4cd1db4e4fe9d674b885e54220e06ce5e22112ce7d6d01a5649c3bed2d47';

// This release's reader rules read Roles, ClusterRoles and their bindings, which an account set up by 0.12.0 may not
// read, so each cluster added on the page before is asked to be set up again, and then reads them.
it("a cluster netatlas 0.12.0 set up is asked to be set up again, since this release's rules differ", () => {
  const now = { rules: rulesHash(chartRules('reader-rules.yaml'), chartRules('writer-rules.yaml'), chartRules('renew-rules.yaml'), chartRules('log-rules.yaml')), mode: 'writer' } as const;

  expect(setupNote('atlas-b', { ...RECORD, rules: RULES_OF_0_12_0, version: '0.12.0' }, now, undefined)).toBe(
    "netatlas's access in atlas-b was set up by netatlas 0.12.0, and this release needs other rules. Set it up again: paste a kubeconfig for atlas-b.",
  );
});
