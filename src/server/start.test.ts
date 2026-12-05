import { mkdtempSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { KubeConfig } from '@kubernetes/client-node';
import { afterEach, expect, it, vi } from 'vitest';
import { ONE_SAMPLE } from '@/model/fixtures/prometheus';
import type { KubeAnswer, KubeRequester } from './kube-request';
import type { ClusterConfig } from './registry';
import { PROXY_LOGIN, serverSettingsFile, type KraneTexts } from './session.fixture';
import type { Settings } from './settings';
import type { AddedRecord } from './setup';
import { fakeCluster, mountedSecret, PATHS, RECORD, RECORD_OF_0_5_1, storedTextOf, writeRulesFiles, type FakeCluster, type FakeClusterOptions } from './setup.fixture';
import { fakePrometheus, secretFile, testCertificates } from './sources/fake-prometheus.fixture';
import { registeredCluster, start, startCluster } from './start';
import { createStore, type Store } from './store';

// Undone last first: the cluster stops before the fake Prometheus closes.
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** netatlas's own API server, where the pod's account patches <release>-clusters: KUBERNETES_SERVICE_HOST and _PORT. */
const OWN = vi.hoisted(() => 'https://own.example:6443');

/**
 * What the started servers below send and start, while `on`: each cluster's runner, Kubescape source and traffic source
 * are fakes that record their start and stop, every request to a cluster goes to the fake API server at its server (or
 * fails as one netatlas cannot reach, with none there), and every request to netatlas's own API server is recorded and
 * answered 200, or rejected while `ownRejects`. Off, every module is the real one, as the rows above need.
 */
const wire = vi.hoisted(() => ({
  on: false,
  ownRejects: false,
  fakes: new Map<string, FakeCluster>(),
  started: [] as ClusterConfig[],
  stopped: [] as string[],
  sent: [] as { server: string; method: string; path: string; at: string }[],
  own: [] as { method: string; path: string; body: unknown; contentType: string | undefined; at: string }[],
}));

vi.mock('./runner', async (importOriginal) => {
  const real = await importOriginal<typeof import('./runner')>();
  const createRunner: typeof real.createRunner = (...args) => {
    if (!wire.on) return real.createRunner(...args);
    const [c] = args;
    return {
      start: () => void wire.started.push(c),
      stop: () => {
        wire.stopped.push(c.name);
        return Promise.resolve();
      },
    };
  };
  return { ...real, createRunner };
});

// Hoisted: the mocks run at the first import of the modules they replace, before the rest of this file.
const idle = vi.hoisted(() => (label: string) => ({ label, start: () => Promise.resolve(), stop: () => Promise.resolve() }));
vi.mock('./sources/kubescape', async (importOriginal) => {
  const real = await importOriginal<typeof import('./sources/kubescape')>();
  const kubescapeSource: typeof real.kubescapeSource = (...args) => (wire.on ? idle('Kubescape') : real.kubescapeSource(...args));
  return { ...real, kubescapeSource };
});
vi.mock('./sources/alerts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./sources/alerts')>();
  const alertsSource: typeof real.alertsSource = (...args) => (wire.on ? idle('Alerts') : real.alertsSource(...args));
  return { ...real, alertsSource };
});
vi.mock('./sources/prometheus', async (importOriginal) => {
  const real = await importOriginal<typeof import('./sources/prometheus')>();
  const prometheusSource: typeof real.prometheusSource = (...args) => (wire.on ? idle('Prometheus') : real.prometheusSource(...args));
  return { ...real, prometheusSource };
});

vi.mock('./kube-request', async (importOriginal) => {
  const real = await importOriginal<typeof import('./kube-request')>();
  const { fakeApiAt } = await import('./setup.fixture');
  const toFakes = fakeApiAt(wire.fakes);
  const kubeRequester = (kc: KubeConfig, opts?: Parameters<typeof real.kubeRequester>[1]): KubeRequester => {
    if (!wire.on) return real.kubeRequester(kc, opts);
    const server = kc.getCurrentCluster()?.server ?? '';
    return {
      request(method, path, o = {}) {
        const at = new Date().toISOString();
        if (server === OWN) {
          wire.own.push({ method, path, body: o.body, contentType: o.contentType, at });
          return wire.ownRejects ? Promise.reject(new Error('the own API server reset the connection')) : Promise.resolve({ type: 'ok', status: 200, body: {} } satisfies KubeAnswer);
        }
        wire.sent.push({ server, method, path, at });
        return toFakes(kc).request(method, path, o);
      },
    };
  };
  return { ...real, kubeRequester };
});

const ISTIO = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };

it('the traffic source keeps running when the cluster reader fails', async () => {
  const fake = await fakePrometheus(() => ({ status: 200, body: ONE_SAMPLE }));
  cleanups.push(() => fake.close());
  // A token cluster, as runner.test.ts builds one, whose API server refuses the connection.
  const c: ClusterConfig = {
    name: 'b',
    server: 'https://127.0.0.1:2',
    ca: { data: 'LS0t' },
    login: { type: 'token', tokenFile: secretFile('token', 'cluster-token-fixture\n') },
    istio: ISTIO,
    prometheus: { url: fake.url, auth: { type: 'none' } },
  };
  const store = createStore({ clusters: [c] });
  // startCluster reads the settings (the namespace of Kubescape) before it starts any source.
  serverSettingsFile();

  const cluster = startCluster(c, store, { traffic: 50, recent: 10_000, recentRetry: 10_000 });
  cleanups.push(() => cluster.stop());
  await sleep(500);

  const entry = store.clusters.get('b');
  const status = entry?.status;
  // More than two polls' four queries: the polling went on after the API server refused.
  expect([status?.state, status?.state === 'unreachable' ? status.reason : undefined, entry?.traffic?.status.state, fake.seen.length > 8]).toStrictEqual([
    'unreachable',
    'the API server refused the connection',
    'reachable',
    true,
  ]);
});

const KUBESCAPE_API = '/apis/spdx.softwarecomposition.kubescape.io/v1beta1';

/**
 * An API server over TLS on 127.0.0.1, with `tls`'s certificate, that answers the probe, serves no API
 * group, lists no object of any kind but those `lists` gives by path and holds each watch open, and answers 503 for
 * Kubescape's API, as the aggregated API does while Kubescape's storage is down. Resolves with its address.
 */
async function fakeApiServer(tls: { cert: string; key: string }, lists: Readonly<Record<string, unknown[]>> = {}): Promise<string> {
  const watches: ServerResponse[] = [];
  const server = createTlsServer(tls, (req, res) => {
    const url = new URL(req.url ?? '/', 'https://127.0.0.1');
    const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (url.pathname === '/version') return json(200, { major: '1', minor: '34', gitVersion: 'v1.34.0', platform: 'linux/amd64' });
    if (url.pathname === '/apis') return json(200, { kind: 'APIGroupList', apiVersion: 'v1', groups: [] });
    if (url.pathname === KUBESCAPE_API) return json(503, { kind: 'Status', apiVersion: 'v1', status: 'Failure', reason: 'ServiceUnavailable', code: 503 });
    if (url.searchParams.get('watch') === 'true') {
      res.writeHead(200, { 'content-type': 'application/json' }).flushHeaders();
      watches.push(res);
      return;
    }
    json(200, { kind: 'List', apiVersion: 'v1', metadata: { resourceVersion: '1' }, items: lists[url.pathname] ?? [] });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => {
    for (const w of watches) w.destroy();
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return `https://127.0.0.1:${(server.address() as { port: number }).port}`;
}

it('a cluster whose Kubescape storage does not answer stays reachable, its findings unavailable', async () => {
  const certs = testCertificates();
  const c: ClusterConfig = {
    name: 'b',
    server: await fakeApiServer(certs),
    ca: { data: Buffer.from(certs.ca).toString('base64') },
    login: { type: 'token', tokenFile: secretFile('token', 'cluster-token-fixture\n') },
    istio: ISTIO,
  };
  const store = createStore({ clusters: [c] });
  // startCluster reads the settings (the namespace of Kubescape) before it starts any source.
  serverSettingsFile();

  const cluster = startCluster(c, store);
  cleanups.push(() => cluster.stop());
  const entry = () => store.clusters.get('b');
  await vi.waitFor(() => expect([entry()?.status.state, entry()?.findings?.state].includes('connecting')).toBe(false), { timeout: 5000 });

  expect({ status: entry()?.status.state, findings: entry()?.findings?.state }).toStrictEqual({ status: 'reachable', findings: 'unavailable' });
});

// One test, because the registry start() loads lives on globalThis for the whole worker, as the store
// does, and start() runs once. Next.js loads the server's modules twice (store.ts), so the second load of
// start.ts must answer from the registry the first one loaded. start() gives no way to stop the cluster
// it starts; its API server refuses the connection, and the worker ends with the file.
it('answers the config of a cluster the registry holds and nothing for any other name, also before start() and from a second load', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'netatlas-start-'));
  const tokenFile = secretFile('token', 'cluster-token-fixture\n');
  writeFileSync(join(dir, 'clusters.yaml'), `clusters:\n  - name: atlas-b\n    server: https://127.0.0.1:2\n    caData: LS0t\n    login:\n      type: token\n      tokenFile: ${tokenFile}\n`);
  vi.stubEnv('NETATLAS_CLUSTERS_FILE', join(dir, 'clusters.yaml'));
  // start() reads the settings too, and a file it cannot read stops it, as a bad registry does.
  serverSettingsFile();
  cleanups.push(() => void vi.unstubAllEnvs());

  const before = registeredCluster('atlas-b');
  start();
  vi.resetModules();
  const secondLoad = await import('./start');

  const atlasB = { name: 'atlas-b', server: 'https://127.0.0.1:2', ca: { data: 'LS0t' }, login: { type: 'token', tokenFile }, istio: ISTIO };
  expect([
    before,
    registeredCluster('__proto__'),
    registeredCluster('constructor'),
    registeredCluster('toString'),
    registeredCluster('atlas-b'),
    secondLoad.registeredCluster('atlas-b'),
    // A second load, not the first one again: without it the row above would hold whatever the module keeps.
    secondLoad.registeredCluster === registeredCluster,
  ]).toStrictEqual([undefined, undefined, undefined, undefined, atlasB, atlasB, false]);
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Where netatlas patches <release>-clusters for the release t in the namespace default. */
const CLUSTERS_SECRET = '/api/v1/namespaces/default/secrets/t-clusters';
const JSON_PATCH = 'application/json-patch+json';
/** The marker of every token here; no page and no printed line may hold it. */
const MARKER = 'token-under-test';

/** netatlas's account, and the binding of the Role that lets it make tokens of itself. */
const ACCOUNT = { [PATHS.serviceAccount]: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'netatlas', namespace: 'netatlas-access' } } };
const RENEW_BINDING = {
  apiVersion: 'rbac.authorization.k8s.io/v1',
  kind: 'RoleBinding',
  metadata: { name: 'netatlas-renew', namespace: 'netatlas-access' },
  roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'netatlas-renew' },
  subjects: [{ kind: 'ServiceAccount', name: 'netatlas', namespace: 'netatlas-access' }],
};
/** A cluster where netatlas's account may make its own token, whose TokenRequests count from the test's clock. */
const RENEWS: FakeClusterOptions = { objects: { ...ACCOUNT, [PATHS.renewBinding]: RENEW_BINDING }, clock: () => new Date() };

/** RECORD received at `issuedAt` and expiring at `expiresAt`, with `changes`. */
const recordAt = (issuedAt: string, expiresAt: string, changes: Partial<AddedRecord> = {}): AddedRecord => ({ ...RECORD, issuedAt, expiresAt, ...changes });
const stored = (r: AddedRecord): string => storedTextOf(JSON.stringify(r));

/** The values of an install that lists lab with login type added, naming its Prometheus. */
const LAB_VALUES = ['clusters:', '  - name: lab', '    login:', '      type: added', '    prometheus:', '      url: http://prometheus.lab.example.com:9090', ''].join('\n');
/** lab's record: a current one, set up at 12:00 for its server at 10.0.0.5. */
const LAB_RECORD = recordAt('2026-11-30T12:00:00.000Z', '2026-12-01T12:00:00.000Z', { server: 'https://10.0.0.5:6443', caData: 'Q0E=' });
const WAITING = 'lab has not been added on the page yet';
const ADD_LAB = 'Add lab on the page: paste a kubeconfig for it. Its values give its Prometheus and Istio settings; the paste gives netatlas its access there.';

interface Scenario {
  /** When the server starts. */
  at: string;
  /** clusters.yaml, `clusters: []` unless given. */
  values?: string;
  /** The keys of <release>-clusters, by cluster, as the pod mounts them. */
  records?: Readonly<Record<string, string>>;
  /** The fake API server at each server address. */
  fakes?: Readonly<Record<string, FakeClusterOptions>>;
  settings?: Partial<Settings>;
  /** krane.customRules and krane.allowList as settings.json holds them, two empty texts unless given. */
  krane?: KraneTexts;
}

/**
 * Readies a server as the pod starts it, in a module graph of its own, since the settings are read once per graph: its
 * settings, values and rules files, the records mounted from <release>-clusters, and its own API server at OWN. The
 * registry and the store live on globalThis, so the ones a row before made are dropped first. Every printed line is kept.
 * Nothing is started: `m.start()` starts it.
 */
async function prepared(s: Pick<Scenario, 'values' | 'records' | 'fakes' | 'settings' | 'krane'>) {
  const dir = mkdtempSync(join(tmpdir(), 'netatlas-start-'));
  writeFileSync(join(dir, 'clusters.yaml'), s.values ?? 'clusters: []\n');
  vi.stubEnv('NETATLAS_CLUSTERS_FILE', join(dir, 'clusters.yaml'));
  mountedSecret(join(dir, 'added'), s.records ?? {});
  serverSettingsFile({ addedDir: join(dir, 'added'), ...s.settings }, s.krane);
  writeRulesFiles(dirname(process.env.NETATLAS_SETTINGS_FILE ?? ''));
  vi.stubEnv('KUBERNETES_SERVICE_HOST', 'own.example');
  vi.stubEnv('KUBERNETES_SERVICE_PORT', '6443');
  // The proxy login is taken only by a server that listens on 127.0.0.1.
  if (s.settings?.login?.type === 'proxy') vi.stubEnv('HOSTNAME', '127.0.0.1');
  const fakes = Object.fromEntries(Object.entries(s.fakes ?? {}).map(([server, o]) => [server, fakeCluster(o)]));
  for (const [server, fake] of Object.entries(fakes)) wire.fakes.set(server, fake);
  const printed: string[] = [];
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void printed.push(args.map(String).join(' '))),
  );
  const shared = globalThis as Record<symbol, unknown>;
  delete shared[Symbol.for('netatlas.registry')];
  delete shared[Symbol.for('netatlas.store')];
  cleanups.push(() => {
    wire.on = false;
    wire.ownRejects = false;
    vi.clearAllTimers();
    vi.useRealTimers();
    for (const spy of spies) spy.mockRestore();
    for (const list of [wire.started, wire.stopped, wire.sent, wire.own]) list.length = 0;
    wire.fakes.clear();
    delete shared[Symbol.for('netatlas.registry')];
    delete shared[Symbol.for('netatlas.store')];
    vi.unstubAllEnvs();
  });
  vi.resetModules();
  const m = await import('./start');
  const { recordDeps } = await import('./setup-deps');
  const views = await import('./views');
  // The store start() made: getStore asks for a signed-in person, and this key is the one every bundle of the server reads.
  const store = () => shared[Symbol.for('netatlas.store')] as Store;
  return { m, recordDeps, fakes, printed, views, store };
}

/** Starts a server readied as `prepared` says, with every fake on. The clock and the timers are fake from the start, at `at`; only a row moves them. */
async function started(s: Scenario) {
  const { m, recordDeps, fakes, printed, views, store: storeOf } = await prepared(s);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(new Date(s.at));
  wire.on = true;
  m.start();
  // Every fake answers at once, so what start() set going has run once its promises have.
  await vi.advanceTimersByTimeAsync(0);
  const store = storeOf();
  return {
    m,
    recordDeps,
    fakes,
    printed,
    /** One cluster as its pages read it. */
    page: (name: string) => views.snapshotOf(store, name),
    hasCluster: (name: string) => store.clusters.has(name),
    /** The printed lines that name `name` as their cluster. */
    linesOf: (name: string) => printed.filter((line) => line.includes(`"cluster":"${name}"`)),
    /** Every page and every printed line that holds `needle`: the marker of a token unless given. */
    leaks: (needle = MARKER) => [JSON.stringify(views.snapshots(store)), ...printed].filter((text) => text.includes(needle)),
  };
}

/** Collects every rejection nothing handled, until stop(). */
function unhandledRejections(): { reasons: string[]; stop(): void } {
  const reasons: string[] = [];
  const collect = (reason: unknown) => reasons.push(reason instanceof Error ? reason.message : String(reason));
  process.on('unhandledRejection', collect);
  return { reasons, stop: () => void process.off('unhandledRejection', collect) };
}

/** Resolves after a macrotask, which the fake timers do not hold: Node reports a rejection left unhandled before it. */
const macrotask = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

// netatlas was stopped for longer than its token in atlas-b lasted. The token is not used, so nothing is sent to atlas-b,
// even when its renewal would have come; the pages say since when and why, and how to get it back.
it('at start, a record whose token expired while netatlas was stopped is not read: unreachable, with its note, one line, and nothing sent', async () => {
  const s = await started({
    at: '2026-12-02T08:00:00.000Z',
    records: { 'atlas-b': JSON.stringify(recordAt('2026-11-30T23:00:00.000Z', '2026-12-01T23:00:00.000Z')) },
    fakes: { 'https://h:6443': RENEWS },
  });

  await vi.advanceTimersByTimeAsync(2 * HOUR);

  expect({ status: s.page('atlas-b')?.status, note: s.page('atlas-b')?.setupNote, started: wire.started, sent: wire.sent, lines: s.linesOf('atlas-b'), leaks: s.leaks() }).toStrictEqual({
    status: { state: 'unreachable', since: new Date('2026-12-02T08:00:00.000Z'), reason: "netatlas's token in atlas-b expired at 2026-12-01 23:00 UTC, while netatlas was stopped" },
    note: "netatlas's token in atlas-b expired while netatlas was stopped. Set it up again: paste a kubeconfig for atlas-b.",
    started: [],
    sent: [],
    lines: ['cluster {"event":"token-expired","cluster":"atlas-b","expired":"2026-12-01T23:00:00.000Z"}'],
    leaks: [],
  });
});

// netatlas 0.5.1 kept a record whose token has no expiry. This release shows the cluster and never reads it with that
// token; the record stays, so the cluster can be removed or set up again.
it('at start, a record netatlas 0.5.1 kept is shown and not read: unreachable, with its note, one line, and its token held nowhere', async () => {
  const s = await started({ at: '2026-11-30T12:30:00.000Z', records: { 'atlas-b': JSON.stringify(RECORD_OF_0_5_1) }, fakes: { 'https://h:6443': RENEWS } });

  await vi.advanceTimersByTimeAsync(2 * HOUR);

  expect({ status: s.page('atlas-b')?.status, note: s.page('atlas-b')?.setupNote, started: wire.started, sent: wire.sent, lines: s.linesOf('atlas-b'), leaks: s.leaks() }).toStrictEqual({
    status: { state: 'unreachable', since: new Date('2026-11-30T12:30:00.000Z'), reason: 'netatlas 0.5.1 set up atlas-b with a token that has no expiry, which this release does not use' },
    note: 'Set it up again: paste a kubeconfig for atlas-b. Until then netatlas does not read atlas-b.',
    started: [],
    sent: [],
    lines: ['cluster {"event":"record-old","cluster":"atlas-b","version":"0.5.1"}'],
    leaks: [],
  });
  expect({ record: s.m.addedRecord('atlas-b'), token: s.m.currentToken('atlas-b'), listed: s.m.listedLogin('atlas-b') }).toStrictEqual({
    record: { old: true, version: '0.5.1' },
    token: undefined,
    listed: undefined,
  });
});

// A values entry with login type added and no record waits to be added on the page: nothing to read it with yet.
it('at start, a values entry with login type added and no record waits: unreachable until added, with its note, nothing sent, and not listed for the setup', async () => {
  const s = await started({ at: '2026-11-30T12:30:00.000Z', values: LAB_VALUES });

  expect({ status: s.page('lab')?.status, note: s.page('lab')?.setupNote, started: wire.started, sent: wire.sent, listed: s.recordDeps.listed('lab') }).toStrictEqual({
    status: { state: 'unreachable', since: new Date('2026-11-30T12:30:00.000Z'), reason: WAITING },
    note: ADD_LAB,
    started: [],
    sent: [],
    listed: false,
  });
});

/** lab joined: the record's server, CA and token, and the values' Prometheus and Istio settings. */
const LAB_JOINED: ClusterConfig = {
  name: 'lab',
  server: 'https://10.0.0.5:6443',
  ca: { data: 'Q0E=' },
  login: { type: 'added' },
  istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
  prometheus: { url: 'http://prometheus.lab.example.com:9090', auth: { type: 'none' } },
};

// A record whose name is a values entry with login type added is joined to it, not ignored as a name the values hide.
it('at start, a record of a values entry with login type added is joined to it and read, with no line', async () => {
  const s = await started({ at: '2026-11-30T12:30:00.000Z', values: LAB_VALUES, records: { lab: JSON.stringify(LAB_RECORD) } });

  expect({ started: wire.started, lines: s.linesOf('lab'), leaks: s.leaks() }).toStrictEqual({ started: [LAB_JOINED], lines: [], leaks: [] });
});

// Removing a joined entry on the page puts it back to waiting: the values still list it, and its renewal stops with its
// reading, so nothing is sent to lab when its renewal would have come.
it('removing a joined values entry puts it back to waiting: still listed, no record, its reading stopped, and nothing sent after', async () => {
  const s = await started({ at: '2026-11-30T12:30:00.000Z', values: LAB_VALUES, records: { lab: JSON.stringify(LAB_RECORD) } });
  await vi.advanceTimersByTimeAsync(10 * MINUTE);

  await s.m.removeCluster('lab');
  await vi.advanceTimersByTimeAsync(2 * HOUR);

  expect({
    status: s.page('lab')?.status,
    note: s.page('lab')?.setupNote,
    record: s.m.addedRecord('lab'),
    listed: s.hasCluster('lab'),
    stopped: wire.stopped,
    sent: wire.sent,
  }).toStrictEqual({
    status: { state: 'unreachable', since: new Date('2026-11-30T12:40:00.000Z'), reason: WAITING },
    note: ADD_LAB,
    record: undefined,
    listed: true,
    stopped: ['lab'],
    sent: [],
  });
});

// Setting a cluster up again while its token is renewed starts a renewal of the new record, and the old one must stop:
// two renewals of one key would each make the other's test op fail, and the token would expire at most a day later.
it('setting a cluster up again while its token is renewed stops the old renewal: two renewal moments later, two patches name it, one at each', async () => {
  const s = await started({ at: '2026-11-30T12:30:00.000Z', records: { 'atlas-b': JSON.stringify(RECORD) }, fakes: { 'https://h:6443': RENEWS } });
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  const again = recordAt('2026-11-30T12:40:00.000Z', '2026-12-01T12:40:00.000Z', { at: '2026-11-30T12:40:00.000Z' });

  s.m.addCluster('atlas-b', again);
  await vi.advanceTimersByTimeAsync(2 * HOUR + MINUTE);

  const first = { ...again, issuedAt: '2026-11-30T13:40:00.000Z', expiresAt: '2026-12-01T13:40:00.000Z' };
  const second = { ...again, issuedAt: '2026-11-30T14:40:00.000Z', expiresAt: '2026-12-01T14:40:00.000Z' };
  const patch = (renewed: AddedRecord, next: AddedRecord, at: string) => ({
    method: 'PATCH',
    path: CLUSTERS_SECRET,
    body: [
      { op: 'test', path: '/data/atlas-b', value: stored(renewed) },
      { op: 'replace', path: '/data/atlas-b', value: stored(next) },
    ],
    contentType: JSON_PATCH,
    at,
  });
  expect({ tokenRequests: wire.sent.filter((r) => r.path === PATHS.tokenRequest).map((r) => [r.method, r.at]), patches: wire.own }).toStrictEqual({
    tokenRequests: [
      ['POST', '2026-11-30T13:40:00.000Z'],
      ['POST', '2026-11-30T14:40:00.000Z'],
    ],
    patches: [patch(again, first, '2026-11-30T13:40:00.000Z'), patch(first, second, '2026-11-30T14:40:00.000Z')],
  });
});

/** The note a record of other rules gives atlas-b: the person sets it up again. */
const RULES_NOTE = "netatlas's access in atlas-b was set up by netatlas 0.5.0, and this release needs other rules. Set it up again: paste a kubeconfig for atlas-b.";

// The renewal is netatlas's own, asked by no person, so it runs with the proxy login as with the password one, and its
// lines name only the cluster. Its note is its own: a renewal that works clears it and leaves the note of the record's
// rules, and the rules note never hides it.
it("with the proxy login, a refused renewal's note shows beside the rules note, and the renewal that then works clears only its own; its lines name no person", async () => {
  const s = await started({
    at: '2026-11-30T12:30:00.000Z',
    settings: { login: PROXY_LOGIN },
    records: { 'atlas-b': JSON.stringify({ ...RECORD, rules: 'rules-of-another-release', version: '0.5.0' }) },
    // No binding of the renew Role yet: atlas-b refuses netatlas's TokenRequest.
    fakes: { 'https://h:6443': { objects: ACCOUNT, clock: () => new Date() } },
  });
  const notes = () => ({ setupNote: s.page('atlas-b')?.setupNote, renewalNote: s.page('atlas-b')?.renewalNote });

  await vi.advanceTimersByTimeAsync(30 * MINUTE + 1000);
  const refused = notes();
  s.fakes['https://h:6443']?.objects.set(PATHS.renewBinding, RENEW_BINDING);
  // The first retry comes a minute after the refusal.
  await vi.advanceTimersByTimeAsync(MINUTE);

  expect({ refused, renewed: notes(), lines: s.linesOf('atlas-b'), patches: wire.own.map((p) => p.at), leaks: s.leaks() }).toStrictEqual({
    refused: {
      setupNote: RULES_NOTE,
      renewalNote: 'netatlas could not renew its token in atlas-b: the API server answered 403. The token stops working at 2026-12-01 12:00 UTC. Set it up again: paste a kubeconfig for atlas-b.',
    },
    renewed: { setupNote: RULES_NOTE, renewalNote: undefined },
    lines: [
      'cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"the API server answered 403","expires":"2026-12-01T12:00:00.000Z"}',
      'cluster {"event":"token-renewed","cluster":"atlas-b","expires":"2026-12-01T13:01:00.000Z"}',
    ],
    patches: ['2026-11-30T13:01:00.000Z'],
    leaks: [],
  });
});

// A request that throws, rather than answering as KubeRequester promises, is a renewal the API server did not answer:
// the renewal goes on to its retry, and no rejection is left for nobody to handle.
it('a TokenRequest whose sending throws counts as one atlas-b did not answer: one line, no note, and no rejection left unhandled', async () => {
  const unhandled = unhandledRejections();
  cleanups.push(() => unhandled.stop());
  const s = await started({
    at: '2026-11-30T12:30:00.000Z',
    records: { 'atlas-b': JSON.stringify(RECORD) },
    fakes: {
      'https://h:6443': {
        ...RENEWS,
        answer: (call) => {
          if (call.path === PATHS.tokenRequest) throw new Error('the connection was reset');
          return undefined;
        },
      },
    },
  });

  await vi.advanceTimersByTimeAsync(30 * MINUTE + 1000);
  await macrotask();

  expect({ lines: s.linesOf('atlas-b'), note: s.page('atlas-b')?.renewalNote, patches: wire.own, unhandled: unhandled.reasons }).toStrictEqual({
    lines: ['cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"the API server stopped answering","expires":"2026-12-01T12:00:00.000Z"}'],
    note: undefined,
    patches: [],
    unhandled: [],
  });
});

it("a patch of netatlas's own Secret that throws is a write that was not stored: one line, its note, and no rejection left unhandled", async () => {
  const unhandled = unhandledRejections();
  cleanups.push(() => unhandled.stop());
  const s = await started({ at: '2026-11-30T12:30:00.000Z', records: { 'atlas-b': JSON.stringify(RECORD) }, fakes: { 'https://h:6443': RENEWS } });
  wire.ownRejects = true;

  await vi.advanceTimersByTimeAsync(30 * MINUTE + 1000);
  await macrotask();

  expect({ lines: s.linesOf('atlas-b'), note: s.page('atlas-b')?.renewalNote, unhandled: unhandled.reasons }).toStrictEqual({
    lines: ['cluster {"event":"token-renewal-failed","cluster":"atlas-b","reason":"netatlas could not store the new token: the API server stopped answering","expires":"2026-12-01T12:00:00.000Z"}'],
    note: 'netatlas could not renew its token in atlas-b: netatlas could not store the new token: the API server stopped answering. The token stops working at 2026-12-01 12:00 UTC. Set it up again: paste a kubeconfig for atlas-b.',
    unhandled: [],
  });
});

/** The one line start gives a key of <release>-clusters that holds no record it reads. */
const unreadable = (cluster: string) => `cluster {"event":"record-unreadable","cluster":"${cluster}"}`;
/** A token no header can carry, as no setup and no renewal writes it. */
const UNCARRIABLE = `${MARKER} and more`;

// A token no header can carry was written some other way than a setup or a renewal, which both refuse it. Its record is
// no record: netatlas never holds the token for a request, and a cluster the values do not list is not shown, as any key
// that holds no record. No text names a token file, which it never read.
it('at start, a record whose token no header can carry is no record: one line, nothing started or sent, no token held, and the cluster not shown', async () => {
  const s = await started({ at: '2026-11-30T12:30:00.000Z', records: { 'atlas-b': JSON.stringify({ ...RECORD, token: UNCARRIABLE }) }, fakes: { 'https://h:6443': RENEWS } });

  await vi.advanceTimersByTimeAsync(2 * HOUR);

  expect({
    lines: s.linesOf('atlas-b'),
    started: wire.started,
    sent: wire.sent,
    shown: [s.page('atlas-b'), s.hasCluster('atlas-b'), s.m.registeredCluster('atlas-b'), s.m.addedRecord('atlas-b')],
    tokenFile: s.leaks('token file'),
    leaks: s.leaks(),
  }).toStrictEqual({ lines: [unreadable('atlas-b')], started: [], sent: [], shown: [undefined, false, undefined, undefined], tokenFile: [], leaks: [] });
  expect(s.m.currentToken('atlas-b')).toBe(undefined);
});

// The same record for a values entry with login type added leaves the entry waiting, as one with no record waits.
it('at start, such a record of a values entry with login type added leaves it waiting: one line, nothing started or sent, and no token held', async () => {
  const s = await started({ at: '2026-11-30T12:30:00.000Z', values: LAB_VALUES, records: { lab: JSON.stringify({ ...LAB_RECORD, token: UNCARRIABLE }) } });

  await vi.advanceTimersByTimeAsync(2 * HOUR);

  expect({
    status: s.page('lab')?.status,
    note: s.page('lab')?.setupNote,
    lines: s.linesOf('lab'),
    started: wire.started,
    sent: wire.sent,
    record: s.m.addedRecord('lab'),
    tokenFile: s.leaks('token file'),
    leaks: s.leaks(),
  }).toStrictEqual({
    status: { state: 'unreachable', since: new Date('2026-11-30T12:30:00.000Z'), reason: WAITING },
    note: ADD_LAB,
    lines: [unreadable('lab')],
    started: [],
    sent: [],
    record: undefined,
    tokenFile: [],
    leaks: [],
  });
  expect(s.m.currentToken('lab')).toBe(undefined);
});

/** Custom rules that hold 1001 rules, one more than netatlas reads: each turns one of Krane's rules off. */
const TOO_MANY_RULES = `rules:\n${'  - {id: risky-get-secrets, disabled: true}\n'.repeat(1001)}`;

/** Values that list atlas-a, read with a token: a cluster start() starts at once. */
const tokenValues = () =>
  ['clusters:', '  - name: atlas-a', '    server: https://h:6443', '    caData: LS0t', '    login:', '      type: token', `      tokenFile: ${secretFile('token', 'cluster-token-fixture\n')}`, ''].join('\n');

/** What `run` throws, by its message; undefined when it returns. */
function thrownBy(run: () => void): string | undefined {
  try {
    run();
    return undefined;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

// The settings are read before anything else, so a settings value netatlas cannot read stops the server before it starts
// any cluster, with the sentence every settings value it cannot read gives.
it('a settings value netatlas cannot read stops the start with the settings sentence, and no cluster is started', async () => {
  const s = await prepared({ values: tokenValues(), krane: { customRules: TOO_MANY_RULES, allowList: '' } });
  const file = process.env.NETATLAS_SETTINGS_FILE;
  wire.on = true;

  expect({ thrown: thrownBy(() => s.m.start()), started: wire.started }).toStrictEqual({
    thrown: `netatlas cannot read its settings (${file}): krane.customRules holds more than 1000 rules.`,
    started: [],
  });
});

// With both Krane values empty the settings never read Krane's file, so the start's own read is the only one: without it
// a missing file would show as an error on every Access page instead of stopping the server.
it("Krane's carried file that is missing stops the start with the loader's sentence, and no cluster is started", async () => {
  const s = await prepared({ values: tokenValues() });
  const folder = mkdtempSync(join(tmpdir(), 'netatlas-no-krane-'));
  const cwd = vi.spyOn(process, 'cwd').mockReturnValue(folder);
  cleanups.push(() => cwd.mockRestore());
  wire.on = true;

  expect({ thrown: thrownBy(() => s.m.start()), started: wire.started }).toStrictEqual({
    thrown: `netatlas cannot read Krane's rules (${join(folder, 'third-party', 'krane', 'rules.yaml')}): there is no such file.`,
    started: [],
  });
});

/** A User's name a binding of the cluster holds, which a page shows and netatlas's own log never holds. */
const SUBJECT = 'secret-subject-name';

// RBAC objects name users and groups: the Access page shows them to whoever signed in, and netatlas's own log never holds
// one. The real reader, Kubescape and alerts sources read a cluster whose one ClusterRoleBinding names a User, until the
// cluster's page holds that binding.
it("netatlas's own log holds no name of a subject that the cluster's bindings name, while its page holds the binding", async () => {
  const certs = testCertificates();
  const binding = {
    metadata: { name: 'secret-readers', resourceVersion: '1' },
    roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'view' },
    subjects: [{ kind: 'User', apiGroup: 'rbac.authorization.k8s.io', name: SUBJECT }],
  };
  const server = await fakeApiServer(certs, { '/apis/rbac.authorization.k8s.io/v1/clusterrolebindings': [binding] });
  const values = [
    'clusters:',
    '  - name: atlas-b',
    `    server: ${server}`,
    `    caData: ${Buffer.from(certs.ca).toString('base64')}`,
    '    login:',
    '      type: token',
    `      tokenFile: ${secretFile('token', 'cluster-token-fixture\n')}`,
    '',
  ].join('\n');
  const s = await prepared({ values });
  s.m.start();
  // start() gives no way to stop what it started: the registry's entry for atlas-b holds the reading, stopped before the
  // fake API server closes, so nothing it does after the row is printed.
  cleanups.push(() => (globalThis as Record<symbol, { clusters: Map<string, { reading?: { stop(): Promise<void> } }> } | undefined>)[Symbol.for('netatlas.registry')]?.clusters.get('atlas-b')?.reading?.stop());
  const subjects = () => (s.views.snapshotOf(s.store(), 'atlas-b')?.resources?.rbac?.clusterRoleBindings ?? []).flatMap((b) => b.subjects.map((x) => `${x.kind} ${x.name}`));

  await vi.waitFor(() => expect(subjects()).toStrictEqual([`User ${SUBJECT}`]), { timeout: 10_000 });

  expect({ subjects: subjects(), printed: s.printed.filter((line) => line.includes(SUBJECT)) }).toStrictEqual({ subjects: [`User ${SUBJECT}`], printed: [] });
}, 15_000);
