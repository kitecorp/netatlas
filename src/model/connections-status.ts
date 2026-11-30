import { reduceSourceState, sourceStateChanged, type SourcePoll, type SourceState } from './findings-status';
import type { ConnectionsData } from './profiles';

/** The states of a connections source of its own: not-served is a Kubescape whose API lists no container profiles. */
type ConnectionsMiss = 'not-installed' | 'forbidden' | 'not-served';

/** What one poll of the profiles Kubescape keeps found; `read` carries the profiles read. */
export type ConnectionsPoll = SourcePoll<ConnectionsData, ConnectionsMiss>;

/** A cluster's connections source: whether Kubescape's profiles can be read, and the connections last read from them. */
export type ConnectionsSnapshot = SourceState<ConnectionsData, ConnectionsMiss>;

/** Moves a cluster's connections by one poll, as reduceSourceState says. */
export function reduceConnections(prev: ConnectionsSnapshot, poll: ConnectionsPoll): ConnectionsSnapshot {
  return reduceSourceState(prev, poll);
}

/**
 * What a new connections snapshot changes for the pages. The size of the list and how long it took differ on every
 * poll and no page shows them, so they alone change nothing.
 */
export function connectionsChanged(prev: ConnectionsSnapshot, next: ConnectionsSnapshot): 'state' | 'data' | null {
  return sourceStateChanged(prev, next, ({ profiles, unreadable }) => ({ profiles, unreadable }));
}
