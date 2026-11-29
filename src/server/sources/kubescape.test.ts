import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import type { FindingsPoll } from '@/model/findings-status';
import apiResources from '@/model/fixtures/kubescape/api-resources.spdx-v1beta1.raw.json';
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

const ok = (body: unknown): KubeAnswer => ({ type: 'ok', body });
/** One item and no `continue`: the last page of a list. */
const page2 = { metadata: {}, items: [page1.items[0]] };
/** One item, and `token` to ask for the next page with. */
const pageBefore = (token: string) => ({ metadata: { continue: token }, items: [page1.items[0]] });
/** Discovery as a Kubescape that serves no configuration summaries would answer it, built from the fixture. */
const noConfigurations = { ...apiResources, resources: apiResources.resources.filter((r) => r.name !== 'workloadconfigurationscansummaries') };

type Answers = Readonly<Record<string, KubeAnswer>>;
type Answer = (path: string, polls: number, signal?: AbortSignal) => Promise<KubeAnswer>;

/** Answers each path from the answers of the poll being made (the last ones from then on); a path they leave out fails, naming it. */
const from =
  (answers: readonly Answers[]): Answer =>
  async (path, polls) =>
    answers[Math.min(polls, answers.length - 1)]?.[path] ?? { type: 'failed', reason: `the fake has no answer for ${path}` };

/** Starts cluster `b`'s Kubescape source, ten items a page, on a GET that `answer` serves, and keeps each path asked and each poll sent. */
function start(answer: Answer, every: number) {
  const paths: string[] = [];
  const polls: FindingsPoll[] = [];
  const get: KubeGet = {
    get: (path, signal) => {
      paths.push(path);
      return answer(path, polls.length, signal);
    },
  };
  const source = kubescapeSource(CLUSTER, get, { every, pageLimit: 10 });
  const started = source.start({
    update: (u) => {
      if (u.kind === 'findings') polls.push(u.poll);
    },
    lost: () => {},
  });
  let stopping: Promise<void> | undefined;
  const stop = () => (stopping ??= source.stop().then(() => started));
  cleanups.push(stop);
  return { paths, polls, stop };
}

/** The first poll the source sends with `answers`, and the paths it asked for it. */
async function onePoll(answers: Answers): Promise<{ poll: FindingsPoll | undefined; paths: string[] }> {
  const run = start(from([answers]), ONCE);
  await vi.waitFor(() => expect(run.polls).toHaveLength(1));
  await run.stop();
  return { poll: run.polls[0], paths: run.paths };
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

// 200 pages of 500 summaries is 100,000 results; a list longer than that is not read to its end.
it('stops a list after 200 pages, each handing a new token', async () => {
  const answers: Record<string, KubeAnswer> = { [API]: ok(apiResources), [VULN]: ok(pageBefore('1')) };
  for (let i = 1; i <= 200; i++) answers[`${VULN}&continue=${i}`] = ok(pageBefore(String(i + 1)));
  const r = await onePoll(answers);
  expect([summary(r.poll), r.paths.length, r.paths.at(-1)]).toStrictEqual([{ kind: 'failed', reason: "Kubescape's API answered more than 200 pages" }, 201, `${VULN}&continue=199`]);
});

// A cause that lasts would otherwise log the same line every minute for every cluster.
it('warns of a failure when its reason changes, and again after a poll that did not fail', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  cleanups.push(() => warn.mockRestore());
  const down: Answers = { [API]: { type: 'status', status: 503 } };
  const failing: Answers = { [API]: { type: 'status', status: 500 } };
  const installed: Answers = { [API]: ok(apiResources), [VULN]: ok(page2), [CONF]: ok({ metadata: {}, items: [wcssRec] }) };
  await pollKinds(5, [down, down, installed, down, failing]);
  expect(warn.mock.calls).toStrictEqual([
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
  // Discovery is still waiting for its answer when stop comes. The fake answers by itself after 300 ms,
  // so a source that never aborts still ends, and the test fails on its assertion instead of hanging.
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
  await vi.waitFor(() => expect(run.paths).toHaveLength(1));
  await run.stop();
  const atStop = run.paths.length;
  await sleep(200);

  // Stop aborts the GET in flight, and no poll follows.
  expect({ after: run.paths.slice(atStop), aborted }).toStrictEqual({ after: [], aborted: [API] });
});
