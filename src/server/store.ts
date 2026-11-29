import { randomUUID } from 'node:crypto';
import { cache } from 'react';
import { findingsChanged, type FindingsSnapshot } from '@/model/findings-status';
import type { TrafficSnapshot } from '@/model/traffic-status';
import type { ClusterSnapshot } from '@/model/types';
import { messageOf } from './message-of';
import { clusterDomainOf, type ClusterConfig, type Registry } from './registry';

/** One cluster: its registry entry, and what the views read of it (`syncedAt` and `synced` move by reduceSync). */
export interface ClusterEntry extends Omit<ClusterSnapshot, 'name' | 'findings'> {
  readonly config: ClusterConfig;
  /** Every cluster has a findings source: netatlas asks each one whether Kubescape is there. */
  readonly findings: FindingsSnapshot;
}

/**
 * What changed: a cluster's own state, its traffic or its findings, which only the pages that show them
 * follow. A traffic or findings source that changes its state is a cluster change, since every page
 * counts the sources that answer ("Prometheus, 1 of 1", "Kubescape, 1 of 2").
 */
export type ChangeKind = 'cluster' | 'traffic' | 'findings';

export interface Store {
  readonly clusters: ReadonlyMap<string, ClusterEntry>;
  /** Replaces the cluster's entry with the patch applied, then tells every listener the cluster's name, as a `cluster` change. */
  update(name: string, patch: Partial<Omit<ClusterEntry, 'config' | 'traffic' | 'findings'>>): void;
  /**
   * Replaces the cluster's traffic, then tells every listener the cluster's name: as a `cluster` change
   * when the source's state changed, else as a `traffic` change.
   */
  updateTraffic(name: string, traffic: TrafficSnapshot): void;
  /**
   * Replaces the cluster's findings, then tells every listener the cluster's name: as a `cluster` change
   * when Kubescape's state changed, as a `findings` change when other findings were read, and not at all
   * when a poll read the same records again.
   */
  updateFindings(name: string, findings: FindingsSnapshot): void;
  /** Returns the function that removes the listener. */
  on(fn: (cluster: string, kind: ChangeKind) => void): () => void;
  /**
   * Moves on every change the listeners hear, of every kind, and on nothing else: two equal values mean no
   * change was announced between them. Each store starts from a value of its own, so a page rendered before
   * the process started again never reads as current. A page passes the value it was rendered from to its
   * change stream (`since`), which asks changedSince whether to tell the page at once.
   */
  version(): string;
  /**
   * Whether a change a stream follows was announced after `since`, a value of version(): one of `cluster`, or of
   * any cluster when null, with its traffic and findings changes only when `kinds` asks for them. Always true
   * for a value this store did not give, such as one from before the process started again.
   */
  changedSince(since: string, cluster: string | null, kinds: { readonly traffic: boolean; readonly findings: boolean }): boolean;
}

/** A cluster's entry before anything was read: connecting, its findings too, and with a traffic source when it names a Prometheus. */
function firstEntry(config: ClusterConfig): ClusterEntry {
  const traffic: TrafficSnapshot | undefined = config.prometheus && { status: { state: 'connecting' }, clusterDomain: clusterDomainOf(config) };
  return { config, status: { state: 'connecting' }, synced: false, ...(traffic && { traffic }), findings: { state: 'connecting' } };
}

export function createStore(r: Registry): Store {
  const clusters = new Map<string, ClusterEntry>(r.clusters.map((config) => [config.name, firstEntry(config)]));
  const listeners = new Set<(cluster: string, kind: ChangeKind) => void>();
  const start = randomUUID();
  let changes = 0;
  /** Each cluster's last announced change of each kind, by its count: what changedSince compares a page's count with. */
  const lastChange = new Map<string, Record<ChangeKind, number>>();
  const lastOf = (name: string): Record<ChangeKind, number> => lastChange.get(name) ?? { cluster: 0, traffic: 0, findings: 0 };
  /** Applies `change` to the cluster's entry, then tells every listener, unless `kind` is null (nothing they show moved). */
  const replace = (name: string, change: (entry: ClusterEntry) => ClusterEntry, kind: ChangeKind | null) => {
    const entry = clusters.get(name);
    if (!entry) throw new Error(`store: no cluster named "${name}"`);
    clusters.set(name, change(entry));
    if (kind === null) return;
    // Before the listeners hear it, so a listener that reads the version sees the change it is hearing.
    changes += 1;
    lastChange.set(name, { ...lastOf(name), [kind]: changes });
    // One listener that fails, a page's closed stream, must not keep the others from hearing, nor make the update fail.
    for (const fn of listeners) {
      try {
        fn(name, kind);
      } catch (err) {
        console.warn(`netatlas: a listener of ${name} failed: ${messageOf(err)}`);
      }
    }
  };
  return {
    clusters,
    // Wider than the interface on purpose: its type keeps `config`, `traffic` and `findings` out only at
    // compile time, and a caller that spreads the entry it read (the runner's reduceSync does) would
    // write back the traffic and findings it read, undoing an update made since. So all three are dropped here.
    update(name, patch: Partial<ClusterEntry>) {
      const { config: _config, traffic: _traffic, findings: _findings, ...rest } = patch;
      replace(name, (entry) => ({ ...entry, ...rest }), 'cluster');
    },
    updateTraffic(name, traffic) {
      const before = clusters.get(name)?.traffic?.status.state;
      replace(name, (entry) => ({ ...entry, traffic }), before === traffic.status.state ? 'traffic' : 'cluster');
    },
    updateFindings(name, findings) {
      const before = clusters.get(name)?.findings;
      // No entry: replace throws, naming the cluster.
      const changed = before ? findingsChanged(before, findings) : 'state';
      replace(name, (entry) => ({ ...entry, findings }), changed === null ? null : changed === 'state' ? 'cluster' : 'findings');
    },
    on(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    version: () => `${start}-${changes}`,
    changedSince(since, cluster, kinds) {
      const prefix = `${start}-`;
      const count = since.startsWith(prefix) ? Number(since.slice(prefix.length)) : Number.NaN;
      if (!Number.isInteger(count)) return true;
      const followed = (last: Record<ChangeKind, number>) =>
        last.cluster > count || (kinds.traffic && last.traffic > count) || (kinds.findings && last.findings > count);
      if (cluster !== null) return followed(lastOf(cluster));
      return [...lastChange.values()].some(followed);
    },
  };
}

// The holder lives on globalThis because register() runs from .next/server/instrumentation.js, a
// bundle separate from the route handlers and pages. Next.js 16.4.6 loads this module twice
// (measured): with a module-level variable, /api/health answered `starting` for ever.
const KEY = Symbol.for('netatlas.store');
const holder = globalThis as typeof globalThis & { [KEY]?: Store };

/**
 * The store's version at the first read of the store in this server request: React keeps one value of a
 * cached function per request while it renders server components, and calls it each time anywhere else.
 */
const versionAtFirstRead = cache((): string | undefined => holder[KEY]?.version());

/**
 * The store register() made, or undefined while it has not run. Never starts anything. Every page reads the
 * store through here, so the version of the request is taken before any of its data (renderedVersion).
 */
export function getStore(): Store | undefined {
  versionAtFirstRead();
  return holder[KEY];
}

/**
 * The version of the store a page is rendered from, for its change stream: read at the request's first
 * getStore(), before the page read anything, so it is never newer than what the page shows. A version read
 * after the data could include a change the data missed, and the stream would then see nothing to send.
 * Undefined before register() has made the store.
 */
export function renderedVersion(): string | undefined {
  return versionAtFirstRead();
}

export function initStore(r: Registry): Store {
  if (holder[KEY]) throw new Error('store: already initialized');
  const store = createStore(r);
  holder[KEY] = store;
  return store;
}
