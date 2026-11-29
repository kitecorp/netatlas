import { expect, it } from 'vitest';
import type { FindingsPoll } from '@/model/findings-status';
import type { TrafficSnapshot } from '@/model/traffic-status';
import page1 from '@/model/fixtures/kubescape/vulnerabilitymanifestsummaries.fullspec-list-page1.raw.json';
import wcssRec from '@/model/fixtures/kubescape/workloadconfigurationscansummaries.shop-recommender.get.json';
import { findingsSink } from './findings';
import { createStore, type ChangeKind, type ClusterEntry, type Store } from './store';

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

/** The changes cluster `b`'s listeners hear while its findings sink takes `polls` in turn. */
function kindsAfter(polls: readonly FindingsPoll[]): ChangeKind[] {
  const store = createStore({ clusters: [{ name: 'b', login: { type: 'inCluster' }, istio: ISTIO }] });
  const heard: ChangeKind[] = [];
  store.on((_cluster, kind) => heard.push(kind));
  const sink = findingsSink(store, 'b');
  for (const poll of polls) sink.update({ kind: 'findings', poll });
  return heard;
}

// Every page counts the clusters Kubescape was read from, so a change of state is a cluster change; only
// the pages that show findings follow other records.
it.each<[string, FindingsPoll[], ChangeKind[]]>([
  ['the first read changes the state', [READ], ['cluster']],
  ['a later poll with the same records says nothing', [READ, { ...READ, at: t2 }], ['cluster']],
  ['other records are a findings change', [READ, { ...READ, at: t2, vulnerabilities: page1.items.slice(1) }], ['cluster', 'findings']],
  ['not answering changes the state', [READ, { kind: 'failed', at: t2, reason: 'x' }], ['cluster', 'cluster']],
])('findings %#: %s', (_n, polls, expected) => expect(kindsAfter(polls)).toStrictEqual(expected));

/**
 * The findings state after a cluster patch that carries the entry as it was before Kubescape was read:
 * the runner writes back the whole entry it read (reduceSync spreads it).
 */
function stateAfterPatch(): string | undefined {
  const store = createStore({ clusters: [{ name: 'b', login: { type: 'inCluster' }, istio: ISTIO }] });
  const read = store.clusters.get('b') as ClusterEntry;
  findingsSink(store, 'b').update({ kind: 'findings', poll: READ });
  const patch: ClusterEntry = { ...read, synced: true };
  store.update('b', patch);
  return store.clusters.get('b')?.findings?.state;
}

it('a cluster patch keeps the findings', () => expect(stateAfterPatch()).toBe('read'));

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
