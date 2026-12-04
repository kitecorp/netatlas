import { expect, test } from '@playwright/test';

// atlas-b's results are the fixtures scripts/e2e/kubescape.sh writes. Istio's image list
// (docker.io-istio-proxyv2-1.32.0-a688d0) is not among them, so both of recommender's Istio containers have
// no details; cart has a configuration summary and no full scan. The first Kubescape read runs when netatlas
// starts and the next 60 s later, so the first assertion on each page waits up to 90 s.
test.use({ timezoneId: 'UTC' });

test("recommender's vulnerabilities, controls and Istio's containers", async ({ page }) => {
  await page.goto('/findings/atlas-b');
  await page.getByRole('link', { name: /^recommender$/ }).click({ timeout: 90_000 });
  // A workload's findings are the Findings tab of its own page, under Workloads.
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/shop\/Deployment\/recommender\/findings$/);
  // The header's Workloads is the page's one h1, and the workload's name heads the rest.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workloads');
  await expect(page.getByRole('heading', { level: 2, name: 'recommender' })).toBeVisible();
  await expect(page.getByRole('row', { name: /^CVE-2026-78661\b/ }).getByRole('cell')).toHaveText(['CVE-2026-78661', 'High', 'golang.org/x/net', 'v0.61.0', '0.62.0']);
  await expect(page.getByText('12 of 12, most severe first')).toBeVisible();
  const c4 = page.getByRole('row', { name: /^C-0004\b/ });
  await expect(c4).toContainText('spec.template.spec.containers[0].resources.limits.memory');
  await expect(c4.getByRole('link', { name: 'C-0004' })).toHaveAttribute('href', 'https://kubescape.io/docs/controls/c-0004/');
  await expect(page.getByRole('row', { name: /^C-0236\b/ })).toContainText('no path to fix given');
  await expect(page.getByRole('row', { name: /^C-0211\b/ })).toContainText('8 more paths');
  await expect(page.getByText('Show the other 16: 10 medium, 6 low')).toBeVisible();
  await expect(page.getByRole('region', { name: "Istio's containers" }).getByText('Details not available')).toHaveCount(2);
  // The paths beyond the first two open in place: the third of C-0211's ten, as the full scan writes them.
  const c211 = page.getByRole('row', { name: /^C-0211\b/ });
  await c211.getByText('8 more paths').click();
  await expect(c211.getByText('spec.template.spec.containers[0].securityContext.runAsGroup')).toBeVisible();
  // Every match in fortio's list is fixed, so Has a fix keeps all 12; the link then reads Show all, which leads back.
  await page.getByRole('link', { name: 'Has a fix' }).click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/shop\/Deployment\/recommender\/findings\?fixed=1$/);
  await expect(page.getByText('12 of 12, most severe first')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Has a fix' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Show all' }).click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/shop\/Deployment\/recommender\/findings$/);
  await expect(page.getByRole('row', { name: /^CVE-/ })).toHaveCount(12);
});

test('postgres, a real zero, says no vulnerability was found', async ({ page }) => {
  await page.goto('/workloads/atlas-b/payments/Deployment/postgres/findings');
  await expect(page.getByText('0 critical 0 high 0 medium 0 low 0 other')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText('No vulnerabilities found in this image.')).toBeVisible();
});

test("cart's full scan is not stored, so the page names the setting", async ({ page }) => {
  await page.goto('/workloads/atlas-b/shop/Deployment/cart/findings');
  // Its own containers only: the Vulnerabilities figure says not scanned too.
  await expect(page.getByRole('region', { name: 'Containers', exact: true }).getByText('not scanned')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/capabilities\.continuousScan: enable/)).toBeVisible();
  await expect(page.getByRole('row', { name: /^C-0004\b/ }).getByRole('link', { name: 'C-0004' })).toHaveAttribute('href', 'https://kubescape.io/docs/controls/c-0004/');
});
