import { expect, test } from '@playwright/test';
import { applyObject, kubectl } from './kube';
import { drawnTextsOf } from './lines';

// netatlas does not evaluate an AuthorizationPolicy attached by targetRefs: finding what it restricts needs the
// Gateways and Services it names, which the reader role does not read. So the Policy map lists it, and the panel of
// each workload in its namespace names it, since such a workload reads as open while the policy may restrict who
// may call it. atlas-b has no such policy otherwise, so this file makes one in a namespace of its own and deletes
// the namespace at its end, which keeps the counts of the other journeys as they are.

const ATLAS_B = 'kind-atlas-b';
const NAMESPACE = 'target-ref';

// An ALLOW policy attached to a Gateway named waypoint, with a rule that names a caller. The Gateway need not exist:
// the API checks only the reference's form (and refuses one to another namespace), and netatlas reads no Gateway.
const PROBE_WAYPOINT = {
  apiVersion: 'security.istio.io/v1',
  kind: 'AuthorizationPolicy',
  metadata: { name: 'probe-waypoint', namespace: NAMESPACE },
  spec: {
    targetRefs: [{ group: 'gateway.networking.k8s.io', kind: 'Gateway', name: 'waypoint' }],
    action: 'ALLOW',
    rules: [{ from: [{ source: { principals: ['cluster.local/ns/traffic/sa/client'] } }] }],
  },
};

/** The Policy map's line for the policy, as src/app/map/[cluster]/page.tsx writes it with NOT_EVALUATED (src/model/istio.ts). */
const MAP_LINE = 'target-ref / probe-waypoint: Not evaluated: attached by targetRef or targetRefs, not by a selector.';

/** The map's line for the policy whatever it says of it, so the other rows wait for the policy, not for its words. */
const LISTED = /^target-ref \/ probe-waypoint: /;

/** The panel's line for one such policy, as notEvaluatedText (src/model/graph.ts) gives it. */
const PANEL_LINE = 'probe-waypoint in this namespace is attached by targetRef or targetRefs, not by a selector, so netatlas does not evaluate it: it may restrict who may call this workload.';

/**
 * How long the map waits for the policy: the reader's watch hands the event over at once, the store makes its
 * snapshot 250 ms after the first event of a burst (SNAPSHOT_DELAY_MS, src/server/sources/direct.ts), the change
 * stream sends it at once, and the page renders again at most every 2 s (REFRESH_MS, src/components/frame/LiveStatus.tsx).
 */
const POLICY_WAIT = 5_000;

const deleteNamespace = () => kubectl(ATLAS_B, 'delete', 'namespace', NAMESPACE, '--ignore-not-found', '--wait=true', '--timeout=120s');

test.describe('an AuthorizationPolicy attached by targetRefs', () => {
  test.beforeAll(() => {
    // The namespace may first have to go: a run stopped before its afterAll.
    test.setTimeout(330_000);
    deleteNamespace();
    kubectl(ATLAS_B, 'create', 'namespace', NAMESPACE);
    kubectl(ATLAS_B, '--namespace', NAMESPACE, 'create', 'deployment', 'probe', '--image=registry.k8s.io/pause:3.10', '--replicas=1');
    kubectl(ATLAS_B, '--namespace', NAMESPACE, 'rollout', 'status', 'deployment/probe', '--timeout=180s');
    applyObject(ATLAS_B, PROBE_WAYPOINT);
  });

  test.afterAll(() => {
    test.setTimeout(150_000);
    deleteNamespace();
  });

  test('the Policy map lists it as not evaluated', async ({ page }) => {
    await page.goto('/map/atlas-b');

    await expect(page.getByText(MAP_LINE, { exact: true })).toBeVisible({ timeout: POLICY_WAIT });
  });

  test('the panel of a workload in its namespace names it', async ({ page }) => {
    await page.goto('/map/atlas-b');
    await expect(page.getByText(LISTED)).toBeVisible({ timeout: POLICY_WAIT });
    await page.getByRole('link', { name: /^probe\b/ }).click();

    const panel = page.getByRole('complementary', { name: 'probe' });
    await expect(panel.getByText(PANEL_LINE, { exact: true })).toBeVisible();
  });

  // The policy is not evaluated, so it closes nothing: probe stays a workload no policy selects, and its panel says
  // it is open. A workload no policy selects carries no mark on the map, its box says so in words instead.
  test('a workload only such a policy restricts still reads as open', async ({ page }) => {
    await page.goto('/map/atlas-b');
    await expect(page.getByText(LISTED)).toBeVisible({ timeout: POLICY_WAIT });
    const probe = page.getByRole('link', { name: /^probe\b/ });
    // The line under its name as drawn, with the wait toContainText gave it.
    await expect.poll(() => drawnTextsOf(probe)).toEqual(expect.arrayContaining([['1 pod · no policy', ['1 pod · no policy']]]));
    await probe.click();

    const panel = page.getByRole('complementary', { name: 'probe' });
    await expect(panel.getByText('Open: no NetworkPolicy restricts who may call it, and no ALLOW AuthorizationPolicy selects it.', { exact: true })).toBeVisible();
  });

  test('the panel of a workload in another namespace does not name it', async ({ page }) => {
    await page.goto('/map/atlas-b');
    await expect(page.getByText(LISTED)).toBeVisible({ timeout: POLICY_WAIT });
    await page.getByRole('link', { name: /^cart\b/ }).click();

    const panel = page.getByRole('complementary', { name: 'cart' });
    // The panel is open on cart before its lines are counted, so the count of 0 is read from cart's panel.
    await expect(panel.getByRole('heading', { name: 'cart', exact: true })).toBeVisible();
    await expect(panel.getByText(/netatlas does not evaluate/)).toHaveCount(0);
  });
});
