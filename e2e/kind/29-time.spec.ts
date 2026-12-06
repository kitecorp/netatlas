import { expect, test, type Locator, type Page } from '@playwright/test';
import { boxOf, clusterPicker, clusterSummary, PHONE } from './frame';
import { drawnNodeIds, enterFullScreen, openSettled, pageWidths, placeOnMap, settled, WIDE } from './map';
import { FIGURES_WAIT } from './traffic';
import { viewsColumn } from './views-menu';

// Traffic and Outbound show the calls Istio measured over a time chosen in their Time dropdown, kept in the address as
// `time`, so a link, a reload and the way between the two pages keep it. With no time in the address a page shows the
// last 5 minutes, as before the dropdown. atlas-b's Prometheus is as old as the battery's clusters, hours at most, so
// it holds no figures from the start of the last 7 days.

/** The Time dropdown's summary, whose words are the time shown. A summary has no role of its own to find it by. */
const timeSummary = (page: Page) => page.locator('summary').filter({ hasText: /^\s*Time: / });

/** The Time dropdown itself, the disclosure around its summary, whose `open` says whether its list shows. */
const timeDropdown = (page: Page) => timeSummary(page).locator('xpath=ancestor::details[1]');

/** The Time dropdown's choices, which its closed summary hides. */
const timeChoices = (page: Page) => page.getByRole('list', { name: 'Time', exact: true }).getByRole('link');

/** A phone narrower than `PHONE`, the width the Traffic page's phone row has measured since before Outbound had a page. */
const NARROW_PHONE = { width: 375, height: 800 };

/**
 * What atlas-b's Traffic page says at 7 days, a time longer than its Prometheus holds, and when netatlas asks again: the
 * 7 days' answer is kept 30 minutes.
 */
const NO_FIGURES_FOR_7_DAYS =
  'Prometheus holds no figures from the start of the last 7 days, so netatlas shows none for that time. Choose a shorter time. netatlas asks again within 30 minutes.';

/** Each of the Time dropdown's choices: `inside` when its box lies inside the window, otherwise its box, which a failure prints. */
async function choicesInWindow(page: Page): Promise<unknown[]> {
  const size = page.viewportSize();
  const boxes = await Promise.all((await timeChoices(page).all()).map((choice) => boxOf(choice)));
  return boxes.map((b) => (size !== null && b.x >= 0 && b.y >= 0 && b.x + b.width <= size.width && b.y + b.height <= size.height ? 'inside' : b));
}

/** The names given, in the order their elements come in the document. */
async function inDocumentOrder(parts: Record<string, Locator>): Promise<string[]> {
  const places = await Promise.all(Object.entries(parts).map(async ([name, part]) => [name, await part.evaluate((e) => [...document.querySelectorAll('*')].indexOf(e))] as const));
  return places.toSorted(([, a], [, b]) => a - b).map(([name]) => name);
}

/** The six times, shortest first, as the dropdown lists them. */
const TIMES = ['Last 5 minutes', 'Last 15 minutes', 'Last hour', 'Last 6 hours', 'Last 24 hours', 'Last 7 days'];

const CLIENT = 'traffic/Deployment/client';
const SERVER = 'traffic/Deployment/server';

test.use({ viewport: WIDE });

// The row is about the words and the address: they say the time chosen whether or not Prometheus holds figures for the
// whole hour, which a cluster younger than an hour does not, so nothing here waits for figures.
test('a time chosen on Traffic names the time it shows, travels to Outbound, and holds after a reload', async ({ page }) => {
  await page.goto('/traffic/atlas-b');
  await expect(timeSummary(page)).toHaveText('Time: last 5 minutes');

  await timeSummary(page).click();
  await timeChoices(page).filter({ hasText: /^Last hour$/ }).click();
  await expect(page).toHaveURL(/\/traffic\/atlas-b\?time=1h$/);
  await expect(timeSummary(page)).toHaveText('Time: last hour');
  await expect(page.getByText('Requests measured by Istio over the last hour, read from Prometheus', { exact: true })).toBeVisible();

  await page.getByRole('navigation', { name: 'On this page', exact: true }).getByRole('link', { name: 'Outbound: what leaves atlas-b', exact: true }).click();
  const outboundLead = page.getByText('What leaves atlas-b: what the policies allow out, and what Istio measured over the last hour.', { exact: true });
  await expect(page).toHaveURL(/\/outbound\/atlas-b\?time=1h$/);
  await expect(timeSummary(page)).toHaveText('Time: last hour');
  await expect(outboundLead).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(/\/outbound\/atlas-b\?time=1h$/);
  await expect(timeSummary(page)).toHaveText('Time: last hour');
  await expect(outboundLead).toBeVisible();
});

// A shared link may ask for more time than Prometheus holds, which every battery cluster does at 7 days. The page then
// says so and draws no measured figure. The map is laid out from the last 5 minutes' calls either way, so no box changes
// its place on the map. With no figures the page draws the Policy map's boxes alone, with no box of a caller only the
// figures name, so its start view, which fits what is drawn, may show the map at another scale.
test("a time longer than Prometheus holds says so, shows no figure, keeps each box's place on the map, and draws no measured caller", async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);
  const policyMapNodes = await drawnNodeIds(page);
  await openSettled(page, '/traffic/atlas-b', WIDE);
  // The layout reads the last 5 minutes' calls, so the places are read once they are drawn.
  await expect(page.getByLabel(/^From client to server, \d/)).toBeVisible({ timeout: FIGURES_WAIT });
  await settled(page);
  const before = { client: await placeOnMap(page, CLIENT), server: await placeOnMap(page, SERVER) };

  // Opened as the first read was: `settled` after a bare goto can pass on the server's drawing, before the script runs.
  await openSettled(page, '/traffic/atlas-b?time=7d', WIDE);
  await expect(page.getByText(NO_FIGURES_FOR_7_DAYS, { exact: true })).toBeVisible({ timeout: FIGURES_WAIT });
  await settled(page);

  await expect(page.getByRole('application').getByText(/req\/s/)).toHaveCount(0);
  expect({ client: await placeOnMap(page, CLIENT), server: await placeOnMap(page, SERVER) }).toStrictEqual(before);
  expect((await drawnNodeIds(page)).filter((id) => !policyMapNodes.includes(id))).toStrictEqual([]);
});

// Anything but one of the six keys reads as the last 5 minutes, and the links the page writes drop it.
test('an address with a time the dropdown does not offer shows the last 5 minutes', async ({ page }) => {
  await page.goto('/traffic/atlas-b?time=2h');

  await expect(timeSummary(page)).toHaveText('Time: last 5 minutes');
  await timeSummary(page).click();
  await expect(timeChoices(page).filter({ hasText: /^Last hour$/ })).toHaveAttribute('href', '/traffic/atlas-b?time=1h');
});

test('Outbound with no time says it shows the last 5 minutes, and that the time changes only what Istio measured', async ({ page }) => {
  await page.goto('/outbound/atlas-b');

  await expect(page.getByText('What leaves atlas-b: what the policies allow out, and what Istio measured over the last 5 minutes.', { exact: true })).toBeVisible();
  await expect(
    page.getByText('The time chosen changes only what Istio measured. What the policies allow and what Kubescape saw do not depend on it.', { exact: true }),
  ).toBeVisible();
});

// Only Traffic and Outbound show a time, so only their links carry it.
test("on Outbound over the last hour, the menu's Traffic link and the cluster dropdown keep the hour, and the Policy map's does not", async ({ page }) => {
  await page.goto('/outbound/atlas-b?time=1h');

  await expect(viewsColumn(page).getByRole('link', { name: 'Traffic', exact: true })).toHaveAttribute('href', '/traffic/atlas-b?time=1h');
  await expect(viewsColumn(page).getByRole('link', { name: 'Policy map', exact: true })).toHaveAttribute('href', '/map/atlas-b');
  await clusterSummary(page, 'atlas-b').click();
  await expect(clusterPicker(page, 'atlas-b')).toHaveAttribute('open', '');
  await expect(viewsColumn(page).getByRole('list', { name: 'Clusters' }).getByRole('link', { name: 'atlas-a', exact: true })).toHaveAttribute('href', '/outbound/atlas-a?time=1h');
});

test('on a phone the Time dropdown opens with its six times inside the window, and the page does not scroll sideways', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/traffic/atlas-b');
  await timeSummary(page).click();

  await expect(timeChoices(page)).toHaveText(TIMES);
  await expect.poll(() => choicesInWindow(page)).toStrictEqual(TIMES.map(() => 'inside'));
  await expect.poll(() => pageWidths(page)).toStrictEqual([PHONE.width, PHONE.width]);
});

// Outbound's head holds its own Time dropdown and its table is wider than a phone, in a box that scrolls on its own.
test('on a 375 px phone Outbound does not scroll sideways, and its Time dropdown opens with its six times inside the window', async ({ page }) => {
  await page.setViewportSize(NARROW_PHONE);
  await page.goto('/outbound/atlas-b');
  await timeSummary(page).click();

  await expect(timeChoices(page)).toHaveText(TIMES);
  await expect.poll(() => choicesInWindow(page)).toStrictEqual(TIMES.map(() => 'inside'));
  await expect.poll(() => pageWidths(page)).toStrictEqual([NARROW_PHONE.width, NARROW_PHONE.width]);
});

// A time is chosen as the toolbar's other controls are: the page stays as it was, full screen too, and the focus goes
// back to where it was, the dropdown's summary, as it does when Escape closes the dropdown.
test('in full screen on Traffic, choosing Last hour keeps full screen, closes the Time list and leaves the focus on its summary', async ({ page }) => {
  await openSettled(page, '/traffic/atlas-b', WIDE);
  await enterFullScreen(page);
  await timeSummary(page).click();
  await expect(timeDropdown(page)).toHaveAttribute('open', '');

  await timeChoices(page).filter({ hasText: /^Last hour$/ }).click();

  await expect(page).toHaveURL(/\/traffic\/atlas-b\?time=1h$/);
  await expect(timeSummary(page)).toHaveText('Time: last hour');
  await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(timeDropdown(page)).not.toHaveAttribute('open');
  await expect(timeSummary(page)).toBeFocused();
});

// The time's note stands with the page's other notes, above the map's toolbar, so its coming and going, as a time's
// figures are read, moves no part of the map. Its place is read in the document's order, not in pixels, which change
// with the window.
test("the time's note stands after the jump list and before the map's toolbar", async ({ page }) => {
  await page.goto('/traffic/atlas-b?time=7d');
  const note = page.getByText(NO_FIGURES_FOR_7_DAYS, { exact: true });
  await expect(note).toBeVisible({ timeout: FIGURES_WAIT });

  expect(
    await inDocumentOrder({
      'Full screen': page.getByRole('button', { name: 'Full screen', exact: true }),
      "the time's note": note,
      'the jump list': page.getByRole('navigation', { name: 'On this page', exact: true }),
    }),
  ).toStrictEqual(['the jump list', "the time's note", 'Full screen']);
});
