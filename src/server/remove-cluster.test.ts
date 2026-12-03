import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { DELETE } from '@/app/api/clusters/[cluster]/route';
import { POST as signInPOST } from '@/app/api/session/route';
import type { KubeAnswer, KubeRequester } from './kube-request';
import type { ClusterConfig } from './registry';
import { removeDepsFor, removeResponse } from './remove-cluster';
import { cookieOf, signInRequest, tagOf, withSession } from './session.fixture';
import { setupResponse, type AddedRecord } from './setup';
import { fakeCluster, fakeSetupDeps, pastedKubeconfig, RECORD, setupRequest } from './setup.fixture';
import { requireSession, SignedIn } from './signed-in';

// Removing a cluster added on the page: netatlas forgets it in this server (removeCluster, start.ts), patches its key in
// t-clusters to null so no later start reads it again, and logs one line. What it made in that cluster stays; the page
// shows the commands that remove it (src/model/add-cluster.ts). A cluster the values list is removed in the values.

// Before any module loads: the session routes read the settings NETATLAS_SETTINGS_FILE names, and the setup's deps read
// the two rules files beside them, as the chart mounts all three from netatlas's ConfigMap into /etc/netatlas.
const server = await vi.hoisted(async () => {
  const { serverSettingsFile } = await import('./session.fixture');
  const { writeRulesFiles } = await import('./setup.fixture');
  const { dirname } = await import('node:path');
  const made = serverSettingsFile();
  writeRulesFiles(dirname(process.env.NETATLAS_SETTINGS_FILE ?? ''));
  return made;
});

/**
 * What netatlas asked its own API server, each request's arguments, in place of a patch of t-clusters, answered with
 * `answer` (a 200 unless a row gives another); and what happened, in order: each request, then each cluster forgotten.
 */
const requested = vi.hoisted((): unknown[][] => []);
const boundary = vi.hoisted(() => ({ answer: undefined as KubeAnswer | undefined, events: [] as string[] }));
vi.mock('./kube-request', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./kube-request')>()),
  kubeRequester: (): KubeRequester => ({
    request: (...args) => {
      requested.push(args);
      boundary.events.push(`${args[0]} ${args[1]}`);
      return Promise.resolve(boundary.answer ?? { type: 'ok', status: 200, body: { kind: 'Secret' } });
    },
  }),
}));

// The clusters this server reads, in place of the ones start() reads, which would start polling each: the values list
// atlas-a and atlas-b, and atlas-b-added was added on the page, at atlas-b's address on the kind network; a record kept
// by netatlas 0.5.x is in the form recordOf gives it. removeCluster records the name it forgets and forgets its record
// here, so a values entry with login type added is back to waiting.
const registry = vi.hoisted(() => ({ listed: [] as ClusterConfig[], added: new Map<string, AddedRecord | { old: true; version: string }>(), forgotten: [] as string[] }));
const ISTIO = vi.hoisted(() => ({ rootNamespace: 'istio-system', trustDomain: 'cluster.local' }));
vi.mock('./start', async (importOriginal) => {
  const { addedConfig } = await import('./added');
  return {
    ...(await importOriginal<typeof import('./start')>()),
    registeredCluster: (name: string) => {
      const record = registry.added.get(name);
      const added = record === undefined ? undefined : 'old' in record ? { name, login: { type: 'added' as const }, istio: ISTIO } : addedConfig(name, record);
      return registry.listed.find((c) => c.name === name) ?? added;
    },
    listedLogin: (name: string) => registry.listed.find((c) => c.name === name)?.login.type,
    addedRecord: (name: string) => registry.added.get(name),
    removeCluster: (name: string) => {
      registry.forgotten.push(name);
      boundary.events.push(`forget ${name}`);
      registry.added.delete(name);
      return Promise.resolve();
    },
  };
});

const ATLAS_A: ClusterConfig = { name: 'atlas-a', login: { type: 'inCluster' }, istio: ISTIO };
const ATLAS_B: ClusterConfig = { name: 'atlas-b', server: 'https://172.18.0.3:6443', ca: { data: RECORD.caData }, login: { type: 'token', tokenFile: '/var/run/atlas-b/token' }, istio: ISTIO };

// One session for the file, signed in through the real route, so the removal gets the SignedIn requireSession makes.
let signedIn: SignedIn;
let cookie: string;
let tag: string;
beforeAll(async () => {
  cookie = cookieOf(await signInPOST(signInRequest({ password: server.password() })));
  const made = await requireSession(withSession('http://localhost:3000/api/clusters', cookie));
  if (made instanceof Response) throw new Error(`requireSession answered ${made.status} to a live session`);
  signedIn = made;
  tag = tagOf(cookie);
});

// What the server logged while a row ran.
const printed: string[] = [];
beforeEach(() => {
  registry.listed = [ATLAS_A, ATLAS_B];
  registry.added = new Map([['atlas-b-added', { ...RECORD, server: 'https://172.18.0.3:6443' }]]);
  registry.forgotten = [];
  requested.length = 0;
  boundary.answer = undefined;
  boundary.events = [];
  printed.length = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(' '));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** DELETE /api/clusters/<cluster> as the page sends it, with the session's cookie when given, Host localhost:3000 unless given. */
const removal = (cluster: string, cookie?: string, host = 'localhost:3000'): Request =>
  new Request(`http://localhost:3000/api/clusters/${cluster}`, { method: 'DELETE', headers: { host, ...(cookie === undefined ? {} : { cookie: `netatlas-session=${cookie}` }) } });

/** Each request netatlas sent its own API server, with its body as the JSON it sends. */
const requests = () =>
  requested.map(([method, path, o]) => {
    const { body, contentType } = (o ?? {}) as { body?: unknown; contentType?: string };
    return { method, path, body: JSON.stringify(body), contentType };
  });

/** The cluster lines the server logged. */
const clusterLines = () => printed.filter((line) => line.startsWith('cluster '));

/** Everything the removal answered, sent or printed that holds the record's token, the marker `token-under-test`. */
const leaks = (body: string) => [body, ...requested.map((args) => JSON.stringify(args)), ...printed].filter((text) => text.includes('token-under-test'));

interface Outcome {
  status: number;
  body: string;
  requests: ReturnType<typeof requests>;
  forgotten: string[];
  /** Each with `<tag>` for the session's tag, which a sign-in makes. */
  logged: string[];
}

/** The one patch a removal of atlas-b-added sends: its key in t-clusters set to null, as a merge patch. */
const PATCH_TO_NULL = { method: 'PATCH', path: '/api/v1/namespaces/default/secrets/t-clusters', body: '{"data":{"atlas-b-added":null}}', contentType: 'application/merge-patch+json' };

// A removal patches the record first and forgets the cluster only once the patch succeeded. A patch refused, or one
// that got no answer, answers 503 with the reason answerReason gives, as a setup that could not keep its record says
// it, and forgets and logs nothing: the page still shows the cluster, and Remove can be pressed again.
it.each<[string, string, KubeAnswer | undefined, Outcome]>([
  [
    'an added cluster: forgotten, its record patched to null in t-clusters, and the removal logged',
    'atlas-b-added',
    undefined,
    {
      status: 204,
      body: '',
      requests: [PATCH_TO_NULL],
      forgotten: ['atlas-b-added'],
      logged: ['cluster {"event":"removed","cluster":"atlas-b-added","server":"172.18.0.3","session":"<tag>"}'],
    },
  ],
  [
    "an added cluster whose record's patch is refused: 503, and nothing forgotten or logged",
    'atlas-b-added',
    { type: 'status', status: 403 },
    {
      status: 503,
      body: '{"message":"netatlas could not remove the record of atlas-b-added from t-clusters: the API server answered 403."}',
      requests: [PATCH_TO_NULL],
      forgotten: [],
      logged: [],
    },
  ],
  [
    "an added cluster whose record's patch gets no answer: 503, and nothing forgotten or logged",
    'atlas-b-added',
    { type: 'failed', reason: 'the API server stopped answering' },
    {
      status: 503,
      body: '{"message":"netatlas could not remove the record of atlas-b-added from t-clusters: the API server stopped answering."}',
      requests: [PATCH_TO_NULL],
      forgotten: [],
      logged: [],
    },
  ],
  [
    'a cluster the values list: refused, since it is removed there',
    'atlas-b',
    undefined,
    { status: 409, body: '{"message":"atlas-b is listed in values: remove it there."}', requests: [], forgotten: [], logged: [] },
  ],
  [
    'a name netatlas does not know: refused',
    'no-such-cluster',
    undefined,
    { status: 404, body: '{"message":"netatlas does not know a cluster named no-such-cluster."}', requests: [], forgotten: [], logged: [] },
  ],
])('removing %s', async (_name, cluster, patchAnswer, expected) => {
  boundary.answer = patchAnswer;

  const answer = await removeResponse(removal(cluster, cookie), cluster, signedIn, removeDepsFor(signedIn));

  const body = await answer.text();
  expect({ status: answer.status, body, requests: requests(), forgotten: registry.forgotten, logged: clusterLines(), leaks: leaks(body) }).toStrictEqual({
    ...expected,
    logged: expected.logged.map((line) => line.replace('<tag>', tag)),
    leaks: [],
  });
});

// The record goes first: a server that forgot the cluster before its record was gone would read it again at its next
// start, with nothing on the page to say so.
it('a removal patches the record before it forgets the cluster', async () => {
  await removeResponse(removal('atlas-b-added', cookie), 'atlas-b-added', signedIn, removeDepsFor(signedIn));

  expect(boundary.events).toStrictEqual(['PATCH /api/v1/namespaces/default/secrets/t-clusters', 'forget atlas-b-added']);
});

/** What a removal answered, sent, forgot and logged, read once it has ended. */
async function removed(cluster: string) {
  const answer = await removeResponse(removal(cluster, cookie), cluster, signedIn, removeDepsFor(signedIn));
  const body = await answer.text();
  return { status: answer.status, body, requests: requests(), forgotten: [...registry.forgotten], logged: clusterLines(), leaks: leaks(body) };
}

/** The one patch a removal of `cluster` sends: its key in t-clusters set to null, as a merge patch. */
const patchToNull = (cluster: string) => ({ ...PATCH_TO_NULL, body: JSON.stringify({ data: { [cluster]: null } }) });

// A values entry with login type added, joined to its record, is removed on the page as any cluster added there, and
// is then back to waiting: listed, with nothing added, so a second removal has nothing to remove.
it('removing a joined values entry with login type added patches its record to null; removing it again, now waiting, answers 409', async () => {
  registry.listed = [ATLAS_A, ATLAS_B, { name: 'lab', login: { type: 'added' }, istio: ISTIO }];
  registry.added.set('lab', { ...RECORD, server: 'https://10.0.0.5:6443' });

  const joined = await removed('lab');
  const waiting = await removed('lab');

  expect({ joined, waiting }).toStrictEqual({
    joined: { status: 204, body: '', requests: [patchToNull('lab')], forgotten: ['lab'], logged: [`cluster {"event":"removed","cluster":"lab","server":"10.0.0.5","session":"${tag}"}`], leaks: [] },
    waiting: {
      status: 409,
      body: '{"message":"lab was not added on the page, so there is nothing to remove."}',
      requests: [patchToNull('lab')],
      forgotten: ['lab'],
      logged: [`cluster {"event":"removed","cluster":"lab","server":"10.0.0.5","session":"${tag}"}`],
      leaks: [],
    },
  });
});

// A record netatlas 0.5.x kept is not read, and stays until it is set up again or removed. Removing it deletes its key;
// its line names no server, which such a record is not read for.
it('removing a cluster whose record netatlas 0.5.1 kept patches its key to null, and its line names no server', async () => {
  registry.added.set('atlas-b-old', { old: true, version: '0.5.1' });

  expect(await removed('atlas-b-old')).toStrictEqual({
    status: 204,
    body: '',
    requests: [patchToNull('atlas-b-old')],
    forgotten: ['atlas-b-old'],
    logged: [`cluster {"event":"removed","cluster":"atlas-b-old","session":"${tag}"}`],
    leaks: [],
  });
});

// A setup of the same name, under way (Set it up again, pressed in another tab or by another person), would write the
// record back once it ends, and netatlas would read the cluster again after it said it forgot it: while a setup holds
// the name, a removal is refused, and nothing is patched, forgotten or logged. The setup waits on its first request to
// the pasted cluster for the length of the row, then leaves, as a browser that closes the page does.
it('a removal while a setup of the same name runs answers 409, and nothing is patched, forgotten or logged', async () => {
  const firstRequest = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const cluster = fakeCluster({ before: () => firstRequest.resolve(), hold: () => held.promise });
  const leave = new AbortController();
  const setup = await setupResponse(
    setupRequest({ name: 'atlas-b-added', kubeconfig: pastedKubeconfig() }, { signal: leave.signal }),
    signedIn,
    fakeSetupDeps({ cluster, added: { 'atlas-b-added': RECORD } }).deps,
  );
  await firstRequest.promise;

  const answer = await removeResponse(removal('atlas-b-added', cookie), 'atlas-b-added', signedIn, removeDepsFor(signedIn));

  const body = await answer.text();
  leave.abort();
  held.resolve();
  await setup.text();
  expect({ status: answer.status, body, requests: requests(), forgotten: registry.forgotten, logged: clusterLines(), leaks: leaks(body) }).toStrictEqual({
    status: 409,
    body: '{"message":"atlas-b-added is being set up."}',
    requests: [],
    forgotten: [],
    logged: [],
    leaks: [],
  });
});

// The removal answers only to the host names the chart knows, as the setup does (setup.test.ts), and checks the Host
// before anything else it does.
it('a removal answers only to the host names the chart knows: 421 to another, and nothing patched, forgotten or logged', async () => {
  const answer = await removeResponse(removal('atlas-b-added', cookie, 'other.example'), 'atlas-b-added', signedIn, removeDepsFor(signedIn));

  const body = await answer.text();
  expect({ status: answer.status, body, requests: requests(), forgotten: registry.forgotten, logged: clusterLines(), leaks: leaks(body) }).toStrictEqual({
    status: 421,
    body: '{"message":"netatlas does not answer to other.example."}',
    requests: [],
    forgotten: [],
    logged: [],
    leaks: [],
  });
});

// Only a session requireSession let in may change the records, as only one may read the clusters (signed-in.test.ts):
// an object with SignedIn's prototype that requireSession never made is refused.
it('the removal deps take only a session requireSession let in', () => {
  expect(() => removeDepsFor(Object.create(SignedIn.prototype))).toThrow(new Error('netatlas: cluster data read without a session'));
});

// The session is checked before anything else: without one an added cluster stays, read and recorded.
it('the removal route answers 401 to a request without a session and forgets nothing', async () => {
  const answer = await DELETE(removal('atlas-b-added'), { params: Promise.resolve({ cluster: 'atlas-b-added' }) });

  const body = await answer.text();
  expect({ status: answer.status, requests: requests(), forgotten: registry.forgotten, logged: clusterLines(), leaks: leaks(body) }).toStrictEqual({
    status: 401,
    requests: [],
    forgotten: [],
    logged: [],
    leaks: [],
  });
});
