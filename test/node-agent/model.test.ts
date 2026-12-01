import { beforeAll, expect, it } from 'vitest';
import { clusterGraph, defaultHidden, type DetailLine } from '@/model/graph';
import { initWithoutRecordSentence, observedModel } from '@/model/observed';
import type { ConnectionsData } from '@/model/profiles';
import type { ClusterResources } from '@/model/types';
import { directSource } from '@/server/sources/direct';
import { AGENT_CLUSTER, firstConnectionsPoll, given, isSeriesCopy, labelOf, listed, readerConfig, readerGet } from './cluster';

// The observed model of the cluster that scripts/e2e/node-agent.sh starts, built from what netatlas's own sources read
// there as the reader: the resources through the direct source, the connections the real node agent saw through the
// Kubescape source. The script runs it only after every profile has ended.

/** The cluster's first snapshot as the direct source reads it, once every kind is listed. */
async function agentResources(): Promise<ClusterResources> {
  const source = directSource(readerConfig(), AGENT_CLUSTER);
  try {
    return await new Promise<ClusterResources>((resolve, reject) => {
      source
        .start({
          update: (u) => {
            if (u.kind === 'resources') resolve(u.resources);
          },
          lost: reject,
        })
        .catch(reject);
    });
  } finally {
    await source.stop();
  }
}

let resources: ClusterResources;
let connections: ConnectionsData;
let model: ReturnType<typeof observedModel>;

beforeAll(async () => {
  const [r, poll] = await Promise.all([agentResources(), firstConnectionsPoll()]);
  if (poll?.kind !== 'read') throw new Error(`the connections poll answered ${poll?.kind}, not read`);
  resources = r;
  connections = poll.data;
  model = observedModel(r, clusterGraph(r), poll.data, defaultHidden(r));
}, 110_000);

// Every page that shows the connections rests on each record of the real agent being one netatlas can read: an
// unreadable record of a workload the rows below do not name would pass them. Each is named with its reason, so a
// failure says which record and why.
it('every record the agent wrote is one netatlas can read', () => {
  expect(connections.unreadable.map((u) => `${u.record ? `${u.record.namespace}/${u.record.name}` : 'a record with no name'}: ${u.reason}`)).toStrictEqual([]);
});

// netatlas finds the agent by the two labels Kubescape's chart gives its DaemonSet, so a label the chart renamed would
// make every page say the node agent does not run. kind runs this cluster on one node.
it("netatlas finds the agent's DaemonSet, scheduled and ready on the cluster's one node", () => {
  expect(resources.nodeAgent).toStrictEqual({ desired: 1, ready: 1 });
});

/** A panel's lines as it writes each: the peer, then the ports. */
const texts = (lines: readonly DetailLine[] | undefined) => lines?.map((l) => `${l.peer} ${l.label}`);
/** A workload's peer is written `<namespace> / <name>`, which no address or name outside the cluster holds. */
const inCluster = (l: DetailLine) => l.peer.includes(' / ') || l.peer === 'Kubernetes DNS';

it('traffic / client started late, and its calls are in the order the model sorts them', () => {
  // Docker gives the outside container its address when the script starts it, so the run knows it and a literal cannot.
  const outside = given('OUTSIDE_IP');
  const w = model.workloads.get('traffic/Deployment/client');

  expect({ state: w?.state, itCalled: texts(w?.itCalled) }).toStrictEqual({
    state: { kind: 'started-late' },
    itCalled: ['traffic / server TCP 8080', 'shop / recommender TCP 8080', `${outside} TCP 8078`, `outside-http.example (${outside}) TCP 8080`, 'Kubernetes DNS UDP 53'],
  });
});

// Whether the agent keeps a record of the restarted pod's init container is the agent's to decide: fetch-config ends
// within a second, and on 1 December 2026 pull request 71's first run (like the job's green runs before it) had no
// profile of it, while its second run had one, completed and complete. So the row reads, from the reader's list of init
// (short-lived copies left out), whether a profile of fetch-config carries the running pod's pod-template-hash, and
// asserts netatlas's answer for that case. The state is asserted only with no record: with one, it says complete only
// when the agent also calls every record of the pod complete, which is the agent's to decide too. Whether traffic /
// server recorded the call fetch-config makes depends on when the restarted pod's init container ran, so starter's
// calls are not asserted.
it('init / starter names its init container fetch-config as without a record exactly when the agent kept none, and then reads as started late', async () => {
  const hashes = new Set(resources.pods.filter((p) => p.namespace === 'init' && p.labels.app === 'starter').flatMap((p) => p.labels['pod-template-hash'] ?? []));
  const kept = (await listed(readerGet(), 'init')).some(
    (p) => !isSeriesCopy(p) && labelOf(p, 'kubescape.io/workload-container-name') === 'fetch-config' && hashes.has(String(labelOf(p, 'kubescape.io/instance-template-hash'))),
  );
  const w = model.workloads.get('init/Deployment/starter');
  const answer = { initWithoutRecord: w?.initWithoutRecord, sentences: w?.initWithoutRecord.map(initWithoutRecordSentence) };

  expect(kept ? answer : { state: w?.state, ...answer }).toStrictEqual(
    kept
      ? { initWithoutRecord: [], sentences: [] }
      : {
          state: { kind: 'started-late' },
          initWithoutRecord: ['fetch-config'],
          sentences: ['Kubescape has no record of the init container fetch-config: it finished before Kubescape started watching, or ran too briefly.'],
        },
  );
});

// The first run recorded no call on TCP 8080 to the outside server by name for the meshed client (check B), so neither
// that call nor a name is asserted.
it("mesh / client started late, and its sidecar's calls are its own", () => {
  const outside = given('OUTSIDE_IP');
  const w = model.workloads.get('mesh/Deployment/client');
  const called = w?.itCalled ?? [];

  expect({
    state: w?.state,
    sidecarWithoutRecord: w?.sidecarWithoutRecord,
    inCluster: texts(called.filter(inCluster)),
    outsideTcp: texts(called.filter((l) => l.label === 'TCP 8078')),
  }).toStrictEqual({
    state: { kind: 'started-late' },
    sidecarWithoutRecord: false,
    inCluster: ['mesh / server TCP 8080', 'shop / recommender TCP 8080', 'Kubernetes DNS UDP 53'],
    outsideTcp: [`${outside} TCP 8078`],
  });
});

it("mesh / server's callers are its own container's", () => {
  expect(texts(model.workloads.get('mesh/Deployment/server')?.calledIt)).toStrictEqual(['mesh / client TCP 8080']);
});
