import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it } from 'vitest';
import clientSuggested from '@/model/fixtures/kubescape/generatednetworkpolicies.traffic.deployment-client.json';
import fortio from '@/model/fixtures/kubescape/vulnerabilitymanifests.fortio-few-findings.get.json';
import fortioListed from '@/model/fixtures/kubescape/vulnerabilitymanifests.fortio-few-findings.list-item.json';
import wcsRec from '@/model/fixtures/kubescape/workloadconfigurationscans.shop-recommender.get.json';
import { DATA, filtered } from '@/model/fixtures/findings';
import { SHOP } from '@/model/fixtures/shop';
import { clusterFindings } from '@/model/findings';
import type { FindingsSnapshot } from '@/model/findings-status';
import type { Loaded, RecordRef } from '@/model/kubescape';
import { detailsReader, workloadDetails, type DetailsReader, type ManifestDetails, type ScanDetails } from './findings-details';
import type { KubeAnswer, KubeGet } from './sources/kube-get';

const API = '/apis/spdx.softwarecomposition.kubescape.io/v1beta1';
const FORTIO = 'docker.io-fortio-fortio-1.76.0-sha256-3dd31ddeb4f962a1dae8cc2a0bce62c408ac830c8435bbea51b1e0fd4c8f7181-8f7181';
const FORTIO_REF: RecordRef = { namespace: 'kubescape', name: FORTIO };

/** The list that asks for a manifest's version, the manifest itself, and recommender's full configuration scan. */
const probeOf = (name: string) => `${API}/namespaces/kubescape/vulnerabilitymanifests?fieldSelector=metadata.name%3D${name}`;
const manifestOf = (name: string) => `${API}/namespaces/kubescape/vulnerabilitymanifests/${name}`;
const SCAN = `${API}/namespaces/shop/workloadconfigurationscans/deployment-recommender`;
/** Kubescape's suggested NetworkPolicy for traffic's client. */
const SUGGESTION = `${API}/namespaces/traffic/generatednetworkpolicies/deployment-client`;
/** client's five profiles by name, run 3's four then run 1's, each as `<uid>/<resourceVersion>`, joined: what the page asks the suggestion at. */
const CLIENT_KEY =
  '22ba5a93-b2fd-458b-910a-3d9a5db9ddfc/3,d5d797bd-8313-4535-92be-a89cfaa912f8/5,4bf41448-5771-4959-9678-ae55e5f4b43b/2,7b64dfac-858b-455f-8de6-c16b06201fb6/2,3e1c1c24-3102-41eb-a729-7efec1da20e4/3';
/** CLIENT_KEY after run 3's outside-tcp was written again, at resourceVersion 6. */
const CLIENT_KEY_TCP_WRITTEN =
  '22ba5a93-b2fd-458b-910a-3d9a5db9ddfc/3,d5d797bd-8313-4535-92be-a89cfaa912f8/6,4bf41448-5771-4959-9678-ae55e5f4b43b/2,7b64dfac-858b-455f-8de6-c16b06201fb6/2,3e1c1c24-3102-41eb-a729-7efec1da20e4/3';

const ok = (body: unknown): KubeAnswer => ({ type: 'ok', status: 200, body });
const noAnswer = (path: string): KubeAnswer => ({ type: 'failed', reason: `the fake has no answer for ${path}` });

/**
 * The probe's answer: the manifest `name` listed at each version given, none when it is gone. A plain list
 * holds each manifest with its matches emptied (the item is Kubescape's own), so a reader that took the
 * list for the manifest would show no match.
 */
const listed = (name: string, versions: readonly string[]): KubeAnswer =>
  ok({ metadata: {}, items: versions.map((resourceVersion) => ({ ...fortioListed, metadata: { ...fortioListed.metadata, name, resourceVersion } })) });
const items = (...versions: string[]): KubeAnswer => listed(FORTIO, versions);
/** fortio's manifest listed at `version` as another object: deleted by Kubescape's cleanup and written again, its resourceVersion counting from 1 again. */
const rewritten = (version: string): KubeAnswer => ok({ metadata: {}, items: [{ ...fortioListed, metadata: { ...fortioListed.metadata, resourceVersion: version, uid: 'c0ffee00-0000-4000-8000-000000000001' } }] });

/** A GET that answers each path with `answer`, and counts the GETs of a record itself (a path with no query), not the lists that ask for a version. */
function fakeGet(answer: (path: string) => KubeAnswer | Promise<KubeAnswer>): { get: KubeGet; gets: () => number } {
  let gets = 0;
  const get: KubeGet = {
    get: async (path) => {
      if (!path.includes('?')) gets += 1;
      return answer(path);
    },
  };
  return { get, gets: () => gets };
}

type Answers = Partial<Record<'probe' | 'get' | 'scan' | 'suggestion', KubeAnswer>>;

/** A reader whose cluster answers fortio's probe, fortio's manifest, recommender's scan and client's suggestion from `answers`, and any other path with a failure naming it. */
function reader(answers: Answers): DetailsReader {
  const at = new Map<string, KubeAnswer | undefined>([
    [probeOf(FORTIO), answers.probe],
    [manifestOf(FORTIO), answers.get],
    [SCAN, answers.scan],
    [SUGGESTION, answers.suggestion],
  ]);
  return detailsReader(fakeGet((path) => at.get(path) ?? noAnswer(path)).get);
}

/** The GETs of fortio's manifest after one call per probe answer, one call after the other, the manifest answering `get` each time. */
async function getsAfter(probes: readonly KubeAnswer[], get: KubeAnswer = ok(fortio)): Promise<number> {
  let probed = 0;
  const fake = fakeGet((path) => (path === probeOf(FORTIO) ? (probes[probed++] ?? noAnswer(path)) : path === manifestOf(FORTIO) ? get : noAnswer(path)));
  const r = detailsReader(fake.get);
  for (let i = 0; i < probes.length; i++) await r.manifest(FORTIO_REF);
  return fake.gets();
}

/** The GETs of fortio's manifest when `n` calls ask for it at once, its GET answering only after every call has asked. */
async function getsWhenConcurrent(n: number): Promise<number> {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fake = fakeGet(async (path) => {
    if (path === probeOf(FORTIO)) return items('1');
    if (path !== manifestOf(FORTIO)) return noAnswer(path);
    await held;
    return ok(fortio);
  });
  const r = detailsReader(fake.get);
  const asked = Array.from({ length: n }, () => r.manifest(FORTIO_REF));
  // The probes answer at once and what follows them runs as promise callbacks, so after one turn of the
  // event loop every call has started the GET or joined one, while the first GET is still held. The
  // release is unconditional, so a reader that waits on a timer first still ends.
  await sleep(0);
  release();
  await Promise.all(asked);
  return fake.gets();
}

/** The GETs of the manifests named, asked one after the other, each listed at version 1, by a reader keeping `cacheSize` of them. */
async function getsWithCacheSize(cacheSize: number, names: readonly string[]): Promise<number> {
  const fake = fakeGet((path) => {
    const name = names.find((n) => path === probeOf(n) || path === manifestOf(n));
    if (name === undefined) return noAnswer(path);
    return path === probeOf(name) ? listed(name, ['1']) : ok({ ...fortio, metadata: { ...fortio.metadata, name } });
  });
  const r = detailsReader(fake.get, { cacheSize });
  for (const name of names) await r.manifest({ namespace: 'kubescape', name });
  return fake.gets();
}

/** The GETs of recommender's scan after one call per revision of its summary, one after the other, the scan answering `answer`. */
async function scanGets(revisions: readonly (string | null)[], answer: KubeAnswer = ok(wcsRec)): Promise<number> {
  const fake = fakeGet((path) => (path === SCAN ? answer : noAnswer(path)));
  const r = detailsReader(fake.get);
  for (const revision of revisions) await r.configurationScan({ namespace: 'shop', name: 'deployment-recommender' }, revision);
  return fake.gets();
}

/** The GETs of client's suggestion after one call per key, one after the other, the suggestion answering `answer`. */
async function suggestionGets(keys: readonly string[], answer: KubeAnswer = ok(clientSuggested)): Promise<number> {
  const fake = fakeGet((path) => (path === SUGGESTION ? answer : noAnswer(path)));
  const r = detailsReader(fake.get);
  for (const key of keys) await r.generatedPolicy('traffic', 'deployment-client', key);
  return fake.gets();
}

/**
 * The most manifest GETs in flight at once when `n` different manifests are asked for at once. Each GET waits
 * until the test releases them all, so a reader without a bound has all `n` in flight before the release.
 */
async function mostAtOnce(n: number): Promise<number> {
  let inFlight = 0;
  let most = 0;
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const names = Array.from({ length: n }, (_, i) => `image-${i}`);
  const fake = fakeGet(async (path) => {
    const name = names.find((x) => path === probeOf(x) || path === manifestOf(x));
    if (name === undefined) return noAnswer(path);
    if (path === probeOf(name)) return listed(name, ['1']);
    inFlight += 1;
    most = Math.max(most, inFlight);
    await released;
    inFlight -= 1;
    return ok({ ...fortio, metadata: { ...fortio.metadata, name } });
  });
  const r = detailsReader(fake.get);
  const asked = names.map((name) => r.manifest({ namespace: 'kubescape', name }));
  await sleep(20);
  release();
  await Promise.all(asked);
  return most;
}

type Shown = Exclude<ManifestDetails | ScanDetails, { kind: 'read' }> | { kind: 'read'; matches: number } | { kind: 'read'; failed: number };

/** A detail as the rows compare it: a read by how many matches or failed controls it holds (the model's tests pin what they are), any other answer whole. */
function shown(d: ManifestDetails | ScanDetails): Shown {
  if (d.kind !== 'read') return d;
  return 'matches' in d ? { kind: 'read', matches: d.matches.length } : { kind: 'read', failed: d.failed.length };
}

it.each<[string, Answers, Shown]>([
  ['read', { probe: items('1'), get: ok(fortio) }, { kind: 'read', matches: 12 }],
  ['gone from the cluster', { probe: items() }, { kind: 'gone' }],
  ['removed between the list and the GET', { probe: items('1'), get: { type: 'status', status: 404 } }, { kind: 'gone' }],
  ['a role that grants the lists but not the details', { probe: { type: 'status', status: 403 } }, { kind: 'forbidden' }],
  ['above the cap', { probe: items('1'), get: { type: 'too-large' } }, { kind: 'too-large' }],
  ['the storage is down', { probe: items('1'), get: { type: 'status', status: 503 } }, { kind: 'unavailable', reason: "Kubescape's storage did not answer" }],
  ['not a manifest', { probe: items('1'), get: ok({}) }, { kind: 'unreadable', reason: 'it has no list of matches' }],
  ['a list without items', { probe: ok({ metadata: {} }) }, { kind: 'unreadable', reason: 'the list has no items' }],
])('manifest %#: %s', async (_n, answers, expected) => expect(shown(await reader(answers).manifest(FORTIO_REF))).toStrictEqual(expected));
it.each<[string, () => Promise<number>, number]>([
  ['the same version twice is fetched once', async () => getsAfter([items('1'), items('1')]), 1],
  ['a new version is fetched again', async () => getsAfter([items('1'), items('2')]), 2],
  ['the same name and version written again as another object is fetched again', async () => getsAfter([items('1'), rewritten('1')]), 2],
  // The same name at the same version is the same size, so a list above the cap is not downloaded again on every view.
  ['a list above the cap is kept', async () => getsAfter([items('1'), items('1')], { type: 'too-large' }), 1],
  ['two pages asking at once share one fetch', async () => getsWhenConcurrent(2), 1],
  // A body near the cap takes several times its size once parsed, so the pod holds at most two at a time.
  ['at most two manifests download at once', async () => mostAtOnce(4), 2],
  // With room for two, c pushes a out and a comes back: 4 GETs. Clearing the whole cache when full gives 5
  // (b goes too), and keeping every manifest gives 3.
  ['the oldest goes when the cache is full, and only it', async () => getsWithCacheSize(2, ['a', 'b', 'c', 'b', 'a']), 4],
  ['a configuration scan at one revision of its summary is read once', async () => scanGets(['s/4', 's/4']), 1],
  ['a configuration scan at a new revision of its summary is read again', async () => scanGets(['s/4', 's/5']), 2],
  ['a configuration scan above the cap is kept', async () => scanGets(['s/4', 's/4'], { type: 'too-large' }), 1],
  ['a configuration scan whose summary has no revision is read each time', async () => scanGets([null, null]), 2],
  ['a suggestion asked twice at one key, while its profiles are unchanged, is read once', async () => suggestionGets([CLIENT_KEY, CLIENT_KEY]), 1],
  // A profile written again has a new resourceVersion, and Kubescape builds the suggestion again from it.
  ['a suggestion asked at another key, a profile written again, is read again', async () => suggestionGets([CLIENT_KEY, CLIENT_KEY_TCP_WRITTEN]), 2],
])('cache %#: %s', async (_n, run, expected) => expect(await run()).toBe(expected));
it.each<[string, KubeAnswer, unknown]>([
  ['Kubescape built one', ok(clientSuggested), { kind: 'read', egress: 5 }],
  ['Kubescape built none for this workload', { type: 'status', status: 404 }, { kind: 'missing' }],
  ['a role that may not get suggestions', { type: 'status', status: 403 }, { kind: 'forbidden' }],
])('suggested policy %#: %s', async (_n, answer, expected) => {
  const read = await reader({ suggestion: answer }).generatedPolicy('traffic', 'deployment-client', CLIENT_KEY);
  // A read by how many egress rules it holds: the model's tests pin what they are.
  expect(read.kind === 'read' ? { kind: read.kind, egress: read.value.spec.egress?.length } : read).toStrictEqual(expected);
});
it.each<[string, KubeAnswer, Shown]>([
  ['stored', ok(wcsRec), { kind: 'read', failed: 25 }],
  ['not stored, continuous scanning off', { type: 'status', status: 404 }, { kind: 'not-stored' }],
  ['refused', { type: 'status', status: 403 }, { kind: 'forbidden' }],
  ['above the cap', { type: 'too-large' }, { kind: 'too-large' }],
  ['another status from the API server', { type: 'status', status: 500 }, { kind: 'unavailable', reason: 'the API server answered 500' }],
  ['the API server cannot be reached', { type: 'failed', reason: 'the API server refused the connection' }, { kind: 'unavailable', reason: 'the API server refused the connection' }],
])('configuration scan %#: %s', async (_n, answer, expected) => expect(shown(await reader({ scan: answer }).configurationScan({ namespace: 'shop', name: 'deployment-recommender' }, null))).toStrictEqual(expected));

/** recommender's details as `workloadDetails` reads them with Kubescape in `findings`, and the GETs of records it made. */
async function recommenderDetails(findings: FindingsSnapshot): Promise<{ manifests: [string, Shown][]; scan: Shown | null; gets: number }> {
  const fake = fakeGet((path) => {
    const probed = /vulnerabilitymanifests\?fieldSelector=metadata\.name%3D(.+)$/.exec(path)?.[1];
    if (probed) return listed(decodeURIComponent(probed), ['1']);
    if (path.includes('/vulnerabilitymanifests/')) return ok(fortio);
    return path === SCAN ? ok(wcsRec) : noAnswer(path);
  });
  const row = clusterFindings(SHOP, DATA).rows.find((r) => r.name === 'recommender') ?? null;
  const d = await workloadDetails(detailsReader(fake.get), findings, row, false);
  return { manifests: [...d.manifests].map(([c, m]) => [c, shown(m)]), scan: d.scan && shown(d.scan), gets: fake.gets() };
}

const AT = new Date('2026-11-28T14:01:00.000Z');

it.each<[string, FindingsSnapshot, Awaited<ReturnType<typeof recommenderDetails>>]>([
  // istio-init and istio-proxy run the same image, so they share one list.
  [
    'Kubescape read: each scanned container its list, and the full scan',
    { state: 'read', at: AT, data: DATA },
    {
      manifests: [
        ['app', { kind: 'read', matches: 12 }],
        ['istio-init', { kind: 'read', matches: 12 }],
        ['istio-proxy', { kind: 'read', matches: 12 }],
      ],
      scan: { kind: 'read', failed: 25 },
      gets: 3,
    },
  ],
  // Each GET would wait up to its time limit on a Kubescape that is not answering.
  ['Kubescape not answering: no detail is asked for', { state: 'unavailable', since: AT, reason: "Kubescape's storage did not answer", last: { at: AT, data: DATA } }, { manifests: [], scan: null, gets: 0 }],
])('workload details %#: %s', async (_n, findings, expected) => expect(await recommenderDetails(findings)).toStrictEqual(expected));

/** The list of the packages recommender's app loaded, kept in Kubescape's namespace under the container's own name. */
const LOADED_NAME = 'replicaset-recommender-587c8cb65-app-c9f7-1aac';

/**
 * recommender's details with only its loaded packages shown, its app's loaded side as given and Istio's two as Kubescape's
 * recorded summaries give theirs (not known): the vulnerability manifest paths asked for, in order, and each list by kind.
 */
async function loadedDetails(appLoaded: Loaded): Promise<{ asked: string[]; manifests: [string, ManifestDetails['kind']][] }> {
  const asked: string[] = [];
  const fake = fakeGet((path) => {
    if (path.includes('/vulnerabilitymanifests')) asked.push(path);
    const probed = /vulnerabilitymanifests\?fieldSelector=metadata\.name%3D(.+)$/.exec(path)?.[1];
    if (probed) return listed(decodeURIComponent(probed), ['1']);
    if (path === manifestOf(LOADED_NAME)) return ok(filtered(fortio, ['CVE-2026-97033', 'CVE-2026-111943']));
    if (path.includes('/vulnerabilitymanifests/')) return ok(fortio);
    return path === SCAN ? ok(wcsRec) : noAnswer(path);
  });
  const read = clusterFindings(SHOP, DATA).rows.find((r) => r.name === 'recommender');
  const row = read && { ...read, containers: read.containers.map((c) => (c.container === 'app' ? { ...c, loaded: appLoaded } : c)) };
  const d = await workloadDetails(detailsReader(fake.get), { state: 'read', at: AT, data: DATA }, row ?? null, true);
  return { asked, manifests: [...d.manifests].map(([c, m]) => [c, m.kind]) };
}

// A container without loaded counts has no list of them to ask for: its page says why in place of the list.
it.each<[string, Loaded, Awaited<ReturnType<typeof loadedDetails>>]>([
  [
    "only loaded asks for each container's loaded list",
    { kind: 'counts', counts: { critical: 0, high: 8, medium: 2, low: 0, other: 0 }, manifest: { namespace: 'kubescape', name: LOADED_NAME } },
    { asked: [probeOf(LOADED_NAME), manifestOf(LOADED_NAME)], manifests: [['app', 'read']] },
  ],
  ['a container without loaded counts asks for nothing', { kind: 'not-known' }, { asked: [], manifests: [] }],
])('loaded details %#: %s', async (_n, appLoaded, expected) => expect(await loadedDetails(appLoaded)).toStrictEqual(expected));
