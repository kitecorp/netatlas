import { findingsData, type FindingsData } from './kubescape';
import type { ClusterSnapshot } from './types';

/** What a source read, with the time it read it. */
export interface Read<D> {
  readonly at: Date;
  readonly data: D;
}

// Each state of `Miss` is a member of its own, so a switch over a source's states narrows each one.
type MissPoll<Miss extends string> = { readonly [K in Miss]: { readonly kind: K; readonly at: Date } }[Miss];
type MissState<Miss extends string> = { readonly [K in Miss]: { readonly state: K; readonly since: Date } }[Miss];

/**
 * One poll of a source of Kubescape's records: a state of its own (`Miss`, such as not installed), a failure with its
 * reason, or what it read.
 */
export type SourcePoll<D, Miss extends string> =
  | MissPoll<Miss>
  | { readonly kind: 'failed'; readonly at: Date; readonly reason: string }
  | { readonly kind: 'read'; readonly at: Date; readonly data: D };

/** A source of Kubescape's records in one cluster: whether it can be read, and what was last read from it. */
export type SourceState<D, Miss extends string> =
  | { readonly state: 'connecting' }
  | MissState<Miss>
  | { readonly state: 'unavailable'; readonly since: Date; readonly reason: string; readonly last: Read<D> | null }
  | { readonly state: 'read'; readonly at: Date; readonly data: D };

/** What one poll of Kubescape's storage found; `read` carries the raw items of both lists. */
export type FindingsPoll =
  | { readonly kind: 'not-installed'; readonly at: Date }
  | { readonly kind: 'forbidden'; readonly at: Date }
  | { readonly kind: 'failed'; readonly at: Date; readonly reason: string }
  | { readonly kind: 'read'; readonly at: Date; readonly vulnerabilities: readonly unknown[]; readonly configurations: readonly unknown[] };

/** The states of a findings source of its own, besides connecting, unavailable and read. */
type FindingsMiss = 'not-installed' | 'forbidden';

/** A cluster's findings source: whether Kubescape can be read, and the findings last read from it. */
export type FindingsSnapshot = SourceState<FindingsData, FindingsMiss>;

// The generic functions tell the members apart by their fields: a state of `Miss` could, as far as the compiler knows,
// be named like one of the others, so comparing the name alone narrows nothing.

/** The data a snapshot holds, with the time it was read; null when it holds none. */
export function lastData<D>(s: SourceState<D, string>): Read<D> | null {
  if ('data' in s) return { at: s.at, data: s.data };
  if ('last' in s) return s.last;
  return null;
}

/** When the state `state` began: the time `prev` began, when it is in that state already, else `at`. */
const sinceOf = <D>(prev: SourceState<D, string>, state: string, at: Date): Date => (prev.state === state && 'since' in prev ? prev.since : at);

/**
 * Moves a source by one poll. A source that does not answer keeps the last data with its time, so the page shows it
 * with its age, as other sources do. Any state of its own (Kubescape removed, or netatlas's access to it taken away)
 * drops it at once: data netatlas may no longer read, or that Kubescape no longer holds, is not shown from memory.
 */
export function reduceSourceState<D, Miss extends string>(prev: SourceState<D, Miss>, poll: SourcePoll<D, Miss>): SourceState<D, Miss> {
  if ('reason' in poll) return { state: 'unavailable', since: sinceOf(prev, 'unavailable', poll.at), reason: poll.reason, last: lastData(prev) };
  if ('data' in poll) return { state: 'read', at: poll.at, data: poll.data };
  return { state: poll.kind, since: sinceOf(prev, poll.kind, poll.at) };
}

/**
 * What a new snapshot changes for the pages: another state, or other data (or another reason) in the same state. A
 * later poll with the same records changes nothing, so its time alone does not count. `shown` is the part of the data
 * the pages show, compared as JSON, so its lists must be sorted.
 */
export function sourceStateChanged<D>(prev: SourceState<D, string>, next: SourceState<D, string>, shown: (data: D) => unknown = (data) => data): 'state' | 'data' | null {
  if (prev.state !== next.state) return 'state';
  if ('reason' in prev && 'reason' in next && prev.reason !== next.reason) return 'data';
  const seen = (s: SourceState<D, string>) => {
    const last = lastData(s);
    return JSON.stringify(last === null ? null : shown(last.data));
  };
  return seen(prev) === seen(next) ? null : 'data';
}

/** Moves a cluster's findings by one poll, as reduceSourceState says, reading the summaries a read carries. */
export function reduceFindings(prev: FindingsSnapshot, poll: FindingsPoll): FindingsSnapshot {
  return reduceSourceState<FindingsData, FindingsMiss>(prev, poll.kind === 'read' ? { kind: 'read', at: poll.at, data: findingsData(poll.vulnerabilities, poll.configurations) } : poll);
}

/** What a new findings snapshot changes for the pages. The lists of `FindingsData` are sorted, so JSON compares them whatever order the API answered in. */
export function findingsChanged(prev: FindingsSnapshot, next: FindingsSnapshot): 'state' | 'data' | null {
  return sourceStateChanged(prev, next);
}

/** The frame's line about findings sources: how many of all clusters Kubescape was read from. */
export function kubescapeSourcesLabel(snapshots: readonly ClusterSnapshot[]): string {
  return `Kubescape, ${snapshots.filter((c) => c.findings?.state === 'read').length} of ${snapshots.length}`;
}
