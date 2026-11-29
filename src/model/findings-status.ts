import { findingsData, type FindingsData } from './kubescape';
import type { ClusterSnapshot } from './types';

/** What one poll of Kubescape's storage found; `read` carries the raw items of both lists. */
export type FindingsPoll =
  | { readonly kind: 'not-installed'; readonly at: Date }
  | { readonly kind: 'forbidden'; readonly at: Date }
  | { readonly kind: 'failed'; readonly at: Date; readonly reason: string }
  | { readonly kind: 'read'; readonly at: Date; readonly vulnerabilities: readonly unknown[]; readonly configurations: readonly unknown[] };

/** A cluster's findings source: whether Kubescape can be read, and the findings last read from it. */
export type FindingsSnapshot =
  | { readonly state: 'connecting' }
  | { readonly state: 'not-installed'; readonly since: Date }
  | { readonly state: 'forbidden'; readonly since: Date }
  | { readonly state: 'unavailable'; readonly since: Date; readonly reason: string; readonly last: { readonly at: Date; readonly data: FindingsData } | null }
  | { readonly state: 'read'; readonly at: Date; readonly data: FindingsData };

/** The findings a snapshot holds, with the time they were read; null when it holds none. */
export function lastData(s: FindingsSnapshot): { readonly at: Date; readonly data: FindingsData } | null {
  if (s.state === 'read') return { at: s.at, data: s.data };
  if (s.state === 'unavailable') return s.last;
  return null;
}

/**
 * Moves a cluster's findings by one poll. A storage that does not answer keeps the last findings with
 * their time, so the page shows them with their age, as other sources do. Kubescape removed, or
 * netatlas's access to it taken away, drops them at once: findings netatlas may no longer read, or that
 * Kubescape no longer holds, are not shown from memory.
 */
export function reduceFindings(prev: FindingsSnapshot, poll: FindingsPoll): FindingsSnapshot {
  switch (poll.kind) {
    case 'not-installed':
    case 'forbidden':
      return { state: poll.kind, since: prev.state === poll.kind ? prev.since : poll.at };
    case 'failed':
      return { state: 'unavailable', since: prev.state === 'unavailable' ? prev.since : poll.at, reason: poll.reason, last: lastData(prev) };
    case 'read':
      return { state: 'read', at: poll.at, data: findingsData(poll.vulnerabilities, poll.configurations) };
  }
}

/**
 * What a new snapshot changes for the pages: another state, or other findings (or another reason) in the
 * same state. A later poll with the same records changes nothing, so its time alone does not count.
 * The lists of `FindingsData` are sorted, so JSON compares them whatever order the API answered in.
 */
export function findingsChanged(prev: FindingsSnapshot, next: FindingsSnapshot): 'state' | 'data' | null {
  if (prev.state !== next.state) return 'state';
  if (prev.state === 'unavailable' && next.state === 'unavailable' && prev.reason !== next.reason) return 'data';
  return JSON.stringify(lastData(prev)?.data ?? null) === JSON.stringify(lastData(next)?.data ?? null) ? null : 'data';
}

/** The frame's line about findings sources: how many of all clusters Kubescape was read from. */
export function kubescapeSourcesLabel(snapshots: readonly ClusterSnapshot[]): string {
  return `Kubescape, ${snapshots.filter((c) => c.findings?.state === 'read').length} of ${snapshots.length}`;
}
