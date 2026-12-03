import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectBoxKeepsItsHeight, namespaceTitles, WIDE } from './map';

// Traffic and Outbound are one page, read top to bottom: a jump list, the page's notes once, the Traffic map with What
// stands out in a drawer over it that starts closed and is opened by the button named What stands out, then Outbound
// under it. The old Outbound addresses answer 308 to that last part: e2e/standalone/outbound-redirect.spec.ts reads
// the server's answer, and these rows follow it in the browser.

/** The page's jump list, on its visible label. */
const jumpList = (page: Page) => page.getByRole('navigation', { name: 'On this page', exact: true });

/** The views column. */
const views = (page: Page) => page.getByRole('navigation', { name: 'Views', exact: true });

/**
 * Scrolls the page alone, as a person does, until the element is in the middle of the screen, and checks that it is
 * in view. `scrollIntoViewIfNeeded` would also scroll a box that clips the element. Both run again until the check
 * holds, because the map may be fitted to its box after the scroll, which moves what is under it.
 */
async function expectInViewOnceScrolled(target: Locator): Promise<void> {
  await expect(async () => {
    await target.evaluate((e) => {
      const r = e.getBoundingClientRect();
      window.scrollBy(0, r.top + r.height / 2 - window.innerHeight / 2);
    });
    await expect(target).toBeInViewport({ timeout: 1_000 });
    // toPass alone has no time limit; 5 s is Playwright's expect timeout.
  }).toPass({ timeout: 5_000 });
}

test('the Traffic page holds the Traffic map, then Outbound', async ({ page }) => {
  await page.goto('/traffic/atlas-b');

  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText(['Traffic map', 'Outbound']);
  // Each link has an icon beside its words that assistive technology does not read, so the links are read by name.
  const links = jumpList(page).getByRole('link');
  await expect(links).toHaveCount(2);
  await expect(links.nth(0)).toHaveAccessibleName('Traffic map of the calls between workloads');
  await expect(links.nth(1)).toHaveAccessibleName('Outbound: what leaves atlas-b');
  expect(await links.evaluateAll((all) => all.map((a) => a.getAttribute('href')))).toStrictEqual(['#traffic-map', '#outbound']);
  await expect(page.getByRole('application', { name: 'Traffic map of atlas-b', exact: true })).toBeVisible();
  await expectInViewOnceScrolled(page.getByRole('region', { name: 'Outbound', exact: true }).getByRole('region', { name: 'Destinations of atlas-b', exact: true }));
  await expect(page.getByText('What leaves atlas-b: what the policies allow out, and what Istio measured over the last 5 minutes.', { exact: true })).toBeVisible();
});

test('an old Outbound address opens the Outbound part, with its search', async ({ page }) => {
  await page.goto('/outbound/atlas-b?q=outside-http');

  await expect(page).toHaveURL(/\/traffic\/atlas-b\?q=outside-http#outbound$/);
  await expect(page.getByRole('heading', { name: 'Outbound', level: 2, exact: true })).toBeInViewport();
  // The header row and the one destination whose name holds the search, as journey 07's search keeps them.
  await expect(page.getByRole('table', { name: 'Destinations of atlas-b', exact: true }).getByRole('row')).toHaveCount(2);
});

// With All clusters chosen the map asks for a cluster, since it lays out one cluster's workloads, and Outbound lists
// every cluster in name order, each under a heading of its name, as the old all-clusters address did.
test("the old all-clusters address opens every cluster's Outbound", async ({ page }) => {
  await page.goto('/outbound');

  await expect(page).toHaveURL(/\/traffic#outbound$/);
  await expect(page.getByText('Choose a cluster to see its traffic.', { exact: true })).toBeVisible();
  await expect(jumpList(page).getByRole('link').nth(1)).toHaveAccessibleName('Outbound: what leaves each cluster');
  await expect(page.getByRole('region', { name: 'Outbound', exact: true }).getByRole('heading', { level: 3 })).toHaveText(['atlas-a', 'atlas-b']);
});

test('the views menu has no Outbound link', async ({ page }) => {
  await page.goto('/traffic/atlas-b');

  await expect(views(page).getByRole('link', { name: 'Outbound', exact: true })).toHaveCount(0);
  await expect(views(page).getByRole('link', { name: 'Traffic', exact: true })).toHaveAttribute('aria-current', 'page');
});

// The jump links are the page's first controls after the header, so a keyboard user can pass the map with one of them:
// following an in-page link moves the point the next Tab starts from to the part it opens.
test('after the jump to Outbound, one Tab reaches its search', async ({ page }) => {
  await page.goto('/traffic/atlas-b');
  await jumpList(page).getByRole('link', { name: 'Outbound: what leaves atlas-b', exact: true }).focus();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/traffic\/atlas-b#outbound$/);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('searchbox', { name: 'Search', exact: true })).toBeFocused();
});

// The cluster picker's choices are plain links to each cluster's page, and a fragment never reaches the server, so
// the other cluster's page opens at its top, not at the part the first page showed.
test('choosing another cluster opens its page at the top', async ({ page }) => {
  await page.goto('/traffic/atlas-b#outbound');
  await views(page).locator('summary').click();
  await views(page).getByRole('list', { name: 'Clusters' }).getByRole('link', { name: 'atlas-a', exact: true }).click();

  await expect(page).toHaveURL(/\/traffic\/atlas-a$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

// ns is the Traffic map's parameter, and its place in the map's toolbar shows that reach: Outbound still lists what
// every namespace calls outside the cluster.
test('the namespace picker filters the map only', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/traffic/atlas-b?ns=shop');

  await expect(namespaceTitles(page)).toHaveText(['namespace shop']);
  // The host's caller, client, is in the namespace traffic, which the map leaves out.
  await expect(page.getByRole('table', { name: 'Destinations of atlas-b', exact: true }).getByRole('row', { name: /^outside-http\.example/ })).toHaveCount(1);
});

// Outbound lies under the map. Were the map's box drawn taller until the page's script fitted the map, Outbound would
// move up once the script ran, and a browser that does not keep its place by itself when the page above it changes
// height would leave a person who opened the page at #outbound somewhere else.
test("the Traffic map's box is as tall before the page's script runs as after, where the map is scaled down, and no taller on a wider screen", async ({ browser, baseURL }) => {
  await expectBoxKeepsItsHeight(browser, baseURL, '/traffic/atlas-b', 'Traffic map of atlas-b');
});
