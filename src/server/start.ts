import { API_SERVER_STOPPED } from '@/model/status';
import {
  addedConfig,
  expiredWhileStopped,
  keptByEarlierVersion,
  notAddedYet,
  readAddedRecords,
  releaseRules,
  setupNote,
  shownConfig,
  type NotRead,
  type ReadRecord,
  type ReleaseAccess,
  type StoredRecord,
} from './added';
import { checkServer } from './addresses';
import { kubeRequester, type KubeAnswer } from './kube-request';
import { kubeConfigFor } from './logins/kubeconfig';
import { logLine } from './log-line';
import { loadRegistry, type ClusterConfig, type Login } from './registry';
import { alertsSink } from './alerts';
import { findingsSink } from './findings';
import { detailsReader, registerDetails } from './findings-details';
import { accessRules } from './krane-rules';
import { createRunner } from './runner';
import { clustersSecretPath, patchOwnSecret, serverPassword } from './session-deps';
import { serverSettings } from './settings';
import { accessReview, CHANGE_POLICIES, reviewAllows, rulesHash, SELF_SUBJECT_ACCESS_REVIEWS, type AddedRecord, type OldRecord } from './setup';
import { directSource } from './sources/direct';
import { alertsSource } from './sources/alerts';
import { kubeGetter, kubeTextGetter } from './sources/kube-get';
import { kubescapeSource } from './sources/kubescape';
import { prometheusSource, type Every } from './sources/prometheus';
import { prometheusClient } from './sources/prometheus-client';
import { initStore, type Store } from './store';
import { createRenewer, storedText } from './token-renewal';
import { trafficSink } from './traffic';

/** The KubeConfig netatlas reads a cluster with: one added on the page sends the token netatlas holds for it at each request. */
const readingConfig = (c: ClusterConfig) => kubeConfigFor(c, { heldToken: currentToken });

/**
 * Starts the cluster's runner, its Kubescape source, its alerts source and, when its registry entry names a Prometheus,
 * its traffic source beside it. No source waits for the runner's probe, and the runner losing its cluster never stops
 * them: the traffic shows even while the API server does not answer, and Kubescape not answering never stops the
 * policies from updating. The alerts source reads the node agent's log in Kubescape's namespace as the settings name it.
 */
export function startCluster(c: ClusterConfig, store: Store, every?: Every): { stop(): Promise<void> } {
  const kc = readingConfig(c);
  const runner = createRunner(c, kc, store, directSource(kc, c));
  runner.start();
  const traffic = c.prometheus && prometheusSource(c, prometheusClient(c.prometheus), every);
  void traffic?.start(trafficSink(store, c.name));
  const get = kubeGetter(kc);
  const findings = kubescapeSource(c, get);
  void findings.start(findingsSink(store, c.name));
  const alerts = alertsSource(c, get, kubeTextGetter(kc), { namespace: serverSettings().kubescapeNamespace });
  void alerts.start(alertsSink(store, c.name));
  registerDetails(c.name, detailsReader(get));
  return {
    async stop() {
      registerDetails(c.name, null);
      await Promise.all([runner.stop(), traffic?.stop(), findings.stop(), alerts.stop()]);
    },
  };
}

/** A cluster netatlas reads, a cluster it keeps a record of and does not read, or a values entry waiting to be added on the page. */
interface Registered {
  readonly config: ClusterConfig;
  /** The values entry of a cluster the values list: a record joins an entry with login type added, and a removal puts it back. */
  readonly listed?: ClusterConfig;
  /**
   * The record netatlas reads a cluster added on the page with, and its text in `<release>-clusters`. A renewal swaps a
   * new token into this cell, so the entry stays the one every check of identity compares.
   */
  readonly held?: StoredRecord;
  /** A record netatlas keeps and does not read: expired, of netatlas 0.5.x, or for a server it never connects to. */
  readonly kept?: AddedRecord | OldRecord;
  /**
   * Stops reading it, and renewing its token; absent for a cluster netatlas does not read. Set just after the entry goes
   * into the registry, since the renewal reads its cell there from the start.
   */
  reading?: { stop(): Promise<void> };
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
 * it holds there, cluster-wide as the setup asks it, and puts the note the answer gives on the cluster. The answer can
 * come after the cluster was removed or set up again: it is about a record netatlas no longer reads then, so it is
 * applied only while the cluster is still the one it was asked for. Never rejects: kubeRequester answers a failure
 * rather than throwing, and a failure leaves the note as it was.
 */
async function noteWrites(name: string, asked: Registered & { readonly held: StoredRecord }, now: ReleaseAccess): Promise<void> {
  const answer = await kubeRequester(readingConfig(asked.config)).request('POST', SELF_SUBJECT_ACCESS_REVIEWS, { body: accessReview(...CHANGE_POLICIES) });
  const running = holder[REGISTRY_KEY];
  if (running?.clusters.get(name) !== asked) return;
  const note = setupNote(name, asked.held.record, now, answer.type === 'ok' ? reviewAllows(answer.body) : undefined);
  if (note !== running.store.clusters.get(name)?.setupNote) running.store.update(name, { setupNote: note });
}

/**
 * The answer of a request the renewal sends. KubeRequester answers a failure rather than throw; one that throws anyway is
 * a request with no answer, named without its error, whose message could quote anything, so the renewal goes on to its
 * retry.
 */
async function answerOf(send: () => Promise<KubeAnswer>): Promise<KubeAnswer> {
  try {
    return await send();
  } catch {
    return { type: 'failed', reason: API_SERVER_STOPPED };
  }
}

/**
 * Renews the token `cell` holds for `name` (token-renewal.ts) while the registry holds that very cell: a setup again or a
 * removal replaces it, and the renewal then drops its token. It is netatlas's own, asked by no person, so it runs with
 * either sign-in and its lines name only the cluster. Its note is a cell of its own beside the setup's, so a renewal that
 * works clears only a renewal's note. The token goes only into the request's header and the patch of netatlas's own
 * Secret, which the pod's own account sends.
 */
function renewToken(name: string, config: ClusterConfig, cell: StoredRecord, store: Store): { stop(): void } {
  const holds = () => holder[REGISTRY_KEY]?.clusters.get(name)?.held === cell;
  const cluster = kubeRequester(readingConfig(config));
  return createRenewer<AddedRecord>({
    cluster: name,
    tokenMinutes: serverSettings().tokenMinutes,
    clustersSecretPath: clustersSecretPath(),
    held: () => (holds() ? { record: cell.record, stored: cell.stored } : undefined),
    swap(next) {
      if (!holds()) return false;
      cell.record = next.record;
      cell.stored = next.stored;
      return true;
    },
    request: (path, body) => answerOf(() => cluster.request('POST', path, { body })),
    patch: (path, body, contentType) => answerOf(() => patchOwnSecret(path, body, contentType)),
    note(text) {
      if (holds()) store.update(name, { renewalNote: text });
    },
    log: (line) => console.log(line),
    now: () => new Date(),
    at(when, run) {
      const timer = setTimeout(run, when.getTime() - Date.now());
      // As the runner's timers: a renewal to come never keeps the process running.
      timer.unref();
      return { clear: () => clearTimeout(timer) };
    },
  });
}

/**
 * Shows a cluster netatlas does not read: unreachable from now, for the reason given, with its note, and nothing sent to
 * it. Nothing ever probes it, so it would read as connecting for ever. In place of any cluster of that name.
 */
function showNotRead(running: Running, name: string, config: ClusterConfig, shown: NotRead, entry: Pick<Registered, 'listed' | 'kept'>): void {
  running.store.add(config, shown.note);
  running.store.update(name, { status: { state: 'unreachable', since: new Date(), reason: shown.reason } });
  running.clusters.set(name, { config, ...entry });
}

/**
 * Reads a cluster added on the page from its record and its text, at once, in place of any cluster of that name read
 * until now, whose reading and renewal stop: a renewal of the old record would test the key against a text that is
 * gone. A values entry with login type added gives the config its Istio settings, Prometheus and cluster domain. A
 * record whose server is written as an address netatlas never connects to is kept, so it can be removed, and never
 * read; its note says why. `now` is given at start, when the record may be older than this release: the cluster's note
 * then comes from it, and in viewer netatlas asks the cluster whether its account there may still change
 * NetworkPolicies, one cluster never waiting for another's answer. A setup gives none: it has just made the record with
 * this release's rules and checked that very right.
 */
function readRecord(running: Running, name: string, read: StoredRecord, now?: ReleaseAccess): void {
  const { store, clusters } = running;
  const before = clusters.get(name);
  // Stopped before the new reading starts: a stop drops the details reader of the cluster's name at once, and would
  // drop the new reading's.
  void before?.reading?.stop();
  const listed = before?.listed;
  const config = addedConfig(name, read.record, listed);
  const server = checkServer(read.record.server);
  if ('refused' in server) return showNotRead(running, name, config, { reason: server.refused, note: server.refused }, { listed, kept: read.record });
  store.add(config, now && setupNote(name, read.record, now, undefined));
  const held: StoredRecord = { ...read };
  const registered: Registered & { readonly held: StoredRecord } = { config, ...(listed && { listed }), held };
  clusters.set(name, registered);
  const reading = startCluster(config, store);
  const renewal = renewToken(name, config, held, store);
  registered.reading = {
    async stop() {
      renewal.stop();
      await reading.stop();
    },
  };
  if (now?.mode === 'viewer') void noteWrites(name, registered, now);
}

/** The registry start() made; before it has run there is no store to read into. */
function runningFor(name: string): Running {
  const running = holder[REGISTRY_KEY];
  if (running === undefined) throw new Error(`netatlas cannot read ${name} before it has started`);
  return running;
}

/** Reads a cluster just set up on the page from the record the setup kept, as readRecord says. */
export function addCluster(name: string, record: AddedRecord, now?: ReleaseAccess): void {
  readRecord(runningFor(name), name, { record, stored: storedText(record) }, now);
}

/**
 * A key of `<release>-clusters` at start. A record of netatlas 0.5.x, or one whose token expired while netatlas was
 * stopped, is shown and not read: nothing is sent to its cluster, and its record stays until it is set up again or
 * removed. Any other is read.
 */
function readAtStart(running: Running, name: string, read: ReadRecord, now: ReleaseAccess): void {
  const listed = running.clusters.get(name)?.listed;
  if ('old' in read) {
    console.log(logLine('cluster', { event: 'record-old', cluster: name, version: read.version }));
    return showNotRead(running, name, shownConfig(name, listed), keptByEarlierVersion(name, read.version), { listed, kept: read });
  }
  const expiry = new Date(read.record.expiresAt);
  if (!(expiry.getTime() > Date.now())) {
    console.log(logLine('cluster', { event: 'token-expired', cluster: name, expired: expiry.toISOString() }));
    return showNotRead(running, name, addedConfig(name, read.record, listed), expiredWhileStopped(name, read.record.expiresAt), { listed, kept: read.record });
  }
  readRecord(running, name, read, now);
}

/**
 * Stops reading a cluster added on the page, and renewing its token, and forgets its record. A values entry with login
 * type added stays, back to waiting to be added, in the registry and the store; any other cluster added on the page is
 * forgotten, in the store, so every page drops it, and in the registry, so no route reaches it and a later setup of the
 * name starts afresh. It waits for the reading to stop, never for a check under way, whose answer then finds no
 * cluster. A cluster the values list with another login stays: it is removed in the values.
 */
export async function removeCluster(name: string): Promise<void> {
  const running = holder[REGISTRY_KEY];
  const registered = running?.clusters.get(name);
  if (running === undefined || registered === undefined || (registered.held === undefined && registered.kept === undefined)) return;
  // Stopped first, so nothing the reading does next lands on the entry that takes its place.
  const stopping = registered.reading?.stop();
  const { listed } = registered;
  if (listed !== undefined) showNotRead(running, name, listed, notAddedYet(name), { listed });
  else {
    running.clusters.delete(name);
    running.store.remove(name);
  }
  await stopping;
}

/**
 * With login.type proxy, netatlas takes the person from the proxy's header only because nothing but the proxy in its
 * pod reaches it: it listens on 127.0.0.1. The server.js next build writes listens on HOSTNAME, and on 0.0.0.0 when
 * it is empty or not set (node_modules/next/dist/build/utils.js), so any other value stops the server, and an install
 * that turns the mode on while listening on the pod's address never runs.
 */
function listensOnLoopback(): void {
  const hostname = process.env.HOSTNAME;
  if (hostname === '127.0.0.1') return;
  throw new Error(`netatlas takes the signed-in person from the proxy in its pod only while it listens on 127.0.0.1, and HOSTNAME is ${hostname ? hostname : 'not set'}.`);
}

/**
 * Reads the settings, Krane's rules and the registry, makes the store, starts each cluster, those added on the page from
 * their records, and makes the sign-in's password when netatlas makes it. A settings file, a rules file or a registry it
 * cannot read stops the server. With login.type proxy, the address it listens on is checked first, before the rules, the
 * registry or anything else is read, and no password is made: there is none.
 */
export function start(): void {
  const settings = serverSettings();
  if (settings.login.type === 'proxy') listensOnLoopback();
  // Read now, so a rules file that cannot be read stops the start instead of the first Access page.
  accessRules();
  const registry = loadRegistry();
  const store = initStore(registry);
  const running: Running = { store, clusters: new Map() };
  holder[REGISTRY_KEY] = running;
  for (const c of registry.clusters) {
    // A values entry with login type added is read from its record, once the page added it: until then it waits.
    if (c.login.type === 'added') showNotRead(running, c.name, c, notAddedYet(c.name), { listed: c });
    else running.clusters.set(c.name, { config: c, listed: c, reading: startCluster(c, store) });
  }
  // A name the values list with another login keeps that entry, and its record is not read. The record stays in
  // <release>-clusters with its token, and the page cannot remove it, since the values list the name, so one line names
  // the cluster and holds nothing of the record. A record of a values entry with login type added joins it.
  const added = [...readAddedRecords(settings.addedDir)].filter(([name]) => {
    const login = listedLogin(name);
    if (login === undefined || login === 'added') return true;
    console.log(logLine('cluster', { event: 'record-ignored', cluster: name }));
    return false;
  });
  // The rules are loaded for one use, to compare a record with them: an install with no record never needs them.
  if (added.length > 0) {
    const { reader, writer, renew, logs } = releaseRules();
    const now: ReleaseAccess = { rules: rulesHash(reader, writer, renew, logs), mode: settings.mode };
    for (const [name, read] of added) readAtStart(running, name, read, now);
  }
  // Never rejects: a password netatlas could not keep is the sign-in's 503, which says why.
  if (settings.login.type === 'password') void serverPassword().ensure();
}

/** The registry's entry for a cluster, listed or added on the page; undefined for a name it does not hold, and before start() has run. */
export function registeredCluster(name: string): ClusterConfig | undefined {
  return holder[REGISTRY_KEY]?.clusters.get(name)?.config;
}

/**
 * The record of a cluster added on the page, read or kept, a record of netatlas 0.5.x included; undefined for any other
 * name, a values entry waiting to be added among them. The mount shows a change only a minute later.
 */
export function addedRecord(name: string): AddedRecord | OldRecord | undefined {
  const registered = holder[REGISTRY_KEY]?.clusters.get(name);
  return registered?.held?.record ?? registered?.kept;
}

/** The token netatlas holds now for a cluster it reads from its record; undefined for any other name, and for a record it does not read. */
export function currentToken(name: string): string | undefined {
  return holder[REGISTRY_KEY]?.clusters.get(name)?.held?.record.token;
}

/** The login type the values list a cluster with; undefined for a name they do not list. */
export function listedLogin(name: string): Login['type'] | undefined {
  return holder[REGISTRY_KEY]?.clusters.get(name)?.listed?.login.type;
}
