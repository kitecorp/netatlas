import { expect, test } from '@playwright/test';
import { clusterPickerSummary } from './frame';

// kitecorp/netatlas#10: the cluster dropdown sits in the side menu under the name, and the header has none.

test('the cluster dropdown is in the side menu under the name, and the header has none', async ({ page }) => {
  await page.goto('/map');
  const nav = page.getByRole('navigation', { name: 'Views' });
  await expect(clusterPickerSummary(page)).toHaveText('All clusters');
  // Its text is a cluster's name only, so a screen reader is told that it picks the cluster.
  await expect(clusterPickerSummary(page)).toHaveAccessibleName('Cluster: All clusters');
  await expect(page.locator('header')).not.toContainText('Cluster:');
  await clusterPickerSummary(page).click();
  const clusters = nav.getByRole('list', { name: 'Clusters' }).getByRole('link');
  await expect(clusters).toHaveText(['All clusters', 'atlas-a', 'atlas-b']);
  await clusters.nth(2).click();
  await expect(page).toHaveURL(/\/map\/atlas-b$/);
  await expect(clusterPickerSummary(page)).toHaveText('atlas-b');
  await expect(clusterPickerSummary(page)).toHaveAccessibleName('Cluster: atlas-b');
});
