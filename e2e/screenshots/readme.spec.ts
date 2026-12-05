import { join } from 'node:path';
import { expect, test, type Locator, type Page, type PageScreenshotOptions } from '@playwright/test';
import { ACCESS_OBJECTS_MS, deleteAccessObjects, makeAccessObjects } from '../kind/access-objects';
import { deleteExposureObjects, EXPOSURE_OBJECTS_MS, makeExposureObjects } from '../kind/exposure-objects';
import { INTERNET_LINES, istioNotesRow, istioRows, REGEX_NOTE, WAY_IN_LINES, waysTable } from '../kind/exposure-page';
import { expectMapFits, WIDE } from '../kind/map';
import { deleteStandIn, makeStandIn, makeStandInRules, pictureLines, picturePods, STAND_IN_MS } from '../kind/node-agent-stand-in';
import { cellsOf, columnTexts, linesOf } from '../kind/tables';
import { doCallCell, FIGURES_WAIT, IDLE_EDGE } from '../kind/traffic';
import { dataSourcesList, dataSourcesPicker, expectLogo, expectViewIcons, openDataSources } from '../kind/views-menu';
import { windowAsTallAsThePage } from './whole-page';

// The pictures the README shows, written to docs/screenshots/ and committed. Each waits until its page shows what
// the picture is of, so a page still loading fails here rather than being committed. The views are of atlas-b,
// the cluster with the example shop, Istio and traffic. The pictures show the Dark theme, which netatlas opens in, and
// no picture sets one. A scale of 2 keeps the text sharp on a high-density screen. atlas-b's findings are the ones scripts/e2e/kubescape.sh writes, and netatlas reads
// Kubescape when it starts and then every 60 s, so a page with findings waits up to 90 s for them, as the journeys
// do, rather than show `reading Kubescape`. Scan times are shown in UTC, as the fixtures write them.
test.use({ viewport: WIDE, deviceScaleFactor: 2, timezoneId: 'UTC' });

/** How long a page waits for netatlas's first read of Kubescape after an install. */
const KUBESCAPE_WAIT = 90_000;

// Playwright loads this file as CommonJS, so __dirname is this folder.
const picture = (name: string) => join(__dirname, '../../docs/screenshots', name);

/**
 * A picture of the first screen, of the whole page for a map, which is taller than a screen, or of the part a clip names,
 * taken once the views column shows its ten views with their icons and netatlas's logo (journey 22's checks), so no
 * picture keeps a column of an older app. A picture of the whole page is taken in a window as tall as the page when the
 * column would end before the page does (windowAsTallAsThePage), so no picture shows the page's left side empty.
 */
async function take(page: Page, name: string, options: Pick<PageScreenshotOptions, 'fullPage' | 'clip'> = {}): Promise<void> {
  await expectViewIcons(page);
  await expectLogo(page);
  if (options.fullPage) await windowAsTallAsThePage(page);
  await page.screenshot({ path: picture(name), ...options });
}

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
    // The Istio route's rows, read by their place as journey 34 reads them: the route's own cells span its rows, so a
    // later row has no name. web's row once the route leads to it, recommender's once its marks carry its vulnerabilities
    // from the findings, then the route's note in its own row.
    const table = waysTable(page, 'atlas-b');
    await expect(cellsOf(istioRows(page).nth(2))).toHaveText(['exposure / web, maybe', linesOf('open', 'not scanned')], { timeout: KUBESCAPE_WAIT });
    await expect(cellsOf(istioRows(page).nth(3))).toHaveText(['shop / recommender', linesOf('open', '0 · 9')], { timeout: KUBESCAPE_WAIT });
    await expect(cellsOf(istioNotesRow(page))).toHaveText([REGEX_NOTE]);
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
    // The Internet's five lines, by their spoken labels as journey 34 lists them, so a line missing or one more fails.
    await expect
      .poll(() => map.getByLabel(WAY_IN_LINES).evaluateAll((lines) => lines.map((line) => line.getAttribute('aria-label')).toSorted()))
      .toStrictEqual([...INTERNET_LINES].toSorted());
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

test.describe('with the example Roles and bindings of atlas-b', () => {
  // The example objects of journey 36, made for the picture and deleted after it, also when it fails. They may first
  // have to go: a run stopped before its afterAll.
  test.beforeAll(() => {
    test.setTimeout(ACCESS_OBJECTS_MS + 30_000);
    deleteAccessObjects();
    makeAccessObjects();
  });

  test.afterAll(() => {
    test.setTimeout(ACCESS_OBJECTS_MS);
    deleteAccessObjects();
  });

  test("access.png: atlas-b's Access findings with the example objects", async ({ page }) => {
    await page.goto('/access/atlas-b/findings?q=access-example');
    // The block of the rule for cluster-wide access once it names the account bound cluster-wide and the workload that
    // runs as it, as journey 36 reads them.
    const wide = page.getByRole('region', { name: 'Subjects of subjects-with-open-cluster-wide-access', exact: true });
    // The kind, one space, then the name, as a screen reader reads the row's header.
    await expect(wide.getByRole('rowheader').filter({ hasText: linesOf('ServiceAccount access-example / wide') })).toHaveCount(1, { timeout: KUBESCAPE_WAIT });
    await expect(wide.getByRole('link', { name: 'access-example / wide-client', exact: true })).toBeVisible();
    // The first screen: the filters, then the first blocks.
    await take(page, 'access.png');
  });
});

// Last, so no picture before these shows the stand-in: while it runs, atlas-b has a node agent. The two pictures of the
// alerts show what a user of an ordinary cluster sees, so the stand-in writes alerts of workloads atlas-b holds
// (pictureLines), not journey 35's hard cases.
test.describe('with a stand-in for the node agent in atlas-b', () => {
  /** How long the page waits for netatlas's next poll of the node agents' logs, once a minute, as journey 35 waits. */
  const POLL = 90_000;

  // The stand-in with its rules and a binding, made for the pictures and deleted after them, also when one fails. It may
  // first have to go: a run stopped before its afterAll.
  test.beforeAll(() => {
    test.setTimeout(2 * STAND_IN_MS + 30_000);
    deleteStandIn();
    makeStandInRules(true);
    makeStandIn(pictureLines(new Date(), picturePods()));
  });

  test.afterAll(() => {
    test.setTimeout(STAND_IN_MS + 30_000);
    deleteStandIn();
  });

  test("workloads.png: atlas-b's workloads with their policies, findings, alerts and the calls Kubescape saw", async ({ page }) => {
    await page.goto('/workloads/atlas-b');
    // recommender's row once every read is in: its vulnerabilities from the findings, its two alerts from the node
    // agent's log, and its calls from the records, which netatlas reads apart (journey 31 reads the same cells). The name
    // heads the row, so Ways in is its fifth cell, after Kind, Pods, Runs as and Policies, then Vulnerabilities, Failed
    // controls, Alerts and Calls Kubescape saw.
    const cells = page.getByRole('region', { name: 'Workloads of atlas-b', exact: true }).getByRole('row', { name: /^recommender\b/ }).getByRole('cell');
    await expect(cells.nth(5)).toHaveText('0 · 9', { timeout: KUBESCAPE_WAIT });
    await expect(cells.nth(7)).toHaveText('2', { timeout: POLL });
    await expect(cells.nth(8)).toHaveText('1, started late', { timeout: KUBESCAPE_WAIT });
    // The first screen of the Workloads page.
    await take(page, 'workloads.png');
  });

  test("alerts.png: atlas-b's alerts, newest first, each with its workload, rule and what happened", async ({ page }) => {
    await page.goto('/alerts/atlas-b');
    // The five alerts, newest first, from postgres's to the provisioner's, which one read gives together; each Workload
    // cell names its workload once netatlas has read atlas-b's workloads too.
    await expect
      .poll(() => columnTexts(page.getByRole('region', { name: 'Alerts', exact: true }), 'Workload'), { timeout: POLL })
      .toStrictEqual(['payments / postgres', 'shop / recommender', 'shop / recommender', 'shop / cart', 'local-path-storage / local-path-provisioner']);
    // The first screen of the Alerts page.
    await take(page, 'alerts.png');
  });
});
