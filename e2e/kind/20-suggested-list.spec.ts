import { expect, test } from '@playwright/test';

// atlas-b runs three workloads Kubescape has records of, from the profiles scripts/e2e/kubescape.sh writes: shop's
// recommender and traffic's client, which no policy restricts the callers of, and traffic's server, which server-allow
// restricts (e2e/manifests/traffic-policies.yaml). late's records name a workload atlas-b does not run, so it has no
// row. netatlas reads the profiles when it starts and every 5 minutes after, so the first assertion waits up to 90 s.

/** Each row's workload and the page of its suggestion: the open workloads first, then the others, each by namespace and name. */
const SUGGESTED = [
  ['shop / recommender', '/policies/atlas-b/shop/suggested/deployment/recommender'],
  ['traffic / client', '/policies/atlas-b/traffic/suggested/deployment/client'],
  ['traffic / server', '/policies/atlas-b/traffic/suggested/deployment/server'],
] as const;

test("atlas-b's Policies view lists the policies Kubescape suggests, open workloads first, each linking to its page", async ({ page }) => {
  await page.goto('/policies/atlas-b');
  const section = page.getByRole('region', { name: 'Suggested by Kubescape', exact: true });
  // The header row holds no link.
  const rows = section.getByRole('row').filter({ has: page.getByRole('link') });
  await expect(rows).toHaveCount(SUGGESTED.length, { timeout: 90_000 });
  for (const [i, [workload, href]] of SUGGESTED.entries()) {
    await expect(rows.nth(i).getByRole('cell').first()).toHaveText(workload);
    await expect(rows.nth(i).getByRole('link')).toHaveAttribute('href', href);
  }
  await rows.nth(1).getByRole('link').click();
  await expect(page.getByRole('heading', { name: 'Suggested NetworkPolicy for traffic / client', exact: true })).toBeVisible();
});
