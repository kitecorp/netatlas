import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { field } from '@/model/is-record';
import { KUBESCAPE_API } from '@/model/kubescape';
import type { KubeGet } from '@/server/sources/kube-get';
import { asReader, given, isSeriesCopy, labelOf, listed, read, readerGet } from './cluster';

// What netatlas relies on in Kubescape's records, read from the real node agent in the cluster that
// scripts/e2e/node-agent.sh starts. The script runs these tests only after its waits have ended: every profile of the
// four namespaces of e2e/node-agent/workloads.yaml says completed, incomplete, failed or too-large, and the summary of
// starter's fortio names its loaded list.

const NAMESPACES = ['traffic', 'shop', 'mesh', 'init'];

/** The file a record is saved under in the records folder: its kind, its namespace and its name. */
const recordFile = (kind: string, namespace: string, name: string) => `${kind}.${namespace}.${name}.json`;

const profilePath = (namespace: string, name: string) => `${KUBESCAPE_API}/namespaces/${namespace}/containerprofiles/${name}`;
const nameOf = (profile: unknown) => String(field(field(profile, 'metadata'), 'name'));
/** A list's length, or the value itself when it is not a list, so a failure shows what storage answered. */
const lengthOf = (value: unknown) => (Array.isArray(value) ? value.length : value);

describe("what netatlas relies on in the records of Kubescape's real node agent", () => {
  // The node agent's log in Kubescape's namespace alone, through the chart's Role there: any other pod's log may hold
  // anything. Kubescape's rules and bindings are listed, never read one by one. Roles and bindings are read, never made.
  it("the reader may read what netatlas reads, Kubescape's rules, the node agent's log, and Roles and bindings among them, and nothing else", () => {
    const asked: readonly (readonly [verb: string, resource: string, namespace: string, subresource?: string])[] = [
      ['list', 'containerprofiles.spdx.softwarecomposition.kubescape.io', 'traffic'],
      ['get', 'generatednetworkpolicies.spdx.softwarecomposition.kubescape.io', 'traffic'],
      ['create', 'networkpolicies', 'shop'],
      ['create', 'networkpolicies', 'traffic'],
      ['update', 'networkpolicies', 'shop'],
      ['update', 'networkpolicies', 'traffic'],
      ['get', 'secrets', 'netatlas-access'],
      ['get', 'pods', 'kubescape', 'log'],
      ['get', 'pods', 'alerts', 'log'],
      ['list', 'rules.kubescape.io', 'kubescape'],
      ['list', 'runtimerulealertbindings.kubescape.io', 'kubescape'],
      ['get', 'rules.kubescape.io', 'kubescape'],
      ['list', 'rolebindings.rbac.authorization.k8s.io', 'traffic'],
      ['create', 'rolebindings.rbac.authorization.k8s.io', 'traffic'],
    ];

    expect(asked.map(([verb, resource, namespace, subresource]) => asReader(verb, resource, namespace, subresource))).toStrictEqual([
      'yes',
      'yes',
      'no',
      'no',
      'no',
      'no',
      'no',
      'yes',
      'no',
      'yes',
      'yes',
      'no',
      'yes',
      'no',
    ]);
  });

  // netatlas lists the profiles to learn their names and versions, and GETs one for its connections, because the list
  // leaves every profile's spec empty.
  it('a plain list empties a profile, a GET does not', async () => {
    const get = readerGet();
    const found = (await listed(get, 'traffic')).filter(
      (p) => !isSeriesCopy(p) && labelOf(p, 'kubescape.io/workload-name') === 'client' && labelOf(p, 'kubescape.io/workload-container-name') === 'outside-http',
    );
    // e2e/node-agent/workloads.yaml applies client once, so one ReplicaSet records one profile of the container.
    if (found.length !== 1) throw new Error(`traffic holds ${found.length} profiles of client's outside-http, not one: ${found.map(nameOf).join(', ')}`);
    const [item] = found;
    const profile = await read(get, profilePath('traffic', nameOf(item)));

    // The GET's two: kube-dns, and the outside address by its name, as the fixture of the trial's run 3 holds them.
    expect([field(field(item, 'spec'), 'egress'), lengthOf(field(field(profile, 'spec'), 'egress'))]).toStrictEqual([null, 2]);
  });

  it('storage suggests a policy for client', async () => {
    const policy = await read(readerGet(), `${KUBESCAPE_API}/namespaces/traffic/generatednetworkpolicies/deployment-client`);
    // Docker gives the outside container its address when the script starts it, so the run knows it and a literal cannot.
    const outside = given('OUTSIDE_IP');

    expect([lengthOf(field(field(field(policy, 'spec'), 'spec'), 'egress')), field(policy, 'policyRef')]).toStrictEqual([
      5,
      [{ ipBlock: `${outside}/32`, originalIP: outside, dns: 'outside-http.example.', name: '', server: '' }],
    ]);
  });

  // While a profile learns, the list also holds short-lived copies of it, which carry the annotation and which netatlas
  // skips before any GET; none may be left once every profile has ended. The count of profiles listed keeps an empty
  // cluster from passing.
  it('short-lived copies vanish', async () => {
    const get = readerGet();
    const profiles = (await Promise.all(NAMESPACES.map(async (namespace) => (await listed(get, namespace)).map((p) => ({ namespace, p }))))).flat();
    const copies = profiles.filter(({ p }) => isSeriesCopy(p)).map(({ namespace, p }) => `${namespace}/${nameOf(p)}`);

    expect([profiles.length > 0, copies]).toStrictEqual([true, []]);
  });

  // The node agent keeps a profile of each container, Istio's sidecar among them. A run with the namespace's injection
  // label removed passed every other test here, on pods that were not meshed at all.
  it("the pods of mesh carry Istio's sidecar", async () => {
    const proxies = (await listed(readerGet(), 'mesh'))
      .filter((p) => labelOf(p, 'kubescape.io/workload-container-name') === 'istio-proxy')
      .map((p) => String(labelOf(p, 'kubescape.io/workload-name')));

    expect(proxies.toSorted()).toStrictEqual(['client', 'server']);
  });

  // What the node agent records for a pod with Istio's sidecar and for an init container, kept for a person to read.
  // The folder is uploaded from a public repository's run, so it holds only what these tests save.
  it('the records of a meshed pod and of an init container are saved', async () => {
    const get = readerGet();
    const mesh = await listed(get, 'mesh');
    const init = await listed(get, 'init');
    const records = given('RECORDS');
    mkdirSync(records, { recursive: true });
    for (const [namespace, profiles] of [['mesh', mesh], ['init', init]] as const) {
      for (const p of profiles) {
        const name = nameOf(p);
        writeFileSync(join(records, recordFile('containerprofiles', namespace, name)), JSON.stringify(await read(get, profilePath(namespace, name))));
      }
    }

    // How many profiles the node agent keeps for these pods is part of what is measured, so the count comes from the
    // list, and each profile listed must have a file of its own. The folder also holds the vulnerability records the
    // next test saves, so only the profiles' files are counted.
    const profileFiles = readdirSync(records).filter((f) => f.startsWith('containerprofiles.'));
    expect([mesh.length > 0, init.length > 0, profileFiles.length]).toStrictEqual([true, true, mesh.length + init.length]);
  });

  // Kubevuln gives loaded counts only for a container whose profile is complete, one the node agent watched from its
  // start: here the containers of starter's restarted pod. Of those, fortio runs /usr/bin/fortio, the file where Syft
  // finds every package of its image, so its loaded list holds packages; app's busybox runs through /bin/sh and
  // /bin/sleep, names Syft does not give the busybox package, so kubevuln counts nothing of app's as loaded, and the
  // script waits for fortio's summary alone. The summary and the list it names are saved beside the profiles, so a run
  // keeps a real summary with loaded counts for a person to read. Each value compared is one Kubescape wrote, or two of
  // them that must agree: the Findings tab's Loaded figure comes from the summary, its list of loaded packages from
  // the manifest.
  it("starter's fortio, started while the agent watched, gets a summary whose loaded counts are its loaded list's", async () => {
    const get = readerGet();
    const profile = await currentProfile(get, 'init', 'starter', 'fortio');
    const summaries = await fullSummaries(get, 'init');
    const summary = summaries.find((s) => nameOf(s) === FORTIO_SUMMARY);
    if (summary === undefined) throw new Error(`init holds no summary ${FORTIO_SUMMARY}; it holds: ${summaries.map(nameOf).join(', ') || 'none'}`);
    const relevant = field(field(field(summary, 'spec'), 'vulnerabilitiesRef'), 'relevant');
    const listNamespace = String(field(relevant, 'namespace'));
    const listName = String(field(relevant, 'name'));
    // A summary that names no loaded list has no list to read; the comparison below then shows what it holds.
    const manifest = listName ? await read(get, `${KUBESCAPE_API}/namespaces/${listNamespace}/vulnerabilitymanifests/${listName}`) : undefined;

    const records = given('RECORDS');
    mkdirSync(records, { recursive: true });
    writeFileSync(join(records, recordFile('vulnerabilitymanifestsummaries', 'init', nameOf(summary))), JSON.stringify(summary));
    if (manifest !== undefined) writeFileSync(join(records, recordFile('vulnerabilitymanifests', listNamespace, listName)), JSON.stringify(manifest));

    const loaded = loadedByGrade(summary);
    const inList = matchesBySeverity(manifest);
    const partial = await summariesNamingPartialProfiles(get);

    // Each key says what it checks, so a red run names the one that did not hold.
    expect({
      summaryContext: labelOf(summary, 'kubescape.io/context'),
      loadedList: { namespace: listNamespace, kind: field(relevant, 'kind'), namedAfterTheRunningFortioProfile: listName === nameOf(profile) },
      loadedListContext: labelOf(manifest, 'kubescape.io/context'),
      loadedListWithRelevancy: field(field(field(manifest, 'spec'), 'metadata'), 'withRelevancy'),
      summaryLoadedCountsByGrade: loaded,
      summaryLoadedTotalAboveZero: Object.values(loaded).reduce((n, c) => n + c, 0) > 0,
      fortioProfileCompletion: field(field(field(profile, 'metadata'), 'annotations'), 'kubescape.io/completion'),
      summariesNamingAPartialProfile: partial,
      vulnerabilityRecordsSaved: readdirSync(records).filter((f) => f.startsWith('vulnerabilitymanifest')).length,
    }).toStrictEqual({
      summaryContext: 'filtered',
      loadedList: { namespace: 'kubescape', kind: 'vulnerabilitymanifests', namedAfterTheRunningFortioProfile: true },
      loadedListContext: 'filtered',
      loadedListWithRelevancy: true,
      // The loaded list's matches, counted by severity: the summary's counts must be the list's.
      summaryLoadedCountsByGrade: inList,
      summaryLoadedTotalAboveZero: true,
      fortioProfileCompletion: 'complete',
      // netatlas says `not known` for a container Kubescape started watching late; a loaded list for a partial profile
      // would make that wrong.
      summariesNamingAPartialProfile: [],
      vulnerabilityRecordsSaved: 2,
    });
  });
});

/** The summary of starter's fortio, named by the workload's kind and name and the container, as kubevuln names it. */
const FORTIO_SUMMARY = 'deployment-starter-fortio';

/** Kubescape's grades, as a summary keys them. */
const GRADES = ['critical', 'high', 'medium', 'low', 'negligible', 'unknown'] as const;

/** The summaries of one namespace with their counts and references: a plain list leaves those out; netatlas lists them with fullSpec, as here. */
async function fullSummaries(get: KubeGet, namespace: string): Promise<unknown[]> {
  const items = field(await read(get, `${KUBESCAPE_API}/namespaces/${namespace}/vulnerabilitymanifestsummaries?resourceVersion=fullSpec&limit=500`), 'items');
  return Array.isArray(items) ? items : [];
}

/** A summary's loaded count of each grade; Kubescape leaves out a count of 0, so an absent one reads 0. */
function loadedByGrade(summary: unknown): Record<(typeof GRADES)[number], number> {
  const severities = field(field(summary, 'spec'), 'severities');
  return Object.fromEntries(GRADES.map((g) => [g, Number(field(field(severities, g), 'relevant') ?? 0)])) as Record<(typeof GRADES)[number], number>;
}

/** A vulnerability list's matches, counted by severity in the summary's grades (Grype writes `High`, a summary `high`). */
function matchesBySeverity(manifest: unknown): Record<(typeof GRADES)[number], number> {
  const matches = field(field(field(manifest, 'spec'), 'payload'), 'matches');
  const severities = (Array.isArray(matches) ? matches : []).map((m) => String(field(field(m, 'vulnerability'), 'severity')).toLowerCase());
  return Object.fromEntries(GRADES.map((g) => [g, severities.filter((s) => s === g).length])) as Record<(typeof GRADES)[number], number>;
}

/** Each summary of the job's namespaces whose loaded list is named after a profile with completion partial, as `<namespace>/<summary> names <profile>`. */
async function summariesNamingPartialProfiles(get: KubeGet): Promise<string[]> {
  const found: string[] = [];
  for (const namespace of NAMESPACES) {
    const partial = new Set((await listed(get, namespace)).filter((p) => field(field(field(p, 'metadata'), 'annotations'), 'kubescape.io/completion') === 'partial').map(nameOf));
    for (const s of await fullSummaries(get, namespace)) {
      const name = String(field(field(field(field(s, 'spec'), 'vulnerabilitiesRef'), 'relevant'), 'name') ?? '');
      if (partial.has(name)) found.push(`${namespace}/${nameOf(s)} names ${name}`);
    }
  }
  return found;
}

/**
 * The profile of a workload's container in the ReplicaSet its running pod belongs to: the pod's pod-template-hash label
 * is the one Kubescape copies to the profile. A workload started again has a profile of each ReplicaSet, and only the
 * running one's is the record of the container that runs now.
 */
async function currentProfile(get: KubeGet, namespace: string, workload: string, container: string): Promise<unknown> {
  const pods = field(await read(get, `/api/v1/namespaces/${namespace}/pods?labelSelector=app%3D${workload}`), 'items');
  const running = (Array.isArray(pods) ? pods : []).filter((p) => field(field(p, 'status'), 'phase') === 'Running' && field(field(p, 'metadata'), 'deletionTimestamp') === undefined);
  const hashes = [...new Set(running.map((p) => labelOf(p, 'pod-template-hash')))];
  if (hashes.length !== 1) throw new Error(`${namespace} runs pods of ${workload} from ${hashes.length} ReplicaSets, not one: ${hashes.join(', ')}`);
  const found = (await listed(get, namespace)).filter(
    (p) =>
      !isSeriesCopy(p) &&
      labelOf(p, 'kubescape.io/workload-name') === workload &&
      labelOf(p, 'kubescape.io/workload-container-name') === container &&
      labelOf(p, 'kubescape.io/instance-template-hash') === hashes[0],
  );
  if (found.length !== 1) throw new Error(`${namespace} holds ${found.length} profiles of ${workload}'s ${container} in ReplicaSet ${String(hashes[0])}, not one: ${found.map(nameOf).join(', ')}`);
  return found[0];
}
