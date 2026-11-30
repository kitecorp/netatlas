import { expect, it } from 'vitest';
import { connectionsNote, type ConnectionsNote } from './connections-note';
import type { ConnectionsSnapshot } from './connections-status';
import { PROD } from './fixtures/clusters';
import clientOutsideHttp from './fixtures/kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-http-52f3-d429.json';
import { SHOP } from './fixtures/shop';
import { connectionsData, readProfile, type ConnectionsData } from './profiles';
import type { ClusterResources, ClusterSnapshot } from './types';
import type { NodeAgent } from './workloads';

const VERSIONS = { netatlas: '0.4.0', kubescape: '1.42.0' };
const READ_AT = new Date('2026-11-29T14:53:00Z');
const SINCE = new Date('2026-11-29T14:58:00Z');

const ONE_PROFILE = connectionsData([readProfile(clientOutsideHttp)], { bytes: 4096, ms: 30 });
const NO_PROFILE = connectionsData([], { bytes: 120, ms: 8 });
/** A read whose one profile netatlas could not read: Kubescape recorded the container, but no connection can be shown. */
const ONLY_UNREADABLE: ConnectionsData = {
  profiles: [],
  unreadable: [
    {
      kind: 'unreadable',
      record: { namespace: 'traffic', name: 'replicaset-client-7bd77d9764-outside-http-52f3-d429' },
      subject: { namespace: 'traffic', kind: 'deployment', name: 'client' },
      container: 'outside-http',
      reason: 'too large to read',
    },
  ],
  read: { bytes: 4096, ms: 30 },
};
/** The node agent's DaemonSet with none of its pods ready, which runs nothing. */
const READY_ON_NO_NODE: NodeAgent = { desired: 3, ready: 0 };
const read = (data: ConnectionsData): ConnectionsSnapshot => ({ state: 'read', at: READ_AT, data });

const ON_EVERY_NODE: NodeAgent = { desired: 3, ready: 3 };
/** What the reader gives when its role may not list DaemonSets: none of them, so no node agent, and the kind in readErrors. */
const daemonSetsUnreadable = (r: ClusterResources): ClusterResources => ({ ...r, readErrors: [{ kind: 'daemonsets', reason: 'forbidden' }] });

/** The shop cluster with Kubescape's node agent as `nodeAgent` gives it, and its connections source in `connections`. */
const shop = (connections: ConnectionsSnapshot, nodeAgent: NodeAgent | null, change: (r: ClusterResources) => ClusterResources = (r) => r): ClusterSnapshot => ({
  ...PROD,
  resources: change({ ...SHOP, nodeAgent }),
  connections,
});

const NODE_AGENT_NEEDS = 'https://netatlas.dev/docs/kubescape.html#what-the-node-agent-needs-from-each-node';

it.each<[string, ClusterSnapshot, { netatlas: string; kubescape: string }, ConnectionsNote]>([
  [
    'Kubescape not installed',
    shop({ state: 'not-installed', since: SINCE }, null),
    VERSIONS,
    { kind: 'none', text: 'Kubescape is not installed in this cluster', link: 'https://netatlas.dev/docs/kubescape.html', grant: false },
  ],
  // The grant hints of each login follow the line.
  ['netatlas may not read them', shop({ state: 'forbidden', since: SINCE }, ON_EVERY_NODE), VERSIONS, { kind: 'none', text: 'netatlas may not read the connections Kubescape saw here.', link: null, grant: true }],
  [
    'a Kubescape that does not serve them',
    shop({ state: 'not-served', since: SINCE }, ON_EVERY_NODE),
    VERSIONS,
    { kind: 'none', text: "This Kubescape does not serve the connections it saw. netatlas 0.4.0 was tested with Kubescape's chart 1.42.0.", link: null, grant: false },
  ],
  // The two versions come from the caller: netatlas's own, and the chart Chart.yaml's dependency names.
  [
    'a Kubescape that does not serve them, under another release',
    shop({ state: 'not-served', since: SINCE }, ON_EVERY_NODE),
    { netatlas: '0.5.2', kubescape: '1.43.1' },
    { kind: 'none', text: "This Kubescape does not serve the connections it saw. netatlas 0.5.2 was tested with Kubescape's chart 1.43.1.", link: null, grant: false },
  ],
  [
    'no node agent and no profile',
    shop(read(NO_PROFILE), null),
    VERSIONS,
    { kind: 'none', text: "Kubescape's node agent does not run in this cluster, so nothing records connections.", link: NODE_AGENT_NEEDS, grant: false },
  ],
  [
    'no node agent now, with the profiles it wrote before',
    shop(read(ONE_PROFILE), null),
    VERSIONS,
    { kind: 'records', above: "Kubescape's node agent does not run in this cluster now: these records are from when it ran.", readAt: null },
  ],
  // A DaemonSet none of whose pods is ready runs no node agent, as no DaemonSet does.
  [
    'the node agent ready on 0 of 3 nodes, no profile',
    shop(read(NO_PROFILE), READY_ON_NO_NODE),
    VERSIONS,
    { kind: 'none', text: "Kubescape's node agent does not run in this cluster, so nothing records connections.", link: NODE_AGENT_NEEDS, grant: false },
  ],
  [
    'the node agent ready on 0 of 3 nodes, with profiles',
    shop(read(ONE_PROFILE), READY_ON_NO_NODE),
    VERSIONS,
    { kind: 'records', above: "Kubescape's node agent does not run in this cluster now: these records are from when it ran.", readAt: null },
  ],
  [
    'the node agent on 2 of 3 nodes',
    shop(read(ONE_PROFILE), { desired: 3, ready: 2 }),
    VERSIONS,
    { kind: 'records', above: "Kubescape's node agent runs on 2 of 3 nodes: containers on the others are not recorded.", readAt: null },
  ],
  // With no profile to show, the line about the nodes comes first, then why none is recorded yet.
  [
    'the node agent on 2 of 3 nodes, no profile yet',
    shop(read(NO_PROFILE), { desired: 3, ready: 2 }),
    VERSIONS,
    {
      kind: 'none',
      text: "Kubescape's node agent runs on 2 of 3 nodes: containers on the others are not recorded. Kubescape has recorded no connection yet. It starts a container's record a few minutes after it sees the container, and records the containers that were running when it started too.",
      link: NODE_AGENT_NEEDS,
      grant: false,
    },
  ],
  [
    'the node agent on every node, no profile yet',
    shop(read(NO_PROFILE), ON_EVERY_NODE),
    VERSIONS,
    {
      kind: 'none',
      text: "Kubescape has recorded no connection yet. It starts a container's record a few minutes after it sees the container, and records the containers that were running when it started too.",
      link: null,
      grant: false,
    },
  ],
  ['the node agent on every node, with profiles: nothing above them', shop(read(ONE_PROFILE), ON_EVERY_NODE), VERSIONS, { kind: 'records', above: null, readAt: null }],
  // Kubescape did record the container, so "no connection yet" would be false: the records are shown, the one netatlas
  // could not read among them.
  ['only records netatlas could not read', shop(read(ONLY_UNREADABLE), ON_EVERY_NODE), VERSIONS, { kind: 'records', above: null, readAt: null }],
  // The view writes "Kubescape is not answering; connections read at " and the time in the reader's own zone.
  [
    'not answering, with the profiles read before',
    shop({ state: 'unavailable', since: SINCE, reason: "Kubescape's storage did not answer", last: { at: READ_AT, data: ONE_PROFILE } }, ON_EVERY_NODE),
    VERSIONS,
    { kind: 'records', above: null, readAt: '2026-11-29T14:53:00.000Z' },
  ],
  [
    'not answering, with nothing read before',
    shop({ state: 'unavailable', since: SINCE, reason: "Kubescape's storage did not answer", last: null }, ON_EVERY_NODE),
    VERSIONS,
    { kind: 'none', text: 'Kubescape is not answering.', link: null, grant: false },
  ],
  // A last read with nothing in it has no records to show with its time.
  [
    'not answering, and the last read held nothing',
    shop({ state: 'unavailable', since: SINCE, reason: "Kubescape's storage did not answer", last: { at: READ_AT, data: NO_PROFILE } }, ON_EVERY_NODE),
    VERSIONS,
    { kind: 'none', text: 'Kubescape is not answering.', link: null, grant: false },
  ],
  // No DaemonSet read is no node agent seen, which must not read as a node agent that does not run.
  [
    'the role may not read DaemonSets',
    shop(read(ONE_PROFILE), null, daemonSetsUnreadable),
    VERSIONS,
    { kind: 'records', above: "netatlas cannot tell whether Kubescape's node agent runs: its role may not read DaemonSets.", readAt: null },
  ],
  // The grant hints follow, since the role is what keeps netatlas from telling.
  [
    'the role may not read DaemonSets, no profile yet',
    shop(read(NO_PROFILE), null, daemonSetsUnreadable),
    VERSIONS,
    {
      kind: 'none',
      text: "Kubescape has recorded no connection in this cluster. netatlas cannot tell whether Kubescape's node agent runs: its role may not read DaemonSets.",
      link: null,
      grant: true,
    },
  ],
  ['connecting', shop({ state: 'connecting' }, ON_EVERY_NODE), VERSIONS, { kind: 'none', text: 'netatlas has not read the connections Kubescape saw yet.', link: null, grant: false }],
])('connectionsNote %#: %s', (_name, cluster, versions, expected) => expect(connectionsNote(cluster, versions)).toStrictEqual(expected));
