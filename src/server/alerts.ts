import { reduceAlerts } from '@/model/alerts-status';
import { messageOf } from './message-of';
import type { SourceSink } from './sources/source';
import type { Store } from './store';

/**
 * The sink of a cluster's alerts source: it moves what the store keeps of the cluster's alerts, and nothing else, so a
 * poll of the node agents never moves the cluster's own status, and only the pages that show alerts follow it.
 */
export function alertsSink(store: Store, name: string): SourceSink {
  return {
    update(u) {
      const entry = store.clusters.get(name);
      if (!entry || u.kind !== 'alerts') return;
      store.updateAlerts(name, reduceAlerts(entry.alerts, u.poll));
    },
    // The alerts source keeps polling through every failure and never reports itself lost.
    lost(err) {
      console.warn(`netatlas: alerts for ${name} stopped: ${messageOf(err)}`);
    },
  };
}
