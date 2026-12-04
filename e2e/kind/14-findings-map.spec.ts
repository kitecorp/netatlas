import { expect, test, type Locator } from '@playwright/test';
import { drawnLinesOf, drawnTextsOf } from './lines';
import { applyRecommenderDeny, deleteRecommenderDeny } from './recommender-deny';
import { FIGURES_WAIT } from './traffic';

// atlas-b's results are the fixtures scripts/e2e/kubescape.sh writes: recommender, which no policy selects, has
// 9 high vulnerabilities in its own container and 9 high failed controls. The first Kubescape read runs when
// netatlas starts and the next 60 s later, so the first assertion waits up to 90 s.
test('the Policy map marks the open and vulnerable, and its panel shows the findings', async ({ page }) => {
  await page.goto('/map/atlas-b');
  const node = page.getByRole('link', { name: /^recommender\b/ });
  // The mark as drawn, not the box's whole text, which assistive technology reads.
  await expect.poll(() => drawnTextsOf(node), { timeout: 90_000 }).toEqual(expect.arrayContaining([['open and vulnerable', ['open and vulnerable']]]));
  // A screen reader hears the mark too: the name is read from Chromium's accessibility tree.
  await expect(node).toHaveAccessibleName('recommender 1 pod · no policy open and vulnerable');
  await expect(page.getByText('open and vulnerable: open, with critical or high vulnerabilities in its own containers')).toBeVisible();
  await node.click();
  const block = page.getByRole('region', { name: 'Findings' });
  await expect(block).toContainText('Vulnerabilities: 0 critical, 9 high');
  await expect(block).toContainText('Failed controls: 0 critical, 9 high');
  await expect(block.getByRole('link', { name: 'All findings of recommender' })).toHaveAttribute('href', '/workloads/atlas-b/shop/Deployment/recommender/findings');
});

// atlas-a has no Kubescape, so no workload can carry the mark, and both legends say why instead of explaining it.
test("atlas-a's legends say why no workload is marked open and vulnerable", async ({ page }) => {
  for (const view of ['map', 'traffic']) {
    await page.goto(`/${view}/atlas-a`);
    await expect(page.getByText('No workload is marked open and vulnerable: Kubescape is not installed in this cluster.')).toBeVisible({ timeout: 90_000 });
    await expect(page.getByText('open and vulnerable: open, with critical or high vulnerabilities in its own containers')).toHaveCount(0);
  }
});

test('the Traffic map carries the same mark, every line on it lies inside its box, and a long name is drawn on the lines the model gives it', async ({ page }) => {
  await page.goto('/traffic/atlas-b');
  // The mark is found by its drawn words: recommender is atlas-b's one open and vulnerable workload.
  const map = page.getByRole('application', { name: 'Traffic map of atlas-b', exact: true });
  await expect(map.getByText('open and vulnerable', { exact: true })).toHaveCount(1, { timeout: FIGURES_WAIT });
  // The Traffic map draws the Policy map's boxes, sized for the lines of both maps, with other lines under the names,
  // so each box must hold the lines of both. Each box is the element around a name: the link that chooses its workload.
  const boxes = await map.locator('xpath=.//b/..').all();
  const names = await Promise.all(boxes.map((box) => box.locator('xpath=./b').textContent()));
  expect(names).toEqual(
    expect.arrayContaining(['client', 'server', 'local-path-provisioner', 'storage', 'gateway', 'frontend', 'cart', 'recommender', 'api', 'postgres', 'Internet']),
  );
  // local-path-provisioner, 22 characters, one more than a line holds: its name is drawn on the two lines the model
  // gives it (boxText), and its box, with two lines under the name here, holds them all. A box one line short reads
  // 1 px over, two lines short 9 (measured on a page with the app's styles and font).
  const longName = map.locator('xpath=.//b/..').filter({ hasText: /^local-path-provisioner/ });
  expect(await drawnLinesOf(longName.locator('xpath=./b'))).toStrictEqual([['local-path-provisioner', ['local-path-', 'provisioner']]]);
  expect(await longName.evaluate((box) => ({ overHeight: box.scrollHeight - box.clientHeight, overWidth: box.scrollWidth - box.clientWidth }))).toStrictEqual({ overHeight: 0, overWidth: 0 });
  // Its drawn lines are blocks, so a screen reader would hear `local-path- provisioner`: the box gives its whole text
  // once, as the accessibility tree reads it, as the name of its link, which chooses the workload through `w`.
  await expect(longName).toMatchAriaSnapshot(`
    - link "local-path-provisioner 1 pod · not in the mesh · open":
      - /url: /traffic/atlas-b?w=local-path-storage%2FDeployment%2Flocal-path-provisioner
  `);
  const outside: string[] = [];
  for (const box of boxes) outside.push(...(await linesOutside(box)));
  expect(outside).toStrictEqual([]);
});

/**
 * Each line of a box (its name, the line under it, each mark) that runs over the box's edges by more than 1 px, with
 * by how much. The box and its lines are measured in one step in the page: the map may be fitted to its box after the
 * marks show, and that moves and scales every box, so a box read before the fit and its lines read after it differed
 * by up to 111 px though nothing ran over (measured on the Traffic map's first box). Each line is measured by what it
 * draws, a Range around its text: a line that does not wrap runs out of the element that holds it sideways without
 * making that element wider. The drawn lines are the ones the box hides from assistive technology, which hears its
 * whole text once instead; a box with none fails the read.
 */
async function linesOutside(box: Locator): Promise<string[]> {
  return box.evaluate((outer) => {
    const o = outer.getBoundingClientRect();
    if (o.width === 0 && o.height === 0) return [`${outer.textContent}: not drawn`];
    const drawn = Array.from(outer.querySelectorAll(':scope > [aria-hidden="true"]'));
    if (!drawn.length) return [`${outer.textContent}: no drawn line found`];
    const out: string[] = [];
    for (const line of drawn) {
      const range = document.createRange();
      range.selectNodeContents(line);
      const b = range.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      const over = Math.max(o.left - b.left, o.top - b.top, b.right - o.right, b.bottom - o.bottom);
      if (over > 1) out.push(`${line.textContent}: ${Math.ceil(over)} px over`);
    }
    return out;
  });
}

// recommender-deny gives recommender three marks: the one caller its DENY policy leaves, its open egress, and
// the open and vulnerable mark.
test('every line of every box on the Policy map lies inside its box, three marks included, and a box is named by its whole text', async ({ page }) => {
  applyRecommenderDeny();
  try {
    await page.goto('/map/atlas-b');
    const map = page.getByRole('application', { name: 'Policy map of atlas-b', exact: true });
    const recommender = map.getByRole('link', { name: /^recommender\b/ });
    await expect.poll(() => drawnTextsOf(recommender), { timeout: 90_000 }).toEqual(expect.arrayContaining([['open and vulnerable', ['open and vulnerable']]]));
    await expect
      .poll(() => drawnTextsOf(recommender), { timeout: 30_000 })
      .toEqual(expect.arrayContaining([['any caller recommender-deny does not refuse', ['any caller', 'recommender-deny does', 'not refuse']]]));
    const boxes = await map.getByRole('link').filter({ hasNotText: 'React Flow' }).all();
    // The 10 workloads of the namespaces shown and the Internet: a list of none would pass with nothing measured.
    expect(boxes.length).toBe(11);
    const outside: string[] = [];
    for (const box of boxes) outside.push(...(await linesOutside(box)));
    expect(outside).toStrictEqual([]);
    // A box draws its name on lines of its own, and its link is still named by its whole text, as a screen reader
    // reads it: local-path-provisioner, whose name takes two lines, by its name and the line under it joined by one
    // space, the name its link had before its name was drawn on lines (read in Chromium's accessibility tree).
    await expect(map.getByRole('link', { name: 'local-path-provisioner 1 pod · no policy', exact: true })).toHaveCount(1);
  } finally {
    deleteRecommenderDeny();
  }
});
