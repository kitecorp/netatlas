import { randomUUID } from 'node:crypto';
import { cache } from 'react';
import { alertsChanged, type ClusterAlerts } from '@/model/alerts-status';
import { connectionsChanged, type ConnectionsSnapshot } from '@/model/connections-status';
import { findingsChanged, type FindingsSnapshot } from '@/model/findings-status';
import type { TrafficSnapshot } from '@/model/traffic-status';
import type { ClusterSnapshot } from '@/model/types';
import { messageOf } from './message-of';
import { clusterDomainOf, type ClusterConfig, type Registry } from './registry';
import { assertSignedIn, type SignedIn } from './signed-in';

/** One cluster: its registry entry, and what the views read of it (`syncedAt` and `synced` move by reduceSync). */
export interface ClusterEntry extends Omit<ClusterSnapshot, 'name' | 'findings' | 'connections'> {
  readonly config: ClusterConfig;
  /** Every cluster has a findings source: netatlas asks each one whether Kubescape is there. */
  readonly findings: FindingsSnapshot;
  /** And a connections source, polled by the same Kubescape source. */
  readonly connections: ConnectionsSnapshot;
}

/**
 * What changed: a cluster's own state, its traffic, its findings, its connections or its alerts, which only the pages
 * that show them follow. A source that changes its state is a cluster change, since every page counts the
 * sources that answer ("Prometheus, 1 of 1", "Kubescape, 1 of 2"), and a page tells a cluster's states apart.
 */
export type ChangeKind = 'cluster' | 'traffic' | 'findings' | 'connections' | 'alerts';

/** The kinds a change stream follows beside a cluster's own changes. */
export type FollowedKinds = { readonly [K in Exclude<ChangeKind, 'cluster'>]: boolean };

export interface Store {
  readonly clusters: ReadonlyMap<string, ClusterEntry>;
  /**
   * Puts a cluster in, as nothing was read of it yet, with the note its setup gives the pages, in place of any cluster of
   * that name: a cluster set up again starts afresh, where the other one stood. Then tells every listener the cluster's
   * name, as a `cluster` change.
   */
  add(config: ClusterConfig, setupNote?: string): void;
  /** Takes the cluster out and tells every listener its name, as a `cluster` change; a name the store does not hold changes nothing. */
  remove(name: string): void;
  /** Replaces the cluster's entry with the patch applied, then tells every listener the cluster's name, as a `cluster` change. */
  update(name: string, patch: Partial<Omit<ClusterEntry, 'config' | 'traffic' | 'findings' | 'connections' | 'alerts'>>): void;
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
  /** Replaces the cluster's connections and tells the listeners as updateFindings does, as a `connections` change for other profiles. */
  updateConnections(name: string, connections: ConnectionsSnapshot): void;
  /**
   * Replaces what the cluster keeps of its alerts, then tells every listener the cluster's name as an `alerts` change,
   * and no listener when only the poll's time moved: the alerts are polled every minute, and most polls read nothing new.
   */
  updateAlerts(name: string, alerts: ClusterAlerts): void;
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
   * any cluster when null, with its traffic, findings, connections and alerts changes only when `kinds` asks for them. Always true
   * for a value this store did not give, such as one from before the process started again.
   */
  changedSince(since: string, cluster: string | null, kinds: FollowedKinds): boolean;
}

/** A cluster's entry before anything was read: connecting, its findings and connections too, and with a traffic source when it names a Prometheus. */
function firstEntry(config: ClusterConfig): ClusterEntry {
  const traffic: TrafficSnapshot | undefined = config.prometheus && { status: { state: 'connecting' }, clusterDomain: clusterDomainOf(config) };
  return { config, status: { state: 'connecting' }, synced: false, ...(traffic && { traffic }), findings: { state: 'connecting' }, connections: { state: 'connecting' } };
}

/** The change a Kubescape source's new snapshot announces: a cluster change for another state, `kind` for other data, none for the same. */
const sourceChange = (changed: 'state' | 'data' | null, kind: 'findings' | 'connections'): ChangeKind | null => (changed === null ? null : changed === 'state' ? 'cluster' : kind);

export function createStore(r: Registry): Store {
  const clusters = new Map<string, ClusterEntry>(r.clusters.map((config) => [config.name, firstEntry(config)]));
  const listeners = new Set<(cluster: string, kind: ChangeKind) => void>();
  const start = randomUUID();
  let changes = 0;
  /** Each cluster's last announced change of each kind, by its count: what changedSince compares a page's count with. */
  const lastChange = new Map<string, Record<ChangeKind, number>>();
  const lastOf = (name: string): Record<ChangeKind, number> => lastChange.get(name) ?? { cluster: 0, traffic: 0, findings: 0, connections: 0, alerts: 0 };
  /**
   * Tells every listener of a change of `kind` to the cluster. A removed cluster keeps its last change, so a stream of
   * every cluster that a page opens after the removal is told the cluster went.
   */
  const announce = (name: string, kind: ChangeKind) => {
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
  /** Applies `change` to the cluster's entry, then tells every listener, unless `kind` is null (nothing they show moved). */
  const replace = (name: string, change: (entry: ClusterEntry) => ClusterEntry, kind: ChangeKind | null) => {
    const entry = clusters.get(name);
    if (!entry) throw new Error(`store: no cluster named "${name}"`);
    clusters.set(name, change(entry));
    if (kind !== null) announce(name, kind);
  };
  return {
    clusters,
    add(config, setupNote) {
      clusters.set(config.name, { ...firstEntry(config), ...(setupNote === undefined ? {} : { setupNote }) });
      announce(config.name, 'cluster');
    },
    remove(name) {
      if (clusters.delete(name)) announce(name, 'cluster');
    },
    // Wider than the interface on purpose: its type keeps `config`, `traffic`, `findings`, `connections` and `alerts`
    // out only at compile time, and a caller that spreads the entry it read (the runner's reduceSync does)
    // would write back the sources it read, undoing an update made since. So all five are dropped here.
    update(name, patch: Partial<ClusterEntry>) {
      const { config: _config, traffic: _traffic, findings: _findings, connections: _connections, alerts: _alerts, ...rest } = patch;
      replace(name, (entry) => ({ ...entry, ...rest }), 'cluster');
    },
    updateTraffic(name, traffic) {
      const before = clusters.get(name)?.traffic?.status.state;
      replace(name, (entry) => ({ ...entry, traffic }), before === traffic.status.state ? 'traffic' : 'cluster');
    },
    // No entry: replace throws, naming the cluster.
    updateFindings(name, findings) {
      const before = clusters.get(name)?.findings;
      replace(name, (entry) => ({ ...entry, findings }), sourceChange(before ? findingsChanged(before, findings) : 'state', 'findings'));
    },
    updateConnections(name, connections) {
      const before = clusters.get(name)?.connections;
      replace(name, (entry) => ({ ...entry, connections }), sourceChange(before ? connectionsChanged(before, connections) : 'state', 'connections'));
    },
    updateAlerts(name, alerts) {
      replace(name, (entry) => ({ ...entry, alerts }), alertsChanged(clusters.get(name)?.alerts, alerts) ? 'alerts' : null);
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
        last.cluster > count ||
        (kinds.traffic && last.traffic > count) ||
        (kinds.findings && last.findings > count) ||
        (kinds.connections && last.connections > count) ||
        (kinds.alerts && last.alerts > count);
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
 * The store register() made, or undefined while it has not run, for a request requireSession let in: given any
 * other object it throws, so no cluster data is read without a session. Never starts anything. Every page reads
 * the store through here, so the version of the request is taken before any of its data (renderedVersion).
 */
export function getStore(signedIn: SignedIn): Store | undefined {
  assertSignedIn(signedIn);
  versionAtFirstRead();
  return holder[KEY];
}

/**
 * Whether register() has made the store, for the probe, which asks with no session: it is told only that, so no
 * function hands the store to code that holds no SignedIn.
 */
export function storeExists(): boolean {
  return holder[KEY] !== undefined;
}

/**
 * The version of the store a page is rendered from, for its change stream: read at the request's first read
 * of the store, before the page read anything, so it is never newer than what the page shows. A version read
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
