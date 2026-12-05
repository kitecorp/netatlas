import { expect, test, type Page } from '@playwright/test';
import { allowPodsIn, CART_ALLOW, changesLine } from './editor';

// What Copy YAML copies after the recommender rule is added: cart-allow as the cluster has it, without
// the fields the server keeps for itself, and the new rule after the frontend one. Its last egress rule lets cart's
// sidecar reach istiod, which gives it its certificate and configuration on port 15012.
const YAML = `apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: cart-allow
  namespace: shop
spec:
  podSelector:
    matchLabels:
      app: cart
  policyTypes:
    - Ingress
    - Egress
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app: frontend
      ports:
        - port: 8080
          protocol: TCP
    - from:
        - podSelector:
            matchLabels:
              app: recommender
      ports:
        - port: 8080
          protocol: TCP
  egress:
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: payments
          podSelector:
            matchLabels:
              app: api
      ports:
        - port: 8443
          protocol: TCP
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: kube-system
          podSelector:
            matchLabels:
              k8s-app: kube-dns
      ports:
        - port: 53
          protocol: UDP
        - port: 53
          protocol: TCP
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: istio-system
          podSelector:
            matchLabels:
              app: istiod
      ports:
        - port: 15012
          protocol: TCP
`;

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test('the editor drafts a change, shows it as lines, and copies it as YAML', async ({ page }) => {
  await page.goto(CART_ALLOW);
  await expect(changesLine(page)).toHaveText('No changes. This is what the cluster has now.');

  const callsIn = page.getByRole('button', { name: /^Calls in are/ });
  await callsIn.click();
  await expect(changesLine(page)).toHaveText('9 lines changed, not saved');

  await callsIn.click();
  await allowPodsIn(page, 'app=recommender', '8080');
  await expect(changesLine(page)).toHaveText('7 lines changed, not saved');

  await page.getByRole('button', { name: 'Review and save' }).click();
  await page.getByRole('button', { name: 'Copy YAML' }).click();
  await expect(page.getByText("Copied. Paste it over the policy's file in git.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(YAML);
});

/** The policy picker in the header, whose summary names the policy the page shows. */
const policySummary = (page: Page) => page.locator('summary').filter({ hasText: /^shop \/ cart-allow$/ });

// A dropdown left open behind the rule form: the keyboard opens the form with no press, so nothing closed the dropdown
// on the way. An open dialog keeps Escape, so the first Escape closes the form as it does with no dropdown open, and the
// focus goes back to the Add rule button that opened it; the dropdown is left as it was, and a second Escape closes it.
test('the first Escape closes the rule form and leaves the policy picker open behind it, and the second closes the picker', async ({ page }) => {
  await page.goto(CART_ALLOW);
  const picker = policySummary(page).locator('xpath=ancestor::details[1]');
  await policySummary(page).click();
  await expect(picker).toHaveAttribute('open', '');
  const addRule = page.getByRole('button', { name: 'Add rule: calls in from namespace shop' });
  await addRule.press('Enter');
  await page.getByRole('button', { name: /^Pods with labels/ }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Pods with labels' });
  await expect(dialog.getByLabel('Pod labels')).toBeFocused();
  await expect(picker).toHaveAttribute('open', '');

  await page.keyboard.press('Escape');

  await expect(dialog).toHaveCount(0);
  await expect(addRule).toBeFocused();
  await expect(picker).toHaveAttribute('open', '');

  await page.keyboard.press('Escape');

  await expect(picker).not.toHaveAttribute('open');
});
