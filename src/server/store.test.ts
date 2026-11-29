import { expect, it } from 'vitest';
import type { FindingsPoll } from '@/model/findings-status';
import page1 from '@/model/fixtures/kubescape/vulnerabilitymanifestsummaries.fullspec-list-page1.raw.json';
import wcssRec from '@/model/fixtures/kubescape/workloadconfigurationscansummaries.shop-recommender.get.json';
import { findingsSink } from './findings';
import { createStore, type ChangeKind, type ClusterEntry } from './store';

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
