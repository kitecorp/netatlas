import { formatAge } from './format';
import { reduceStatus, type ProbeEvent } from './status';
import type { ClusterSnapshot } from './types';

/** How current a cluster's data is. Every age counts from `syncedAt`, so no two pages disagree. */
export type Freshness =
  | { readonly kind: 'none' }
  | { readonly kind: 'live'; readonly at: Date }
  /** The cluster answers, but its reader is starting again, so the data is as old as `at`. */
  | { readonly kind: 'reading'; readonly at: Date }
  | { readonly kind: 'unreachable'; readonly at: Date };

type Synced = Pick<ClusterSnapshot, 'status' | 'syncedAt' | 'synced'>;

/** What moves a cluster's status and the age of its data: a probe, a snapshot from the reader, or the reader stopping. */
export type SyncEvent = ProbeEvent | { readonly type: 'snapshot'; readonly at: Date } | { readonly type: 'reader-stopped' };

/**
 * The data is current while the reader holds the cluster, so each snapshot and each answer of the API
 * server in that time renews `syncedAt`. Once the reader stops, or the API server stops answering, the
 * age is frozen and grows on every page alike.
 */
export function reduceSync(c: Synced, e: SyncEvent): Synced {
  switch (e.type) {
    case 'snapshot':
      return { ...c, syncedAt: e.at, synced: true };
    case 'reader-stopped':
      return { ...c, synced: false };
    case 'ok':
      return { ...c, status: reduceStatus(c.status, e), ...(c.synced ? { syncedAt: e.at } : {}) };
    case 'failed':
      return { ...c, status: reduceStatus(c.status, e), synced: false };
  }
}

export function freshness(c: Synced): Freshness {
  if (!c.syncedAt) return { kind: 'none' };
  if (c.status.state === 'unreachable') return { kind: 'unreachable', at: c.syncedAt };
  return c.synced ? { kind: 'live', at: c.syncedAt } : { kind: 'reading', at: c.syncedAt };
}

/**
 * What the header's status says. `state` is the part a screen reader announces when it changes; the
 * age after it changes every second, so it stays outside that live region.
 */
export interface LiveLabel {
  readonly state: string;
  readonly age?: { readonly lead: string; readonly at: Date };
}

export function clusterLabel(c: Synced): LiveLabel {
  const f = freshness(c);
  switch (f.kind) {
    case 'live':
      return { state: 'Live', age: { lead: 'updated', at: f.at } };
    case 'reading':
      return { state: 'Reading again', age: { lead: 'data from', at: f.at } };
    case 'unreachable':
      return { state: 'Not live', age: { lead: 'data from', at: f.at } };
    case 'none':
      return { state: c.status.state === 'unreachable' ? 'Not live' : 'Connecting' };
  }
}

/**
 * The header's status on pages of every cluster. The views column already counts the clusters that answer, so the
 * header says Live while all of them do, and otherwise how many do not.
 */
export function allClustersLabel(reachable: number, clusters: number): LiveLabel {
  const silent = clusters - reachable;
  if (silent <= 0) return { state: 'Live' };
  if (reachable === 0) return { state: 'No cluster answers' };
  return { state: `${silent} of ${clusters} clusters not answering` };
}

/**
 * The status's tooltip. While all is well the page shows only a dot, so the tooltip is where the age is read; a cluster
 * that does not answer is named, with how old the data the page shows is.
 */
export function statusTitle(label: LiveLabel, now: Date, cluster?: string): string {
  if (!label.age) return label.state;
  const age = `${label.age.lead} ${formatAge(now.getTime() - label.age.at.getTime(), 'short')}`;
  if (label.state === 'Live') return `Live, ${age}`;
  if (label.state === 'Not live' && cluster !== undefined) return `Not live: ${cluster} does not answer. The page shows ${age}.`;
  return `${label.state} · ${age}`;
}
