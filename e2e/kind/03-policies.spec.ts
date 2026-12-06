import { expect, test } from '@playwright/test';
import { spokenTexts, statusRegions } from './frame';

test('the policy list groups the policies by cluster', async ({ page }) => {
  await page.goto('/policies');

  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['atlas-a', 'atlas-b']);
  await expect(page.getByRole('region', { name: 'atlas-a' }).getByRole('row', { name: /^cart-allow / }).getByRole('cell')).toHaveText(['cart-allow', 'shop', 'NetworkPolicy', 'covers 1 workload']);
});

test('an Istio policy is shown, not edited', async ({ page }) => {
  await page.goto('/policies');
  await page.getByRole('region', { name: 'atlas-b' }).getByRole('link', { name: 'cart-callers', exact: true }).click();

  await expect(page).toHaveURL(/\/policies\/atlas-b\/shop\/authorizationpolicies\/cart-callers$/);
  await expect(page.getByText('Istio AuthorizationPolicy · namespace shop', { exact: true })).toBeVisible();
  await expect(page.getByText('Shown, not edited here.', { exact: true })).toBeVisible();
});

// The header's search keeps the policies whose name, namespace, selector labels or covered workloads hold its words:
// cart-callers alone holds them, and no workload Kubescape suggests a policy for does. atlas-b is read in full, so the
// count is exact. The region speaks a second after the search, so it is read with a waiting assertion.
test("after the header's search for cart-callers on atlas-b, a screen reader hears that 1 policy matches", async ({ page }) => {
  await page.goto('/policies/atlas-b');
  const main = page.getByRole('main');
  // Both seen before the search, so what goes is the search's doing.
  await expect(main.getByRole('link', { name: 'cart-callers', exact: true })).toBeVisible({ timeout: 90_000 });
  await expect(main.getByRole('link', { name: 'cart-allow', exact: true })).toHaveCount(1);
  await page.getByRole('banner').getByRole('searchbox', { name: 'Search', exact: true }).fill('cart-callers');
  await expect(page).toHaveURL(/[?&]q=cart-callers(&|$)/);
  await expect(main.getByRole('link', { name: 'cart-allow', exact: true })).toHaveCount(0);
  await expect.poll(() => spokenTexts(statusRegions(page))).toStrictEqual(['1 policy matches the search.']);
});
