import { expect, test, type Page } from '@playwright/test';
import { NETATLAS_MAY_CREATE } from './global-setup';
import { applyObject, canI, createToken, kubectl } from './kube';
import { fillSecret, isEmpty, until } from './secret';

// The NetworkPolicy Kubescape suggests for traffic / client in atlas-b. Storage builds it each time it is read from the
// profiles scripts/e2e/kubescape.sh writes, and that script checks it equals the fixture
// src/model/fixtures/kubescape/generatednetworkpolicies.traffic.deployment-client.json, so the page shows the trial's
// policy: the outside address it names is the trial's, 172.18.0.3, not atlas-b's own. The texts below are what
// suggestionOf and policyEffect give for that fixture (suggestion.test.ts, policy-effect.test.ts) and what the editor
// draws of its rules. netatlas reads the profiles when it starts and every 5 minutes after, so the first assertion on
// what they decide waits up to 90 s.

const ATLAS_B = 'kind-atlas-b';
const SUGGESTION = '/policies/atlas-b/traffic/suggested/deployment/client';
const PAGE = `http://localhost:3000${SUGGESTION}`;
const CREATE = 'http://localhost:3000/api/clusters/atlas-b/namespaces/traffic/networkpolicies';

const STARTED_LATE =
  'Kubescape started watching after these containers were already running. A connection opened before then and kept open is not in this policy, and this policy would refuse it when it reconnects. For a record from the start, restart the workload (kubectl -n traffic rollout restart deployment/client) and review this again once Kubescape has learned it.';
/** sourceSentence for client's record as atlas-b holds it: started late, its learning period 5m. */
const SOURCE =
  'Kubescape built this from the connections it saw while it learned this workload: 5m from when it started watching each container. A call made less often than that, or first made after it, is not in it, and this policy would refuse it.';
const ADD_UP =
  'NetworkPolicies add up. This policy adds what it allows to theirs, and makes Kubernetes refuse everything else only on a side that no policy restricted before: ingress, egress or both.';
/**
 * atlas-b's client runs Istio's sidecar, and Kubescape's policy names no rule to istiod: policyEffect's mesh sentence for
 * the observed fixture with client's pod meshed, as atlas-b runs it.
 */
const MESH_GAP =
  'traffic / client cannot reach istiod on TCP 15012 (deployment-client). New pods do not become ready while these policies apply: their sidecar waits for configuration from istiod.';
const SAW_THE_NAME = 'Kubescape saw the name outside-http.example for this address';
/** Kubescape's five egress rules, in its order within each of the editor's boxes: outside the cluster, the namespace, across the cluster. */
const RULES = [
  'Remove the rule 172.18.0.3/32',
  'Remove the rule 172.18.0.3/32',
  'Remove the rule Pods with app=server',
  'Remove the rule Pods with k8s-app=kube-dns in namespace kube-system',
  'Remove the rule Pods with app=recommender in namespace shop',
];
const MAY_NOT_CREATE = 'Your token may not create NetworkPolicies in traffic. It needs the verb create on networkpolicies there.';
/** The start of the review's second line, which says what Create policy does. */
const CREATES_NEW = 'This creates a new policy.';

/** The name of deployment-client in atlas-b's traffic as kubectl prints it; empty while there is none. */
const createdName = () => kubectl(ATLAS_B, '--namespace', 'traffic', 'get', 'networkpolicy', 'deployment-client', '--ignore-not-found', '-o', 'jsonpath={.metadata.name}');

/** The account netatlas reads atlas-b with: the ServiceAccount of the access release scripts/e2e/kubescape.sh installs. */
const NETATLAS_IN_ATLAS_B = 'system:serviceaccount:netatlas-access:netatlas';

/**
 * That access release gives netatlas's account read access only, and in a cluster listed in values netatlas has only the
 * rights a person gave it there (design section 5). So that the account may create in traffic, the journey gives it the
 * battery's policy-creator Role there, as a person would, for the journey's length.
 */
const MAY_CREATE = {
  apiVersion: 'rbac.authorization.k8s.io/v1',
  kind: 'RoleBinding',
  metadata: { name: NETATLAS_MAY_CREATE, namespace: 'traffic' },
  roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: 'policy-creator' },
  subjects: [{ kind: 'ServiceAccount', name: 'netatlas', namespace: 'netatlas-access' }],
};

// Neither policy-creator nor netatlas's account may delete, so the cluster's admin context deletes what the journey
// made, pass or fail, and the traffic journeys after this one find traffic / client, and netatlas's rights in atlas-b,
// as up.sh and kubescape.sh leave them.
test.afterAll(() => {
  kubectl(ATLAS_B, '--namespace', 'traffic', 'delete', 'networkpolicy', 'deployment-client', '--ignore-not-found');
  kubectl(ATLAS_B, '--namespace', 'traffic', 'delete', 'rolebinding', NETATLAS_MAY_CREATE, '--ignore-not-found');
  expect([createdName(), canI(ATLAS_B, 'create', 'networkpolicies', '--namespace', 'traffic', '--as', NETATLAS_IN_ATLAS_B)]).toStrictEqual(['', 'no']);
});

// CI uploads the HTML report of a failed run, so nothing in it may hold a token. A trace records each action's values,
// so this journey keeps none. Playwright names a fill by its value and a failed locator wait carries an aria snapshot
// of the page, which shows a password field's value; so the tokens go in through fillSecret, and every wait while one
// may sit in the field polls a boolean. The page snapshot Playwright adds to a failure is off for this run
// (playwright.kind.config.ts).
test.use({ trace: 'off' });

test("traffic / client's suggestion shows Kubescape's policy, the name it saw for its address and what the policy would change", async ({ page }) => {
  await page.goto(SUGGESTION);
  await expect(page.getByRole('heading', { name: 'Suggested NetworkPolicy for traffic / client', exact: true })).toBeVisible();
  await expect(page.getByText(STARTED_LATE, { exact: true })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(SOURCE, { exact: true })).toBeVisible();
  await expect(page.getByText(ADD_UP, { exact: true })).toBeVisible();
  const rules = page.getByRole('button', { name: /^Remove the rule / });
  await expect(rules).toHaveCount(RULES.length);
  for (const [i, name] of RULES.entries()) await expect(rules.nth(i)).toHaveAccessibleName(name);
  // Kubescape's policyRef names 172.18.0.3 once, so the name stands beside both rules to it.
  await expect(page.getByText(SAW_THE_NAME, { exact: true })).toHaveCount(2);
  // Kubescape's DNS rule opens UDP 53 alone, and client may reach CoreDNS on every port now.
  const change = page.getByRole('region', { name: 'What would change', exact: true });
  await expect(change.getByText('Kubernetes DNS, on every port but UDP 53', { exact: true })).toBeVisible();
});

/** The row of deployment-client in atlas-b's Policies view. */
const policyRow = (page: Page) => page.getByRole('region', { name: 'atlas-b' }).getByRole('row', { name: /^deployment-client / });

// A token must reach nothing but the one request body. The checks at the end compare booleans and counts, never the
// text that would hold a token, so a failing check cannot print one either. They are soft, so one run reports every
// place a token reached.
test("Create policy creates deployment-client with netatlas's account, after a token that may not create made nothing", async ({ page }) => {
  applyObject(ATLAS_B, MAY_CREATE);
  // RBAC reads a new binding from its watch, so the check is asked until it answers yes.
  await expect.poll(() => canI(ATLAS_B, 'create', 'networkpolicies', '--namespace', 'traffic', '--as', NETATLAS_IN_ATLAS_B)).toBe('yes');
  const logged: string[] = [];
  const posts: string[] = [];
  page.on('console', (m) => logged.push(m.text()));
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url());
  });
  await page.goto(SUGGESTION);
  const reviewAndCreate = page.getByRole('button', { name: 'Review and create' });
  await expect(reviewAndCreate).toBeVisible({ timeout: 90_000 });
  // The mesh's sentence stands in What would change and once more, above the editor.
  await expect(page.getByText(MESH_GAP, { exact: true })).toHaveCount(2);
  await expect(page.getByRole('region', { name: 'What would change', exact: true }).getByText(MESH_GAP, { exact: true })).toHaveCount(1);
  await reviewAndCreate.click();
  await expect(page.getByText('Create NetworkPolicy deployment-client in traffic', { exact: true })).toBeVisible();
  // The review is the innermost region that holds Create policy. The mesh's sentence comes first in it, before what
  // Create policy does.
  const review = page.getByRole('region').filter({ has: page.getByRole('button', { name: 'Create policy' }) }).last();
  await expect(review.getByText(MESH_GAP, { exact: true })).toBeVisible();
  const reviewText = (await review.textContent()) ?? '';
  expect(reviewText.indexOf(MESH_GAP) < reviewText.indexOf(CREATES_NEW)).toBe(true);
  await page.getByRole('button', { name: 'Create policy' }).click();
  const token = page.getByLabel('Your Kubernetes token');
  await expect(token).toHaveAccessibleDescription(
    /^The write uses your own permissions, so Kubernetes decides whether you may create this policy\. The token is used for this one write and is not stored\./,
  );
  const createWithToken = page.getByRole('button', { name: 'Create with my own token' });

  const viewer = createToken(ATLAS_B, 'traffic', 'policy-viewer');
  await fillSecret(token, viewer);
  await createWithToken.click();
  await until(() => page.getByText(MAY_NOT_CREATE, { exact: true }).isVisible());
  await until(() => isEmpty(token));
  expect(createdName()).toBe('');

  // netatlas's account needs no token: its button sends the field empty.
  await page.getByRole('button', { name: "Create with netatlas's account" }).click();
  // The message is one link, the whole sentence, to the new policy's editor page.
  const created = page.getByRole('link', { name: 'Created deployment-client in traffic.', exact: true });
  await until(() => created.isVisible());
  // The token is gone from the page: its field is empty or no longer there. evaluateAll waits for no field, so it holds
  // for either, and it returns a boolean, so a failure prints no token.
  await until(() => token.evaluateAll((fields) => fields.every((f) => (f as HTMLInputElement).value === '')));
  await expect(created).toHaveAttribute('href', '/policies/atlas-b/traffic/networkpolicies/deployment-client');
  expect(createdName()).toBe('deployment-client');

  const holds = (text: string) => text.includes(viewer);
  expect.soft(posts.map((url) => url === CREATE)).toStrictEqual([true, true]);
  expect.soft(page.url() === PAGE).toBe(true);
  expect.soft(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toStrictEqual([0, 0]);
  expect.soft(holds(await page.content())).toBe(false);
  expect.soft(logged.filter(holds).length).toBe(0);
  expect.soft(holds(kubectl('kind-atlas-a', '--namespace', 'netatlas', 'logs', 'deployment/netatlas'))).toBe(false);

  // netatlas reads the new policy from the cluster's watch, and the view renders again when it changes.
  await page.goto('/policies/atlas-b');
  await expect(policyRow(page).getByRole('cell')).toHaveText(['deployment-client', 'traffic', 'NetworkPolicy', 'covers 1 workload'], { timeout: 30_000 });
  kubectl(ATLAS_B, '--namespace', 'traffic', 'delete', 'networkpolicy', 'deployment-client');
  await until(async () => (await policyRow(page).count()) === 0, 30_000);
});
