import { expect, test, type Locator } from '@playwright/test';
import { applyRecommenderDeny, deleteRecommenderDeny } from './recommender-deny';
import { FIGURES_WAIT } from './traffic';

// atlas-b's results are the fixtures scripts/e2e/kubescape.sh writes: recommender, which no policy selects, has
// 9 high vulnerabilities in its own container and 9 high failed controls. The first Kubescape read runs when
// netatlas starts and the next 60 s later, so the first assertion waits up to 90 s.
test('the Policy map marks the open and vulnerable, and its panel shows the findings', async ({ page }) => {
  await page.goto('/map/atlas-b');
  const node = page.getByRole('link', { name: /^recommender\b/ });
  await expect(node).toContainText('open and vulnerable', { timeout: 90_000 });
  await expect(page.getByText('open and vulnerable: open, with critical or high vulnerabilities in its own containers')).toBeVisible();
  await node.click();
  const block = page.getByRole('region', { name: 'Findings' });
  await expect(block).toContainText('Vulnerabilities: 0 critical, 9 high');
  await expect(block).toContainText('Failed controls: 0 critical, 9 high');
  await expect(block.getByRole('link', { name: 'All findings of recommender' })).toHaveAttribute('href', '/findings/atlas-b/shop/Deployment/recommender');
});

// atlas-a has no Kubescape, so no workload can carry the mark, and both legends say why instead of explaining it.
test("atlas-a's legends say why no workload is marked open and vulnerable", async ({ page }) => {
  for (const view of ['map', 'traffic']) {
    await page.goto(`/${view}/atlas-a`);
    await expect(page.getByText('No workload is marked open and vulnerable: Kubescape is not installed in this cluster.')).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText('open and vulnerable: open, with critical or high vulnerabilities in its own containers')).toHaveCount(0);
  }
});

test('the Traffic map carries the same mark, and every line on it lies inside its box', async ({ page }) => {
  await page.goto('/traffic/atlas-b');
  // The Traffic map's boxes are neither links nor labelled; recommender is atlas-b's one open and vulnerable workload.
  const map = page.getByRole('application', { name: 'Traffic map of atlas-b', exact: true });
  await expect(map.getByText('open and vulnerable', { exact: true })).toHaveCount(1, { timeout: FIGURES_WAIT });
  // The Traffic map draws the Policy map's layout with other lines under the names, so each box must hold the
  // lines of both. Its boxes are not links: each is the element around a name.
  const boxes = await map.locator('xpath=.//b/..').all();
  const names = await Promise.all(boxes.map((box) => box.locator('xpath=./b').innerText()));
  expect(names).toEqual(
    expect.arrayContaining(['client', 'server', 'local-path-provisioner', 'storage', 'gateway', 'frontend', 'cart', 'recommender', 'api', 'postgres', 'Internet']),
  );
  const outside: string[] = [];
  for (const box of boxes) outside.push(...(await linesOutside(box)));
  expect(outside).toStrictEqual([]);
});

/**
 * Each line of a box (its name, the line under it, each mark) that runs over the box's edges by more than 1 px, with
 * by how much. The box and its lines are measured in one step in the page: the map may be fitted to its box after the
 * marks show, and that moves and scales every box, so a box read before the fit and its lines read after it differed
 * by up to 111 px though nothing ran over (measured on the Traffic map's first box).
 */
async function linesOutside(box: Locator): Promise<string[]> {
  return box.evaluate((outer) => {
    const o = outer.getBoundingClientRect();
    if (o.width === 0 && o.height === 0) return [`${outer.textContent}: not drawn`];
    const out: string[] = [];
    for (const line of Array.from(outer.children)) {
      const b = line.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      const over = Math.max(o.left - b.left, o.top - b.top, b.right - o.right, b.bottom - o.bottom);
      if (over > 1) out.push(`${line.textContent}: ${Math.ceil(over)} px over`);
    }
    return out;
  });
}

// recommender-deny gives recommender three marks: the one caller its DENY policy leaves, its open egress, and
// the open and vulnerable mark.
test('every line of every box on the Policy map lies inside its box, three marks included', async ({ page }) => {
  applyRecommenderDeny();
  try {
    await page.goto('/map/atlas-b');
    const map = page.getByRole('application', { name: 'Policy map of atlas-b', exact: true });
    const recommender = map.getByRole('link', { name: /^recommender\b/ });
    await expect(recommender).toContainText('open and vulnerable', { timeout: 90_000 });
    await expect(recommender).toContainText('any caller recommender-deny does not refuse', { timeout: 30_000 });
    const boxes = await map.getByRole('link').filter({ hasNotText: 'React Flow' }).all();
    // The 10 workloads of the namespaces shown and the Internet: a list of none would pass with nothing measured.
    expect(boxes.length).toBe(11);
    const outside: string[] = [];
    for (const box of boxes) outside.push(...(await linesOutside(box)));
    expect(outside).toStrictEqual([]);
  } finally {
    deleteRecommenderDeny();
  }
});
