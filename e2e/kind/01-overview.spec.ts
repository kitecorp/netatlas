import { expect, test } from '@playwright/test';
import { spokenTexts, statusRegions } from './frame';
import { linesOf } from './lines';
import { WIDE } from './map';

// Each cluster runs the 6 shop workloads plus kind's own (coredns, kube-proxy, kindnet,
// local-path-provisioner and the 4 control-plane pods), and netatlas in atlas-a or istiod in atlas-b:
// 15 workloads. The shop's 5 NetworkPolicies select 5 of them. In atlas-a the chart's own NetworkPolicy,
// netatlas/netatlas, selects netatlas too, so atlas-a has 6 policies and 9 open workloads. atlas-b also runs
// the traffic namespace's client and server, Istio's sample Prometheus and Kubescape's storage, 19 workloads,
// and has the NetworkPolicies server-allow and storage (Kubescape's chart restricts who may call storage) and
// the 2 AuthorizationPolicies: 9 policies, with 12 open workloads, which no NetworkPolicy and no ALLOW
// AuthorizationPolicy restricts who may call. kind's own enforcer is not one netatlas names. atlas-a has no
// Kubescape; atlas-b's results (scripts/e2e/kubescape.sh) count 0 critical and 9 high vulnerabilities and
// 0 critical and 25 high failed controls in its workloads. The first Kubescape read can take up to 90 s.
const UPDATED = /^\d+ s ago$/;

// atlas-b is added on the page (global setup), so its first cell holds its name and, under it, Remove; atlas-a's, which
// the values list, holds only its name. Remove's dialog sits in that cell, closed. The cells are read as drawn
// (innerText), which leaves out what a closed dialog holds; the name and Remove are drawn on lines of their own, and the
// comparison reads the line break between them as one space.
test('the overview lists both clusters with their counts', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('row', { name: /^atlas-a/ }).getByRole('cell')).toHaveText(
    ['atlas-a', '1.37', '15', '6', '9', 'none found: policies may not be enforced', 'none', 'Kubescape is not installed', UPDATED],
    { timeout: 90_000, useInnerText: true },
  );
  await expect(page.getByRole('row', { name: /^atlas-b/ }).getByRole('cell')).toHaveText(
    ['atlas-b Remove', '1.37', '19', '9', '12', 'none found: policies may not be enforced', 'sidecars', '0 · 9', '0 · 25', UPDATED],
    { timeout: 90_000, useInnerText: true },
  );
});

// A row's actions sit in its first cell, under the cluster's name, so they take no column of their own: the head names
// the ten columns of the data, and a header left for actions, even one hidden from sight, makes eleven. The headers are
// read as drawn (innerText): each findings header draws `critical · high` on a line of its own, and the comparison reads
// that line break as one space. The actions are found by role in the first cell. Remove is in the first HTML, so finding
// it on atlas-b's row shows the actions were drawn before atlas-a's cell is read for none.
test("the table has ten columns, and a row's actions sit in its first cell: Remove on atlas-b's, none on atlas-a's", async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('region', { name: 'Clusters' }).getByRole('columnheader')).toHaveText(
    [
      'Cluster',
      'Kubernetes',
      'Workloads',
      'Policies',
      'Open',
      'Policies enforced by',
      'Istio',
      'Vulnerabilities in workloads critical · high',
      'Failed controls in workloads critical · high',
      'Updated',
    ],
    { useInnerText: true },
  );
  await expect(page.getByRole('row', { name: /^atlas-b / }).getByRole('cell').first().getByRole('button', { name: 'Remove atlas-b', exact: true })).toHaveCount(1);
  await expect(page.getByRole('row', { name: /^atlas-a / }).getByRole('cell').first().getByRole('button')).toHaveCount(0);
});

test('the overview says where policies may do nothing', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('region', { name: 'Policies not enforced' }).getByRole('listitem')).toHaveText([
    'atlas-a has 6 NetworkPolicies, but no enforcer was found, so they may do nothing.',
    'atlas-b has 7 NetworkPolicies, but no enforcer was found, so they may do nothing.',
  ]);
});

test('at 1440 by 900 every cluster name in the table is on one line', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/');
  // The other cells' texts share the table's width with the names, so the lines are counted once both rows hold their data.
  // Each row's Updated cell, its last, is read by its position: atlas-a's findings take one cell where atlas-b's take two.
  for (const [cluster, updated] of [
    [/^atlas-a/, 8],
    [/^atlas-b/, 9],
  ] as const) {
    await expect(page.getByRole('row', { name: cluster }).getByRole('cell').nth(updated)).toHaveText(UPDATED, { timeout: 30_000 });
  }

  // A cluster's name is the one link in its row. The section's Add cluster link sits beside its heading, outside the
  // table, so only the links in the table's rows are read.
  expect(await linesOf(page.getByRole('region', { name: 'Clusters' }).getByRole('row').getByRole('link'))).toStrictEqual([
    ['atlas-a', 1],
    ['atlas-b', 1],
  ]);
});

// The README's overview picture is the first screen of this window, which shows no sideways scroll: a control the table
// has to be scrolled to is cut off in it.
test("at 1440 by 900 the table does not scroll sideways and atlas-b's Remove is whole in view", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/');
  // The table is measured once its rows hold what the picture shows: atlas-b's findings read, as two cells where they were
  // one while Kubescape was being read, atlas-a's saying Kubescape is not installed, and each Updated cell a count of
  // seconds rather than a reading in progress. After that the cells keep their texts: the battery's counts and findings
  // stay as they are, and only the Updated seconds move, by a digit.
  for (const [cluster, findings, updated] of [
    [/^atlas-a /, 'Kubescape is not installed', 8],
    [/^atlas-b /, '0 · 9', 9],
  ] as const) {
    const cells = page.getByRole('row', { name: cluster }).getByRole('cell');
    await expect(cells.nth(7)).toHaveText(findings, { timeout: 90_000 });
    await expect(cells.nth(updated)).toHaveText(UPDATED, { timeout: 30_000 });
  }

  // The table scrolls sideways inside a box of its own, a div with no role, so the box is reached from the table, which is
  // its child. Until the page's fonts load, a fallback face sets the text at other widths. Soft, so that a red run also
  // says how much of Remove shows.
  const table = page.getByRole('region', { name: 'Clusters' }).getByRole('table');
  await expect
    .soft.poll(
      () =>
        table.evaluate(async (t) => {
          await document.fonts.ready;
          const box = t.parentElement;
          return box === null ? Number.NaN : box.scrollWidth - box.clientWidth;
        }),
      { message: 'how many pixels the cluster table is wider than the box it scrolls in, at 1440 by 900' },
    )
    .toBe(0);

  const remove = page.getByRole('row', { name: /^atlas-b / }).getByRole('button', { name: 'Remove atlas-b', exact: true });
  await expect(remove).toBeVisible();
  // Read once, only for the failure message, which then says in pixels where Remove is: toBeInViewport itself reports only
  // the share of Remove in view. The waits above leave the table as it stays.
  const [drawn, boxRight] = await Promise.all([remove.boundingBox(), table.evaluate((t) => t.parentElement?.getBoundingClientRect().right ?? Number.NaN)]);
  const seen =
    drawn === null
      ? 'Remove has no box'
      : `Remove is drawn at x ${Math.round(drawn.x)} to ${Math.round(drawn.x + drawn.width)} and y ${Math.round(drawn.y)} to ${Math.round(drawn.y + drawn.height)} px`;
  // toBeInViewport reads an IntersectionObserver's ratio, which leaves out the part any box around Remove cuts off,
  // the table's box among them, as well as the part outside the window.
  await expect(remove, `Remove atlas-b whole in the 1440 by 900 window and in the table's box, whose right edge is at x ${Math.round(boxRight)} px; ${seen}`).toBeInViewport({
    ratio: 1,
  });
});

// The header's search keeps the clusters whose name, workloads or policies hold its words: both clusters' names hold
// atlas, so none is left out and the count is exact. The region speaks a second after the search, so it is read with a
// waiting assertion.
test("after the header's search for atlas, a screen reader hears that 2 clusters match", async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('row', { name: /^atlas-b/ })).toBeVisible({ timeout: 90_000 });
  await page.getByRole('banner').getByRole('searchbox', { name: 'Search', exact: true }).fill('atlas');
  await expect(page).toHaveURL(/[?&]q=atlas(&|$)/);
  await expect.poll(() => spokenTexts(statusRegions(page))).toStrictEqual(['2 clusters match the search.']);
});
