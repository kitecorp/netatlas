import { expect, test, type Page } from '@playwright/test';
import { SHORT } from './frame';
import { countRefreshes, layoutCookie, leastNameSize, openSettled, placeOnCanvas, placeOnMap, settled, THREE_REFRESHES, WIDE } from './map';
import { CALLER_RATES_WAIT, CALLERS, ensureTrafficRows, removeTrafficRows, ROWS_NAMESPACE } from './traffic-rows';

// Six alike callers of server in the namespace rows of atlas-b, more than the five boxes a row of the Traffic map holds
// at 1440 px: the map stands them in two rows, five and one, and draws one line from their block to server in place of
// six. Choosing one caller shows its own line; choosing server shows the block's line, and each caller says it calls the
// chosen workload. The namespace is deleted after this file, but its callers stay on atlas-b's Traffic map, as
// workloads not running now, until their last five minutes of figures have passed.

const PATH = '/traffic/atlas-b';
const callerId = (name: string) => `${ROWS_NAMESPACE}/Deployment/${name}`;

const map = (page: Page) => page.getByRole('application', { name: 'Traffic map of atlas-b', exact: true });
const boxLink = (page: Page, id: string) => map(page).getByTestId(`rf__node-${id}`).getByRole('link');

/** The block's one line to server, named by how many callers it stands for. */
const bundled = (page: Page) => map(page).getByLabel(/^From 6 workloads of rows to server, /);

/** Each caller's place on the map, to a tenth of a pixel, in the order of their names. */
async function callerPlaces(page: Page): Promise<{ readonly x: number; readonly y: number }[]> {
  const places = [];
  for (const name of CALLERS) {
    const { x, y } = await placeOnCanvas(page, callerId(name));
    places.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
  }
  return places;
}

/** The boxes whose places say how the rows are laid out: the callers, and the two workloads of traffic beside them. */
const LAID_OUT = [...CALLERS.map(callerId), 'traffic/Deployment/client', 'traffic/Deployment/server'];

/**
 * Each of those boxes' place on the map itself, by its node id, to a tenth of a pixel: the place the layout gave it,
 * which a move or zoom of the view leaves as it is, so two pages that start at different views still compare.
 */
async function laidOutPlaces(page: Page): Promise<Record<string, { readonly x: number; readonly y: number }>> {
  const places: Record<string, { readonly x: number; readonly y: number }> = {};
  for (const id of LAID_OUT) {
    const { x, y } = await placeOnMap(page, id);
    places[id] = { x: Math.round(x * 10) / 10 + 0, y: Math.round(y * 10) / 10 + 0 };
  }
  return places;
}

/**
 * How long, once Prometheus holds every caller's rate (ensureTrafficRows), the page may take to draw the line of all six:
 * netatlas asks Prometheus 30 s after its last poll ended (TRAFFIC_INTERVAL_MS, src/server/sources/prometheus.ts),
 * which may have taken up to its queries' 10 s limit (TIMEOUT_MS, src/server/sources/prometheus-client.ts), and the poll
 * that reads the rates up to 10 s more, 50 s; the page then renders again at most 2 s after the change (REFRESH_MS,
 * src/components/frame/LiveStatus.tsx) and fetches its render, bounded at 5 s: 57 s. The margin, 18 s, about a third,
 * is for a battery that loads the cluster. A fresh netatlas adds nothing: it polls at once when it starts, long before
 * this journey. FIGURES_WAIT's 60 s is for figures Prometheus already holds, and is too short for callers just made.
 */
const NEW_CALLERS_FIGURES_WAIT = 75_000;

// The page's wait, with the time a test of this file takes besides it, as the default 90 s holds 60 s of such a wait.
test.describe.configure({ timeout: NEW_CALLERS_FIGURES_WAIT + 30_000 });

/** Opens atlas-b's Traffic map at 1440 by 900 once the callers' figures are drawn on their block's line. */
async function openWithRows(page: Page): Promise<void> {
  await openSettled(page, PATH, WIDE);
  // Only the line for all six: a line for fewer callers is named by their count, so it does not match.
  await expect(bundled(page)).toHaveCount(1, { timeout: NEW_CALLERS_FIGURES_WAIT });
  await settled(page);
}

test.describe('six alike callers on the Traffic map', () => {
  test.beforeAll(async () => {
    // Making six pods with sidecars and waiting until each is available takes up to the fixture's 180 s wait, and
    // Prometheus then up to CALLER_RATES_WAIT to hold their rates.
    test.setTimeout(240_000 + CALLER_RATES_WAIT);
    await ensureTrafficRows();
  });

  test.afterAll(() => {
    test.setTimeout(150_000);
    removeTrafficRows();
  });

  test('stand in two rows of five and one, with one line to server and names 11 px or more', async ({ page }) => {
    await openWithRows(page);

    await expect(map(page).getByLabel(/^From caller-1 to server, /)).toHaveCount(0);
    // The callers' rows, top to bottom, each by how many callers stand in it.
    const rows = new Map<number, number>();
    for (const { y } of await callerPlaces(page)) rows.set(y, (rows.get(y) ?? 0) + 1);
    expect([...rows.entries()].toSorted(([a], [b]) => a - b).map(([, count]) => count)).toStrictEqual([5, 1]);
    expect(await leastNameSize(page)).toBeGreaterThanOrEqual(11);
  });

  test("choosing one caller draws its own line in place of the block's, and moves no box", async ({ page }) => {
    await openWithRows(page);
    const before = await callerPlaces(page);

    await boxLink(page, callerId('caller-3')).click();
    await expect(page).toHaveURL(/\/traffic\/atlas-b\?w=rows%2FDeployment%2Fcaller-3$/);

    await expect(map(page).getByLabel(/^From caller-3 to server, /)).toHaveCount(1);
    await expect(bundled(page)).toHaveCount(0);
    await settled(page);
    expect(await callerPlaces(page)).toStrictEqual(before);
  });

  // A screen reader hears which line a caller's calls are drawn on, since the outline around the row has no words.
  test("each caller's box says it is one of the six alike workloads of rows, drawn as one line", async ({ page }) => {
    await openWithRows(page);

    for (const name of CALLERS) await expect(boxLink(page, callerId(name))).toHaveAccessibleName(/, one of 6 alike workloads of rows, drawn as one line$/);
  });

  // What the caller is, then how it is tied to the choice, which comes and goes with it.
  test("choosing server keeps the block's line, and each caller says it is one of the six and calls the chosen workload", async ({ page }) => {
    await openWithRows(page);

    await boxLink(page, 'traffic/Deployment/server').click();
    await expect(page).toHaveURL(/\/traffic\/atlas-b\?w=traffic%2FDeployment%2Fserver$/);

    await expect(bundled(page)).toHaveCount(1);
    for (const name of CALLERS) {
      await expect(boxLink(page, callerId(name))).toHaveAccessibleName(/, one of 6 alike workloads of rows, drawn as one line, calls the chosen workload$/);
    }
  });

  test('the legend says what the outline around a row of alike workloads means', async ({ page }) => {
    await openWithRows(page);

    await expect(page.getByText('alike workloads of a namespace: one line stands for all that make the call', { exact: true })).toBeVisible();
  });

  // The server lays the rows out for the map's width, which only the browser knows: a browser seen for the first time
  // has written none yet, so the server lays out for a 1440 by 900 window, and the browser writes the width it measured.
  // The map lays itself out again for that width at once, before the person starts reading, not at a later live refresh.
  // To tell the two apart the page's change stream (/api/events) is held, so no live refresh can come until it is let
  // go. What the map must reach is read from a second browser that sends the width from the start.
  test('in a browser seen for the first time, at 1008 by 457, the rows are laid out for the window at load, and a live refresh moves no box', async ({ page, context, browser, baseURL }) => {
    test.setTimeout(NEW_CALLERS_FIGURES_WAIT + THREE_REFRESHES + 90_000);
    // The callers are folded into rows only once their calls are measured: the server's own render says so first, by the
    // same time the map's line needs.
    await expect.poll(async () => (await page.request.get(PATH)).text(), { timeout: NEW_CALLERS_FIGURES_WAIT }).toContain('From 6 workloads of rows to server, ');

    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route((url) => url.pathname === '/api/events', async (route) => {
      await released;
      await route.continue();
    });
    await openSettled(page, PATH, SHORT);
    await expect.poll(() => layoutCookie(context)).toMatch(/(?:^|&)mapWidth=\d/);

    // The same session and layout cookie, so this browser sends the width the first one measured from its first request.
    const known = await browser.newContext({ baseURL, viewport: SHORT, storageState: await context.storageState() });
    const forTheWindow = await (async () => {
      try {
        const other = await known.newPage();
        await openSettled(other, PATH, SHORT);
        return await laidOutPlaces(other);
      } finally {
        await known.close();
      }
    })();

    // The bound only stops a row whose map never lays itself out again: the map asks for it right after writing the width.
    await expect.poll(() => laidOutPlaces(page), { timeout: 30_000 }).toStrictEqual(forTheWindow);

    const refreshes = countRefreshes(page, PATH);
    release();
    await expect.poll(refreshes, { timeout: THREE_REFRESHES }).toBeGreaterThanOrEqual(1);
    await settled(page);
    expect(await laidOutPlaces(page)).toStrictEqual(forTheWindow);
  });
});
