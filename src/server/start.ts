import { kubeConfigFor } from './logins/kubeconfig';
import { loadRegistry, type ClusterConfig } from './registry';
import { findingsSink } from './findings';
import { detailsReader, registerDetails } from './findings-details';
import { createRunner } from './runner';
import { directSource } from './sources/direct';
import { kubeGetter } from './sources/kube-get';
import { kubescapeSource } from './sources/kubescape';
import { prometheusSource, type Every } from './sources/prometheus';
import { prometheusClient } from './sources/prometheus-client';
import { initStore, type Store } from './store';
import { trafficSink } from './traffic';

/**
 * Starts the cluster's runner, its Kubescape source and, when its registry entry names a Prometheus, its
 * traffic source beside it. Neither source waits for the runner's probe, and the runner losing its
 * cluster never stops them: the traffic shows even while the API server does not answer, and Kubescape
 * not answering never stops the policies from updating.
 */
export function startCluster(c: ClusterConfig, store: Store, every?: Every): { stop(): Promise<void> } {
  const kc = kubeConfigFor(c);
  const runner = createRunner(c, kc, store, directSource(kc, c));
  runner.start();
  const traffic = c.prometheus && prometheusSource(c, prometheusClient(c.prometheus), every);
  void traffic?.start(trafficSink(store, c.name));
  const get = kubeGetter(kc);
  const findings = kubescapeSource(c, get);
  void findings.start(findingsSink(store, c.name));
  registerDetails(c.name, detailsReader(get));
  return {
    async stop() {
      registerDetails(c.name, null);
      await Promise.all([runner.stop(), traffic?.stop(), findings.stop()]);
    },
  };
}

// On globalThis, as the store is, and for the same reason (store.ts): start() runs from the instrumentation
// bundle, and Next.js loads this module a second time for the route handlers, whose copy of a module
// variable would never be set. A Map, so a name such as `__proto__` finds no cluster.
const REGISTRY_KEY = Symbol.for('netatlas.registry');
const holder = globalThis as typeof globalThis & { [REGISTRY_KEY]?: ReadonlyMap<string, ClusterConfig> };

/** Reads the registry, makes the store and starts each cluster. A bad registry stops the server. */
export function start(): void {
  const registry = loadRegistry();
  const store = initStore(registry);
  holder[REGISTRY_KEY] = new Map(registry.clusters.map((c) => [c.name, c]));
  for (const c of registry.clusters) startCluster(c, store);
}

/** The registry's entry for a cluster, as start() read it; undefined for a name it does not hold, and before start() has run. */
export function registeredCluster(name: string): ClusterConfig | undefined {
  return holder[REGISTRY_KEY]?.get(name);
}
