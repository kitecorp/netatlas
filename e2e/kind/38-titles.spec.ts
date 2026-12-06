import { expect, test, type Page } from '@playwright/test';

// Every page has a title of its own: what the address names, most precise first, then netatlas. The title holds no
// filter, so a filter or a live refresh never changes it. netatlas writes it in the page's head before the first byte
// of the body, so a page read without scripts has it too. A cluster the registry does not hold gets Next.js's own 404
// page and its title, and the name in the address reaches no title.
//
// The workload is shop / recommender, a Deployment of atlas-b. The policies are those of atlas-b the policy journeys
// read: the NetworkPolicy cart-allow and the AuthorizationPolicy cart-callers of shop, and Kubescape's suggestion for
// traffic / client. atlas-b serves no Cilium kind, so the Cilium policies' pages have no policy here to open.

/** Each page of atlas-b and of every cluster, with its title, read signed in. */
const TITLES: readonly (readonly [path: string, title: string])[] = [
  ['/', 'Overview · netatlas'],
  ['/clusters/add', 'Add cluster · netatlas'],
  ['/workloads', 'Workloads · netatlas'],
  ['/map', 'Policy map · netatlas'],
  ['/policies', 'Policies · netatlas'],
  ['/traffic', 'Traffic · netatlas'],
  ['/outbound', 'Outbound · netatlas'],
  ['/exposure', 'Exposure · netatlas'],
  ['/findings', 'Findings · netatlas'],
  ['/alerts', 'Alerts · netatlas'],
  ['/access', 'Access · netatlas'],
  ['/workloads/atlas-b', 'Workloads · atlas-b · netatlas'],
  ['/map/atlas-b', 'Policy map · atlas-b · netatlas'],
  ['/policies/atlas-b', 'Policies · atlas-b · netatlas'],
  ['/traffic/atlas-b', 'Traffic · atlas-b · netatlas'],
  ['/outbound/atlas-b', 'Outbound · atlas-b · netatlas'],
  ['/exposure/atlas-b', 'Exposure · atlas-b · netatlas'],
  ['/findings/atlas-b', 'Findings · atlas-b · netatlas'],
  ['/alerts/atlas-b', 'Alerts · atlas-b · netatlas'],
  ['/access/atlas-b', 'Access · atlas-b · netatlas'],
  ['/workloads/atlas-b/shop/Deployment/recommender', 'shop / recommender · atlas-b · netatlas'],
  ['/workloads/atlas-b/shop/Deployment/recommender/findings', 'Findings · shop / recommender · atlas-b · netatlas'],
  ['/workloads/atlas-b/shop/Deployment/recommender/behaviour', 'Behaviour · shop / recommender · atlas-b · netatlas'],
  ['/workloads/atlas-b/shop/Deployment/recommender/alerts', 'Alerts · shop / recommender · atlas-b · netatlas'],
  ['/workloads/atlas-b/shop/Deployment/recommender/ways-in', 'Ways in · shop / recommender · atlas-b · netatlas'],
  ['/workloads/atlas-b/shop/Deployment/recommender/access', 'Access · shop / recommender · atlas-b · netatlas'],
  ['/access/atlas-b/findings', 'Findings · Access · atlas-b · netatlas'],
  ['/access/atlas-b/tree', 'Tree · Access · atlas-b · netatlas'],
  ['/access/atlas-b/reach', 'Reach · Access · atlas-b · netatlas'],
  ['/access/atlas-b/rules', 'Rules · Access · atlas-b · netatlas'],
  ['/policies/atlas-b/shop/networkpolicies/cart-allow', 'NetworkPolicy shop / cart-allow · atlas-b · netatlas'],
  ['/policies/atlas-b/shop/authorizationpolicies/cart-callers', 'AuthorizationPolicy shop / cart-callers · atlas-b · netatlas'],
  ['/policies/atlas-b/traffic/suggested/deployment/client', 'Suggested NetworkPolicy for traffic / client · atlas-b · netatlas'],
];

/** The title of Next.js's own 404 page. */
const NOT_FOUND = '404: This page could not be found.';

for (const [path, title] of TITLES) {
  test(`${path} is titled ${title}`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveTitle(title);
  });
}

test.describe('signed out', () => {
  // The project's saved session would send a signed-in person from /sign-in to the Overview, so this page is opened with
  // no session at all. Nothing is typed.
  test.use({ storageState: { cookies: [], origins: [] } });

  test('/sign-in is titled Sign in · netatlas', async ({ page }) => {
    await page.goto('/sign-in');
    await expect(page).toHaveURL(/\/sign-in(\?|$)/);
    await expect(page).toHaveTitle('Sign in · netatlas');
  });
});

/**
 * What the head's titles hold of the address's own words. A 404 page's head can hold more than one title, and the
 * browser shows the first, so a title built from the address would pass a read of the shown title alone: every title of
 * the head is read. An `svg` title is in the body, not the head, so none is read here.
 */
async function addressInTitles(page: Page, words: readonly string[]): Promise<{ readonly read: string; readonly holding: readonly string[] }> {
  const titles = await page.locator('head > title').allTextContents();
  return { read: titles.length > 0 ? 'at least one title' : 'no title', holding: titles.filter((t) => words.some((w) => t.includes(w))) };
}

// A name in the address that holds < and & is a cluster the registry does not hold, so the page is the 404 page, and
// the name is in no title.
test('the Alerts page of a cluster named a<b&c, which the registry does not hold, has the 404 title', async ({ page }) => {
  await page.goto('/alerts/a%3Cb%26c');
  await expect(page).toHaveTitle(NOT_FOUND);
  await expect.poll(() => addressInTitles(page, ['a<b&c'])).toStrictEqual({ read: 'at least one title', holding: [] });
});

// atlas-b runs no workload shop / no-such-workload, so the address is no suggestion's page: the page answers 404, and
// no title is built from the address.
test('the suggestion page of a workload atlas-b does not run has the 404 title', async ({ page }) => {
  await page.goto('/policies/atlas-b/shop/suggested/deployment/no-such-workload');
  await expect(page).toHaveTitle(NOT_FOUND);
  await expect.poll(() => addressInTitles(page, ['no-such-workload', 'shop'])).toStrictEqual({ read: 'at least one title', holding: [] });
});

// The same for a tab of a workload atlas-b does not run: the tab's page answers 404, and no title names the workload.
test('the Alerts tab of a workload atlas-b does not run has the 404 title', async ({ page }) => {
  await page.goto('/workloads/atlas-b/shop/Deployment/no-such-workload/alerts');
  await expect(page).toHaveTitle(NOT_FOUND);
  await expect.poll(() => addressInTitles(page, ['no-such-workload', 'shop'])).toStrictEqual({ read: 'at least one title', holding: [] });
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });

  // Without scripts nothing can set the title later, and a title the server streams after the head would land in the
  // body, so the title is read from the head itself. A title in the head is never drawn, and Playwright gives an element
  // that is not drawn no text, so its textContent is read.
  test("atlas-b's Alerts page has its title in the head", async ({ page }) => {
    await page.goto('/alerts/atlas-b');
    await expect(page).toHaveTitle('Alerts · atlas-b · netatlas');
    expect(await page.locator('head > title').allTextContents()).toStrictEqual(['Alerts · atlas-b · netatlas']);
  });
});
