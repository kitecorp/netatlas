import { expect, test, type Page } from '@playwright/test';
import { linesOf } from './lines';
import { edgeLabelsOn, expectMapFitsAndZooms, labelsOffTheirLines, leastNameSize, linesBesideFrames, linesOverBoxes, namespaceTitles, openSettled, pageWidths, settled, WIDE } from './map';
import { FIGURES_WAIT, IDLE_EDGE } from './traffic';

// atlas-b's client calls server (which server-allow covers), the shop's recommender (which no policy
// covers) and the two servers outside both clusters; recommender may call postgres and never does.

test("the traffic view shows the generator's edges with their figures and marks", async ({ page }) => {
  await page.goto('/traffic/atlas-b');

  for (const edge of [
    /^From client to server, \d+(\.\d)? requests? a second, allowed by a policy$/,
    /^From client to recommender, \d+(\.\d)? requests? a second, covered by no policy$/,
    // Only the HTTP load to outside-http.example, a ServiceEntry host, brings requests to this edge; the TCP
    // load brings bytes alone. So the requests figure fails when the HTTP calls are drawn anywhere else.
    /^From client to Internet, \d+(\.\d)? requests? a second(, .+)?, leaves the cluster: see Outbound$/,
  ]) {
    await expect(page.getByLabel(edge)).toBeVisible({ timeout: FIGURES_WAIT });
  }
  await expect(page.getByLabel(IDLE_EDGE, { exact: true })).toBeVisible({ timeout: FIGURES_WAIT });

  // What stands out is a drawer that starts closed, so that it covers no part of the map on a first visit.
  await page.getByRole('button', { name: 'What stands out', exact: true }).click();
  const uncovered = page
    .getByRole('region', { name: 'Traffic no policy covers' })
    .getByRole('listitem')
    .filter({ hasText: /^client calls recommender, \d+(\.\d)? requests? a second\./ });
  await expect(uncovered).toContainText('No policy restricts calls out of client or into recommender.');
});

// With no Prometheus there are no figures over any time, so the page offers no time to choose and names none. The
// toolbar is read first, since the Time dropdown would stand in it.
test("atlas-a's Traffic page, with no Prometheus, has no Time dropdown and names no time", async ({ page }) => {
  await page.goto('/traffic/atlas-a');
  await expect(page.getByText('No traffic source for atlas-a: its registry entry names no Prometheus.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();

  await expect(page.locator('summary').filter({ hasText: /^\s*Time: / })).toHaveCount(0);
  await expect(page.getByRole('main').getByText(/the last (5 minutes|15 minutes|hour|6 hours|24 hours|7 days)/)).toHaveCount(0);
});

// The Traffic page says it once, above the map. The Outbound page says it above its table, and the table says it again
// under its Do call heading, read with the column. atlas-a's Outbound has a table: its Any other address or domain row.
test('the cluster with no Prometheus says "no traffic source"', async ({ page }) => {
  const sentence = page.getByText('No traffic source for atlas-a: its registry entry names no Prometheus.', { exact: true });
  await page.goto('/traffic/atlas-a');
  await expect(sentence).toHaveCount(1);
  await expect(sentence).toBeVisible();

  await page.goto('/outbound/atlas-a');
  await expect(sentence).toHaveCount(2);
  await expect(sentence.first()).toBeVisible();
  await expect(page.getByRole('columnheader', { name: /^Do call/ })).toContainText('No traffic source for atlas-a: its registry entry names no Prometheus.');
});

// Laid out top to bottom, the map fits at a scale its names can be read at without zooming.
test('at 1440 by 900 the whole traffic map fits its box at 60% or more, and Zoom In enlarges it', async ({ page }) => {
  expect(await expectMapFitsAndZooms(page, '/traffic/atlas-b')).toBeGreaterThanOrEqual(0.6);
});

/** Every text an edge label can show: its figures (`2 req/s · 2.1% errors`, `48 B/s`), how long nothing was seen, or that nothing is measured. */
const EDGE_LABEL = /^(no traffic, (24 h|5 min)|not measured|.*(req\/s|B\/s|% errors))$/;

/**
 * Opens atlas-b's traffic map at 1440 by 900 once its figures are on its edges: they are the labels' texts, which
 * set the labels' places. The edge is named by its mark too: a call that failed while recommender was starting
 * draws a second edge from client to a box named recommender, the service nobody answered, which no policy is
 * compared with. The rows judge the map a person reads, so the page is opened once its script runs and the drawing
 * holds still (`openSettled`), and read once it holds still again after the figures came (`settled`): the render that
 * brings the figures can add or remove a box, such as that box for the service nobody answered, and the browser then
 * fits the map again, which changes the map's box and the place and scale it is drawn at.
 */
async function openWithFigures(page: Page): Promise<void> {
  await openSettled(page, '/traffic/atlas-b', WIDE);
  await expect(page.getByLabel(/^From client to recommender, .*, covered by no policy$/)).toBeVisible({ timeout: FIGURES_WAIT });
  await expect(page.getByLabel(IDLE_EDGE, { exact: true })).toBeVisible({ timeout: FIGURES_WAIT });
  await settled(page);
}

test('at 1440 by 900 no edge label lies on a workload box', async ({ page }) => {
  await openWithFigures(page);
  expect((await edgeLabelsOn(page, EDGE_LABEL)).boxes).toStrictEqual([]);
});

test('at 1440 by 900 no edge label lies on a namespace title', async ({ page }) => {
  await openWithFigures(page);
  expect((await edgeLabelsOn(page, EDGE_LABEL)).titles).toStrictEqual([]);
});

// The Policy map's rules, held on the map drawn by the same layout and the same label placement (journey 02 holds them
// there). A label across a namespace box's border or close to it hides or crowds the border.
test("at 1440 by 900 every edge label keeps 8 px clear of each namespace frame's border", async ({ page }) => {
  await openWithFigures(page);
  expect((await edgeLabelsOn(page, EDGE_LABEL)).frames).toStrictEqual([]);
});

test('at 1440 by 900 every two edge labels keep 4 px apart', async ({ page }) => {
  await openWithFigures(page);
  expect((await edgeLabelsOn(page, EDGE_LABEL)).crowded).toStrictEqual([]);
});

test("at 1440 by 900 no line of the traffic map runs within 16 px beside a namespace frame's side", async ({ page }) => {
  await openWithFigures(page);
  expect(await linesBesideFrames(page)).toStrictEqual([]);
});

// A label may sit off the middle of its line, across it, to keep clear of a frame; it stays on its own line.
test("at 1440 by 900 every edge label's own line passes through its box at least 8 px from the box's ends", async ({ page }) => {
  await openWithFigures(page);
  expect(await labelsOffTheirLines(page, EDGE_LABEL)).toStrictEqual([]);
});

test('at 1440 by 900 no line of the traffic map passes over a box it does not start or end at', async ({ page }) => {
  await openWithFigures(page);
  expect(await linesOverBoxes(page)).toStrictEqual([]);
});

test('at 1440 by 900 every namespace title is on one line', async ({ page }) => {
  await openWithFigures(page);
  // atlas-b's own titles; a namespace a stopped run left behind is drawn too, and is not this row's.
  expect(await linesOf(namespaceTitles(page))).toEqual(
    expect.arrayContaining([
      ['namespace ingress', 1],
      ['namespace local-path-storage', 1],
      ['namespace payments', 1],
      ['namespace shop', 1],
      ['namespace traffic', 1],
    ]),
  );
});

// The Traffic map starts at a size its names can be read at, and a person moves it to see the rest, so on a 375 pixel
// screen the map is not scaled down to show it whole.
test('on a phone the Traffic page fits the screen and its names are 11 px or more', async ({ page }) => {
  await openSettled(page, '/traffic/atlas-b', { width: 375, height: 800 });

  expect(await pageWidths(page)).toStrictEqual([375, 375]);
  expect(await leastNameSize(page)).toBeGreaterThanOrEqual(11);
});

test('the traffic map has a name for assistive technology', async ({ page }) => {
  await page.goto('/traffic/atlas-b');

  await expect(page.getByRole('application', { name: 'Traffic map of atlas-b', exact: true })).toBeVisible();
});

// Compare with policies is on unless the URL says compare=0. Off, an edge says only what was measured, the
// idle edges (which have nothing measured) are left out, and the legend has one line.
test('Compare with policies turns the marks off and on again through the URL', async ({ page }) => {
  await page.goto('/traffic/atlas-b');
  const toServerMarked = page.getByLabel(/^From client to server, \d+(\.\d)? requests? a second, allowed by a policy$/);
  await expect(toServerMarked).toBeVisible({ timeout: FIGURES_WAIT });
  await expect(page.getByLabel(IDLE_EDGE, { exact: true })).toBeVisible({ timeout: FIGURES_WAIT });

  await page.getByRole('button', { name: 'Compare with policies', pressed: true }).click();
  await expect(page).toHaveURL(/\/traffic\/atlas-b\?compare=0$/);
  await expect(page.getByRole('button', { name: 'Compare with policies', pressed: false })).toBeVisible();
  await expect(page.getByLabel(/^From client to server, \d+(\.\d)? requests? a second$/)).toBeVisible();
  await expect(page.getByLabel(IDLE_EDGE, { exact: true })).toHaveCount(0);
  await expect(page.getByText('traffic seen', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Compare with policies', pressed: false }).click();
  await expect(page).toHaveURL(/\/traffic\/atlas-b$/);
  await expect(toServerMarked).toBeVisible();
});
