import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import type { ConnectionsPoll } from '@/model/connections-status';
import type { FindingsPoll } from '@/model/findings-status';
import { withAnnotation } from '@/model/fixtures/findings';
import apiResources from '@/model/fixtures/kubescape/api-resources.spdx-v1beta1.raw.json';
import clientProfile from '@/model/fixtures/kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-http-52f3-d429.json';
import clientListed from '@/model/fixtures/kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-http-52f3-d429.list-item.json';
import serverProfile from '@/model/fixtures/kubescape/containerprofiles.traffic.replicaset-server-bd67554f-server-47ee-0c74.json';
import page1 from '@/model/fixtures/kubescape/vulnerabilitymanifestsummaries.fullspec-list-page1.raw.json';
import wcssRec from '@/model/fixtures/kubescape/workloadconfigurationscansummaries.shop-recommender.get.json';
import type { ClusterConfig } from '../registry';
import type { KubeAnswer, KubeGet } from './kube-get';
import { kubescapeSource } from './kubescape';

// Undone last first, as prometheus.test.ts does.
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const CLUSTER: ClusterConfig = { name: 'b', login: { type: 'inCluster' }, istio: { rootNamespace: 'istio-system', trustDomain: 'cluster.local' } };
/** A poll every 50 ms. */
const QUICK = 50;
/** One poll in a test's time: the next is 10 s away. */
const ONCE = 10_000;

const API = '/apis/spdx.softwarecomposition.kubescape.io/v1beta1';
const VULN = `${API}/vulnerabilitymanifestsummaries?resourceVersion=fullSpec&limit=10`;
const CONF = `${API}/workloadconfigurationscansummaries?resourceVersion=fullSpec&limit=10`;

const ok = (body: unknown): KubeAnswer => ({ type: 'ok', status: 200, body });
/** One item and no `continue`: the last page of a list. */
const page2 = { metadata: {}, items: [page1.items[0]] };
/** One item, and `token` to ask for the next page with. */
const pageBefore = (token: string) => ({ metadata: { continue: token }, items: [page1.items[0]] });
/** Discovery as a Kubescape that serves no configuration summaries would answer it, built from the fixture. */
const noConfigurations = { ...apiResources, resources: apiResources.resources.filter((r) => r.name !== 'workloadconfigurationscansummaries') };

type Answers = Readonly<Record<string, KubeAnswer>>;
/** How many findings polls and connections polls the source has sent. */
type Polls = { readonly findings: number; readonly connections: number };
type Answer = (path: string, polls: Polls, signal?: AbortSignal) => Promise<KubeAnswer>;

/**
 * Answers each path from the answers of the poll of `kind` being made (the last ones from then on); a path they leave out
 * fails, naming it.
 */
const from =
  (answers: readonly Answers[], kind: keyof Polls = 'findings'): Answer =>
  async (path, polls) =>
    answers[Math.min(polls[kind], answers.length - 1)]?.[path] ?? { type: 'failed', reason: `the fake has no answer for ${path}` };

/**
 * Starts cluster `b`'s Kubescape source, ten items a page unless `pageLimit` says otherwise, its connections polled every
 * `connectionsEvery` (one poll in a test's time unless given), on a GET that `answer` serves, and keeps each path asked,
 * with the signal it was asked with, and each poll sent.
 */
function start(answer: Answer, every: number, opts: { connectionsEvery?: number; pageLimit?: number } = {}) {
  const paths: string[] = [];
  const asked: { path: string; signal: AbortSignal | undefined }[] = [];
  const polls: FindingsPoll[] = [];
  const connections: ConnectionsPoll[] = [];
  const get: KubeGet = {
    get: (path, signal) => {
      paths.push(path);
      asked.push({ path, signal });
      return answer(path, { findings: polls.length, connections: connections.length }, signal);
    },
  };
  const source = kubescapeSource(CLUSTER, get, { every, connectionsEvery: opts.connectionsEvery ?? ONCE, pageLimit: opts.pageLimit ?? 10 });
  const started = source.start({
    update: (u) => {
      if (u.kind === 'findings') polls.push(u.poll);
      if (u.kind === 'connections') connections.push(u.poll);
    },
    lost: () => {},
  });
  let stopping: Promise<void> | undefined;
  const stop = () => (stopping ??= source.stop().then(() => started));
  cleanups.push(stop);
  return { paths, asked, polls, connections, stop };
}

/**
 * The paths each poll asked, a list a poll, in the order the polls began. The findings polls and the connections polls
 * run side by side on one GET, and a poll passes its own signal to every GET it makes, so the signal tells them apart.
 */
function byPoll(asked: readonly { path: string; signal: AbortSignal | undefined }[]): string[][] {
  const polls = new Map<AbortSignal | undefined, string[]>();
  for (const { path, signal } of asked) polls.set(signal, [...(polls.get(signal) ?? []), path]);
  return [...polls.values()];
}
const asksProfiles = (paths: readonly string[]) => paths.some((p) => p.includes('/containerprofiles'));
const asksSummaries = (paths: readonly string[]) => paths.some((p) => p.includes('summaries'));
/** The paths of each findings poll: a poll that ended at discovery asked the same one path whichever poll it was. */
const findingsPolls = (asked: Parameters<typeof byPoll>[0]) => byPoll(asked).filter((paths) => !asksProfiles(paths));
/** The paths of each connections poll. */
const connectionsPolls = (asked: Parameters<typeof byPoll>[0]) => byPoll(asked).filter((paths) => !asksSummaries(paths));

/** The first poll the source sends with `answers`, and the paths it asked for it. */
async function onePoll(answers: Answers): Promise<{ poll: FindingsPoll | undefined; paths: string[] | undefined }> {
  const run = start(from([answers]), ONCE);
  await vi.waitFor(() => expect(run.polls).toHaveLength(1));
  await run.stop();
  return { poll: run.polls[0], paths: findingsPolls(run.asked)[0] };
}

/** The kinds of the first `n` polls, the API answering each with the next of `answers`. */
async function pollKinds(n: number, answers: readonly Answers[]): Promise<FindingsPoll['kind'][]> {
  const run = start(from(answers), QUICK);
  await vi.waitFor(() => expect(run.polls.length).toBeGreaterThanOrEqual(n));
  await run.stop();
  return run.polls.slice(0, n).map((p) => p.kind);
}

/** A read as the lengths of its two lists of raw items; any other poll without its time. */
function summary(p: FindingsPoll | undefined): unknown {
  if (p === undefined) return p;
  if (p.kind === 'read') return { kind: p.kind, vulnerabilities: p.vulnerabilities.length, configurations: p.configurations.length };
  const { at: _at, ...rest } = p;
  return rest;
}

it.each<[string, Answers, Record<string, unknown>, string[]]>([
  ['not installed', { [API]: { type: 'status', status: 404 } }, { kind: 'not-installed' }, [API]],
  ['the storage is down', { [API]: { type: 'status', status: 503 } }, { kind: 'failed', reason: "Kubescape's storage did not answer" }, [API]],
  ['another status from the API server', { [API]: { type: 'status', status: 500 } }, { kind: 'failed', reason: 'the API server answered 500' }, [API]],
  ['the API server cannot be reached', { [API]: { type: 'failed', reason: 'the API server refused the connection' } }, { kind: 'failed', reason: 'the API server refused the connection' }, [API]],
  ['no configuration summaries listed', { [API]: ok(noConfigurations) }, { kind: 'failed', reason: "Kubescape's API lists no workloadconfigurationscansummaries" }, [API]],
  ['the role grants no list', { [API]: ok(apiResources), [VULN]: { type: 'status', status: 403 } }, { kind: 'forbidden' }, [API, VULN]],
  ['a list that answers 503', { [API]: ok(apiResources), [VULN]: { type: 'status', status: 503 } }, { kind: 'failed', reason: "Kubescape's storage did not answer" }, [API, VULN]],
  ['a page above the cap', { [API]: ok(apiResources), [VULN]: { type: 'too-large' } }, { kind: 'failed', reason: "a page of Kubescape's results was larger than 8 MiB" }, [API, VULN]],
  // The first page was served, so a 404 on a later one is not an absent Kubescape: the list is incomplete.
  [
    'a later page of a list that answers 404',
    { [API]: ok(apiResources), [VULN]: ok(page1), [`${VULN}&continue=283`]: { type: 'status', status: 404 } },
    { kind: 'failed', reason: 'the API server answered 404' },
    [API, VULN, `${VULN}&continue=283`],
  ],
  ['not a list', { [API]: ok(apiResources), [VULN]: ok(page2), [CONF]: ok({}) }, { kind: 'failed', reason: "the API server's answer was not a list" }, [API, VULN, CONF]],
  [
    'two pages, then the other list',
    { [API]: ok(apiResources), [VULN]: ok(page1), [`${VULN}&continue=283`]: ok(page2), [CONF]: ok({ metadata: {}, items: [wcssRec] }) },
    { kind: 'read', vulnerabilities: 11, configurations: 1 },
    [API, VULN, `${VULN}&continue=283`, CONF],
  ],
  // Kubescape's storage hands out its own tokens; one answered again would make the poll ask for ever, its items growing until the pod runs out of memory.
  [
    'a page that hands back the token it was asked with',
    { [API]: ok(apiResources), [VULN]: ok(pageBefore('7')), [`${VULN}&continue=7`]: ok(pageBefore('7')) },
    { kind: 'failed', reason: "Kubescape's API repeated a page" },
    [API, VULN, `${VULN}&continue=7`],
  ],
])('poll %#: %s', async (_n, answers, poll, paths) => {
  const r = await onePoll(answers);
  expect([summary(r.poll), r.paths]).toStrictEqual([poll, paths]);
});

// A continue token expires while a long list is walked: the source asks again from the first page and reads the second
// listing whole, not the first listing's page beside it.
it('a page whose token expired is asked again from the first page once, and the poll reads the second listing whole', async () => {
  const answers: Answers = { [API]: ok(apiResources), [VULN]: ok(page1), [`${VULN}&continue=283`]: ok(page2), [CONF]: ok({ metadata: {}, items: [wcssRec] }) };
  const asked = new Map<string, number>();
  const expiredOnce: Answer = async (path) => {
    const turn = asked.get(path) ?? 0;
    asked.set(path, turn + 1);
    if (path === `${VULN}&continue=283` && turn === 0) return { type: 'status', status: 410 };
    return answers[path] ?? { type: 'failed', reason: `the fake has no answer for ${path}` };
  };
  const run = start(expiredOnce, ONCE);
  await vi.waitFor(() => expect(run.polls).toHaveLength(1));
  await run.stop();

  expect([summary(run.polls[0]), findingsPolls(run.asked)[0]]).toStrictEqual([
    { kind: 'read', vulnerabilities: 11, configurations: 1 },
    [API, VULN, `${VULN}&continue=283`, VULN, `${VULN}&continue=283`, CONF],
  ]);
});

// 200 pages of 500 summaries is 100,000 results; a list longer than that is not read to its end.
it('stops a list after 200 pages, each handing a new token', async () => {
  const answers: Record<string, KubeAnswer> = { [API]: ok(apiResources), [VULN]: ok(pageBefore('1')) };
  for (let i = 1; i <= 200; i++) answers[`${VULN}&continue=${i}`] = ok(pageBefore(String(i + 1)));
  const r = await onePoll(answers);
  expect([summary(r.poll), r.paths?.length, r.paths?.at(-1)]).toStrictEqual([{ kind: 'failed', reason: "Kubescape's API answered more than 200 pages" }, 201, `${VULN}&continue=199`]);
});

// A cause that lasts would otherwise log the same line every minute for every cluster.
it('warns of a failure when its reason changes, and again after a poll that did not fail', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  cleanups.push(() => warn.mockRestore());
  const down: Answers = { [API]: { type: 'status', status: 503 } };
  const failing: Answers = { [API]: { type: 'status', status: 500 } };
  const installed: Answers = { [API]: ok(apiResources), [VULN]: ok(page2), [CONF]: ok({ metadata: {}, items: [wcssRec] }) };
  await pollKinds(5, [down, down, installed, down, failing]);
  // The connections poll warns of its own failures under its own name.
  expect(warn.mock.calls.filter(([line]) => String(line).startsWith('netatlas: findings for '))).toStrictEqual([
    ["netatlas: findings for b: Kubescape's storage did not answer"],
    ["netatlas: findings for b: Kubescape's storage did not answer"],
    ['netatlas: findings for b: the API server answered 500'],
  ]);
});

it('asks discovery on every poll, so Kubescape installed and removed while netatlas runs shows at once', async () => {
  const notFound: Answers = { [API]: { type: 'status', status: 404 } };
  const installed: Answers = { [API]: ok(apiResources), [VULN]: ok(page2), [CONF]: ok({ metadata: {}, items: [wcssRec] }) };

  expect(await pollKinds(3, [notFound, installed, notFound])).toStrictEqual(['not-installed', 'read', 'not-installed']);
});

it('stop ends the polling', async () => {
  // Discovery of both polls, the findings one and the connections one, is still waiting for its answer when stop
  // comes. The fake answers by itself after 300 ms, so a source that never aborts still ends, and the test fails on
  // its assertion instead of hanging.
  const aborted: string[] = [];
  const run = start(
    (path, _polls, signal) =>
      new Promise<KubeAnswer>((resolve) => {
        const timer = setTimeout(() => resolve({ type: 'status', status: 404 }), 300);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            aborted.push(path);
            resolve({ type: 'failed', reason: 'the request was aborted' });
          },
          { once: true },
        );
      }),
    QUICK,
  );
  await vi.waitFor(() => expect(run.paths).toHaveLength(2));
  await run.stop();
  const atStop = run.paths.length;
  await sleep(200);

  // Stop aborts the GETs in flight, and no poll follows.
  expect({ after: run.paths.slice(atStop), aborted }).toStrictEqual({ after: [], aborted: [API, API] });
});

// The connections Kubescape saw: its container profiles, listed every 5 minutes on a poll of their own. The findings
// polls of the same source go on as the rows above say.
const PROFILES = `${API}/containerprofiles?limit=10`;
const CLIENT = 'replicaset-client-7bd77d9764-outside-http-52f3-d429';
const CLIENT_GET = `${API}/namespaces/traffic/containerprofiles/${CLIENT}`;
const SERVER_GET = `${API}/namespaces/traffic/containerprofiles/replicaset-server-bd67554f-server-47ee-0c74`;
const SERIES = 'kubescape.io/report-series-id';
/** Discovery as a Kubescape that serves no container profiles would answer it, built from the fixture. */
const noProfiles = { ...apiResources, resources: apiResources.resources.filter((r) => r.name !== 'containerprofiles') };
/** The last page of a list of profiles. */
const listOf = (...items: unknown[]) => ({ metadata: {}, items });
/** The list item, or the profile, at another write: another uid for a profile deleted and created again, another resourceVersion for one written since. */
const withVersion = <T extends { readonly metadata: object }>(item: T, uid: string, resourceVersion: string): T => ({ ...item, metadata: { ...item.metadata, uid, resourceVersion } });
/** The server's profile as a plain list answers it: its metadata, and the spec the list empties. */
const serverListed = { metadata: serverProfile.metadata, spec: clientListed.spec };
/** client's profile as a GET could answer it with no template hash and an egress that is not a list. */
const { 'kubescape.io/instance-template-hash': _hash, ...labelsWithoutHash } = clientProfile.metadata.labels;
const UNREADABLE_WITHOUT_HASH = { ...clientProfile, metadata: { ...clientProfile.metadata, labels: labelsWithoutHash }, spec: { ...clientProfile.spec, egress: 'not a list' } };

/** A read as the number of calls of each profile and what could not be read; any other poll without its time. */
function connectionsSummary(p: ConnectionsPoll | undefined): unknown {
  if (p === undefined) return p;
  if (p.kind === 'read') return { kind: p.kind, egress: p.data.profiles.map((profile) => profile.egress.length), unreadable: p.data.unreadable };
  const { at: _at, ...rest } = p;
  return rest;
}

/** The first connections poll the source sends with `answers`, and the paths that poll asked. */
async function oneConnectionsPoll(answers: Answers, pageLimit?: number): Promise<{ poll: ConnectionsPoll | undefined; paths: string[] | undefined }> {
  const run = start(from([answers], 'connections'), ONCE, { connectionsEvery: ONCE, ...(pageLimit === undefined ? {} : { pageLimit }) });
  await vi.waitFor(() => expect(run.connections).toHaveLength(1));
  await run.stop();
  return { poll: run.connections[0], paths: connectionsPolls(run.asked)[0] };
}

const installed = (list: unknown, gets: Answers = {}): Answers => ({ [API]: ok(apiResources), [PROFILES]: ok(list), ...gets });

it.each<[string, Answers, unknown, string[]]>([
  ['not installed', { [API]: { type: 'status', status: 404 } }, { kind: 'not-installed' }, [API]],
  ['a Kubescape that serves no container profiles', { [API]: ok(noProfiles) }, { kind: 'not-served' }, [API]],
  ['the role grants no list', { [API]: ok(apiResources), [PROFILES]: { type: 'status', status: 403 } }, { kind: 'forbidden' }, [API, PROFILES]],
  ['a list that answers 503', { [API]: ok(apiResources), [PROFILES]: { type: 'status', status: 503 } }, { kind: 'failed', reason: "Kubescape's storage did not answer" }, [API, PROFILES]],
  [
    'a list that does not answer in time',
    { [API]: ok(apiResources), [PROFILES]: { type: 'failed', reason: 'the API server did not answer in time' } },
    { kind: 'failed', reason: 'the API server did not answer in time' },
    [API, PROFILES],
  ],
  // A plain list empties every profile's spec, so each profile it names is read with a GET of its own.
  ['a plain list item is never a body', installed(listOf(clientListed), { [CLIENT_GET]: ok(clientProfile) }), { kind: 'read', egress: [2], unreadable: [] }, [API, PROFILES, CLIENT_GET]],
  ['short-lived copies are skipped before any GET', installed(listOf(withAnnotation(clientListed, SERIES, 'x')), { [CLIENT_GET]: ok(clientProfile) }), { kind: 'read', egress: [], unreadable: [] }, [API, PROFILES]],
  // A profile above the cap would hold the poll's memory; it shows as one that cannot be read, never as one with no calls.
  [
    'a profile above the cap is too large to read',
    installed(listOf(clientListed), { [CLIENT_GET]: { type: 'too-large' } }),
    {
      kind: 'read',
      egress: [],
      unreadable: [
        {
          kind: 'unreadable',
          record: { namespace: 'traffic', name: CLIENT },
          subject: { namespace: 'traffic', kind: 'deployment', name: 'client' },
          container: 'outside-http',
          templateHash: '7bd77d9764',
          reason: 'too large to read',
        },
      ],
    },
    [API, PROFILES, CLIENT_GET],
  ],
  // A GET whose profile cannot be read and carries no template hash of its own takes the list item's, so the model can
  // still tell a running version's profile from an earlier one's.
  [
    'a profile netatlas cannot read keeps the template hash its list item names',
    installed(listOf(clientListed), { [CLIENT_GET]: ok(UNREADABLE_WITHOUT_HASH) }),
    {
      kind: 'read',
      egress: [],
      unreadable: [
        {
          kind: 'unreadable',
          record: { namespace: 'traffic', name: CLIENT },
          subject: { namespace: 'traffic', kind: 'deployment', name: 'client' },
          container: 'outside-http',
          templateHash: '7bd77d9764',
          reason: 'its spec.egress is not a list',
        },
      ],
    },
    [API, PROFILES, CLIENT_GET],
  ],
])('connections %#: %s', async (_n, answers, poll, paths) => {
  const r = await oneConnectionsPoll(answers);
  expect([connectionsSummary(r.poll), r.paths]).toStrictEqual([poll, paths]);
});

// A profile deleted between the list and its GET, or storage failing one GET, costs that profile alone: the others are
// still shown. The reason is the GET's own, so the row leaves it out.
it('a profile whose GET fails is one that cannot be read, and the poll still reads the others', async () => {
  const { poll } = await oneConnectionsPoll(installed(listOf(clientListed, serverListed), { [CLIENT_GET]: { type: 'status', status: 500 }, [SERVER_GET]: ok(serverProfile) }));
  const withoutReasons =
    poll?.kind === 'read'
      ? { kind: poll.kind, egress: poll.data.profiles.map((profile) => profile.egress.length), unreadable: poll.data.unreadable.map(({ reason: _reason, ...rest }) => rest) }
      : connectionsSummary(poll);

  expect(withoutReasons).toStrictEqual({
    kind: 'read',
    egress: [0],
    unreadable: [
      { kind: 'unreadable', record: { namespace: 'traffic', name: CLIENT }, subject: { namespace: 'traffic', kind: 'deployment', name: 'client' }, container: 'outside-http', templateHash: '7bd77d9764' },
    ],
  });
});

/** The first page of profiles at one item a page. */
const FIRST_PAGE = `${API}/containerprofiles?limit=1`;
/** client's and server's profiles on two pages of one item each, and the GET of each. */
const TWO_PAGES: Answers = {
  [API]: ok(apiResources),
  [FIRST_PAGE]: ok({ metadata: { continue: 'next-page' }, items: [clientListed] }),
  [`${FIRST_PAGE}&continue=next-page`]: ok(listOf(serverListed)),
  [CLIENT_GET]: ok(clientProfile),
  [SERVER_GET]: ok(serverProfile),
};

it('pages the list of profiles, a GET for each profile of every page', async () => {
  const r = await oneConnectionsPoll(TWO_PAGES, 1);

  expect([connectionsSummary(r.poll), r.paths?.filter((p) => p.includes('/containerprofiles?'))]).toStrictEqual([
    { kind: 'read', egress: [2, 0], unreadable: [] },
    [FIRST_PAGE, `${FIRST_PAGE}&continue=next-page`],
  ]);
});

// The size is counted as each page comes, its items as JSON, so a poll never writes the whole list out again: client's
// page is 1430 bytes and server's 1394. The whole list written at once would be 2823, one comma fewer.
it('counts the size of the list of profiles page by page', async () => {
  const r = await oneConnectionsPoll(TWO_PAGES, 1);

  expect(r.poll?.kind === 'read' ? r.poll.data.read.bytes : connectionsSummary(r.poll)).toBe(2824);
});

const A = clientListed.metadata.uid;
const B = '8c51d2e7-0f3a-4b69-9d1e-6a7b2c4f8e05';

/** How many times each of the first polls GETs client's profile, the API answering each poll with the next of `answers`, and those polls. */
async function clientGets(answers: readonly Answers[]): Promise<{ gets: number[]; polls: ConnectionsPoll[] }> {
  const run = start(from(answers, 'connections'), ONCE, { connectionsEvery: QUICK });
  await vi.waitFor(() => expect(run.connections.length).toBeGreaterThanOrEqual(answers.length));
  await run.stop();
  return {
    gets: connectionsPolls(run.asked)
      .slice(0, answers.length)
      .map((paths) => paths.filter((p) => p === CLIENT_GET).length),
    polls: run.connections.slice(0, answers.length),
  };
}

/** The list naming client's profile at `version` of uid A, and its GET answering `get`, the profile at that version unless given. */
const clientAt = (version: string, get: KubeAnswer = ok(withVersion(clientProfile, A, version))): Answers => installed(listOf(withVersion(clientListed, A, version)), { [CLIENT_GET]: get });

/**
 * How many profiles each of the first polls GETs, the list naming the profile of each poll in turn and its GET answering
 * the same version.
 */
async function getsPerPoll(versions: readonly (readonly [uid: string, resourceVersion: string])[]): Promise<number[]> {
  return (await clientGets(versions.map(([uid, version]) => installed(listOf(withVersion(clientListed, uid, version)), { [CLIENT_GET]: ok(withVersion(clientProfile, uid, version)) })))).gets;
}

// A poll GETs only the profiles that are new or written since the last read, so a cluster's profiles are not read whole
// every 5 minutes.
it.each<[string, (readonly [string, string])[], number[]]>([
  ['GET only what is new or changed', [[A, '3'], [A, '3'], [A, '4']], [1, 0, 1]],
  // Storage deletes a profile no pod runs and writes it again under a new uid, its counter back at 1.
  ['a profile deleted and created again', [[A, '5'], [B, '1']], [1, 1]],
])('profile GETs %#: %s', async (_n, versions, expected) => expect(await getsPerPoll(versions)).toStrictEqual(expected));

// A GET that failed is asked again on the next poll, and that poll reads the profile; a deleted profile is forgotten, so
// one listed again under the same version is read again; an answer above the cap is kept until the profile is written
// again. Each keeps the poll's GETs to what can have changed.
it.each<[string, Answers[], number[]]>([
  ['a GET that failed is asked again on the next poll', [clientAt('3', { type: 'status', status: 500 }), clientAt('3')], [1, 1]],
  ['a profile the list no longer names is forgotten', [clientAt('3'), installed(listOf()), clientAt('3')], [1, 0, 1]],
  ['an answer above the cap is kept, and not asked again', [clientAt('3', { type: 'too-large' }), clientAt('3', { type: 'too-large' })], [1, 0]],
])('profile GETs kept %#: %s', async (_n, answers, expected) => expect((await clientGets(answers)).gets).toStrictEqual(expected));

it('reads the profile on the poll after its GET failed', async () => {
  const { polls } = await clientGets([clientAt('3', { type: 'status', status: 500 }), clientAt('3')]);
  expect(connectionsSummary(polls[1])).toStrictEqual({ kind: 'read', egress: [2], unreadable: [] });
});

// Storage answers a GET at a time for each of these; netatlas asks at most PROFILE_GETS_AT_ONCE at once, so a cluster
// of many profiles does not send them all to the API server together. Each GET is held until the test lets it go.
it('asks for at most 4 profiles at once', async () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ ...clientListed, metadata: { ...clientListed.metadata, name: `${CLIENT}-${i}`, uid: `uid-${i}` } }));
  const held: (() => void)[] = [];
  let inFlight = 0;
  let most = 0;
  let gets = 0;
  const run = start(async (path, _polls, signal) => {
    if (path === API) return ok(apiResources);
    if (path === PROFILES) return ok(listOf(...items));
    if (!path.startsWith(`${API}/namespaces/traffic/containerprofiles/`) || signal?.aborted) return { type: 'failed', reason: `the fake has no answer for ${path}` };
    gets += 1;
    inFlight += 1;
    most = Math.max(most, inFlight);
    await new Promise<void>((resolve) => held.push(resolve));
    inFlight -= 1;
    return ok(clientProfile);
  }, ONCE);
  for (let released = 0; released < items.length; released++) {
    await vi.waitFor(() => expect(held.length).toBeGreaterThan(0));
    held.shift()?.();
  }
  await vi.waitFor(() => expect(run.connections).toHaveLength(1));
  await run.stop();

  expect({ most, gets }).toStrictEqual({ most: 4, gets: 10 });
});

// One line for the poll, by the rule the failures of the poll itself follow: a cause that lasts logs once, and again
// after a poll whose GETs all answered.
it("warns once of a poll's GETs that failed, with how many, and again after a poll whose GETs answered", async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  cleanups.push(() => warn.mockRestore());
  const failing: KubeAnswer = { type: 'status', status: 500 };
  const both = installed(listOf(withVersion(clientListed, A, '5'), serverListed), { [CLIENT_GET]: failing, [SERVER_GET]: failing });
  await clientGets([clientAt('3', failing), clientAt('3', failing), clientAt('3'), clientAt('4', failing), both]);

  expect(warn.mock.calls.filter(([line]) => String(line).startsWith('netatlas: connections for '))).toStrictEqual([
    ['netatlas: connections for b: the GET of 1 profile failed'],
    ['netatlas: connections for b: the GET of 1 profile failed'],
    ['netatlas: connections for b: the GETs of 2 profiles failed'],
  ]);
});

/** An hour: the findings polls of the row below stay out of its way. */
const HOUR = 3_600_000;

it('lists the profiles every 5 minutes', async () => {
  vi.useFakeTimers();
  cleanups.push(() => {
    vi.useRealTimers();
  });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  cleanups.push(() => warn.mockRestore());
  const connections: ConnectionsPoll[] = [];
  const answer = from([installed(listOf())], 'connections');
  const source = kubescapeSource(CLUSTER, { get: (path, signal) => answer(path, { findings: 0, connections: connections.length }, signal) }, { every: HOUR });
  await source.start({ update: (u) => (u.kind === 'connections' ? void connections.push(u.poll) : undefined), lost: () => {} });
  cleanups.push(() => source.stop());
  /** Lets the polls run to their end without moving the clock, until `done`; a bound only against a hang. */
  const settle = async (done: () => boolean) => {
    for (let i = 0; i < 100 && !done(); i++) await vi.advanceTimersByTimeAsync(0);
  };

  // Both polls have run once and set the timer of their next one.
  await settle(() => connections.length === 1 && vi.getTimerCount() === 2);
  const first = connections.length;
  await vi.advanceTimersByTimeAsync(299_999);
  await settle(() => false);
  const justBefore = connections.length;
  await vi.advanceTimersByTimeAsync(1);
  await settle(() => connections.length === 2);

  expect({ first, justBefore, at5Minutes: connections.length }).toStrictEqual({ first: 1, justBefore: 1, at5Minutes: 2 });
});
