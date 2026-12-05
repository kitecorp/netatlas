import { expect, test, type Page } from '@playwright/test';
import { clusterPickerSummary } from './frame';
import { expectBoxKeepsItsHeight, namespaceTitles, WIDE } from './map';

// The Traffic page reads top to bottom: a jump list, the page's notes once, then the Traffic map with What stands out in
// a drawer over it that starts closed and is opened by the button named What stands out. Outbound is a page of its own,
// which the jump list's second link and the views menu open.

/** The page's jump list, on its visible label. */
const jumpList = (page: Page) => page.getByRole('navigation', { name: 'On this page', exact: true });

/** The views column. */
const views = (page: Page) => page.getByRole('navigation', { name: 'Views', exact: true });

test('the Traffic page holds the Traffic map, and its jump list links to the Outbound page', async ({ page }) => {
  await page.goto('/traffic/atlas-b');

  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText(['Traffic map']);
  // Each link has an icon beside its words that assistive technology does not read, so the links are read by name.
  const links = jumpList(page).getByRole('link');
  await expect(links).toHaveCount(2);
  await expect(links.nth(0)).toHaveAccessibleName('Traffic map of the calls between workloads');
  await expect(links.nth(1)).toHaveAccessibleName('Outbound: what leaves atlas-b');
  expect(await links.evaluateAll((all) => all.map((a) => a.getAttribute('href')))).toStrictEqual(['#traffic-map', '/outbound/atlas-b']);
  await expect(page.getByRole('application', { name: 'Traffic map of atlas-b', exact: true })).toBeVisible();
  // Outbound's table is on its own page only.
  await expect(page.getByRole('table', { name: 'Destinations of atlas-b', exact: true })).toHaveCount(0);
});

test('an Outbound address with a search opens the Outbound page with that search', async ({ page }) => {
  await page.goto('/outbound/atlas-b?q=outside-http');

  await expect(page).toHaveURL(/\/outbound\/atlas-b\?q=outside-http$/);
  await expect(page.getByRole('heading', { name: 'Outbound', level: 1, exact: true })).toBeInViewport();
  // The header row and the one destination whose name holds the search, as journey 07's search keeps them.
  await expect(page.getByRole('table', { name: 'Destinations of atlas-b', exact: true }).getByRole('row')).toHaveCount(2);
});

// With All clusters chosen the map asks for a cluster, since it lays out one cluster's workloads, and Outbound lists
// every cluster in name order, each in a part under a heading of its name, the level under the page's title.
test("with All clusters, the Traffic page asks for a cluster and its jump list opens every cluster's Outbound", async ({ page }) => {
  await page.goto('/traffic');

  await expect(page.getByText('Choose a cluster to see its traffic.', { exact: true })).toBeVisible();
  const outbound = jumpList(page).getByRole('link').nth(1);
  await expect(outbound).toHaveAccessibleName('Outbound: what leaves each cluster');
  await expect(outbound).toHaveAttribute('href', '/outbound');

  await outbound.click();
  await expect(page).toHaveURL(/\/outbound$/);
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText(['atlas-a', 'atlas-b']);
  for (const cluster of ['atlas-a', 'atlas-b']) {
    await expect(page.getByRole('main').getByRole('region', { name: cluster, exact: true })).toBeVisible();
  }
});

// A link or bookmark to the part Outbound was on the Traffic page now opens the Traffic page itself, at its top: no
// element has that id any more, so the browser scrolls nowhere, and nothing sends the address elsewhere.
test('an old address of the Outbound part opens the Traffic page at its top', async ({ page }) => {
  const answer = await page.goto('/traffic/atlas-b#outbound');

  expect(answer?.status()).toBe(200);
  await expect(page).toHaveURL(/\/traffic\/atlas-b#outbound$/);
  await expect(page.getByRole('application', { name: 'Traffic map of atlas-b', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test("the views menu's Outbound link opens Outbound of the same cluster", async ({ page }) => {
  await page.goto('/traffic/atlas-b');

  await expect(views(page).getByRole('link', { name: 'Outbound', exact: true })).toHaveAttribute('href', '/outbound/atlas-b');
  await expect(views(page).getByRole('link', { name: 'Traffic', exact: true })).toHaveAttribute('aria-current', 'page');

  await views(page).getByRole('link', { name: 'Outbound', exact: true }).click();
  await expect(page).toHaveURL(/\/outbound\/atlas-b$/);
  await expect(page.getByRole('region', { name: 'Destinations of atlas-b', exact: true })).toBeVisible();
});

// The jump links are the page's first controls after the header, so a keyboard user can pass the map with one of them.
test("from the keyboard, the jump list's Outbound link opens atlas-b's Outbound page", async ({ page }) => {
  await page.goto('/traffic/atlas-b');
  await jumpList(page).getByRole('link', { name: 'Outbound: what leaves atlas-b', exact: true }).focus();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/outbound\/atlas-b$/);
  await expect(page.getByRole('heading', { name: 'Outbound', level: 1, exact: true })).toBeVisible();
});

// The cluster picker's choices are plain links to each cluster's page, and a fragment never reaches the server, so
// the other cluster's page opens at its top, not at the part the first page showed.
test('choosing another cluster opens its page at the top', async ({ page }) => {
  await page.goto('/traffic/atlas-b#outbound');
  await clusterPickerSummary(page).click();
  await views(page).getByRole('list', { name: 'Clusters' }).getByRole('link', { name: 'atlas-a', exact: true }).click();

  await expect(page).toHaveURL(/\/traffic\/atlas-a$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

// ns is the Traffic map's parameter, and its place in the map's toolbar shows that reach: the link to Outbound does not
// carry it, and Outbound still lists what every namespace calls outside the cluster.
test('the namespace picker filters the map only', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/traffic/atlas-b?ns=shop');

  await expect(namespaceTitles(page)).toHaveText(['namespace shop']);
  const outbound = jumpList(page).getByRole('link', { name: 'Outbound: what leaves atlas-b', exact: true });
  await expect(outbound).toHaveAttribute('href', '/outbound/atlas-b');
  await outbound.click();
  // The host's caller, client, is in the namespace traffic, which the map leaves out.
  await expect(page.getByRole('table', { name: 'Destinations of atlas-b', exact: true }).getByRole('row', { name: /^outside-http\.example/ })).toHaveCount(1);
});

// Were the map's box drawn taller until the page's script fitted the map, the page would change height once the script
// ran, and anything a person had scrolled to under the map would move.
test("the Traffic map's box is as tall before the page's script runs as after, where the map is scaled down, and no taller on a wider screen", async ({ browser, baseURL }) => {
  await expectBoxKeepsItsHeight(browser, baseURL, '/traffic/atlas-b', 'Traffic map of atlas-b');
});
