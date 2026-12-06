import { expect, test } from '@playwright/test';
import { dropdownSummary, spokenTexts, statusRegions } from './frame';
import { rowCells } from './tables';
import { deleteUnreadable, writeUnreadable } from './unreadable';

// atlas-b's results are the fixtures scripts/e2e/kubescape.sh writes; atlas-a has no Kubescape. recommender's summary
// is the example the script writes after them, with loaded counts of 8 high and 2 medium; every other summary has no
// loaded list, as a scan without relevancy writes it. The first Kubescape read runs when netatlas starts and the next
// 60 s later, so the first assertion on each page waits up to 90 s. The scan times are read in UTC, as the fixtures
// write them.
test.use({ timezoneId: 'UTC' });

/** What Loaded means, under the Findings table. */
const LOADED_LEGEND = 'Loaded: vulnerabilities in a package with a file at a path the container ran or opened while Kubescape learned it. A package not used then may still be used later.';

/** The reason under the table for a workload whose loaded counts Kubescape did not give. */
const NOT_KNOWN_NOTE = 'not known: Kubescape gave no loaded counts for a container of the workload.';

test('Findings asks for a cluster', async ({ page }) => {
  await page.goto('/findings');
  await expect(page.getByText('Choose a cluster to see its findings.')).toBeVisible();
});

test("atlas-b's workloads with their findings", async ({ page }) => {
  await page.goto('/findings/atlas-b');
  await expect(page.getByText('Kubescape · newest scan 14:53')).toBeVisible({ timeout: 90_000 });
  // Loaded follows the vulnerabilities' scan time: recommender's critical and high in its loaded packages, and postgres's
  // word alone, since its summary names no loaded list.
  await expect(rowCells(page, 'recommender')).toHaveText(['recommender', 'Deployment', 'open', '0', '9', '3', '0', '13:53', '0 · 8', '0', '9', '10', '6', '13:57']);
  await expect(rowCells(page, 'postgres')).toHaveText(['postgres', 'Deployment', '', '0', '0', '0', '0', '13:53', 'not known', '0', '8', '8', '6', '14:53']);
  await expect(rowCells(page, 'cart')).toHaveText(['cart', 'Deployment', '', 'not scanned', 'not scanned', '0', '8', '8', '6', '14:52']);
  // kind's local-path-storage namespace has no NetworkPolicy, so its provisioner is open.
  await expect(rowCells(page, 'local-path-provisioner')).toHaveText(['local-path-provisioner', 'Deployment', 'open', 'not scanned', 'not scanned', 'not scanned']);
  // Under the table, what Loaded means, then the reason for the one unknown state the rows show, said once. No profile
  // of atlas-b still learns, so nothing reads not known yet.
  await expect(page.getByText(LOADED_LEGEND, { exact: true })).toBeVisible();
  await expect(page.getByText(NOT_KNOWN_NOTE, { exact: true })).toHaveCount(1);
  await expect(page.getByText(/^not known yet: /)).toHaveCount(0);
  // The workload's name heads its row, so a screen reader names it with each count.
  await expect(page.getByRole('row', { name: /^recommender\b/ }).getByRole('rowheader')).toHaveText('recommender');
});

test('a filter set with the keyboard keeps the focus on its control', async ({ page }) => {
  await page.goto('/findings/atlas-b');
  const open = page.getByRole('checkbox', { name: 'Open only' });
  await expect(open).toBeVisible({ timeout: 90_000 });
  await open.focus();
  await page.keyboard.press('Space');
  await expect(page).toHaveURL(/[?&]open=1(&|$)/);
  await expect(open).toBeChecked();
  await expect(open).toBeFocused();
  // In a dropdown: Enter opens it, Tab reaches the chosen severity, and the arrow key chooses the next one.
  await dropdownSummary(page, /^Lowest severity: any$/).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowDown');
  await expect(page).toHaveURL(/[?&]severity=low(&|$)/);
  const low = page.getByRole('radio', { name: 'low' });
  await expect(low).toBeChecked();
  await expect(low).toBeFocused();
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });

  test('the Filter button sends the filters', async ({ page }) => {
    // Nothing renders the page again without scripts, so it is loaded until Kubescape's first read shows the filters.
    await expect(async () => {
      await page.goto('/findings/atlas-b');
      await expect(page.getByRole('button', { name: 'Filter' })).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 90_000 });
    await page.getByRole('checkbox', { name: 'Open only' }).check();
    await page.getByRole('button', { name: 'Filter' }).click();
    await expect(page).toHaveURL(/[?&]open=1(&|$)/);
    await expect(page.getByRole('checkbox', { name: 'Open only' })).toBeChecked();
  });
});

test('the link from the Overview keeps the open and vulnerable only', async ({ page }) => {
  await page.goto('/findings/atlas-b?open=1&severity=high&side=vulnerabilities');
  await expect(page.getByRole('link', { name: /^recommender$/ })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('row').filter({ has: page.getByRole('link') })).toHaveCount(1);
});

// Of the workloads with a high vulnerability, recommender alone is open, as the link from the Overview shows. Kubescape
// answers and every result is read before the test of a result netatlas cannot read, so the count is exact. The region
// speaks a second after the filter, so it is read with a waiting assertion.
test('after Open only, a screen reader hears that 1 workload matches', async ({ page }) => {
  await page.goto('/findings/atlas-b?severity=high&side=vulnerabilities');
  const open = page.getByRole('checkbox', { name: 'Open only', exact: true });
  await expect(open).toBeVisible({ timeout: 90_000 });
  await open.click();
  await expect(page).toHaveURL(/[?&]open=1(&|$)/);
  await expect(open).toBeChecked();
  await expect(page.getByRole('row').filter({ has: page.getByRole('link') })).toHaveCount(1);
  await expect.poll(() => spokenTexts(statusRegions(page))).toStrictEqual(['1 workload matches these filters.']);
});

test('Other resources list the RBAC record by its binding', async ({ page }) => {
  await page.goto('/findings/atlas-b?tab=other');
  await expect(rowCells(page, 'ServiceAccount')).toHaveText(['ServiceAccount', 'istio-system', 'istiod', 'role istio-system/istiod, binding istio-system/istiod', '0', '1', '3', '0', '13:49'], {
    timeout: 90_000,
  });
});

// After the tests of atlas-b's figures: while the record is there, recommender's vulnerabilities say cannot read,
// and after it is deleted the next Kubescape read, up to 60 s later, puts them back.
test('a result netatlas cannot read is listed with its reason, and its row and its container say cannot read', async ({ page }) => {
  test.setTimeout(180_000);
  writeUnreadable();
  try {
    await page.goto('/findings/atlas-b');
    const banner = page.getByText("netatlas could not read 1 of Kubescape's results, so it is not counted.");
    await expect(banner).toBeVisible({ timeout: 90_000 });
    await page.getByText('Which results, and why').click();
    await expect(page.getByText('shop/deployment-recommender-app-unreadable (vulnerabilities): it has no kubescape.io/timestamp annotation in seconds')).toBeVisible();
    await expect(page.getByRole('link', { name: 'When Kubescape cannot be read' })).toHaveAttribute('href', 'https://netatlas.dev/docs/findings.html#when-kubescape-cannot-be-read');
    // Loaded is read from the same result, so it cannot be read either.
    await expect(rowCells(page, 'recommender')).toHaveText(['recommender', 'Deployment', 'open', 'cannot read', 'cannot read', '0', '9', '10', '6', '13:57']);
    await page.goto('/workloads/atlas-b/shop/Deployment/recommender/findings');
    await expect(page.getByRole('region', { name: 'Containers', exact: true }).getByText('cannot read')).toBeVisible();
  } finally {
    deleteUnreadable();
  }
});

test('atlas-a says Kubescape is not installed', async ({ page }) => {
  await page.goto('/findings/atlas-a');
  await expect(page.getByText('Kubescape is not installed in this cluster')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('link', { name: 'How to install Kubescape for netatlas' })).toHaveAttribute('href', 'https://netatlas.dev/docs/findings.html#install-kubescape');
});
