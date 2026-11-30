import { reduceConnections } from '@/model/connections-status';
import { reduceFindings } from '@/model/findings-status';
import { messageOf } from './message-of';
import type { SourceSink } from './sources/source';
import type { Store } from './store';

/**
 * The sink of a cluster's Kubescape source: it moves the cluster's findings and connections in the store,
 * and nothing else, so a poll never moves the cluster's own status, and the pages that show neither move
 * only when Kubescape's state changes.
 */
export function findingsSink(store: Store, name: string): SourceSink {
  return {
    update(u) {
      const entry = store.clusters.get(name);
      if (!entry) return;
      if (u.kind === 'findings') store.updateFindings(name, reduceFindings(entry.findings, u.poll));
      if (u.kind === 'connections') store.updateConnections(name, reduceConnections(entry.connections, u.poll));
    },
    // The Kubescape source keeps polling through every failure and never reports itself lost.
    lost(err) {
      console.warn(`netatlas: findings for ${name} stopped: ${messageOf(err)}`);
    },
  };
}
