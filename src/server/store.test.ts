import { expect, it } from 'vitest';
import type { ClusterAlerts } from '@/model/alerts-status';
import type { ConnectionsPoll } from '@/model/connections-status';
import type { FindingsPoll } from '@/model/findings-status';
import type { TrafficSnapshot } from '@/model/traffic-status';
import page1 from '@/model/fixtures/kubescape/vulnerabilitymanifestsummaries.fullspec-list-page1.raw.json';
import { alertAt, ATLAS_B_READ } from '@/model/fixtures/alerts';
import wcssRec from '@/model/fixtures/kubescape/workloadconfigurationscansummaries.shop-recommender.get.json';
import { addedConfig } from './added';
import { findingsSink } from './findings';
import type { ClusterConfig } from './registry';
import { RECORD } from './setup.fixture';
import type { SourceUpdate } from './sources/source';
import { createStore, type ChangeKind, type ClusterEntry, type FollowedKinds, type Store } from './store';

const ISTIO = { rootNamespace: 'istio-system', trustDomain: 'cluster.local' };

// A page's stream that fails must not stop the other pages hearing of the change, nor make the update look failed.
it('tells every listener of a change, even when one before it throws', () => {
  const store = createStore({ clusters: [{ name: 'b', login: { type: 'inCluster' }, istio: ISTIO }] });
  const heard: [string, ChangeKind][] = [];
  store.on(() => {
    throw new Error('the stream is closed');
  });
  store.on((cluster, kind) => heard.push([cluster, kind]));

  const outcome = (() => {
    try {
      store.update('b', { synced: true });
      return 'updated';
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  })();

  expect({ outcome, heard, synced: store.clusters.get('b')?.synced }).toStrictEqual({ outcome: 'updated', heard: [['b', 'cluster']], synced: true });
});

const t1 = new Date('2026-11-28T10:00:00Z');
const t2 = new Date('2026-11-28T10:01:00Z');
const READ: Extract<FindingsPoll, { kind: 'read' }> = { kind: 'read', at: t1, vulnerabilities: page1.items, configurations: [wcssRec] };
/** A read of the connections Kubescape saw: one profile it could not read, too large for netatlas's GET. */
const CONNECTIONS: Extract<ConnectionsPoll, { kind: 'read' }> = {
  kind: 'read',
  at: t1,
  data: {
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
  },
};

/** The changes cluster `b`'s listeners hear while the sink of its Kubescape source takes `updates` in turn. */
function kindsAfter(updates: readonly SourceUpdate[]): ChangeKind[] {
  const store = createStore({ clusters: [{ name: 'b', login: { type: 'inCluster' }, istio: ISTIO }] });
  const heard: ChangeKind[] = [];
  store.on((_cluster, kind) => heard.push(kind));
  const sink = findingsSink(store, 'b');
  for (const u of updates) sink.update(u);
  return heard;
}

// Every page counts the clusters Kubescape was read from, so a change of state is a cluster change; only
// the pages that show findings follow other records.
it.each<[string, FindingsPoll[], ChangeKind[]]>([
  ['the first read changes the state', [READ], ['cluster']],
  ['a later poll with the same records says nothing', [READ, { ...READ, at: t2 }], ['cluster']],
  ['other records are a findings change', [READ, { ...READ, at: t2, vulnerabilities: page1.items.slice(1) }], ['cluster', 'findings']],
  ['not answering changes the state', [READ, { kind: 'failed', at: t2, reason: 'x' }], ['cluster', 'cluster']],
])('findings %#: %s', (_n, polls, expected) => expect(kindsAfter(polls.map((poll): SourceUpdate => ({ kind: 'findings', poll })))).toStrictEqual(expected));

// Kubescape's one source sends the connections it saw to the same sink, and only the pages that show connections follow them.
it.each<[string, ConnectionsPoll[], ChangeKind[]]>([
  ['the first read changes the state', [CONNECTIONS], ['cluster']],
  ['a later poll with the same profiles says nothing', [CONNECTIONS, { ...CONNECTIONS, at: t2 }], ['cluster']],
  ['other profiles are a connections change', [CONNECTIONS, { ...CONNECTIONS, at: t2, data: { ...CONNECTIONS.data, unreadable: [] } }], ['cluster', 'connections']],
])('connections %#: %s', (_n, polls, expected) => expect(kindsAfter(polls.map((poll): SourceUpdate => ({ kind: 'connections', poll })))).toStrictEqual(expected));

/**
 * The findings and connections states after a cluster patch that carries the entry as it was before Kubescape was
 * read: the runner writes back the whole entry it read (reduceSync spreads it).
 */
function statesAfterPatch(): { findings: string | undefined; connections: string | undefined } {
  const store = createStore({ clusters: [{ name: 'b', login: { type: 'inCluster' }, istio: ISTIO }] });
  const read = store.clusters.get('b') as ClusterEntry;
  findingsSink(store, 'b').update({ kind: 'findings', poll: READ });
  findingsSink(store, 'b').update({ kind: 'connections', poll: CONNECTIONS });
  const patch: ClusterEntry = { ...read, synced: true };
  store.update('b', patch);
  const after = store.clusters.get('b');
  return { findings: after?.findings?.state, connections: after?.connections?.state };
}

it('a cluster patch keeps the findings and the connections', () => expect(statesAfterPatch()).toStrictEqual({ findings: 'read', connections: 'read' }));

// A page passes the version it was rendered from to its change stream, which sends a change at once when the
// store's version differs: so the version must move on every change the listeners hear, and only then.
const TRAFFIC_UP: TrafficSnapshot = { status: { state: 'reachable', since: t1, lastSeen: t1 }, clusterDomain: 'cluster.local' };

/** Whether the version read before `change` equals the one read after it. */
function sameVersionAround(change: (store: Store) => void): boolean {
  const store = createStore({ clusters: [{ name: 'b', login: { type: 'inCluster' }, istio: ISTIO, prometheus: { url: 'http://127.0.0.1:9090', auth: { type: 'none' } } }] });
  store.updateTraffic('b', TRAFFIC_UP);
  findingsSink(store, 'b').update({ kind: 'findings', poll: READ });
  const before = store.version();
  change(store);
  return before === store.version();
}

it.each<[string, (store: Store) => void, boolean]>([
  ['stays the same over two reads with no change between them', () => {}, true],
  ['moves on a cluster change', (store) => store.update('b', { synced: true }), false],
  ['moves on a traffic change', (store) => store.updateTraffic('b', { ...TRAFFIC_UP, status: { state: 'reachable', since: t1, lastSeen: t2 } }), false],
  ['moves when a traffic source changes its state, a cluster change', (store) => store.updateTraffic('b', { ...TRAFFIC_UP, status: { state: 'connecting' } }), false],
  ['moves on a findings change', (store) => findingsSink(store, 'b').update({ kind: 'findings', poll: { ...READ, at: t2, vulnerabilities: page1.items.slice(1) } }), false],
  ['stays the same after a findings poll that read the same records, which no listener hears', (store) => findingsSink(store, 'b').update({ kind: 'findings', poll: { ...READ, at: t2 } }), true],
])('the version %#: %s', (_n, change, expected) => expect(sameVersionAround(change)).toBe(expected));

// A restarted pod makes a new store, and a page rendered before the restart must not read as current.
it('two stores made one after the other never share a version', () => {
  const registry = { clusters: [{ name: 'b', login: { type: 'inCluster' as const }, istio: ISTIO }] };
  const first = createStore(registry);
  const second = createStore(registry);
  expect(first.version() === second.version()).toBe(false);
});

const B: ClusterConfig = { name: 'b', login: { type: 'inCluster' }, istio: ISTIO };
/** A stream that follows no kind beside a cluster's own changes. */
const CLUSTER_ONLY: FollowedKinds = { traffic: false, findings: false, connections: false, alerts: false };

/**
 * What a store of `clusters` holds of atlas-b-added once `change` ran, what its listeners heard, and whether a stream of
 * every cluster that a page rendered before the change opens after it is told of the change.
 */
function afterChange(clusters: ClusterConfig[], change: (store: Store) => void) {
  const store = createStore({ clusters });
  const heard: [string, ChangeKind][] = [];
  store.on((cluster, kind) => heard.push([cluster, kind]));
  const before = store.version();
  change(store);
  const entry = store.clusters.get('atlas-b-added');
  return { names: [...store.clusters.keys()], state: entry?.status.state, setupNote: entry?.setupNote, heard, told: store.changedSince(before, null, CLUSTER_ONLY) };
}

// A cluster set up on the page joins the store while the server runs, and a removed one leaves it. Each is one cluster
// change, so every page that lists the clusters learns of it, also one rendered before the change whose stream opens
// after it.
it.each<[string, () => ClusterConfig[], (store: Store) => void, ReturnType<typeof afterChange>]>([
  [
    'adding a cluster makes it readable at once',
    () => [B],
    (store) => store.add(addedConfig('atlas-b-added', RECORD)),
    { names: ['b', 'atlas-b-added'], state: 'connecting', setupNote: undefined, heard: [['atlas-b-added', 'cluster']], told: true },
  ],
  [
    'a cluster added with a note keeps the note for the page',
    () => [B],
    (store) => store.add(addedConfig('atlas-b-added', RECORD), 'a note the page shows'),
    { names: ['b', 'atlas-b-added'], state: 'connecting', setupNote: 'a note the page shows', heard: [['atlas-b-added', 'cluster']], told: true },
  ],
  [
    'removing a cluster forgets it',
    () => [B, addedConfig('atlas-b-added', RECORD)],
    (store) => store.remove('atlas-b-added'),
    { names: ['b'], state: undefined, setupNote: undefined, heard: [['atlas-b-added', 'cluster']], told: true },
  ],
])('the clusters %#: %s', (_n, clusters, change, expected) => expect(afterChange(clusters(), change)).toStrictEqual(expected));

/** What the store keeps of atlas-b's alerts after a poll at 10:00: its one node agent read, and one alert. */
const ALERTS: ClusterAlerts = { read: ATLAS_B_READ, failed: null, since: '2026-12-05T10:00:00.000Z', alerts: [alertAt('2026-12-05T09:59:00.000Z', 1)], cut: false };

// The alerts are polled every minute, and most polls read nothing new: only a poll that changed what a page shows tells
// the pages that show alerts, and no other page.
it("updateAlerts tells each listener 'alerts' when the alerts changed, and no listener when only the poll's time moved", () => {
  const store = createStore({ clusters: [B] });
  const heard: [string, string, ChangeKind][] = [];
  store.on((cluster, kind) => heard.push(['first listener', cluster, kind]));
  store.on((cluster, kind) => heard.push(['second listener', cluster, kind]));

  store.updateAlerts('b', ALERTS);
  const first = heard.splice(0);
  store.updateAlerts('b', { ...ALERTS, read: { ...ATLAS_B_READ, at: '2026-12-05T10:01:00.000Z' } });
  const later = heard.splice(0);
  store.updateAlerts('b', { ...ALERTS, alerts: [alertAt('2026-12-05T10:00:30.000Z', 2), ...ALERTS.alerts] });

  expect({ first, later, oneMore: heard, kept: store.clusters.get('b')?.alerts?.alerts.map((a) => a.pod) }).toStrictEqual({
    first: [
      ['first listener', 'b', 'alerts'],
      ['second listener', 'b', 'alerts'],
    ],
    later: [],
    oneMore: [
      ['first listener', 'b', 'alerts'],
      ['second listener', 'b', 'alerts'],
    ],
    kept: ['p2', 'p1'],
  });
});
