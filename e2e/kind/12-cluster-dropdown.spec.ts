import { expect, test } from '@playwright/test';

// kitecorp/netatlas#10: the cluster dropdown sits in the side menu under the name, and the header has none.

test('the cluster dropdown is in the side menu under the name, and the header has none', async ({ page }) => {
  await page.goto('/map');
  const nav = page.getByRole('navigation', { name: 'Views' });
  await expect(nav.locator('summary')).toHaveText('All clusters');
  // Its text is a cluster's name only, so a screen reader is told that it picks the cluster.
  await expect(nav.locator('summary')).toHaveAccessibleName('Cluster: All clusters');
  await expect(page.locator('header')).not.toContainText('Cluster:');
  await nav.locator('summary').click();
  const clusters = nav.getByRole('list', { name: 'Clusters' }).getByRole('link');
  await expect(clusters).toHaveText(['All clusters', 'atlas-a', 'atlas-b']);
  await clusters.nth(2).click();
  await expect(page).toHaveURL(/\/map\/atlas-b$/);
  await expect(nav.locator('summary')).toHaveText('atlas-b');
  await expect(nav.locator('summary')).toHaveAccessibleName('Cluster: atlas-b');
});
