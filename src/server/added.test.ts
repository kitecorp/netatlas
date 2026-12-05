import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { POST as signInPOST } from '@/app/api/session/route';
import { addedConfig, readAddedRecords, setupNote } from './added';
import type { ClusterConfig } from './registry';
import { cookieOf, serverSettingsFile, signInRequest, withSession } from './session.fixture';
import { recordOf, type AddedRecord, type SetupDeps, type SetupMode } from './setup';
import { setupDepsFor } from './setup-deps';
import {
  fakeCluster,
  mountedSecret,
  PATHS,
  RECORD,
  RECORD_OF_0_5_1,
  reviewsIn,
  RULES_HASH,
  SETUP_CA,
  storedTextOf,
  writeRulesFiles,
  type FakeCall,
  type FakeCluster,
  type FakeClusterOptions,
} from './setup.fixture';
import { requireSession, type SignedIn } from './signed-in';
import { registeredCluster, removeCluster, start } from './start';
import { getStore, type ChangeKind, type Store } from './store';
import { snapshotOf, snapshots } from './views';

// The clusters set up on the page while the server runs: read at once, read again at every start from their records in
// <release>-clusters, and forgotten when removed. start() runs once for the file, as the store it makes lives on
// globalThis for the whole worker. Nothing connects anywhere: each cluster's runner and Kubescape source are fakes that
// record what they were asked, and every request netatlas sends goes to a fake API server (setup.fixture.ts). The token
// every record keeps is the placeholder `token-under-test`, which nothing accepts.

// Each cluster's runner, in place of the one that probes its API server: it records its start and its stop.
const runners = vi.hoisted(() => ({ started: [] as [cluster: string, login: string][], stopped: [] as string[] }));
vi.mock('./runner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./runner')>()),
  createRunner: (c: ClusterConfig) => ({
    start() {
      runners.started.push([c.name, c.login.type]);
    },
    stop() {
      runners.stopped.push(c.name);
      return Promise.resolve();
    },
  }),
}));

// Each cluster's Kubescape source, which would poll its API server: it reads nothing.
vi.mock('./sources/kubescape', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./sources/kubescape')>()),
  kubescapeSource: () => ({ label: 'Kubescape', start: () => Promise.resolve(), stop: () => Promise.resolve() }),
}));

// Each cluster's source of the node agents' alerts, which would list pods and read their logs: it reads nothing, so the
// rows that count the requests of a cluster count only what they mean to.
vi.mock('./sources/alerts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./sources/alerts')>()),
  alertsSource: () => ({ label: 'Alerts', start: () => Promise.resolve(), stop: () => Promise.resolve() }),
}));

// The API servers, by server address: what netatlas asks with a cluster's KubeConfig goes to the fake at its server,
// which tells netatlas's token from any other.
const api = vi.hoisted(() => new Map<string, FakeCluster>());
vi.mock('./kube-request', async (importOriginal) => {
  const { fakeApiAt } = await import('./setup.fixture');
  return { ...(await importOriginal<typeof import('./kube-request')>()), kubeRequester: fakeApiAt(api) };
});

/** A record of the release that runs, at `server`, with `changes`. */
const at = (server: string, changes: Partial<AddedRecord> = {}): AddedRecord => ({ ...RECORD, server, ...changes });
/** What a record set up by another release holds: rules other than this release's, and that release's version. */
const OLDER: Partial<AddedRecord> = { rules: 'rules-of-another-release', version: '0.5.0' };

/** The records <release>-clusters holds as the server starts, by cluster. */
const AT_START: Readonly<Record<string, AddedRecord>> = {
  // A name the values list too.
  'atlas-b': at('https://recorded.example:6443'),
  'atlas-b-old': at('https://old.example:6443', OLDER),
  // Set up while the install was writer: the install is viewer now, and its account there may still write.
  'atlas-b-leftover': at('https://leftover.example:6443'),
  'atlas-b-viewer': at('https://viewer.example:6443', { mode: 'viewer' }),
  'atlas-b-local': at('https://127.0.0.1:6443'),
  'atlas-b-gone': at('https://gone.example:6443'),
  'atlas-b-again': at('https://again.example:6443', OLDER),
  // Their viewer check at start answers only when a row releases it (HELD). The start rows wait for the other checks
  // meanwhile, so the checks at start are asked side by side: none waits for another cluster's answer.
  'atlas-b-waits-removed': at('https://waits-removed.example:6443'),
  'atlas-b-waits-set-up-again': at('https://waits-again.example:6443'),
};

/**
 * The files of <release>-clusters that are no record, by name: one holds no record, and one a whole record under a name
 * no cluster may have (a DNS label, as every name in the URLs; a Secret's key may also hold a dot). Each text holds a
 * placeholder no line may repeat.
 */
const NOT_RECORDS: Readonly<Record<string, string>> = {
  'atlas-b-broken': 'not a record: secret-under-test',
  'atlas-b.dotted': JSON.stringify(at('https://dotted.example:6443')),
};

/** The placeholders of a record's token, of a file's text and of a version written by hand, which no line and no page may hold. */
const MARKERS = /token-under-test|secret-under-test|version-under-test/;

/** The question of the viewer check. */
const UPDATE = 'update networking.k8s.io/networkpolicies';

/** What releases each held viewer check. */
const HELD = { 'atlas-b-waits-removed': Promise.withResolvers<void>(), 'atlas-b-waits-set-up-again': Promise.withResolvers<void>() };

/** Holds the first viewer check a fake gets until `release` settles; every other request answers at once. */
function holdingFirstCheck(release: Promise<void>): (call: FakeCall) => Promise<void> | undefined {
  let holding = false;
  return (call) => {
    if (holding || call.path !== PATHS.selfSubjectAccessReviews) return undefined;
    holding = true;
    return release;
  };
}

/** Each fake API server's options, by cluster; the others answer as fakeCluster does with none. */
const FAKES: Readonly<Record<string, FakeClusterOptions>> = {
  'atlas-b-leftover': { allows: [UPDATE] },
  'atlas-b-waits-removed': { allows: [UPDATE], hold: holdingFirstCheck(HELD['atlas-b-waits-removed'].promise) },
  // Its account may write while netatlas-writer's binding is there: the row that sets it up again deletes it first.
  'atlas-b-waits-set-up-again': {
    objects: { [PATHS.writerBinding]: { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'ClusterRoleBinding', metadata: { name: 'netatlas-writer' } } },
    hold: holdingFirstCheck(HELD['atlas-b-waits-set-up-again'].promise),
  },
};

/** The one cluster the values list, as the registry reads it. */
const LISTED: ClusterConfig = {
  name: 'atlas-b',
  server: 'https://atlas-b.example:6443',
  ca: { data: SETUP_CA },
  login: { type: 'token', tokenFile: '/var/run/netatlas/clusters/atlas-b/token' },
  istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
};

const root = mkdtempSync(join(tmpdir(), 'netatlas-added-'));
/** Everything printed while the file runs: no line may hold a record's token. */
const printed: string[] = [];
let signedIn: SignedIn;
let store: Store;

beforeAll(async () => {
  // Every record here was received at 12:00 on 30 November 2026 and expires a day later: the file runs half an hour
  // after, so each one is current and none is due for renewal. Only the date is fake: every timer runs as it does.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-30T12:30:00.000Z'));
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(args.map(String).join(' '));
    });
  }
  for (const [name, r] of Object.entries(AT_START)) api.set(r.server, fakeCluster(FAKES[name] ?? {}));
  mountedSecret(join(root, 'added'), { ...Object.fromEntries(Object.entries(AT_START).map(([name, r]) => [name, JSON.stringify(r)])), ...NOT_RECORDS });
  writeFileSync(
    join(root, 'clusters.yaml'),
    [
      'clusters:',
      '  - name: atlas-b',
      '    server: https://atlas-b.example:6443',
      `    caData: ${SETUP_CA}`,
      '    login:',
      '      type: token',
      '      tokenFile: /var/run/netatlas/clusters/atlas-b/token',
      '',
    ].join('\n'),
  );
  vi.stubEnv('NETATLAS_CLUSTERS_FILE', join(root, 'clusters.yaml'));
  const server = serverSettingsFile({ mode: 'viewer', addedDir: join(root, 'added') });
  // This release's rules, beside the settings as the chart mounts them: a record holding RULES_HASH needs no others.
  writeRulesFiles(dirname(process.env.NETATLAS_SETTINGS_FILE ?? ''));

  start();

  const cookie = cookieOf(await signInPOST(signInRequest({ password: server.password() })));
  const made = await requireSession(withSession('http://localhost:3000/api/clusters', cookie));
  if (made instanceof Response) throw new Error(`requireSession answered ${made.status} to a live session`);
  signedIn = made;
  const held = getStore(signedIn);
  if (held === undefined) throw new Error('start() made no store');
  store = held;
});

afterAll(() => {
  // A row that failed may have left its check held.
  for (const held of Object.values(HELD)) held.resolve();
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Resolves after one macrotask: once a fake has answered, netatlas has then done all it was going to do with the answer. */
const macrotask = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** The fake API server of a cluster AT_START holds a record of. */
function fakeOf(cluster: string): FakeCluster {
  const fake = api.get(AT_START[cluster]?.server ?? '');
  if (fake === undefined) throw new Error(`no fake API server for ${cluster}`);
  return fake;
}

/** The added clusters whose viewer check at start the start rows read. */
const CHECKED = ['atlas-b-old', 'atlas-b-leftover', 'atlas-b-viewer'];
let checked: Promise<void> | undefined;
/** Resolves once each of CHECKED's API servers has been asked at start, and netatlas has read every answer. */
function startChecked(): Promise<void> {
  checked ??= (async () => {
    // Bounded only against a hang, and within the test's own 5 seconds: the fakes answer at once. A failure names the
    // clusters nobody asked.
    await vi.waitFor(() => expect(CHECKED.filter((name) => fakeOf(name).calls.length === 0)).toStrictEqual([]), { timeout: 2000 });
    await macrotask();
  })();
  return checked;
}

const startsOf = (cluster: string) => runners.started.filter(([name]) => name === cluster);

/** Collects every rejection nothing handled, until stop(). Vitest reports each one too, failing the run. */
function unhandledRejections(): { reasons: string[]; stop(): void } {
  const reasons: string[] = [];
  const collect = (reason: unknown) => reasons.push(reason instanceof Error ? reason.message : String(reason));
  process.on('unhandledRejection', collect);
  return { reasons, stop: () => void process.off('unhandledRejection', collect) };
}

/** What a page or a log line holds of a record's token: the clusters' snapshots and everything printed. */
const leaks = (): string[] => [JSON.stringify(snapshots(store)), ...printed].filter((text) => text.includes('token-under-test'));

/** The changes of `cluster` the store announces until `act` has ended. */
async function heardWhile(cluster: string, act: () => Promise<void>): Promise<[string, ChangeKind][]> {
  const heard: [string, ChangeKind][] = [];
  const off = store.on((name, kind) => heard.push([name, kind]));
  try {
    await act();
  } finally {
    off();
  }
  return heard.filter(([name]) => name === cluster);
}

/** RECORD without `key`, as JSON. */
const recordWithout = (key: keyof AddedRecord): string => JSON.stringify(Object.fromEntries(Object.entries(RECORD).filter(([k]) => k !== key)));

/** Records of this release without both times, each a time, by the file that holds each: no record, as any damaged key. */
const WITHOUT_TIMES: readonly [name: string, file: string, json: string][] = [
  ['a record with expiresAt and no issuedAt', 'atlas-b-no-issued', recordWithout('issuedAt')],
  ['a record with issuedAt and no expiresAt', 'atlas-b-no-expiry', recordWithout('expiresAt')],
  ['a record whose expiresAt is no time', 'atlas-b-expiry-no-time', JSON.stringify({ ...RECORD, expiresAt: 'tomorrow' })],
  ['a record whose issuedAt is no time', 'atlas-b-issued-no-time', JSON.stringify({ ...RECORD, issuedAt: '' })],
];

/**
 * Records with neither time whose version is no version, by the file that holds each: an earlier release's record names
 * the release that wrote it, three numbers joined by dots, and that text reaches a page and a log line.
 */
const NO_VERSION: readonly [name: string, file: string, json: string][] = [
  ['a record with neither time whose version is a sentence', 'atlas-b-version-sentence', JSON.stringify({ ...RECORD_OF_0_5_1, version: 'version-under-test, set by hand' })],
  ['a record with neither time whose version holds a line break', 'atlas-b-version-break', JSON.stringify({ ...RECORD_OF_0_5_1, version: '0.5.1\nversion-under-test' })],
  ['a record with neither time whose version is empty', 'atlas-b-version-empty', JSON.stringify({ ...RECORD_OF_0_5_1, version: '' })],
  ['a record with neither time whose version is two numbers', 'atlas-b-version-two', JSON.stringify({ ...RECORD_OF_0_5_1, version: '0.5' })],
];

/**
 * Records of this release, with both times and each a time, whose version is no version, by the file that holds each: the
 * record names the release that set the cluster up, and the page's note shows that text when the rules differ.
 */
const CURRENT_NO_VERSION: readonly [name: string, file: string, json: string][] = [
  ['a record with both times whose version is a sentence', 'atlas-b-current-version-sentence', JSON.stringify({ ...RECORD, version: 'version-under-test, set by hand' })],
  ['a record with both times whose version holds a line break', 'atlas-b-current-version-break', JSON.stringify({ ...RECORD, version: '0.13.0\nversion-under-test' })],
  ['a record with both times whose version is empty', 'atlas-b-current-version-empty', JSON.stringify({ ...RECORD, version: '' })],
  ['a record with both times whose version is two numbers', 'atlas-b-current-version-two', JSON.stringify({ ...RECORD, version: '0.6' })],
];

/** Every file the folder rows read that holds no record netatlas reads. */
const NOT_READ = [...WITHOUT_TIMES, ...NO_VERSION, ...CURRENT_NO_VERSION];

/** A viewer record as a person may have written it, spread over lines: its stored text is these bytes, not the JSON again. */
const VIEWER_SPREAD = JSON.stringify({ ...RECORD, mode: 'viewer' }, null, 2);

// The pod mounts <release>-clusters as a folder with one file per cluster, beside the kubelet's own two entries. Each
// record comes with its stored text: the file's bytes in base64, as the Secret holds them, which a renewal's patch
// tests the key against.
it.each<[string, () => string, Record<string, { record: AddedRecord; stored: string }>]>([
  [
    'a folder mounted with two records: both, by name',
    () => {
      const folder = join(root, 'two-records');
      mountedSecret(folder, { 'atlas-b-added': JSON.stringify(RECORD), 'atlas-b-viewer': VIEWER_SPREAD });
      return folder;
    },
    {
      'atlas-b-added': { record: RECORD, stored: storedTextOf(JSON.stringify(RECORD)) },
      'atlas-b-viewer': { record: { ...RECORD, mode: 'viewer' }, stored: storedTextOf(VIEWER_SPREAD) },
    },
  ],
  [
    'a folder holding a file that is no record: the record alone',
    () => {
      const folder = join(root, 'one-record-one-not');
      mountedSecret(folder, { 'atlas-b-added': JSON.stringify(RECORD), 'atlas-b-damaged': 'not a record: secret-under-test' });
      return folder;
    },
    { 'atlas-b-added': { record: RECORD, stored: storedTextOf(JSON.stringify(RECORD)) } },
  ],
  [
    'a folder holding a whole record under a name no cluster may have: none',
    () => {
      const folder = join(root, 'misnamed-record');
      mountedSecret(folder, { 'atlas-b.misnamed': JSON.stringify(RECORD) });
      return folder;
    },
    {},
  ],
  ['a folder that is not there: none', () => join(root, 'not-mounted'), {}],
])('readAddedRecords of %s', (_name, folder, expected) => {
  const records = Object.fromEntries(readAddedRecords(folder()));

  expect({ records, withText: printed.filter((line) => MARKERS.test(line)) }).toStrictEqual({ records: expected, withText: [] });
});

// A file holding a record without both times, or with a version that is no version, is skipped as any file that is no
// record, with the same one line.
it.each(NOT_READ)('readAddedRecords of a folder holding %s: none, and one line names it and nothing of its text', (_name, file, json) => {
  const folder = join(root, file);
  mountedSecret(folder, { [file]: json });

  const records = Object.fromEntries(readAddedRecords(folder));

  expect({ records, lines: printed.filter((line) => line.includes(`"cluster":"${file}"`)), withText: printed.filter((line) => MARKERS.test(line)) }).toStrictEqual({
    records: {},
    lines: [`cluster {"event":"record-unreadable","cluster":"${file}"}`],
    withText: [],
  });
});

/** The files the tables above read, whose lines, if readAddedRecords prints them, are the tables' own. */
const TABLE_FILES = ['atlas-b-damaged', 'atlas-b.misnamed', ...NOT_READ.map(([, file]) => file)];

// A kept record as <release>-clusters holds it, read back: anything that is not a whole record is no record, so a
// damaged key never becomes a cluster netatlas reads with half a login. A whole record has both times, each a time: one
// with only one of them, or with one that is no time, is no record either, nor is a whole record whose version is not
// three numbers joined by dots; only a record with neither time and such a version is the old form below.
it.each<[string, string, AddedRecord | undefined]>([
  ['a whole record', JSON.stringify(RECORD), RECORD],
  ['a whole record in viewer', JSON.stringify({ ...RECORD, mode: 'viewer' }), { ...RECORD, mode: 'viewer' }],
  ['text that is not JSON', '{"server":', undefined],
  ...(['server', 'caData', 'token', 'mode', 'rules', 'version', 'at'] as const).map((key): [string, string, undefined] => [`a record without ${key}`, recordWithout(key), undefined]),
  ['a record whose mode is access', JSON.stringify({ ...RECORD, mode: 'access' }), undefined],
  ...NOT_READ.map(([name, , json]): [string, string, undefined] => [name, json, undefined]),
  ['a record with neither time whose version is a number', JSON.stringify({ ...RECORD_OF_0_5_1, version: 5 }), undefined],
])('recordOf reads %s', (_name, json, expected) => {
  expect(recordOf(json)).toStrictEqual(expected);
});

// The renewal counts from when the token was received and when it expires, so a record keeps both.
it('recordOf reads the expiry of a record with every field', () => {
  const json = JSON.stringify({ ...RECORD, issuedAt: '2026-12-02T00:00:00.000Z', expiresAt: '2026-12-03T00:00:00.000Z' });

  expect(recordOf(json)?.expiresAt).toBe('2026-12-03T00:00:00.000Z');
});

// netatlas 0.5.x kept records with no times: their token has no expiry, which this release does not read. Such a record
// is no current record, and keeps only its version, so the pages can say which netatlas set it up.
it('recordOf reads a record netatlas 0.5.1 kept as an old record of that version', () => {
  expect(recordOf(JSON.stringify(RECORD_OF_0_5_1))).toStrictEqual({ old: true, version: '0.5.1' });
});

const ISTIO_DEFAULT = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };

// The config netatlas reads a cluster added on the page with holds its server and CA, and no token: each request asks
// for the token netatlas holds at that moment, so a renewed token takes over with no new config.
it("a cluster added on the page reads with its record's server and CA, and a login that holds no token", () => {
  expect(addedConfig('atlas-b', RECORD)).toStrictEqual({ name: 'atlas-b', server: 'https://h:6443', ca: { data: SETUP_CA }, login: { type: 'added' }, istio: ISTIO_DEFAULT });
});

// A values entry with login type added names a cluster added on the page: the record gives the server, CA and token,
// and the values give the rest.
it("a record joined to its values entry reads with the record's server and CA and the entry's Prometheus and Istio settings", () => {
  const listedLab: ClusterConfig = {
    name: 'lab',
    login: { type: 'added' },
    istio: ISTIO_DEFAULT,
    prometheus: { url: 'http://prometheus.lab.example.com:9090', auth: { type: 'none' } },
  };

  expect(addedConfig('lab', { ...RECORD, server: 'https://10.0.0.5:6443', caData: 'Q0E=' }, listedLab)).toStrictEqual({
    name: 'lab',
    server: 'https://10.0.0.5:6443',
    ca: { data: 'Q0E=' },
    login: { type: 'added' },
    istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' },
    prometheus: { url: 'http://prometheus.lab.example.com:9090', auth: { type: 'none' } },
  });
});

const WRITER_NOW = { rules: RULES_HASH, mode: 'writer' } as const;
const VIEWER_NOW = { rules: RULES_HASH, mode: 'viewer' } as const;

// What a page says of a cluster added on the page, at a later start: from its record, this release's
// rules and mode, and what netatlas's account there may do (undefined while that is not known). netatlas's name for the
// cluster is not the person's kubectl context for it, so the command holds the placeholder <cluster>, and the sentence
// before the advice says what goes in its place (ownContextSentence, src/model/add-cluster.ts).
it.each<[string, AddedRecord, { rules: string; mode: SetupMode }, boolean | undefined, string | undefined]>([
  [
    'a record of other rules names the netatlas that set it up',
    { ...RECORD, ...OLDER },
    WRITER_NOW,
    undefined,
    "netatlas's access in atlas-b-added was set up by netatlas 0.5.0, and this release needs other rules. Set it up again: paste a kubeconfig for atlas-b-added.",
  ],
  [
    'viewer, while its account may still change NetworkPolicies',
    RECORD,
    VIEWER_NOW,
    true,
    "netatlas's account in atlas-b-added may still change NetworkPolicies, from an earlier writer setup. Use your own kubectl context for atlas-b-added in place of <cluster>. Set it up again with a pasted kubeconfig, or run: kubectl --context <cluster> delete clusterrolebinding,clusterrole netatlas-writer",
  ],
  // Both notes hold: the one naming a right the account should not have wins, and setting it up again clears both.
  [
    'viewer, a record of other rules whose account may still change NetworkPolicies: the more serious note',
    { ...RECORD, ...OLDER },
    VIEWER_NOW,
    true,
    "netatlas's account in atlas-b-added may still change NetworkPolicies, from an earlier writer setup. Use your own kubectl context for atlas-b-added in place of <cluster>. Set it up again with a pasted kubeconfig, or run: kubectl --context <cluster> delete clusterrolebinding,clusterrole netatlas-writer",
  ],
  ['viewer, while its account may not', RECORD, VIEWER_NOW, false, undefined],
  ['viewer, before netatlas knows', RECORD, VIEWER_NOW, undefined, undefined],
  ['writer, whose account may change them', RECORD, WRITER_NOW, true, undefined],
  ["this release's rules in writer", RECORD, WRITER_NOW, undefined, undefined],
])('setupNote: %s', (_name, r, now, writeAllowed, expected) => {
  expect(setupNote('atlas-b-added', r, now, writeAllowed)).toBe(expected);
});

// The values list atlas-b and a record names atlas-b too: the listed entry is the one read, and the record is not read
// at all, so its server is never asked.
it('at start, a name both listed and recorded keeps the listed entry, and its record is ignored', async () => {
  await startChecked();

  expect({
    registered: registeredCluster('atlas-b'),
    inStore: store.clusters.get('atlas-b')?.config,
    started: startsOf('atlas-b'),
    askedAtTheRecordsServer: fakeOf('atlas-b').calls.length,
  }).toStrictEqual({ registered: LISTED, inStore: LISTED, started: [['atlas-b', 'token']], askedAtTheRecordsServer: 0 });
});

// The record of a name the values list keeps its token in <release>-clusters, and the page cannot remove it (the values
// list it), so start says it ignored it, in one line that names the cluster and nothing of its record.
it('at start, a record a cluster of the same name in values hides gives one line that names it', async () => {
  await startChecked();

  expect(printed.filter((line) => line.includes('"cluster":"atlas-b"'))).toStrictEqual(['cluster {"event":"record-ignored","cluster":"atlas-b"}']);
});

// In viewer, netatlas asks each cluster added on the page once at start whether its account there may still update
// NetworkPolicies: with that cluster's own token, cluster-wide, as the setup asks it.
it('the viewer check at start is one SelfSubjectAccessReview per added cluster, asked with its own token', async () => {
  await startChecked();

  const once = { requests: 1, reviews: ['update networking.k8s.io/networkpolicies'] };
  expect(Object.fromEntries(CHECKED.map((name) => [name, { requests: fakeOf(name).calls.length, reviews: reviewsIn(fakeOf(name).calls) }]))).toStrictEqual({
    'atlas-b-old': once,
    'atlas-b-leftover': once,
    'atlas-b-viewer': once,
  });
});

// A record of other rules says which netatlas set it up, and a cluster whose account may still write says how to take
// that back; netatlas reads each one all the same.
it("at start, each added cluster's note comes from its record and its viewer check, and no page or log line gets its token", async () => {
  await startChecked();

  expect({
    notes: Object.fromEntries(CHECKED.map((name) => [name, snapshotOf(store, name)?.setupNote])),
    started: CHECKED.filter((name) => startsOf(name).length > 0),
    leaks: leaks(),
  }).toStrictEqual({
    notes: {
      'atlas-b-old': "netatlas's access in atlas-b-old was set up by netatlas 0.5.0, and this release needs other rules. Set it up again: paste a kubeconfig for atlas-b-old.",
      'atlas-b-leftover':
        "netatlas's account in atlas-b-leftover may still change NetworkPolicies, from an earlier writer setup. Use your own kubectl context for atlas-b-leftover in place of <cluster>. Set it up again with a pasted kubeconfig, or run: kubectl --context <cluster> delete clusterrolebinding,clusterrole netatlas-writer",
      'atlas-b-viewer': undefined,
    },
    started: CHECKED,
    leaks: [],
  });
});

// The setup refuses a loopback server (addresses.ts); a record holding one was written some other way, and netatlas never
// connects to it. So the cluster is unreachable from the start, for that reason, and never reads as connecting.
it('at start, a record whose server is a loopback address is not started, is unreachable from the start, and its note says why', async () => {
  await startChecked();

  const status = snapshotOf(store, 'atlas-b-local')?.status;
  expect({
    started: startsOf('atlas-b-local'),
    state: status?.state,
    reason: status !== undefined && 'reason' in status ? status.reason : undefined,
    note: snapshotOf(store, 'atlas-b-local')?.setupNote,
  }).toStrictEqual({
    started: [],
    state: 'unreachable',
    reason: 'https://127.0.0.1:6443 is a loopback or metadata address, which netatlas never connects to.',
    note: 'https://127.0.0.1:6443 is a loopback or metadata address, which netatlas never connects to.',
  });
});

// A key of <release>-clusters that is no record (written by hand, or cut short), or that no cluster may be named, is
// skipped, and start says which in one line that holds nothing of the file's text.
it.each<[string, string, string]>([
  ['a file that is no record', 'atlas-b-broken', 'cluster {"event":"record-unreadable","cluster":"atlas-b-broken"}'],
  ['a whole record under a name no cluster may have', 'atlas-b.dotted', 'cluster {"event":"record-unreadable","cluster":"atlas-b.dotted"}'],
])('at start, %s is not read, and one line names it and nothing of its text', async (_name, file, line) => {
  await startChecked();

  expect({
    started: startsOf(file),
    inStore: store.clusters.has(file),
    registered: registeredCluster(file),
    linesOfIt: printed.filter((printedLine) => printedLine.includes(file)),
    withText: [JSON.stringify(snapshots(store)), ...printed].filter((text) => MARKERS.test(text)),
  }).toStrictEqual({ started: [], inStore: false, registered: undefined, linesOfIt: [line], withText: [] });
});

// The kubelet's own entries in the folder, `..data` and the folder of its last write, are no key and give no line: start
// names only the two files above.
it("at start, the kubelet's own entries give no line", async () => {
  await startChecked();

  expect(printed.filter((line) => line.includes('record-unreadable') && !TABLE_FILES.some((file) => line.includes(file))).sort()).toStrictEqual([
    'cluster {"event":"record-unreadable","cluster":"atlas-b-broken"}',
    'cluster {"event":"record-unreadable","cluster":"atlas-b.dotted"}',
  ]);
});

// The setup route's start: the cluster it set up is read at once. The mount shows a new key only after the kubelet's
// next sync, about a minute later, so the deps answer a second setup of the name from the record start was given: this
// folder never holds a file of atlas-b-added. Values do not list it, so setting it up again is never refused as listed.
it('a cluster set up on the page is read at once, with one cluster change, and the deps answer its record with no file', () => {
  const deps = setupDepsFor(signedIn);
  const added = at('https://added.example:6443');
  const heard: [string, ChangeKind][] = [];
  const off = store.on((name, kind) => heard.push([name, kind]));

  deps.start('atlas-b-added', added);
  // Read before anything is awaited: what start() made readable, it made readable at once.
  const atOnce = { snapshot: [snapshotOf(store, 'atlas-b-added')?.name, snapshotOf(store, 'atlas-b-added')?.status.state], heard: [...heard] };
  off();

  expect({
    ...atOnce,
    started: startsOf('atlas-b-added'),
    registered: registeredCluster('atlas-b-added')?.login.type,
    listed: deps.listed('atlas-b-added'),
    record: deps.added('atlas-b-added'),
    leaks: leaks(),
  }).toStrictEqual({
    snapshot: ['atlas-b-added', 'connecting'],
    heard: [['atlas-b-added', 'cluster']],
    started: [['atlas-b-added', 'added']],
    registered: 'added',
    listed: false,
    record: added,
    leaks: [],
  });
});

// Removing forgets the cluster in this server at once, whichever way it was read. The mount keeps showing a removed
// record until the kubelet's next sync, so the record a second setup is checked against is the one in memory: none.
it.each<[string, string, (deps: SetupDeps) => void]>([
  ['a cluster set up on the page', 'atlas-b-removed', (deps) => deps.start('atlas-b-removed', at('https://removed.example:6443'))],
  ['a cluster read at start, while the mount still shows its record', 'atlas-b-gone', () => {}],
])('removing %s stops its runner and forgets it everywhere', async (_name, cluster, before) => {
  const deps = setupDepsFor(signedIn);
  before(deps);
  const there = [store.clusters.has(cluster), registeredCluster(cluster) !== undefined, deps.added(cluster) !== undefined];

  const heard = await heardWhile(cluster, () => removeCluster(cluster));

  expect({
    there,
    stopped: runners.stopped.filter((name) => name === cluster),
    snapshot: snapshotOf(store, cluster),
    registered: registeredCluster(cluster),
    record: deps.added(cluster),
    heard,
    leaks: leaks(),
  }).toStrictEqual({ there: [true, true, true], stopped: [cluster], snapshot: undefined, registered: undefined, record: undefined, heard: [[cluster, 'cluster']], leaks: [] });
});

// "Set it up again", which the note asks for, starts the cluster with its new record: the note of the old record goes,
// and the old runner stops, so the cluster is never read twice.
it('setting a cluster up again replaces what start() read of it: its note goes and its old runner stops', async () => {
  const deps = setupDepsFor(signedIn);
  // Before: the note start() gave it from its record of other rules.
  await vi.waitFor(
    () =>
      expect(snapshotOf(store, 'atlas-b-again')?.setupNote).toBe(
        "netatlas's access in atlas-b-again was set up by netatlas 0.5.0, and this release needs other rules. Set it up again: paste a kubeconfig for atlas-b-again.",
      ),
    { timeout: 2000 },
  );
  const again = at('https://again.example:6443');

  deps.start('atlas-b-again', again);
  // Any check of the new record is answered at once, so one macrotask later netatlas has read it.
  await macrotask();

  expect({
    note: snapshotOf(store, 'atlas-b-again')?.setupNote,
    starts: startsOf('atlas-b-again').length,
    stopped: runners.stopped.filter((name) => name === 'atlas-b-again'),
    record: deps.added('atlas-b-again'),
    leaks: leaks(),
  }).toStrictEqual({ note: undefined, starts: 2, stopped: ['atlas-b-again'], record: again, leaks: [] });
});

// A viewer check asked at start can answer after its cluster was removed: netatlas ignores the answer. Removing never
// waits for the check, and the answer, write allowed, finds no cluster to put a note on.
it('a viewer check that answers after its cluster was removed is ignored', async () => {
  const cluster = 'atlas-b-waits-removed';
  await vi.waitFor(() => expect(reviewsIn(fakeOf(cluster).calls)).toStrictEqual([UPDATE]), { timeout: 2000 });
  const unhandled = unhandledRejections();

  const removal = removeCluster(cluster);
  // Removing waits for nothing that does not answer at once, so it has ended one macrotask later.
  const removedBeforeTheAnswer = await Promise.race([removal.then(() => true), macrotask().then(() => false)]);
  const printedBefore = printed.length;
  HELD[cluster].resolve();
  await removal;
  // The answer reaches netatlas in a microtask after the release, so one macrotask later netatlas has done all it was
  // going to do with it, and Node has reported any rejection it left unhandled.
  await macrotask();
  unhandled.stop();

  expect({
    removedBeforeTheAnswer,
    inStore: store.clusters.has(cluster),
    snapshot: snapshotOf(store, cluster),
    unhandled: unhandled.reasons,
    printedMeanwhile: printed.slice(printedBefore),
  }).toStrictEqual({ removedBeforeTheAnswer: true, inStore: false, snapshot: undefined, unhandled: [], printedMeanwhile: [] });
});

// A viewer check asked at start can answer after the cluster was set up again with a record of this release's rules.
// The answer is about the old setup: it said write allowed, but setting it up again in viewer deleted netatlas-writer's
// binding (the fake's binding goes first), so the new entry's note stays absent.
it('a viewer check that answers after its cluster was set up again is ignored', async () => {
  const cluster = 'atlas-b-waits-set-up-again';
  await vi.waitFor(() => expect(reviewsIn(fakeOf(cluster).calls)).toStrictEqual([UPDATE]), { timeout: 2000 });
  const unhandled = unhandledRejections();
  const deps = setupDepsFor(signedIn);
  fakeOf(cluster).objects.delete(PATHS.writerBinding);

  deps.start(cluster, at('https://waits-again.example:6443'));
  // Any check of the new record is answered at once, so one macrotask later netatlas has read it.
  await macrotask();
  const noteBeforeTheAnswer = snapshotOf(store, cluster)?.setupNote;
  const printedBefore = printed.length;
  HELD[cluster].resolve();
  await macrotask();
  unhandled.stop();

  expect({
    noteBeforeTheAnswer,
    note: snapshotOf(store, cluster)?.setupNote,
    starts: startsOf(cluster).length,
    unhandled: unhandled.reasons,
    printedMeanwhile: printed.slice(printedBefore),
  }).toStrictEqual({ noteBeforeTheAnswer: undefined, note: undefined, starts: 2, unhandled: [], printedMeanwhile: [] });
});

// A cluster the values list is removed in the values: removing it from the page leaves it as it is, read and announced
// as nothing.
it('removing a cluster the values list leaves it read', async () => {
  const heard = await heardWhile('atlas-b', () => removeCluster('atlas-b'));

  expect({
    inStore: store.clusters.get('atlas-b')?.config,
    stopped: runners.stopped.filter((name) => name === 'atlas-b'),
    registered: registeredCluster('atlas-b'),
    heard,
  }).toStrictEqual({ inStore: LISTED, stopped: [], registered: LISTED, heard: [] });
});
