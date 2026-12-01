import { addedConfig, readAddedRecords, releaseRules, setupNote, type ReleaseAccess } from './added';
import { checkServer } from './addresses';
import { kubeRequester } from './kube-request';
import { kubeConfigFor } from './logins/kubeconfig';
import { logLine } from './log-line';
import { loadRegistry, type ClusterConfig } from './registry';
import { findingsSink } from './findings';
import { detailsReader, registerDetails } from './findings-details';
import { createRunner } from './runner';
import { serverPassword } from './session-deps';
import { serverSettings } from './settings';
import { accessReview, CHANGE_POLICIES, reviewAllows, rulesHash, SELF_SUBJECT_ACCESS_REVIEWS, type AddedRecord } from './setup';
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

/** A cluster netatlas reads: listed in the values, or added on the page and read from its record. */
interface Registered {
  readonly config: ClusterConfig;
  /** The record of a cluster added on the page; a cluster the values list has none. */
  readonly record?: AddedRecord;
  /** Stops reading it; absent for a record whose server netatlas never connects to. */
  readonly reading?: { stop(): Promise<void> };
}

/** What start() made: the store, and every cluster netatlas reads, by name. A Map, so a name such as `__proto__` finds no cluster. */
interface Running {
  readonly store: Store;
  readonly clusters: Map<string, Registered>;
}

// On globalThis, as the store is, and for the same reason (store.ts): start() runs from the instrumentation
// bundle, and Next.js loads this module a second time for the route handlers, whose copy of a module
// variable would never be set. The setup route adds clusters through that second copy.
const REGISTRY_KEY = Symbol.for('netatlas.registry');
const holder = globalThis as typeof globalThis & { [REGISTRY_KEY]?: Running };

/**
 * Asks once whether netatlas's account in a cluster added on the page may still change NetworkPolicies, with the token
 * of its record, cluster-wide as the setup asks it, and puts the note the answer gives on the cluster. The answer can
 * come after the cluster was removed or set up again: it is about a record netatlas no longer reads then, so it is
 * applied only while the cluster is still the one it was asked for. Never rejects: kubeRequester answers a failure
 * rather than throwing, and a failure leaves the note as it was.
 */
async function noteWrites(name: string, asked: Registered & { readonly record: AddedRecord }, now: ReleaseAccess): Promise<void> {
  const answer = await kubeRequester(kubeConfigFor(asked.config)).request('POST', SELF_SUBJECT_ACCESS_REVIEWS, { body: accessReview(...CHANGE_POLICIES) });
  const running = holder[REGISTRY_KEY];
  if (running?.clusters.get(name) !== asked) return;
  const note = setupNote(name, asked.record, now, answer.type === 'ok' ? reviewAllows(answer.body) : undefined);
  if (note !== running.store.clusters.get(name)?.setupNote) running.store.update(name, { setupNote: note });
}

/**
 * Reads a cluster added on the page from its record, at once, in place of any cluster of that name read until now,
 * whose reading stops. A record whose server is written as an address netatlas never connects to is kept, so it can be
 * removed, and never read; its note says why. `now` is given at start, when the record may be older than this release:
 * the cluster's note then comes from it, and in viewer netatlas asks the cluster whether its account there may still
 * change NetworkPolicies, one cluster never waiting for another's answer. A setup gives none: it has just made the
 * record with this release's rules and checked that very right. Before start() has run there is no store to read into.
 */
export function addCluster(name: string, record: AddedRecord, now?: ReleaseAccess): void {
  const running = holder[REGISTRY_KEY];
  if (running === undefined) throw new Error(`netatlas cannot read ${name} before it has started`);
  const { store, clusters } = running;
  // Stopped before the new reading starts: a stop drops the details reader of the cluster's name at once, and would
  // drop the new reading's.
  void clusters.get(name)?.reading?.stop();
  const config = addedConfig(name, record);
  const server = checkServer(record.server);
  if ('refused' in server) {
    store.add(config, server.refused);
    // Nothing ever probes it, so it would read as connecting for ever: it is unreachable, for the reason its note gives.
    store.update(name, { status: { state: 'unreachable', since: new Date(), reason: server.refused } });
    clusters.set(name, { config, record });
    return;
  }
  store.add(config, now && setupNote(name, record, now, undefined));
  const registered = { config, record, reading: startCluster(config, store) };
  clusters.set(name, registered);
  if (now?.mode === 'viewer') void noteWrites(name, registered, now);
}

/**
 * Stops reading a cluster added on the page and forgets it, in the store, so every page drops it, and in the registry,
 * so no route reaches it and a later setup of the name starts afresh. It waits for the reading to stop, never for a
 * check under way, whose answer then finds no cluster. A cluster the values list stays: it is removed in the values.
 */
export async function removeCluster(name: string): Promise<void> {
  const running = holder[REGISTRY_KEY];
  const registered = running?.clusters.get(name);
  if (running === undefined || registered?.record === undefined) return;
  running.clusters.delete(name);
  running.store.remove(name);
  await registered.reading?.stop();
}

/**
 * Reads the settings and the registry, makes the store, starts each cluster, those added on the page from their records,
 * and makes the sign-in's password when netatlas makes it. A settings file or a registry it cannot read stops the server.
 */
export function start(): void {
  const settings = serverSettings();
  const registry = loadRegistry();
  const store = initStore(registry);
  const clusters = new Map<string, Registered>();
  holder[REGISTRY_KEY] = { store, clusters };
  for (const c of registry.clusters) clusters.set(c.name, { config: c, reading: startCluster(c, store) });
  // A name the values list keeps that entry, and its record is not read. The record stays in <release>-clusters with
  // its token, and the page cannot remove it, since the values list the name, so one line names the cluster and holds
  // nothing of the record.
  const added = [...readAddedRecords(settings.addedDir)].filter(([name]) => {
    if (!clusters.has(name)) return true;
    console.log(logLine('cluster', { event: 'record-ignored', cluster: name }));
    return false;
  });
  // The rules are loaded for one use, to compare a record with them: an install with no record never needs them.
  if (added.length > 0) {
    const { reader, writer } = releaseRules();
    const now: ReleaseAccess = { rules: rulesHash(reader, writer), mode: settings.mode };
    for (const [name, record] of added) addCluster(name, record, now);
  }
  // Never rejects: a password netatlas could not keep is the sign-in's 503, which says why.
  void serverPassword().ensure();
}

/** The registry's entry for a cluster, listed or added on the page; undefined for a name it does not hold, and before start() has run. */
export function registeredCluster(name: string): ClusterConfig | undefined {
  return holder[REGISTRY_KEY]?.clusters.get(name)?.config;
}

/** The record a cluster added on the page is read from; undefined for any other name. The mount shows a change only a minute later. */
export function addedRecord(name: string): AddedRecord | undefined {
  return holder[REGISTRY_KEY]?.clusters.get(name)?.record;
}
