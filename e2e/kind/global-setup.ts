import { join } from 'node:path';
import { kubectl } from './kube';
import { deleteUnreadable } from './unreadable';

const ATLAS_A = 'kind-atlas-a';
const ATLAS_B = 'kind-atlas-b';

// Playwright loads this file as CommonJS, so __dirname is this folder.
const SHOP_POLICIES = join(__dirname, '../manifests/network-policies.yaml');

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

/**
 * Puts back, before the first journey, what a run stopped inside a journey leaves behind, so that a rerun
 * starts from the clusters as scripts/e2e/up.sh leaves them: the namespaces journeys 07, 08 and 16 make in
 * atlas-b, which journey 01 would count, journey 05's change to cart-allow in atlas-a, journey 09's
 * Prometheus at zero replicas, journey 10's DENY policy in atlas-b's shop, which journey 01 would count
 * too, journey 15's Kubescape record netatlas cannot read, which journey 11 would see as recommender's
 * vulnerabilities, and the NetworkPolicy journey 19 creates in atlas-b's traffic, which would refuse that
 * journey's next create and close traffic / client to the journeys after it. Each journey puts back its own
 * when it ends; a run killed inside one cannot.
 * Each step is a no-op on clusters that are already as up.sh leaves them.
 */
export default function globalSetup(): void {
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
  deleteUnreadable();
  // As up.sh restores it: the changed policy goes, and the shop's policies are applied again with up.sh's field
  // manager. atlas-a has no sidecars, so a policy applied again cannot keep one from istiod.
  kubectl(ATLAS_A, '--namespace', 'shop', 'delete', 'networkpolicy', 'cart-allow', '--ignore-not-found');
  kubectl(ATLAS_A, 'apply', '--server-side', '--force-conflicts', '--field-manager', 'netatlas-e2e', '-f', SHOP_POLICIES);
  kubectl(ATLAS_B, '--namespace', 'istio-system', 'scale', 'deployment/prometheus', '--replicas=1');
  kubectl(ATLAS_B, '--namespace', 'istio-system', 'rollout', 'status', 'deployment/prometheus', '--timeout=120s');
}
