import { expect, test, type Locator, type Page } from '@playwright/test';
import { ensureManyWorkloads, MANY_NAMESPACE, removeManyWorkloads } from './many-workloads';
import { near } from './frame';
import { coveredAtStart, enterFullScreen, layoutCookie, lineCheckbox, linesGroup, linesSummary, openLines, openSettled, pageWidths, placeOnCanvas, setLayoutCookie, settled, underDrawer, WIDE } from './map';

// Two views of one cluster's map: the Map, its boxes and lines, and the Grid, its workloads as tiles by namespace. A
// cluster whose map has a line starts in the Map and one with none in the Grid, until the person picks one for it.
// atlas-b's map has lines; atlas-a's map of the namespace many has none.

const ATLAS_B = '/map/atlas-b';
const MANY = `/map/atlas-a?ns=${MANY_NAMESPACE}`;
const CART = 'shop/Deployment/cart';
/** A workload whose box the Map starts with right of where the drawer begins at 1440 by 900, as 95-drawer reads. */
const SERVER = 'traffic/Deployment/server';
const FULL = { width: 1256, height: 610 };
const PHONE = { width: 390, height: 844 };
const LAPTOP = { width: 1280, height: 800 };
const GRID_SIZES = [
  { width: 1440, height: 900 },
  { width: 1080, height: 800 },
  { width: 1008, height: 457 },
];

const view = (page: Page) => page.getByRole('group', { name: 'View', exact: true });
const viewButton = (page: Page, name: 'Map' | 'Grid') => view(page).getByRole('button', { name, exact: true });
/** A workload's tile or box as drawn: the Grid and the Map each hold one link for it, and only the shown view's is visible. */
const shownLink = (page: Page, id: string) => page.locator(`a[data-workload="${id}"]`).filter({ visible: true });
const atBy = (s: { readonly width: number; readonly height: number }) => `${s.width} by ${s.height}`;

async function expectView(page: Page, name: 'Map' | 'Grid'): Promise<void> {
  await expect(view(page).getByRole('button', { pressed: true })).toHaveAccessibleName(name);
}

/** The visible workload links, the Internet's left out: what the toolbar's workloads count counts. */
const drawnWorkloads = (page: Page) =>
  page.locator('a[data-workload]').evaluateAll((links) => links.filter((l) => l.getClientRects().length > 0 && l.getAttribute('data-workload') !== 'outside').length);

type Place = Awaited<ReturnType<typeof placeOnCanvas>>;

/** A whole number of pixels. A rounded small negative is -0, which a literal 0 does not equal, so 0 is added. */
const whole = (n: number) => Math.round(n) + 0;

/** How a box's width and place on the canvas changed from `before` to `after`, in whole CSS pixels. */
const change = (before: Place, after: Place) => ({ width: whole(after.width - before.width), left: whole(after.x - before.x), top: whole(after.y - before.y) });

/** How many times wider a box is drawn now than at `start`, to two decimals: the zoom the map gained. */
const zoomSince = (start: Place, now: Place) => Math.round((now.width / start.width) * 100) / 100;

/**
 * Presses the bar's Zoom In once and waits until the box of `id` is drawn 1.2 times as wide as at `start`. React Flow's
 * Zoom In scales by 1.2 at once, with no animation (zoomIn in @xyflow/react 12.12.1), and the map starts at 100% or less
 * with 200% the most (PolicyMap.tsx), so one press is never cut short.
 */
async function zoomInOnce(page: Page, id: string, start: Place): Promise<void> {
  await page.getByRole('button', { name: 'Zoom In', exact: true }).click();
  await expect.poll(async () => zoomSince(start, await placeOnCanvas(page, id))).toBe(1.2);
}

/**
 * Moves the map as a person at the keyboard does: ArrowLeft and ArrowUp on cart's focused box, each of which shows 80 px
 * more of the map on its side (PolicyMap.tsx), so cart's box moves 80 px right and 80 px down. The focus alone may move
 * the map to bring the box into sight, so the place is read after it settles.
 */
async function moveWithArrows(page: Page): Promise<void> {
  await page.getByRole('link', { name: /^cart\b/ }).focus();
  await settled(page);
  const before = await placeOnCanvas(page, CART);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => {
    const now = await placeOnCanvas(page, CART);
    return { x: whole(now.x - before.x), y: whole(now.y - before.y) };
  }).toStrictEqual({ x: 80, y: 80 });
  await settled(page);
}

/**
 * Shows the Grid, then the Map again, and waits until the map holds still. A Map shown again is first drawn where it was
 * left and then measured and placed, so nothing is measured on it until it has settled.
 */
async function toGridAndBack(page: Page): Promise<void> {
  await viewButton(page, 'Grid').click();
  await expectView(page, 'Grid');
  await viewButton(page, 'Map').click();
  await expectView(page, 'Map');
  await settled(page);
}

/** The toolbar's count of workloads, `<n> workloads`, the first such count on the page. */
async function countedWorkloads(page: Page): Promise<number> {
  const text = await page.getByText(/^\d+ workloads?$/).first().innerText();
  return Number(/^(\d+)/.exec(text)?.[1] ?? Number.NaN);
}

test.describe('the View switch and the Grid', () => {
  test.beforeAll(() => {
    // Making 30 workloads and waiting until each is available takes up to the fixture's 180 s wait.
    test.setTimeout(240_000);
    ensureManyWorkloads();
  });

  test.afterAll(() => {
    test.setTimeout(150_000);
    removeManyWorkloads();
  });

  test('a map with lines starts in the Map, and a map with none in the Grid', async ({ page }) => {
    await openSettled(page, ATLAS_B, WIDE);
    await expectView(page, 'Map');

    await openSettled(page, MANY, WIDE);
    await expectView(page, 'Grid');
  });

  // Each cluster keeps its own view: many is first switched to the Map, and atlas-b's Grid does not change it.
  test('Enter on Grid shows the Grid with the focus kept on Grid, a reload keeps it, and another cluster keeps its own view', async ({ page }) => {
    await openSettled(page, MANY, WIDE);
    await viewButton(page, 'Map').click();
    await expectView(page, 'Map');

    await openSettled(page, ATLAS_B, WIDE);
    await viewButton(page, 'Map').focus();
    await page.keyboard.press('Tab');
    await expect(viewButton(page, 'Grid')).toBeFocused();
    await page.keyboard.press('Enter');
    await expectView(page, 'Grid');
    await expect(viewButton(page, 'Grid')).toBeFocused();
    await expect(shownLink(page, CART)).toHaveCount(1);
    await expect(page.getByRole('application', { name: 'Policy map of atlas-b', exact: true, includeHidden: true })).toBeHidden();

    await page.reload();
    await expectView(page, 'Grid');
    await openSettled(page, MANY, WIDE);
    await expectView(page, 'Map');
  });

  test.describe('in the Grid', () => {
    test.beforeEach(async ({ context, baseURL }) => {
      await setLayoutCookie(context, baseURL, 'view.atlas-b=grid');
    });

    test("the Grid has no zoom buttons, and cart's tile opens cart's panel", async ({ page }) => {
      await openSettled(page, ATLAS_B, WIDE);
      await expectView(page, 'Grid');
      await expect(page.getByRole('button', { name: 'Zoom In', exact: true })).toHaveCount(0);

      await shownLink(page, CART).click();
      await expect(page.getByRole('complementary', { name: 'cart', exact: true })).toBeVisible();
    });

    // The drawer opens while the Map is hidden, and the Map is put at its start once it is shown: the chosen box is
    // moved out from under the drawer then.
    test("server's tile and then Map show server's box beside the drawer, not under it", async ({ page }) => {
      await openSettled(page, ATLAS_B, WIDE);
      await expectView(page, 'Grid');
      await shownLink(page, SERVER).click();
      await expect(page.getByRole('complementary', { name: 'server', exact: true })).toBeVisible();

      await viewButton(page, 'Map').click();
      await expectView(page, 'Map');
      await settled(page);
      await expect.poll(() => underDrawer(page, SERVER)).toBe(0);
    });

    test("cart's tile counts the lines in and out of the kinds switched on", async ({ page }) => {
      await openSettled(page, ATLAS_B, WIDE);
      await expect(shownLink(page, CART)).toContainText('2 in · 2 out');

      await openLines(page);
      await lineCheckbox(page, 'Istio').click();
      await expect(shownLink(page, CART)).toContainText('1 in · 1 out');
    });

    test('a map with every namespace hidden says how to show one in the Grid too', async ({ page }) => {
      await openSettled(page, `${ATLAS_B}?ns=`, WIDE);
      await expectView(page, 'Grid');

      await expect(page.getByText('No namespace is shown. Open Namespaces to show one.', { exact: true }).filter({ visible: true })).toHaveCount(1);
    });
  });

  // The zoom and the place the person gave the map are kept while the page is open, so a look at the Grid does not
  // undo them. They are kept in the page alone: a reload starts at the start view, which fits every name.
  test.describe("the Map's zoom and place across the switch", () => {
    test('after Zoom In and a move, Grid and then Map show the map at the same zoom and place', async ({ page }) => {
      await openSettled(page, ATLAS_B, WIDE);
      const start = await placeOnCanvas(page, CART);
      await zoomInOnce(page, CART, start);
      await moveWithArrows(page);
      const before = await placeOnCanvas(page, CART);

      await toGridAndBack(page);

      expect(change(before, await placeOnCanvas(page, CART))).toStrictEqual({ width: 0, left: 0, top: 0 });
    });

    test('a map nobody zoomed or moved shows at its start view after Grid and then Map', async ({ page }) => {
      await openSettled(page, ATLAS_B, WIDE);
      const start = await placeOnCanvas(page, CART);

      await toGridAndBack(page);

      expect(change(start, await placeOnCanvas(page, CART))).toStrictEqual({ width: 0, left: 0, top: 0 });
    });

    // The drawer opens while the Map is hidden; shown again, the map keeps its zoom and moves server's box out from under it.
    test("a zoomed map keeps its zoom after server's tile in the Grid and then Map, with server's box beside the drawer", async ({ page }) => {
      await openSettled(page, ATLAS_B, WIDE);
      const start = await placeOnCanvas(page, SERVER);
      await zoomInOnce(page, SERVER, start);

      await viewButton(page, 'Grid').click();
      await expectView(page, 'Grid');
      await shownLink(page, SERVER).click();
      await expect(page.getByRole('complementary', { name: 'server', exact: true })).toBeVisible();
      await viewButton(page, 'Map').click();
      await expectView(page, 'Map');
      await settled(page);
      await expect.poll(() => underDrawer(page, SERVER)).toBe(0);

      expect([zoomSince(start, await placeOnCanvas(page, SERVER)), await underDrawer(page, SERVER)]).toStrictEqual([1.2, 0]);
    });

    // Nothing chosen and nothing zoomed: the Map was shown before the tile was chosen, and is placed at its start again
    // when shown, which is what brings server's box out from under the drawer.
    test("a map nobody zoomed shows at its start zoom after server's tile in the Grid and then Map, with server's box beside the drawer", async ({ page }) => {
      await openSettled(page, ATLAS_B, WIDE);
      const start = await placeOnCanvas(page, SERVER);

      await viewButton(page, 'Grid').click();
      await expectView(page, 'Grid');
      await shownLink(page, SERVER).click();
      await expect(page.getByRole('complementary', { name: 'server', exact: true })).toBeVisible();
      await viewButton(page, 'Map').click();
      await expectView(page, 'Map');
      await settled(page);
      await expect.poll(() => underDrawer(page, SERVER)).toBe(0);

      expect([zoomSince(start, await placeOnCanvas(page, SERVER)), await underDrawer(page, SERVER)]).toStrictEqual([1, 0]);
    });

    // The page opens with server chosen, so its box is moved to 24 px left of the drawer (the room keep-in-sight.ts
    // leaves); ArrowLeft then moves the map 80 px right, and the box reaches 56 px under the drawer. Nothing changed
    // while the Grid was shown, so the map comes back where the person left it, box under the drawer and all.
    test('a map moved so that the chosen box reaches under the drawer comes back at the same place after Grid and then Map', async ({ page }) => {
      await openSettled(page, `${ATLAS_B}?w=${SERVER}`, WIDE);
      await expect.poll(() => underDrawer(page, SERVER)).toBe(0);
      await shownLink(page, SERVER).focus();
      await settled(page);
      const focused = await placeOnCanvas(page, SERVER);
      await page.keyboard.press('ArrowLeft');
      await expect.poll(async () => {
        const now = await placeOnCanvas(page, SERVER);
        return [{ x: whole(now.x - focused.x), y: whole(now.y - focused.y) }, whole(await underDrawer(page, SERVER))];
      }).toStrictEqual([{ x: 80, y: 0 }, 56]);
      await settled(page);
      const before = await placeOnCanvas(page, SERVER);

      await toGridAndBack(page);

      expect(change(before, await placeOnCanvas(page, SERVER))).toStrictEqual({ width: 0, left: 0, top: 0 });
    });

    test('a reload after the switch starts the map at its start view, and the layout cookie holds no zoom or place', async ({ page, context }) => {
      await openSettled(page, ATLAS_B, WIDE);
      const start = await placeOnCanvas(page, CART);
      await zoomInOnce(page, CART, start);
      await moveWithArrows(page);
      await toGridAndBack(page);
      // The press on Map writes the view to the cookie: what the visit wrote there is read after that write.
      await expect.poll(async () => new URLSearchParams((await layoutCookie(context)) ?? '').get('view.atlas-b')).toBe('map');

      const started = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/events');
      await page.reload();
      await started;
      await settled(page);

      // Every key the cookie holds, in the order netatlas writes them: the legend's folds, the width the map was packed
      // for and atlas-b's view.
      const keys = [...new URLSearchParams((await layoutCookie(context)) ?? '').keys()];
      expect([change(start, await placeOnCanvas(page, CART)), keys]).toStrictEqual([{ width: 0, left: 0, top: 0 }, ['legend', 'legendFull', 'mapWidth', 'view.atlas-b']]);
    });
  });

  test.describe('the Grid at its sizes', () => {
    // atlas-a's map of many has no line, so it starts in the Grid by itself.
    test.beforeEach(async ({ context, baseURL }) => {
      await setLayoutCookie(context, baseURL, 'view.atlas-b=grid');
    });

    for (const path of [ATLAS_B, MANY]) {
      for (const size of GRID_SIZES) {
        test(`at ${atBy(size)} the Grid of ${path} has tiles 176 px wide or more, no sideways scroll, and nothing over a tile`, async ({ page }) => {
          await openSettled(page, path, size);
          await expectView(page, 'Grid');
          const narrow = await page.locator('a[data-workload]').evaluateAll((links) => links.filter((l) => l.getClientRects().length > 0 && l.getBoundingClientRect().width < 175.5).map((l) => l.getAttribute('data-workload')));

          expect([narrow, await pageWidths(page), await coveredAtStart(page)]).toStrictEqual([[], [size.width, size.width], []]);
        });
      }

      test(`at 1256 by 610 in full screen the Grid of ${path} has tiles 176 px wide or more, no sideways scroll, and nothing over a tile`, async ({ page }) => {
        await openSettled(page, path, FULL);
        await enterFullScreen(page);
        const narrow = await page.locator('a[data-workload]').evaluateAll((links) => links.filter((l) => l.getClientRects().length > 0 && l.getBoundingClientRect().width < 175.5).map((l) => l.getAttribute('data-workload')));

        expect([narrow, await pageWidths(page), await coveredAtStart(page)]).toStrictEqual([[], [FULL.width, FULL.width], []]);
      });
    }

    // 30 tiles do not fit the room, so the Grid scrolls inside it, above the legend's row.
    test("at 1256 by 610 in full screen the Grid of many scrolls inside the room, and ends above the legend's row", async ({ page }) => {
      await openSettled(page, MANY, FULL);
      await enterFullScreen(page);
      const legendTop = (await page.getByRole('button', { name: 'Legend', exact: true }).boundingBox())?.y ?? Number.NaN;

      // The Grid's own scrolling box: the nearest box around a tile that holds more than it shows, the page itself left out.
      const grid = await page.locator(`a[data-workload="${MANY_NAMESPACE}/Deployment/app-01"]`).filter({ visible: true }).evaluate((tile) => {
        for (let e = tile.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
          if (e.scrollHeight > e.clientHeight + 1) return { scrolls: true, bottom: e.getBoundingClientRect().bottom };
        }
        return { scrolls: false, bottom: Number.NaN };
      });
      expect([grid.scrolls, grid.bottom <= legendTop + 0.5]).toStrictEqual([true, true]);
    });
  });

  for (const [path, cookie] of [
    [ATLAS_B, 'view.atlas-b=map'],
    [ATLAS_B, 'view.atlas-b=grid'],
    [MANY, 'view.atlas-a=map'],
    [MANY, 'view.atlas-a=grid'],
  ] as const) {
    test(`with ${cookie}, the toolbar counts as many workloads as ${path} draws`, async ({ page, context, baseURL }) => {
      await setLayoutCookie(context, baseURL, cookie);
      await openSettled(page, path, WIDE);
      await expectView(page, cookie.endsWith('=map') ? 'Map' : 'Grid');

      const drawn = await drawnWorkloads(page);
      expect([drawn > 0, await countedWorkloads(page)]).toStrictEqual([true, drawn]);
    });
  }

  // A cookie written by a later version: a key this one does not know is kept, and a view it does not know gives the
  // starting rule.
  test('a layout cookie with a key and a view this version does not know keeps the key, and the view starts by its rule', async ({ page, context, baseURL }) => {
    await setLayoutCookie(context, baseURL, 'menu=collapsed&lines=4of6&view.atlas-b=cards');
    await openSettled(page, ATLAS_B, WIDE);
    await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveAttribute('aria-expanded', 'false');
    await expectView(page, 'Map');

    await viewButton(page, 'Grid').click();
    await expectView(page, 'Grid');
    await expect
      .poll(async () => {
        const kept = new URLSearchParams((await layoutCookie(context)) ?? '');
        return [kept.get('lines'), kept.get('view.atlas-b')];
      })
      .toStrictEqual(['4of6', 'grid']);
  });

  test('the View switch, the counts and the panel control share the first row, and Full screen is lower', async ({ page }) => {
    await openSettled(page, ATLAS_B, WIDE);
    const top = async (locator: Locator) => (await locator.boundingBox())?.y ?? Number.NaN;
    const viewTop = await top(view(page));
    const counts = await top(page.getByText(/^\d+ workloads?$/).first());
    const control = await top(page.getByRole('button', { name: /^Workload panel/ }));
    const full = await top(page.getByRole('button', { name: 'Full screen', exact: true }));

    expect([Math.abs(counts - viewTop) <= 4, Math.abs(control - viewTop) <= 4, full > viewTop + 4]).toStrictEqual([true, true, true]);

    await openSettled(page, ATLAS_B, PHONE);
    const phoneView = await top(view(page));
    const phoneControl = await top(page.getByRole('button', { name: /^Workload panel/ }));
    expect(Math.abs(phoneControl - phoneView)).toBeLessThanOrEqual(4);
  });

  // The focus order is the toolbar's order: View, Full screen, Namespaces, Lines, the panel's control.
  test('Tab from Map goes through the toolbar in its order', async ({ page }) => {
    await openSettled(page, ATLAS_B, WIDE);
    await viewButton(page, 'Map').focus();

    for (const name of ['Grid', 'Full screen', /^Namespaces: /, /^Lines: /, 'Workload panel']) {
      await page.keyboard.press('Tab');
      await expect(page.locator(':focus')).toHaveAccessibleName(name);
    }
  });

  // The starting view is chosen once, as the page opens: switching every kind of line off leaves the Map shown.
  test('switching off every kind of line leaves the Map shown', async ({ page }) => {
    await openSettled(page, ATLAS_B, WIDE);
    await expectView(page, 'Map');

    await openLines(page);
    await lineCheckbox(page, 'NetworkPolicy').click();
    await expect(lineCheckbox(page, 'NetworkPolicy')).not.toBeChecked();
    await lineCheckbox(page, 'Istio').click();
    await expect(lineCheckbox(page, 'Istio')).not.toBeChecked();
    await lineCheckbox(page, 'Ways in').click();
    await expect(lineCheckbox(page, 'Ways in')).not.toBeChecked();
    await expect(page.getByRole('application').getByLabel(/^From /)).toHaveCount(0);

    await expectView(page, 'Map');
  });

  // The Lines dropdown takes the room of the three switches it replaced, so a laptop's toolbar keeps one row.
  test('at 1280 by 800, the Namespaces and Lines summaries share a row with the Full screen button', async ({ page }) => {
    await openSettled(page, ATLAS_B, LAPTOP);
    const top = async (locator: Locator) => (await locator.boundingBox())?.y ?? Number.NaN;
    const full = await top(page.getByRole('button', { name: 'Full screen', exact: true }));
    const namespaces = await top(page.locator('summary').filter({ hasText: /^Namespaces: / }));
    const lines = await top(linesSummary(page));

    expect([near(namespaces - full, 0, 4), near(lines - full, 0, 4)]).toStrictEqual([0, 0]);
  });

  test('at 390 by 844 the Lines summary shows, and opened, its menu ends inside the window and the page does not scroll sideways', async ({ page }) => {
    await openSettled(page, ATLAS_B, PHONE);

    await expect(linesSummary(page)).toBeVisible();
    expect(await pageWidths(page)).toStrictEqual([PHONE.width, PHONE.width]);

    await openLines(page);
    const menu = (await linesGroup(page).boundingBox()) ?? { x: Number.NaN, width: Number.NaN };
    expect(menu.x + menu.width, "the right edge of the open Lines menu, against the window's 390 px").toBeLessThanOrEqual(PHONE.width);
    expect(await pageWidths(page)).toStrictEqual([PHONE.width, PHONE.width]);
  });
});
