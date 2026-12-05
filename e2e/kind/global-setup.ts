import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chromium, type FullConfig } from '@playwright/test';
import { signIn } from '../sign-in';
import { deleteAccessObjects } from './access-objects';
import { restoreCartAllow } from './editor';
import { deleteExposureObjects } from './exposure-objects';
import { ATLAS_A, ATLAS_B, kubectl } from './kube';
import { MESH_EGRESS_NAMESPACE } from './mesh-egress-objects';
import { deleteStandIn } from './node-agent-stand-in';
import { adminKubeconfig, atlasBServer, STEP_LINE } from './paste';
import { deleteUnreadable } from './unreadable';

// The journeys import the contexts from here, beside the clean-up they share.
export { ATLAS_A, ATLAS_B };

/** The four kinds of Kubescape's results, and how many of them scripts/e2e/kubescape.sh writes into atlas-b. */
const KUBESCAPE_KINDS = 'vulnerabilitymanifestsummaries,workloadconfigurationscansummaries,vulnerabilitymanifests,workloadconfigurationscans';
const KUBESCAPE_FIXTURES = 15;

/** Kubescape's recorded connection profiles, and how many of them scripts/e2e/kubescape.sh writes into atlas-b. */
const KUBESCAPE_PROFILE_KIND = 'containerprofiles.spdx.softwarecomposition.kubescape.io';
const KUBESCAPE_PROFILES = 9;

/** How many objects of these kinds atlas-b lists; none when the list fails, as it does without Kubescape. */
function kubescapeObjects(kinds: string): number {
  try {
    return kubectl(ATLAS_B, 'get', kinds, '--all-namespaces', '-o', 'name').split('\n').filter(Boolean).length;
  } catch {
    return 0;
  }
}

/** The namespaces journeys 07, 08 and 16 make in atlas-b for the length of their rows; the demo's walk makes 08's too. */
const JOURNEY_NAMESPACES = ['outbound-block', MESH_EGRESS_NAMESPACE, 'target-ref'];

/** The label on each object netatlas's setup makes in a cluster added on the page, which its removal commands delete by. */
export const SETUP_LABEL = 'app.kubernetes.io/managed-by=netatlas-setup';

/** The clusters journey 25 adds on the page, each a key of atlas-a's netatlas-clusters while netatlas keeps its record. */
const ADDED_CLUSTERS = ['atlas-b-added', 'atlas-b-none', 'atlas-b-own'];

/** atlas-a's netatlas-clusters, which holds one record per cluster added on the page, each with the token netatlas reads it with. */
const clustersSecret = (...args: string[]): string => kubectl(ATLAS_A, '--namespace', 'netatlas', 'get', 'secret', 'netatlas-clusters', ...args);

/** The key names of atlas-a's netatlas-clusters: the template prints each name and never a value. */
const recordNames = (): string[] =>
  clustersSecret('--output', 'go-template={{range $name, $value := .data}}{{$name}}{{"\\n"}}{{end}}')
    .split('\n')
    .filter(Boolean);

/** The three times a record of a cluster added on the page keeps, in ms since the epoch. */
export interface RecordTimes {
  /** When the setup that wrote the record ran: a renewal keeps it. */
  readonly at: number;
  /** When netatlas received the token the record holds: a setup writes it just before `at`, a renewal later. */
  readonly issuedAt: number;
  /** When that token expires, as the API server that made it said, in whole seconds. */
  readonly expiresAt: number;
}

/**
 * The times of atlas-b's record in atlas-a's netatlas-clusters, or undefined when the key holds no record with all three.
 * The record also holds the token netatlas reads atlas-b with: it is read into this process, decoded here, and only the
 * three times leave this function, so nothing prints, returns or logs the token.
 */
export function atlasBRecordTimes(): RecordTimes | undefined {
  try {
    const record: unknown = JSON.parse(Buffer.from(clustersSecret('--output', 'go-template={{index .data "atlas-b"}}'), 'base64').toString('utf8'));
    const time = (key: string): number => {
      const value = typeof record === 'object' && record !== null ? (record as Record<string, unknown>)[key] : undefined;
      return typeof value === 'string' ? Date.parse(value) : Number.NaN;
    };
    const times = { at: time('at'), issuedAt: time('issuedAt'), expiresAt: time('expiresAt') };
    return Object.values(times).every(Number.isFinite) ? times : undefined;
  } catch {
    // A key that is missing prints <no value>, which is no base64 of JSON; the error would name nothing of the record.
    return undefined;
  }
}

/**
 * Removes what journey 25 leaves when it stops before its end: the records of atlas-b-added, atlas-b-none and atlas-b-own
 * in netatlas-clusters, which netatlas's next start would read again; whatever in atlas-b carries the setup's label; and
 * the ServiceAccount netatlas-e2e-none. A setup makes nothing in atlas-b, whose access release made netatlas's account
 * and owns every object netatlas uses there, so the label finds only what an earlier netatlas's setup left. atlas-b's own
 * record is kept. Never a Namespace: the setup uses atlas-b's netatlas-access, which the access release of
 * scripts/e2e/kubescape.sh made, as it is, and deleting it would take that release with it.
 */
export function forgetAddedClusters(): void {
  forgetClusters(ADDED_CLUSTERS);
}

/** Removes the records of `names` from netatlas-clusters, and in atlas-b what forgetAddedClusters says a setup could leave. */
function forgetClusters(names: readonly string[]): void {
  const records = { data: Object.fromEntries(names.map((name) => [name, null])) };
  kubectl(ATLAS_A, '--namespace', 'netatlas', 'patch', 'secret', 'netatlas-clusters', '--type', 'merge', '--patch', JSON.stringify(records));
  kubectl(ATLAS_B, '--namespace', 'netatlas-access', 'delete', 'serviceaccount,role,rolebinding,secret', '--selector', SETUP_LABEL, '--ignore-not-found');
  kubectl(ATLAS_B, 'delete', 'clusterrolebinding,clusterrole', '--selector', SETUP_LABEL, '--ignore-not-found');
  kubectl(ATLAS_B, '--namespace', 'default', 'delete', 'serviceaccount', 'netatlas-e2e-none', '--ignore-not-found');
}

/** How long netatlas may take to roll out again, and its probe to answer through the port-forward after that. */
const RESTART_S = 120;
const HEALTH_MS = 120_000;
/** Between two asks of the probe while the port-forward reaches no pod. */
const HEALTH_POLL_MS = 500;
/** One ask of the probe: a port-forward that took the connection but reaches no pod yet would hold it open. */
const HEALTH_ASK_MS = 10_000;

/**
 * Restarts netatlas in atlas-a, so the running server forgets a cluster whose record a killed run left (netatlas reads
 * the records only as it starts), and waits until its probe answers 200 at `healthUrl`, the web server's address: the
 * restart ends the port-forward, which scripts/e2e/port-forward.sh starts again. A restart ends every session: global
 * setup signs in again after it to add atlas-b, the sign-in project comes next, and journey 25's clean-up, which restarts
 * netatlas too, signs in itself.
 */
export async function restartNetatlas(healthUrl: string): Promise<void> {
  kubectl(ATLAS_A, '--namespace', 'netatlas', 'rollout', 'restart', 'deployment/netatlas');
  kubectl(ATLAS_A, '--namespace', 'netatlas', 'rollout', 'status', 'deployment/netatlas', `--timeout=${RESTART_S}s`);
  const deadline = Date.now() + HEALTH_MS;
  for (;;) {
    const status = await fetch(healthUrl, { signal: AbortSignal.timeout(HEALTH_ASK_MS) }).then(
      (answer) => answer.status,
      () => 0,
    );
    if (status === 200) return;
    if (Date.now() > deadline) throw new Error(`netatlas's probe at ${healthUrl} did not answer 200 within ${HEALTH_MS / 1000} s of its restart`);
    await new Promise((resolve) => setTimeout(resolve, HEALTH_POLL_MS));
  }
}

// Playwright loads this file as CommonJS, so __dirname is this folder; git ignores e2e/.generated.
/** Where global setup writes the step lines of its setup of atlas-b, which journey 25 reads. */
export const ATLAS_B_SETUP_LINES = join(__dirname, '../.generated/atlas-b-setup-lines.json');

/** How long signing in may take before the add: one page and one form. */
const SIGN_IN_MS = 30_000;
/** How long the add may take: a setup ends within its own 60 s, and its last line arrives right after. */
const ADD_MS = 90_000;

/** The fields a line of the setup's answer may have. */
interface AnswerLine {
  readonly result?: unknown;
  readonly note?: unknown;
  readonly message?: unknown;
  readonly step?: unknown;
  readonly status?: unknown;
  readonly reason?: unknown;
}

/**
 * One line of POST /api/clusters's answer as the page shows it: a step as `<step>: <status>` (or its reason when no status
 * came back), a note or the result as its text. A refusal before the setup starts answers one object with a message
 * instead. Any other line is named, never repeated.
 */
function shownText(line: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return 'a line that is not JSON';
  }
  const v: AnswerLine = typeof parsed === 'object' && parsed !== null ? parsed : {};
  for (const text of [v.result, v.note, v.message]) if (typeof text === 'string') return text;
  const outcome = typeof v.status === 'number' ? String(v.status) : v.reason;
  return typeof v.step === 'string' && typeof outcome === 'string' ? `${v.step}: ${outcome}` : 'a line global setup cannot read';
}

/** The web server's address, where restartNetatlas waits for netatlas's probe. */
function healthUrlOf(config: FullConfig): string {
  const healthUrl = config.webServer?.url;
  if (healthUrl === undefined) throw new Error('this Playwright config starts no web server whose probe the restart could wait for');
  return healthUrl;
}

/**
 * Signs in and pastes kind's admin kubeconfig of atlas-b, with `server` as its server, on the page as a person would, and
 * gives each line of the answer as the page shows it. The paste is built in memory and sent once, in the request's body,
 * by a browser that records nothing; a fresh browser each time, since a restart of netatlas ends every session.
 */
async function pasteAtlasB(config: FullConfig, server: string): Promise<string[]> {
  // Global setup runs outside any test, so the sign-in project's own settings are read from the config.
  const project = config.projects.find((p) => p.name === 'sign-in');
  const passwordFile: unknown = project?.metadata.passwordFile;
  const baseURL = project?.use.baseURL;
  if (typeof passwordFile !== 'string' || baseURL === undefined) throw new Error("this Playwright config's sign-in project names no metadata.passwordFile or no use.baseURL");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ baseURL });
    await signIn(page, passwordFile);
    await page.getByRole('heading', { name: 'Overview', level: 1, exact: true }).waitFor({ timeout: SIGN_IN_MS });
    const answer = await page.request.post('/api/clusters', { data: { name: 'atlas-b', kubeconfig: adminKubeconfig(server) }, timeout: ADD_MS }).catch((err: unknown) => {
      // Only the first line: the rest of Playwright's message lists the request's headers, the session's cookie among them.
      throw new Error(`global setup could not add atlas-b on the page: ${(err instanceof Error ? err.message : String(err)).split('\n')[0]}`);
    });
    const shown = (await answer.text())
      .split('\n')
      .filter((line) => line !== '')
      .map(shownText);
    return shown.length ? shown : [`an empty answer with HTTP status ${answer.status()}`];
  } finally {
    await browser.close();
  }
}

/** The page's refusal of a paste for a cluster whose record names another server, with the host that record names. */
const SET_UP_ELSEWHERE = /^atlas-b is set up for (.+)\. Remove it first to set it up with another server\.$/;

/**
 * Whether the page refused the paste because atlas-b's record names a host other than atlas-b's address today. A kind
 * node's address on the kind network can change when Docker starts again (the two nodes have swapped addresses), and the
 * record keeps the address it was made for; a cluster made new for a CI run never has an old record. The host comes from
 * the page's own line and the address from Docker, so the record, and the token it holds, is never read.
 */
function setUpForAnotherServer(last: string, server: string): boolean {
  const host = SET_UP_ELSEWHERE.exec(last)?.[1];
  return host !== undefined && host !== new URL(server).hostname;
}

/**
 * Adds atlas-b on the page from kind's admin kubeconfig of atlas-b and writes the step lines of the answer to
 * ATLAS_B_SETUP_LINES. atlas-b's values entry has login type added, so netatlas reads atlas-b only once this setup has kept
 * its record; a record already there is set up again on the same server, so each run starts with a fresh record and a
 * token netatlas renews within the run. A record for another server (setUpForAnotherServer) is forgotten as journey 25's
 * are, netatlas is restarted so the running server forgets it too, and the paste is sent once more; a second refusal
 * stops the run with the page's line. A step line names an object and an HTTP status, so the file holds no credential;
 * notes and the result are not step lines.
 */
async function addAtlasB(config: FullConfig): Promise<void> {
  const server = atlasBServer();
  let shown = await pasteAtlasB(config, server);
  if (setUpForAnotherServer(shown.at(-1) ?? '', server)) {
    forgetClusters(['atlas-b']);
    await restartNetatlas(healthUrlOf(config));
    shown = await pasteAtlasB(config, server);
  }
  const last = shown.at(-1) ?? '';
  if (last !== 'set up') throw new Error(`global setup could not add atlas-b on the page: ${last}`);
  mkdirSync(dirname(ATLAS_B_SETUP_LINES), { recursive: true });
  writeFileSync(ATLAS_B_SETUP_LINES, `${JSON.stringify(shown.filter((line) => STEP_LINE.test(line)), null, 2)}\n`);
}

/**
 * Puts back, before the first journey, what a run stopped inside a journey leaves behind, so that a rerun
 * starts from the clusters as scripts/e2e/up.sh leaves them: the namespaces journeys 07, 08, 16, 34 and 36 make in
 * atlas-b, which journey 01 would count, with journey 34's IngressClass and journey 36's ClusterRole and
 * ClusterRoleBinding, which the Access page would list, journeys 05's and 23's change to cart-allow in atlas-a and 23's in atlas-b,
 * journey 09's Prometheus at zero replicas, journey 10's DENY policy in atlas-b's shop, which journey 01 would count
 * too, journey 15's Kubescape record netatlas cannot read, which journey 11 would see as recommender's
 * vulnerabilities, journey 35's stand-in for the node agent in atlas-b's kubescape, which journey 17 would see as a node
 * agent that runs, the NetworkPolicy journey 19 creates in atlas-b's traffic, which would refuse that
 * journey's next create and close traffic / client to the journeys after it, and what journey 25 sets up from a
 * paste (forgetAddedClusters), restarting netatlas when a record of journey 25 was left, so the running server forgets
 * that cluster too. Each journey puts back its own when it ends; a run killed inside one cannot.
 * Each of those steps is a no-op on clusters that are already as up.sh leaves them. Then it adds atlas-b on the page
 * (addAtlasB), every run: the journeys read atlas-b through that record, and journey 98 watches netatlas renew its token.
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  try {
    kubectl(ATLAS_B, 'get', '--raw', '/readyz', '--request-timeout=10s');
  } catch {
    // Journey 99 stops atlas-b's node last, and only up.sh starts it again and puts its pods' policies back in order.
    throw new Error('atlas-b does not answer: start it again with bash scripts/e2e/up.sh');
  }
  // Storage runs its cleanup each time it starts (up.sh after journey 99 starts it again), and the cleanup
  // deletes the results of Istio's injected containers, which no Deployment's template names, and the manifest of
  // the pause image, which no container runs: 5 of the 15 after a restart (measured).
  if (kubescapeObjects(KUBESCAPE_KINDS) < KUBESCAPE_FIXTURES) throw new Error("Kubescape's fixtures are missing in atlas-b: run bash scripts/e2e/kubescape.sh");
  const profiles = kubescapeObjects(KUBESCAPE_PROFILE_KIND);
  if (profiles < KUBESCAPE_PROFILES) {
    throw new Error(`Kubescape's profiles are missing in atlas-b, ${profiles} found of the ${KUBESCAPE_PROFILES} expected: run bash scripts/e2e/kubescape.sh`);
  }
  for (const ns of JOURNEY_NAMESPACES) kubectl(ATLAS_B, 'delete', 'namespace', ns, '--ignore-not-found', '--wait=true', '--timeout=120s');
  // Journey 34's namespace, and its IngressClass, which is cluster-wide and so outlives the namespace.
  deleteExposureObjects();
  // Journey 36's two namespaces, and its ClusterRole and ClusterRoleBinding, which outlive the namespaces too.
  deleteAccessObjects();
  kubectl(ATLAS_B, '--namespace', 'shop', 'delete', 'authorizationpolicy', 'recommender-deny', '--ignore-not-found');
  kubectl(ATLAS_B, '--namespace', 'traffic', 'delete', 'networkpolicy', 'deployment-client', '--ignore-not-found');
  deleteUnreadable();
  // Before atlas-b is added below: that setup gives netatlas a new reading of atlas-b, which keeps no alert, and its
  // first poll must find no stand-in pod to read them from again.
  deleteStandIn();
  // Read before forgetAddedClusters removes the records: with none of journey 25's left, nothing restarts.
  const leftByJourney25 = recordNames().some((name) => ADDED_CLUSTERS.includes(name));
  forgetAddedClusters();
  restoreCartAllow(ATLAS_A);
  restoreCartAllow(ATLAS_B);
  kubectl(ATLAS_B, '--namespace', 'istio-system', 'scale', 'deployment/prometheus', '--replicas=1');
  kubectl(ATLAS_B, '--namespace', 'istio-system', 'rollout', 'status', 'deployment/prometheus', '--timeout=120s');
  if (leftByJourney25) await restartNetatlas(healthUrlOf(config));
  // Last, after any restart, so the server that keeps the record is the one the journeys reach. The setup uses every
  // object atlas-b's access release made and makes none, so its step lines are the same on every run.
  await addAtlasB(config);
}
