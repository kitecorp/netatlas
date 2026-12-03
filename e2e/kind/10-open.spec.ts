import { expect, test } from '@playwright/test';
import { drawnTextsOf } from './lines';
import { applyRecommenderDeny, deleteRecommenderDeny } from './recommender-deny';

// recommender-deny is recommender's only Istio policy, a DENY policy, so recommender stays open (recommender-deny.ts).
test.beforeAll(() => {
  applyRecommenderDeny();
});

test.afterAll(() => {
  deleteRecommenderDeny();
});

test('a workload only a DENY policy selects stays open on the map, its panel and the Overview', async ({ page }) => {
  await page.goto('/map/atlas-b');
  const node = page.getByRole('link', { name: /^recommender\b/ });
  // The reader sees the new policy a moment after it is applied. The mark is read as drawn, on its three lines.
  await expect
    .poll(() => drawnTextsOf(node), { timeout: 30_000 })
    .toEqual(expect.arrayContaining([['any caller recommender-deny does not refuse', ['any caller', 'recommender-deny does', 'not refuse']]]));
  await node.click();
  await expect(
    page.getByText('Open: no NetworkPolicy restricts who may call it, and no ALLOW AuthorizationPolicy selects it, so Istio lets in every request that recommender-deny does not refuse.'),
  ).toBeVisible();

  await page.goto('/');
  // atlas-b's 9 policies and this one; its 12 open workloads of 01-overview.spec.ts, recommender among them, where
  // counting the workloads no policy selects would give 11. The first cell holds atlas-b's name and, under it, Remove,
  // read as drawn, as journey 01 reads it.
  await expect(page.getByRole('row', { name: /^atlas-b/ }).getByRole('cell')).toHaveText(
    ['atlas-b Remove', '1.37', '19', '10', '12', 'none found: policies may not be enforced', 'sidecars', '0 · 9', '0 · 25', /^\d+ s ago$/],
    { useInnerText: true },
  );
});
