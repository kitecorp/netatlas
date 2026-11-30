import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { field, isRecord, text } from '@/model/is-record';
import { KUBESCAPE_API } from '@/model/kubescape';
import type { KubeGet } from '@/server/sources/kube-get';
import { asReader, given, readerGet } from './cluster';

// What netatlas relies on in Kubescape's records, read from the real node agent in the cluster that
// scripts/e2e/node-agent.sh starts. The script runs these tests only after its wait has ended: every profile of the
// four namespaces of e2e/node-agent/workloads.yaml says completed, incomplete, failed or too-large.

const NAMESPACES = ['traffic', 'shop', 'mesh', 'init'];
const SERIES = 'kubescape.io/report-series-id';

/** The body of one GET; any other answer stops the test with what it was. kubeGetter builds no reason from the login. */
async function read(get: KubeGet, path: string): Promise<unknown> {
  const answer = await get.get(path);
  switch (answer.type) {
    case 'ok':
      return answer.body;
    case 'status':
      throw new Error(`GET ${path}: the API server answered ${answer.status}`);
    case 'too-large':
      throw new Error(`GET ${path}: the answer was larger than kubeGetter's cap`);
    case 'failed':
      throw new Error(`GET ${path}: ${answer.reason}`);
  }
}

/**
 * The profiles a plain list of one namespace gives, asked as netatlas asks, a page of up to 500. A namespace here holds
 * a few, so a second page means the list is not what the test thinks it read.
 */
async function listed(get: KubeGet, namespace: string): Promise<unknown[]> {
  const path = `${KUBESCAPE_API}/namespaces/${namespace}/containerprofiles?limit=500`;
  const list = await read(get, path);
  if (text(field(field(list, 'metadata'), 'continue'))) throw new Error(`GET ${path}: the list has a second page`);
  const items = field(list, 'items');
  if (!Array.isArray(items)) throw new Error(`GET ${path}: the answer is not a list`);
  return items;
}

const profilePath = (namespace: string, name: string) => `${KUBESCAPE_API}/namespaces/${namespace}/containerprofiles/${name}`;
const nameOf = (profile: unknown) => String(field(field(profile, 'metadata'), 'name'));
const labelOf = (profile: unknown, label: string) => field(field(field(profile, 'metadata'), 'labels'), label);
const isSeriesCopy = (profile: unknown) => {
  const annotations = field(field(profile, 'metadata'), 'annotations');
  return isRecord(annotations) && SERIES in annotations;
};
/** A list's length, or the value itself when it is not a list, so a failure shows what storage answered. */
const lengthOf = (value: unknown) => (Array.isArray(value) ? value.length : value);

describe("what netatlas relies on in the records of Kubescape's real node agent", () => {
  it('the reader may read what 0.4.0 reads and nothing else', () => {
    const asked = [
      ['list', 'containerprofiles.spdx.softwarecomposition.kubescape.io', 'traffic'],
      ['get', 'generatednetworkpolicies.spdx.softwarecomposition.kubescape.io', 'traffic'],
      ['create', 'networkpolicies', 'shop'],
      ['create', 'networkpolicies', 'traffic'],
      ['update', 'networkpolicies', 'shop'],
      ['update', 'networkpolicies', 'traffic'],
      ['get', 'secrets', 'netatlas-access'],
    ] as const;

    expect(asked.map(([verb, resource, namespace]) => asReader(verb, resource, namespace))).toStrictEqual(['yes', 'yes', 'no', 'no', 'no', 'no', 'no']);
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
  // The folder is uploaded from a public repository's run, so it holds the profiles and nothing else.
  it('the records of a meshed pod and of an init container are saved', async () => {
    const get = readerGet();
    const mesh = await listed(get, 'mesh');
    const init = await listed(get, 'init');
    const records = given('RECORDS');
    mkdirSync(records, { recursive: true });
    for (const [namespace, profiles] of [['mesh', mesh], ['init', init]] as const) {
      for (const p of profiles) {
        const name = nameOf(p);
        writeFileSync(join(records, `containerprofiles.${namespace}.${name}.json`), JSON.stringify(await read(get, profilePath(namespace, name))));
      }
    }

    // How many profiles the node agent keeps for these pods is part of what is measured, so the count comes from the
    // list, and each profile listed must have a file of its own.
    expect([mesh.length > 0, init.length > 0, readdirSync(records).length]).toStrictEqual([true, true, mesh.length + init.length]);
  });
});
