import { expect, test } from '@playwright/test';
import { allowPodsIn, CART_ALLOW, cartAllowIngress, changesLine, restoreCartAllow } from './editor';
import { ATLAS_A, ATLAS_B } from './global-setup';
import { canI, fieldManagers, kubectl, type OwnedObject } from './kube';
import { expectNetatlasMayUpdatePolicies, readWriterObjects, restoreWriterObjects } from './paste';

// The battery installs netatlas in mode writer, so Apply offers netatlas's own account beside the person's token:
// netatlas writes with its own login for the cluster, never in the namespaces of apply.refusedNamespaces, and Kubernetes
// decides with that account's rights. atlas-a is netatlas's own cluster, where the chart gives the account create and
// update on NetworkPolicies. atlas-b's access release, which scripts/e2e/kubescape.sh installs with access.writer=true,
// gives the account the writer role and binding netatlas-writer, so there the account may write too. Kubernetes decides
// at the write, so the test of a read-access refusal deletes that binding for its length and puts it back after.
// No credential is typed here.

/** cart-allow in atlas-b's shop, the same policy up.sh applies in both clusters. */
const ATLAS_B_CART_ALLOW = '/policies/atlas-b/shop/networkpolicies/cart-allow';
const APPLIED = 'Applied. The cluster now has this version.';
const READ_ACCESS_ONLY = "netatlas's account may not change NetworkPolicies in atlas-b: it was given read access only. Apply with your own token.";
const REFUSED_IN_KUBE_SYSTEM = 'netatlas does not apply with its own account in kube-system (apply.refusedNamespaces). Apply with your own token.';

/** The panel's line on netatlas's account, which describes the button that applies with it. */
const NETATLAS_ACCOUNT_LINE = "netatlas's account needs no token: that write uses the rights this install gave netatlas.";
/**
 * What the token field's description says in atlas-a, netatlas's own cluster: the hint, word for word as journey 19
 * reads it, and under it the line naming where a token of your own goes, for a cluster with no address of its own in
 * netatlas's registry.
 */
const TOKEN_FIELD_DESCRIPTION =
  'The write uses your own permissions, so Kubernetes decides whether you may change this policy. The token is used for this one write and is not stored. kubectl create token <account> --duration 15m Your token goes to the API server of the cluster netatlas runs in.';

/** A policy the journey asks netatlas to create in atlas-a's kube-system. It selects no pod, so even made it would change no traffic. */
const REFUSED_POLICY = 'netatlas-e2e-refused';

/** The ServiceAccount the chart makes for the battery's release, netatlas in the namespace netatlas. */
const NETATLAS_IN_ATLAS_A = 'system:serviceaccount:netatlas:netatlas';

/** atlas-b's writer role and binding as the read-access test found them before it deleted the binding; null in every other test. */
let writerObjects: readonly OwnedObject[] | null = null;

// Each test leaves the clusters as it found them, pass or fail: cart-allow in both shops goes back to up.sh's version,
// the policy netatlas must refuse to create in kube-system is deleted should it have been made, and atlas-b's writer
// binding comes back when the read-access test deleted it, even when the steps before fail.
test.afterEach(async () => {
  const deleted = writerObjects;
  writerObjects = null;
  try {
    restoreCartAllow(ATLAS_A);
    restoreCartAllow(ATLAS_B);
    kubectl(ATLAS_A, '--namespace', 'kube-system', 'delete', 'networkpolicy', REFUSED_POLICY, '--ignore-not-found');
    expect([cartAllowIngress(ATLAS_A), cartAllowIngress(ATLAS_B)]).toStrictEqual(['frontend', 'frontend']);
  } finally {
    if (deleted !== null) {
      await restoreWriterObjects(deleted);
      // The binding made again is owned by the manager that owned it, so the access release's next upgrade is not refused.
      const binding = deleted.find((o) => o.kind === 'ClusterRoleBinding');
      expect(fieldManagers(ATLAS_B, null, 'clusterrolebinding/netatlas-writer')).toStrictEqual([binding?.manager]);
    }
  }
});

test("Apply with netatlas's account changes cart-allow in atlas-a's shop", async ({ page }) => {
  await page.goto(CART_ALLOW);
  await allowPodsIn(page, 'app=recommender', '8080');
  await page.getByRole('button', { name: 'Review and save' }).click();
  await page.getByRole('button', { name: 'Apply to cluster' }).click();
  // Before either is picked, the panel says what each uses: its line on netatlas's account describes that button, and
  // the token field's description names where a token of your own would go.
  const asNetatlas = page.getByRole('button', { name: "Apply with netatlas's account" });
  await expect(asNetatlas).toHaveAccessibleDescription(NETATLAS_ACCOUNT_LINE);
  await expect(page.getByLabel('Your Kubernetes token')).toHaveAccessibleDescription(TOKEN_FIELD_DESCRIPTION);
  await asNetatlas.click();

  await expect(page.getByText(APPLIED, { exact: true })).toBeVisible();
  await expect(changesLine(page)).toHaveText('No changes. This is what the cluster has now.');
  expect(cartAllowIngress(ATLAS_A)).toBe('frontend recommender');
});

// Through the route, as any client may send it. The refusal is netatlas's own check: in Kubernetes the account may
// create NetworkPolicies in kube-system too (the last test).
test("netatlas refuses to create a policy with its own account in atlas-a's kube-system, and creates none", async ({ page }) => {
  const answer = await page.request.post('/api/clusters/atlas-a/namespaces/kube-system/networkpolicies', {
    data: { as: 'netatlas', name: REFUSED_POLICY, spec: { podSelector: { matchLabels: { 'netatlas-e2e': 'selects-no-pod' } }, policyTypes: ['Ingress'] } },
  });

  expect([answer.status(), await answer.json()]).toStrictEqual([403, { message: REFUSED_IN_KUBE_SYSTEM }]);
  expect(kubectl(ATLAS_A, '--namespace', 'kube-system', 'get', 'networkpolicy', REFUSED_POLICY, '--ignore-not-found', '-o', 'name')).toBe('');
});

test("Apply with netatlas's account in atlas-b, where that account may only read, writes nothing and says so", async ({ page }) => {
  writerObjects = readWriterObjects();
  kubectl(ATLAS_B, 'delete', 'clusterrolebinding', 'netatlas-writer');
  await expectNetatlasMayUpdatePolicies('no');
  await page.goto(ATLAS_B_CART_ALLOW);
  await allowPodsIn(page, 'app=recommender', '8080');
  await page.getByRole('button', { name: 'Review and save' }).click();
  await page.getByRole('button', { name: 'Apply to cluster' }).click();
  await page.getByRole('button', { name: "Apply with netatlas's account" }).click();

  await expect(page.getByText(READ_ACCESS_ONLY, { exact: true })).toBeVisible();
  expect(cartAllowIngress(ATLAS_B)).toBe('frontend');
});

test("Apply with netatlas's account changes cart-allow in atlas-b's shop", async ({ page }) => {
  await page.goto(ATLAS_B_CART_ALLOW);
  await allowPodsIn(page, 'app=recommender', '8080');
  await page.getByRole('button', { name: 'Review and save' }).click();
  await page.getByRole('button', { name: 'Apply to cluster' }).click();
  await page.getByRole('button', { name: "Apply with netatlas's account" }).click();

  await expect(page.getByText(APPLIED, { exact: true })).toBeVisible();
  await expect(changesLine(page)).toHaveText('No changes. This is what the cluster has now.');
  expect(cartAllowIngress(ATLAS_B)).toBe('frontend recommender');
});

// What the chart grants netatlas's account in its own cluster, asked of Kubernetes: create and update on NetworkPolicies
// in every namespace, kube-system included, never delete, and of Secrets only patch on netatlas-clusters. The battery
// sets login.password, so netatlas makes no password and its Role names no netatlas-login.
test("netatlas's account in atlas-a may create and update NetworkPolicies but never delete one, and may only patch the Secret of the clusters added on the page", () => {
  const QUESTIONS: [string[], string][] = [
    [['create', 'networkpolicies', '--namespace', 'shop'], 'yes'],
    [['create', 'networkpolicies', '--namespace', 'kube-system'], 'yes'],
    [['update', 'networkpolicies', '--namespace', 'shop'], 'yes'],
    [['delete', 'networkpolicies', '--namespace', 'shop'], 'no'],
    [['patch', 'secrets/netatlas-clusters', '--namespace', 'netatlas'], 'yes'],
    [['patch', 'secrets/netatlas-login', '--namespace', 'netatlas'], 'no'],
    [['get', 'secrets', '--namespace', 'netatlas'], 'no'],
    [['list', 'secrets', '--namespace', 'netatlas'], 'no'],
    [['create', 'secrets', '--namespace', 'netatlas'], 'no'],
  ];

  const answers = QUESTIONS.map(([question]) => `${question.join(' ')}: ${canI(ATLAS_A, ...question, '--as', NETATLAS_IN_ATLAS_A)}`);

  expect(answers).toStrictEqual(QUESTIONS.map(([question, answer]) => `${question.join(' ')}: ${answer}`));
});
