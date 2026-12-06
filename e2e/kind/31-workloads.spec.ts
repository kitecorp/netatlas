import { expect, test, type Page } from '@playwright/test';
import { drawnText } from './frame';
import { rowCells } from './tables';

// atlas-b's results are the fixtures scripts/e2e/kubescape.sh writes, its records the container profiles the script
// writes from src/model/fixtures/kubescape/; atlas-a has no Kubescape. The first Kubescape read runs when netatlas
// starts and the next 60 s later, so the first assertion on each page waits up to 90 s.

/** How long a page waits for netatlas's first read of Kubescape after an install, as the findings journeys wait. */
const KUBESCAPE_WAIT = 90_000;

/** The table of one cluster's workloads. */
const workloads = (page: Page, cluster: string) => page.getByRole('region', { name: `Workloads of ${cluster}`, exact: true });

/**
 * The names that head the workloads' rows, each a link to its page. A namespace's group row has a header of its own,
 * which links nowhere, so it is not among them.
 */
const names = (page: Page, cluster: string) => workloads(page, cluster).getByRole('rowheader').filter({ has: page.getByRole('link') });

/** The workload the table lists by that name, once or not at all. */
const listed = (page: Page, cluster: string, name: string) => names(page, cluster).filter({ hasText: new RegExp(`^${name}$`) });

/** The Namespaces dropdown's summary, which reads Namespaces while none is chosen. */
const namespacesSummary = (page: Page) => page.locator('summary').filter({ hasText: /^Namespaces$/ });

test('Workloads asks for a cluster', async ({ page }) => {
  await page.goto('/workloads');
  await expect(page.getByText('Choose a cluster to see its workloads.', { exact: true })).toBeVisible();
});

test("atlas-b's workloads with their pods, the account they run as, policies, findings and the calls Kubescape saw", async ({ page }) => {
  await page.goto('/workloads/atlas-b');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workloads');
  await expect(page.getByText('Every workload of atlas-b, with what restricts it, its ways in from outside, the calls Kubescape saw and what Kubescape found.', { exact: true })).toBeVisible();
  // recommender: one pod, which runs as the service account recommender, as e2e/manifests/workloads.template.yaml
  // writes it, and no policy, so it is open, and its map box carries the open and vulnerable mark (journey 14), which
  // already says open, so its Policies cell is that mark alone; 9 high vulnerabilities and 9 high failed
  // controls; one call Kubescape saw, client's on TCP 8080 (journey 17), in a record that started late, as every record
  // of atlas-b did. No way in leads to it: journey 34's example objects do not exist while this file runs. No node agent
  // runs in atlas-b, so its Alerts cell says so rather than count: journey 35's stand-in for one is gone after that file,
  // and the cell then says the same, also with the alerts netatlas keeps from it.
  await expect(rowCells(workloads(page, 'atlas-b'), 'recommender')).toHaveText(
    ['recommender', 'Deployment', '1', 'recommender', 'open and vulnerable', '0', '0 · 9', '0 · 9', 'no node agent runs', '1, started late'],
    { timeout: KUBESCAPE_WAIT },
  );
  // Each column's name, with the line under it that says how its cells read.
  await expect(workloads(page, 'atlas-b').getByRole('columnheader')).toHaveText(
    ['Workload', 'Kind', 'Pods', 'Runs as', 'Policies', 'Ways in', 'Vulnerabilities critical · high', 'Failed controls critical · high', 'Alerts last 24 h', 'Calls Kubescape saw'],
    { useInnerText: true },
  );
  // The open line is the badge the Findings table draws: one element in the Policies cell, holding the words whole.
  await expect(rowCells(workloads(page, 'atlas-b'), 'recommender').nth(4).locator('*')).toHaveText(['open and vulnerable']);
  // Runs as names the service account of the workload's pods: the manifest gives each workload of the shop its own.
  for (const [name, account] of [
    ['frontend', 'frontend'],
    ['cart', 'cart'],
  ] as const) {
    await expect(rowCells(workloads(page, 'atlas-b'), name).nth(3)).toHaveText(account);
  }
  // cart has a configuration summary and no vulnerability scan.
  await expect(rowCells(workloads(page, 'atlas-b'), 'cart').nth(6)).toHaveText('not scanned');
  // The shop group names its three workloads: frontend, cart and recommender. The group's header holds the namespace,
  // then its count after a space.
  await expect(workloads(page, 'atlas-b').getByRole('row', { name: /^shop\s*\d/ })).toHaveText(/^\s*shop\s*3 workloads\s*$/);
});

test('the filters narrow the list, and a link keeps them', async ({ page }) => {
  await page.goto('/workloads/atlas-b');
  await expect(rowCells(workloads(page, 'atlas-b'), 'recommender').nth(6)).toHaveText('0 · 9', { timeout: KUBESCAPE_WAIT });

  // Open only: recommender and the provisioner of kind's local-path-storage, which no NetworkPolicy selects, stay;
  // postgres and cart, which policies restrict, go.
  await page.getByRole('checkbox', { name: 'Open only' }).check();
  await expect(page).toHaveURL(/[?&]open=1(&|$)/);
  await expect(listed(page, 'atlas-b', 'local-path-provisioner')).toHaveCount(1);
  await expect(listed(page, 'atlas-b', 'recommender')).toHaveCount(1);
  await expect(listed(page, 'atlas-b', 'postgres')).toHaveCount(0);
  await expect(listed(page, 'atlas-b', 'cart')).toHaveCount(0);

  // Critical or high only leaves out the provisioner, which has no counts: recommender is the one open workload left.
  await page.getByRole('checkbox', { name: 'Critical or high only' }).check();
  await expect(page).toHaveURL(/[?&]severe=1(&|$)/);
  await expect(names(page, 'atlas-b')).toHaveText(['recommender']);

  // The search matches a part of the name.
  await page.getByPlaceholder('workload name').fill('rec');
  await page.getByPlaceholder('workload name').press('Enter');
  await expect(page).toHaveURL(/[?&]q=rec(&|$)/);
  await expect(names(page, 'atlas-b')).toHaveText(['recommender']);

  await namespacesSummary(page).click();
  await page.getByRole('checkbox', { name: 'shop', exact: true }).check();
  await expect(page).toHaveURL(/[?&]ns=shop(&|$)/);
  await expect(names(page, 'atlas-b')).toHaveText(['recommender']);

  // cart is in shop but is not open: with every filter set, nothing is left.
  await page.getByPlaceholder('workload name').fill('cart');
  await page.getByPlaceholder('workload name').press('Enter');
  await expect(page).toHaveURL(/[?&]q=cart(&|$)/);
  await expect(drawnText(page, 'No workload matches these filters.')).toBeVisible();
  await expect(names(page, 'atlas-b')).toHaveCount(0);
});

test('atlas-a has no Kubescape, so each row says so for its findings, its alerts and its calls, never 0, and Critical or high only says why it lists none', async ({ page }) => {
  await page.goto('/workloads/atlas-a');
  const cells = workloads(page, 'atlas-a').getByRole('row', { name: /^recommender\b/ }).getByRole('cell');
  // Vulnerabilities, Failed controls, Alerts and Calls Kubescape saw are the row's last four cells.
  await expect
    .poll(async () => (await cells.allInnerTexts()).slice(-4), { timeout: KUBESCAPE_WAIT })
    .toStrictEqual(['Kubescape is not installed', 'Kubescape is not installed', 'Kubescape is not installed', 'Kubescape is not installed']);

  // Findings never read cannot say which workloads have a critical or high one, so the empty table says why, not none.
  await page.getByRole('checkbox', { name: 'Critical or high only' }).check();
  await expect(page).toHaveURL(/[?&]severe=1(&|$)/);
  // The page's status region says the same words a second after the filter, so the drawn ones are read apart from it.
  await expect(drawnText(page, 'netatlas cannot tell which workloads have a critical or high finding: Kubescape is not installed.')).toBeVisible();
  await expect(names(page, 'atlas-a')).toHaveCount(0);
});

test("a workload's page has the tabs Summary, Findings, Behaviour, Alerts, Ways in and Access", async ({ page }) => {
  await page.goto('/workloads/atlas-b');
  await workloads(page, 'atlas-b').getByRole('link', { name: 'recommender', exact: true }).click({ timeout: KUBESCAPE_WAIT });
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/shop\/Deployment\/recommender$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Workloads');
  await expect(page.getByRole('heading', { level: 2, name: 'recommender', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'All workloads in atlas-b', exact: true })).toHaveAttribute('href', '/workloads/atlas-b');

  const tabs = page.getByRole('navigation', { name: 'What recommender shows', exact: true });
  const tab = (name: string) => tabs.getByRole('link', { name, exact: true });
  await expect(tabs.getByRole('link')).toHaveText(['Summary', 'Findings', 'Behaviour', 'Alerts', 'Ways in', 'Access']);
  await expect(tab('Summary')).toHaveAttribute('aria-current', 'page');
  // The Summary's cards, by their labels in the order the page shows them. Each label is a card's term, so the tab
  // named Ways in, a link, is not read as the card of that name.
  await expect(page.getByRole('main').getByRole('term')).toHaveText([
    'Pods',
    'Runs as',
    'Policies',
    'Ways in',
    'Vulnerabilities',
    'Loaded',
    'Failed controls',
    'Alerts',
    'Calls Kubescape saw',
  ]);

  await tab('Findings').click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/shop\/Deployment\/recommender\/findings$/);
  await expect(tab('Findings')).toHaveAttribute('aria-current', 'page');
  await expect(tab('Summary')).not.toHaveAttribute('aria-current');

  await tab('Behaviour').click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/shop\/Deployment\/recommender\/behaviour$/);
  await expect(tab('Behaviour')).toHaveAttribute('aria-current', 'page');
  await expect(tab('Findings')).not.toHaveAttribute('aria-current');

  await tab('Alerts').click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/shop\/Deployment\/recommender\/alerts$/);
  await expect(tab('Alerts')).toHaveAttribute('aria-current', 'page');
  await expect(tab('Behaviour')).not.toHaveAttribute('aria-current');
});
