import { expect, test } from '@playwright/test';

// atlas-b's results (scripts/e2e/kubescape.sh) give one open workload a critical or high vulnerability;
// atlas-a has no Kubescape. The first Kubescape read runs when netatlas starts and the next 60 s later,
// so the first assertion on each page waits up to 90 s.

test('the Overview names the open and vulnerable first, linked to their findings', async ({ page }) => {
  await page.goto('/');
  const item = page.getByRole('region', { name: 'Open and vulnerable' }).getByRole('listitem');
  await expect(item).toHaveText(['atlas-b: 1 open workload with critical or high vulnerabilities'], { timeout: 90_000 });
  await expect(item.getByRole('link')).toHaveAttribute('href', '/findings/atlas-b?open=1&severity=high&side=vulnerabilities');
  await expect(page.getByRole('complementary').getByRole('heading', { level: 3 }).first()).toHaveText('Open and vulnerable');
});

test('the navigation has Findings, and Kubescape as a data source', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Views' });
  await expect(nav.getByRole('link', { name: 'Findings' })).toBeVisible();
  await expect(nav).toContainText('Kubescape, 1 of 2', { timeout: 90_000 });
});
