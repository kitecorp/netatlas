import { expect, test } from '@playwright/test';
import { edgeLabelsOn, expectMapFits, expectMapFitsAndZooms, labelsOffTheirLines, leastNameSize, linesBesideFrames, linesOverBoxes, openSettled, pageWidths, titlesUnderLines, WIDE } from './map';

test('opening a cluster from the overview shows its map', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'atlas-b', exact: true }).click();

  await expect(page).toHaveURL(/\/map\/atlas-b$/);
  for (const edge of [
    'From Internet to gateway, TCP 443, allowed by a NetworkPolicy',
    'From frontend to cart, TCP 8080, allowed by a NetworkPolicy',
    'From frontend to cart, GET /cart, allowed by an Istio AuthorizationPolicy',
    'From cart to api, POST /pay, allowed by an Istio AuthorizationPolicy',
  ]) {
    await expect(page.getByLabel(edge, { exact: true })).toBeVisible();
  }
});

test('choosing a workload shows what may call it', async ({ page }) => {
  await page.goto('/map/atlas-b');
  await page.getByRole('link', { name: /^cart\b/ }).click();

  await expect(page.getByRole('heading', { name: 'Selected by 2 policies' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'May call it' }).getByRole('listitem')).toHaveText(['shop / frontendTCP 8080', 'shop / frontendGET /cart']);
});

test('at 1440 by 900 the whole policy map fits its box, and Zoom In enlarges it', async ({ page }) => {
  await expectMapFitsAndZooms(page, '/map/atlas-b');
});

/** Every text a policy edge's label shows on atlas-b: the port a NetworkPolicy opens (`TCP 8080`), or the method and path an AuthorizationPolicy allows (`GET /cart`). */
const POLICY_LABEL = /^((TCP|UDP|SCTP) \d+|[A-Z]+ \/\S+)$/;

// The rows that measure the drawing judge the map a person reads: the server packs it for the width the browser wrote
// last, or for a default width in a browser that wrote none, as this one, and the browser packs it again for its own
// width and fits it once its script runs. So the rows below open the map with `openSettled`, which waits for both, but
// the one that reads lines over namespace titles: it opens with `expectMapFits`, which waits until every namespace box
// lies whole inside the map box; as that helper says, at 1440 the server's drawing at 100% is wider than the box, so
// its check holds only once the browser has fitted the map.

test('at 1440 by 900 no edge label lies on a workload box', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);

  expect((await edgeLabelsOn(page, POLICY_LABEL)).boxes).toStrictEqual([]);
});

test('at 1440 by 900 no edge label lies on a namespace title', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);

  expect((await edgeLabelsOn(page, POLICY_LABEL)).titles).toStrictEqual([]);
});

// #47: `TCP 5432` lay across the top right corner of the namespace payments, hiding its border there, and `TCP 8443`
// sat just under shop's bottom edge.
test("at 1440 by 900 every edge label keeps 8 px clear of each namespace frame's border", async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);

  expect((await edgeLabelsOn(page, POLICY_LABEL)).frames).toStrictEqual([]);
});

// #47: `TCP 8080` and `GET /cart`, on the two lines from frontend to cart, met at a corner.
test('at 1440 by 900 every two edge labels keep 4 px apart', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);

  expect((await edgeLabelsOn(page, POLICY_LABEL)).crowded).toStrictEqual([]);
});

// A label may sit off the middle of its line, across it, to keep clear of a frame; it stays on its own line.
test("at 1440 by 900 every edge label's own line passes through its box at least 8 px from the box's ends", async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);

  expect(await labelsOffTheirLines(page, POLICY_LABEL)).toStrictEqual([]);
});

// #47: the line from recommender to postgres ran along a namespace frame's edge, a few pixels from it.
test("at 1440 by 900 no line of the policy map runs within 16 px beside a namespace frame's side", async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);

  expect(await linesBesideFrames(page)).toStrictEqual([]);
});

test('at 1440 by 900 no edge line is drawn over a namespace title', async ({ page }) => {
  await expectMapFits(page, '/map/atlas-b');

  expect(await titlesUnderLines(page)).toStrictEqual([]);
});

// Drawn as curves, the line from recommender to postgres ran across api, over its text.
test('at 1440 by 900 no line of the policy map passes over a box it does not start or end at', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);

  expect(await linesOverBoxes(page)).toStrictEqual([]);
});

// The map starts at a size its names can be read at, packed for the phone's width, and the person moves it from there.
test('on a 375 pixel screen the policy map page scrolls no wider than the screen, and its names are drawn at 11 px or more', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', { width: 375, height: 800 });

  expect(await pageWidths(page)).toStrictEqual([375, 375]);
  expect(await leastNameSize(page)).toBeGreaterThanOrEqual(11);
});

test('the policy map has a name for assistive technology', async ({ page }) => {
  await page.goto('/map/atlas-b');

  await expect(page.getByRole('application', { name: 'Policy map of atlas-b', exact: true })).toBeVisible();
});

test('choosing another workload moves the focus to its panel', async ({ page }) => {
  await page.goto('/map/atlas-b');
  await page.getByRole('link', { name: /^cart\b/ }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'cart', exact: true })).toBeFocused();

  // The panel stays on the page from one workload to the next, so only a new heading for frontend takes the focus.
  await page.getByRole('link', { name: /^frontend\b/ }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'frontend', exact: true })).toBeFocused();
});

// atlas-a has no traffic source, so with every namespace hidden (an empty ns, as the Namespaces picker writes it)
// its map draws nothing at all, not even the Internet.
test('a map with every namespace hidden says how to show one', async ({ page }) => {
  await page.goto('/map/atlas-a?ns=');

  // The Map and the Grid are both on the page, one of them hidden: the view that is shown says it once.
  await expect(page.getByText('No namespace is shown. Open Namespaces to show one.', { exact: true }).filter({ visible: true })).toHaveCount(1);
});

// gateway, frontend, cart and api: policies restrict their calls in and out and leave nothing loose, so each box says
// so in its name too; postgres may call anything, so it does not. The legend says what the new looks mean.
test('a workload that policies restrict both ways says so, and the legend explains the restricted states', async ({ page }) => {
  await page.goto('/map/atlas-b');

  for (const name of ['gateway', 'frontend', 'cart', 'api']) {
    await expect(page.getByRole('link', { name: new RegExp(`^${name}\\b`) })).toHaveAccessibleName(/restricted both ways/);
  }
  await expect(page.getByRole('link', { name: /^postgres\b/ })).not.toHaveAccessibleName(/restricted both ways/);
  for (const entry of [
    'restricted both ways: policies allow only the calls its panel lists, in and out',
    'restricted in part: its amber words or its panel say what is still allowed',
    'vulnerable: restricted, with critical or high vulnerabilities in its own containers',
  ]) {
    await expect(page.getByText(entry, { exact: true })).toBeVisible();
  }
});
