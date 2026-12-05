import { join } from 'node:path';
import { expect, test, type Locator, type Page, type PageScreenshotOptions } from '@playwright/test';
import { deleteExposureObjects, EXPOSURE_OBJECTS_MS, makeExposureObjects } from '../kind/exposure-objects';
import { expectMapFits, WIDE } from '../kind/map';
import { rowCells } from '../kind/tables';
import { doCallCell, FIGURES_WAIT, IDLE_EDGE } from '../kind/traffic';
import { dataSourcesList, dataSourcesPicker, expectLogo, expectViewIcons, openDataSources } from '../kind/views-menu';
import { windowAsTallAsThePage } from './whole-page';

// The pictures the README shows, written to docs/screenshots/ and committed. Each waits until its page shows what
// the picture is of, so a page still loading fails here rather than being committed. The views are of atlas-b,
// the cluster with the example shop, Istio and traffic. The app has one theme, and a scale of 2 keeps the text
// sharp on a high-density screen. atlas-b's findings are the ones scripts/e2e/kubescape.sh writes, and netatlas reads
// Kubescape when it starts and then every 60 s, so a page with findings waits up to 90 s for them, as the journeys
// do, rather than show `reading Kubescape`. Scan times are shown in UTC, as the fixtures write them.
test.use({ viewport: WIDE, deviceScaleFactor: 2, timezoneId: 'UTC' });

/** How long a page waits for netatlas's first read of Kubescape after an install. */
const KUBESCAPE_WAIT = 90_000;

// Playwright loads this file as CommonJS, so __dirname is this folder.
const picture = (name: string) => join(__dirname, '../../docs/screenshots', name);

/**
 * A picture of the first screen, of the whole page for a map, which is taller than a screen, or of the part a clip names,
 * taken once the views column shows its eight views with their icons and netatlas's logo (journey 22's checks), so no
 * picture keeps a column of an older app. A picture of the whole page is taken in a window as tall as the page when the
 * column would end before the page does (windowAsTallAsThePage), so no picture shows the page's left side empty.
 */
async function take(page: Page, name: string, options: Pick<PageScreenshotOptions, 'fullPage' | 'clip'> = {}): Promise<void> {
  await expectViewIcons(page);
  await expectLogo(page);
  if (options.fullPage) await windowAsTallAsThePage(page);
  await page.screenshot({ path: picture(name), ...options });
}

/** The note on the example Istio route's path by a regular expression, to web, in its own row (journey 34 reads it too). */
const REGEX_NOTE = 'cannot tell which requests reach Service exposure / web: netatlas does not evaluate regular expressions.';

/** The page from its top to the bottom of an element, in the page's own coordinates, as a whole-page picture's clip. */
const toBottomOf = (element: Locator) =>
  element.evaluate((e) => ({ x: 0, y: 0, width: document.documentElement.clientWidth, height: e.getBoundingClientRect().bottom + window.scrollY }));

test('overview.png: the overview of both clusters', async ({ page }) => {
  await page.goto('/');

  // Until netatlas has read Kubescape, atlas-b's findings are one cell that says it is reading, and after that two, so
  // they are waited for first: only then is atlas-b's Updated cell where the loop below reads it.
  await expect(page.getByRole('row', { name: /^atlas-b/ }).getByRole('cell').nth(7)).toHaveText('0 · 9', { timeout: KUBESCAPE_WAIT });
  // Each row's Updated cell, its last, is read by its position, as journey 01 reads it: atlas-a's findings take one cell
  // where atlas-b's take two.
  for (const [cluster, updated] of [
    [/^atlas-a/, 8],
    [/^atlas-b/, 9],
  ] as const) {
    await expect(page.getByRole('row', { name: cluster }).getByRole('cell').nth(updated)).toHaveText(/^\d+ s ago$/, { timeout: 30_000 });
  }
  await openDataSources(page);
  await expect(dataSourcesList(page).getByRole('listitem').first()).toHaveText('Kubernetes API, 2 of 2');
  // Closed again with a press on the title, as a person does, so the picture shows the page without the list.
  await page.getByRole('banner').getByRole('heading', { level: 1 }).click();
  await expect(dataSourcesPicker(page)).not.toHaveAttribute('open');
  await take(page, 'overview.png');
});

test("workloads.png: atlas-b's workloads with their policies, findings and the calls Kubescape saw", async ({ page }) => {
  await page.goto('/workloads/atlas-b');
  // recommender's row once both reads are in: its vulnerabilities from the findings, and its calls from the records,
  // which netatlas reads apart (journey 31 reads the same cells). The name heads the row, so Ways in is its fourth cell.
  const cells = page.getByRole('region', { name: 'Workloads of atlas-b', exact: true }).getByRole('row', { name: /^recommender\b/ }).getByRole('cell');
  await expect(cells.nth(4)).toHaveText('0 · 9', { timeout: KUBESCAPE_WAIT });
  await expect(cells.nth(6)).toHaveText('1, started late', { timeout: KUBESCAPE_WAIT });
  // The first screen of the Workloads page.
  await take(page, 'workloads.png');
});

test.describe('with the example ways in of atlas-b', () => {
  // The example objects of journey 34, made for the pictures and deleted after them, so atlas-b shows one way in of each kind it can hold.
  test.beforeAll(async () => {
    // The objects may first have to go: a run stopped before its afterAll.
    test.setTimeout(EXPOSURE_OBJECTS_MS + 30_000);
    deleteExposureObjects();
    await makeExposureObjects();
  });

  test.afterAll(() => {
    test.setTimeout(210_000);
    deleteExposureObjects();
  });

  test("exposure.png: atlas-b's ways in, from a load balancer to an Istio route", async ({ page }) => {
    await page.goto('/exposure/atlas-b');
    // The Istio route's rows (journey 34 reads the same cells): one for each workload behind it, once it leads to both and
    // once recommender's marks carry its vulnerabilities from the findings, then one for its note. The route's own cells
    // head its first row, so each later row is found by its first cell.
    const table = page.getByRole('region', { name: 'Ways in of atlas-b', exact: true });
    const istioRoute = rowCells(table, 'VirtualService exposure / storefront on Gateway exposure / public');
    await expect(istioRoute.nth(5)).toHaveText('exposure / web, maybe', { timeout: KUBESCAPE_WAIT });
    await expect(istioRoute.nth(6)).toHaveText(/^\s*open\s*not scanned\s*$/, { timeout: KUBESCAPE_WAIT });
    await expect(rowCells(table, 'shop / recommender')).toHaveText(['shop / recommender', /^\s*open\s*0 · 9\s*$/], { timeout: KUBESCAPE_WAIT });
    const notes = rowCells(table, REGEX_NOTE);
    await expect(notes).toHaveText([REGEX_NOTE]);
    // The page down to the bottom of the whole table, so the picture holds every kind of way in, the groups after the
    // Istio route too, and the table's bottom edge, whatever the window's height.
    await take(page, 'exposure.png', { fullPage: true, clip: await toBottomOf(table) });
  });

  // With the example objects, so the picture shows the Internet's lines to what a way in reaches (journey 34 reads the same lines).
  test("map.png: atlas-b's policy map, with the Internet's lines to the workloads a way in reaches", async ({ page }) => {
    await expectMapFits(page, '/map/atlas-b');
    const map = page.getByRole('application', { name: 'Policy map of atlas-b', exact: true });
    // React Flow hides an edge's label until it has sized the label's background in the browser.
    await expect(page.getByText('TCP 5432', { exact: true }).first()).toBeVisible();
    await expect(map.getByText('203.0.113.10, public address', { exact: true })).toBeVisible({ timeout: KUBESCAPE_WAIT });
    await expect(map.getByLabel(/^From Internet to .+, ways in from outside: /)).toHaveCount(4);
    await expect(page.getByRole('link', { name: /^recommender\b/ })).toContainText('open and vulnerable', { timeout: KUBESCAPE_WAIT });
    await take(page, 'map.png', { fullPage: true });
  });
});

test('connections.png: Connections: the calls Kubescape saw, beside what the policies allow', async ({ page }) => {
  // Both kinds of policy and what Kubescape saw, as the Lines dropdown writes them (journey 17).
  await expectMapFits(page, '/map/atlas-b?show=networkpolicy,istio,observed');
  const map = page.getByRole('application', { name: 'Policy map of atlas-b', exact: true });
  // netatlas reads Kubescape's records when it starts and every 5 minutes after, so the first line they draw is waited
  // for as journey 17 waits for it.
  await expect(map.getByLabel('From traffic / client to shop / recommender, Kubescape saw it, TCP 8080, covered by no policy', { exact: true })).toBeVisible({
    timeout: KUBESCAPE_WAIT,
  });
  // As map.png: the edge labels once sized, and recommender's mark once the findings are read.
  await expect(page.getByText('TCP 5432', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /^recommender\b/ })).toContainText('open and vulnerable', { timeout: KUBESCAPE_WAIT });
  await take(page, 'connections.png', { fullPage: true });
});

test("suggestion.png: Suggested NetworkPolicy: Kubescape's policy for one workload, what it would change, and creating it with netatlas's account or your own token", async ({ page }) => {
  await page.goto('/policies/atlas-b/traffic/suggested/deployment/client');
  await expect(page.getByRole('heading', { name: 'Suggested NetworkPolicy for traffic / client', exact: true })).toBeVisible();
  // journey 19's sentence for client's record as atlas-b holds it, which shows once netatlas has read the records.
  await expect(
    page.getByText(
      'Kubescape started watching after these containers were already running. A connection opened before then and kept open is not in this policy, and this policy would refuse it when it reconnects. For a record from the start, restart the workload (kubectl -n traffic rollout restart deployment/client) and review this again once Kubescape has learned it.',
      { exact: true },
    ),
  ).toBeVisible({ timeout: KUBESCAPE_WAIT });
  // The first screen: the page's head, its banners and the start of the policy.
  await take(page, 'suggestion.png');
});

test("traffic.png: atlas-b's traffic with figures on its edges", async ({ page }) => {
  await expectMapFits(page, '/traffic/atlas-b');
  await expect(page.getByLabel(/^From client to server, \d+(\.\d)? requests? a second, allowed by a policy$/)).toBeVisible({ timeout: FIGURES_WAIT });
  await expect(page.getByLabel(IDLE_EDGE, { exact: true })).toBeVisible({ timeout: FIGURES_WAIT });
  // The mark is found by its drawn words: recommender is the one it is on.
  const map = page.getByRole('application', { name: 'Traffic map of atlas-b', exact: true });
  await expect(map.getByText('open and vulnerable', { exact: true })).toHaveCount(1, { timeout: KUBESCAPE_WAIT });
  // The picture ends with the Traffic map part; Outbound, a page of its own, has its own picture.
  await take(page, 'traffic.png', { fullPage: true, clip: await toBottomOf(page.getByRole('region', { name: 'Traffic map', exact: true })) });
});

test("outbound.png: atlas-b's destinations outside the cluster with their callers", async ({ page }) => {
  await page.goto('/outbound/atlas-b');

  // Do call lists the workloads that call each destination, each with its figure: requests, or bytes for TCP.
  for (const row of [/^outside-http\.example/, /^Unregistered TLS or TCP traffic/]) {
    await expect(await doCallCell(page, row)).toHaveText(/traffic \/ client\s*(\d+(\.\d)? (req|B|kB)\/s|< 1 B\/s)/, { timeout: FIGURES_WAIT });
  }
  // The first screen of the Outbound page.
  await take(page, 'outbound.png');
});

test("findings.png: Findings: each workload's vulnerabilities and failed controls from Kubescape, the most severe first in each namespace", async ({ page }) => {
  await page.goto('/findings/atlas-b');
  await expect(page.getByText('Kubescape · newest scan 14:53')).toBeVisible({ timeout: KUBESCAPE_WAIT });
  // The workload's name heads its row, so the open mark is its second cell.
  await expect(page.getByRole('row', { name: /^recommender\b/ }).getByRole('cell').nth(1)).toHaveText('open');
  await take(page, 'findings.png');
});
