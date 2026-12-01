import type { FullConfig } from '@playwright/test';
import { restoreCartAllow } from './editor';
import { kubectl } from './kube';
import { deleteUnreadable } from './unreadable';

export const ATLAS_A = 'kind-atlas-a';
export const ATLAS_B = 'kind-atlas-b';

/**
 * The RoleBinding journey 19 makes in atlas-b's traffic for its length, which gives netatlas's account there the
 * battery's policy-creator Role.
 */
export const NETATLAS_MAY_CREATE = 'netatlas-e2e-create';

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

/** The namespaces journeys 07, 08 and 16 make in atlas-b for the length of their rows. */
const JOURNEY_NAMESPACES = ['outbound-block', 'mesh-egress', 'target-ref'];

/** The label on each object netatlas's setup makes in a cluster added on the page, which its removal commands delete by. */
export const SETUP_LABEL = 'app.kubernetes.io/managed-by=netatlas-setup';

/** The clusters journey 25 adds on the page, each a key of atlas-a's netatlas-clusters while netatlas keeps its record. */
const ADDED_CLUSTERS = ['atlas-b-added', 'atlas-b-none'];

/**
 * The key names of atlas-a's netatlas-clusters: the template prints each name and never a value, which holds a token
 * netatlas reads a cluster with.
 */
const recordNames = (): string[] =>
  kubectl(ATLAS_A, '--namespace', 'netatlas', 'get', 'secret', 'netatlas-clusters', '--output', 'go-template={{range $name, $value := .data}}{{$name}}{{"\\n"}}{{end}}')
    .split('\n')
    .filter(Boolean);

/**
 * Removes what journey 25 leaves when it stops before its end: the records of atlas-b-added and atlas-b-none in
 * netatlas-clusters, which netatlas's next start would read again; what the setup made in atlas-b, of which only
 * netatlas-writer would be left (it binds the ServiceAccount whose token atlas-b's entry in values reads with, so that
 * entry could then write); and the ServiceAccount netatlas-e2e-none. Never a Namespace: the setup uses atlas-b's
 * netatlas-access, which the access release of scripts/e2e/kubescape.sh made, as it is, and deleting it would take that
 * release with it. The journey calls it too as it ends, pass or fail.
 */
export function forgetAddedClusters(): void {
  const records = { data: Object.fromEntries(ADDED_CLUSTERS.map((name) => [name, null])) };
  kubectl(ATLAS_A, '--namespace', 'netatlas', 'patch', 'secret', 'netatlas-clusters', '--type', 'merge', '--patch', JSON.stringify(records));
  kubectl(ATLAS_B, '--namespace', 'netatlas-access', 'delete', 'serviceaccount,secret', '--selector', SETUP_LABEL, '--ignore-not-found');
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
 * restart ends the port-forward, which scripts/e2e/port-forward.sh starts again. A restart ends every session: after
 * global setup the sign-in project comes next, and journey 25's clean-up, which restarts netatlas too, signs in itself.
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

/**
 * Puts back, before the first journey, what a run stopped inside a journey leaves behind, so that a rerun
 * starts from the clusters as scripts/e2e/up.sh leaves them: the namespaces journeys 07, 08 and 16 make in
 * atlas-b, which journey 01 would count, journeys 05's and 23's change to cart-allow in atlas-a, journey 09's
 * Prometheus at zero replicas, journey 10's DENY policy in atlas-b's shop, which journey 01 would count
 * too, journey 15's Kubescape record netatlas cannot read, which journey 11 would see as recommender's
 * vulnerabilities, the NetworkPolicy journey 19 creates in atlas-b's traffic, which would refuse that
 * journey's next create and close traffic / client to the journeys after it, and the RoleBinding that lets netatlas's
 * account create it, which would leave that account a right in atlas-b, and what journey 25 sets up from a
 * paste (forgetAddedClusters), restarting netatlas when a record of journey 25 was left, so the running server forgets
 * that cluster too. Each journey puts back its own when it ends; a run killed inside one cannot.
 * Each step is a no-op on clusters that are already as up.sh leaves them.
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
  kubectl(ATLAS_B, '--namespace', 'shop', 'delete', 'authorizationpolicy', 'recommender-deny', '--ignore-not-found');
  kubectl(ATLAS_B, '--namespace', 'traffic', 'delete', 'networkpolicy', 'deployment-client', '--ignore-not-found');
  kubectl(ATLAS_B, '--namespace', 'traffic', 'delete', 'rolebinding', NETATLAS_MAY_CREATE, '--ignore-not-found');
  deleteUnreadable();
  // Read before forgetAddedClusters removes the records: with none of journey 25's left, nothing restarts.
  const leftByJourney25 = recordNames().some((name) => ADDED_CLUSTERS.includes(name));
  forgetAddedClusters();
  restoreCartAllow(ATLAS_A);
  kubectl(ATLAS_B, '--namespace', 'istio-system', 'scale', 'deployment/prometheus', '--replicas=1');
  kubectl(ATLAS_B, '--namespace', 'istio-system', 'rollout', 'status', 'deployment/prometheus', '--timeout=120s');
  // Last, so the probe answers right before the sign-in project runs.
  if (leftByJourney25) {
    const healthUrl = config.webServer?.url;
    if (healthUrl === undefined) throw new Error('this Playwright config starts no web server whose probe the restart could wait for');
    await restartNetatlas(healthUrl);
  }
}
