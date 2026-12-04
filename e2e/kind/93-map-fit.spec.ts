import { expect, test, type Page } from '@playwright/test';
import { ensureManyWorkloads, MANY_NAMESPACE, removeManyWorkloads } from './many-workloads';
import { coveredAtStart, emptyGround, layoutCookie, leastNameSize, nextFrames, openSettled, pageWidths, placeOnCanvas, setLayoutCookie, settled, WIDE } from './map';

// The Policy map starts at a size its names can be read at, on atlas-b's map, which has lines, and on 30 workloads with
// no line between them in the namespace many of atlas-a, the kind of cluster the map used to draw in one long row.
// atlas-a's map of many has no line, so with no choice remembered it would start in the Grid: each page here carries
// the layout cookie's choice of the Map for atlas-a.

const SIZES = [
  { width: 1440, height: 900 },
  { width: 1080, height: 800 },
  { width: 1008, height: 457 },
];
const PHONE = { width: 390, height: 844 };
const MAPS = [
  { cluster: 'atlas-b', path: '/map/atlas-b' },
  { cluster: 'atlas-a', path: `/map/atlas-a?ns=${MANY_NAMESPACE}` },
];
const CART = 'shop/Deployment/cart';
const POSTGRES = 'payments/Deployment/postgres';
const MAP_ONLY = 'view.atlas-a=map';

const application = (page: Page) => page.getByRole('application');
const atBy = (s: { readonly width: number; readonly height: number }) => `${s.width} by ${s.height}`;

test.describe('the Policy map at its start', () => {
  test.beforeAll(() => {
    // Making 30 workloads and waiting until each is available takes up to the fixture's 180 s wait.
    test.setTimeout(240_000);
    ensureManyWorkloads();
  });

  test.afterAll(() => {
    test.setTimeout(150_000);
    removeManyWorkloads();
  });

  test.beforeEach(async ({ context, baseURL }) => {
    await setLayoutCookie(context, baseURL, MAP_ONLY);
  });

  for (const size of SIZES) {
    for (const map of MAPS) {
      test(`at ${atBy(size)} every workload name on ${map.cluster}'s map is drawn at 11 px or more`, async ({ page }) => {
        await openSettled(page, map.path, size);

        expect(await leastNameSize(page)).toBeGreaterThanOrEqual(11);
      });

      // React Flow's own buttons and its credit floated over the canvas's corners, over boxes at the start; they are
      // in the bar under the map now, so the canvas holds the boxes alone and nothing floats over them.
      test(`at ${atBy(size)} ${map.cluster}'s map holds no control but its boxes, and nothing floats over a box, a title or a label`, async ({ page }) => {
        await openSettled(page, map.path, size);
        const controls = await application(page)
          .getByRole('button')
          .or(application(page).getByRole('link'))
          .evaluateAll((els) => els.filter((e) => e.matches('button') || !e.closest('.react-flow__node')).map((e) => (e.textContent ?? '').trim() || (e.getAttribute('aria-label') ?? '')));

        expect([controls, await coveredAtStart(page)]).toStrictEqual([[], []]);
      });
    }
  }

  for (const size of [...SIZES, PHONE]) {
    test(`at ${atBy(size)} neither map scrolls the page sideways`, async ({ page }) => {
      for (const map of MAPS) {
        await openSettled(page, map.path, size);

        expect(await pageWidths(page), map.path).toStrictEqual([size.width, size.width]);
      }
    });
  }

  test('the zoom buttons, Fit View, Minimap and the React Flow link sit under the map', async ({ page }) => {
    await openSettled(page, '/map/atlas-b', WIDE);
    const canvas = await application(page).boundingBox();
    const parts = [
      page.getByRole('button', { name: 'Zoom In', exact: true }),
      page.getByRole('button', { name: 'Zoom Out', exact: true }),
      page.getByRole('button', { name: 'Fit View', exact: true }),
      page.getByRole('button', { name: 'Minimap', exact: true }),
      page.getByRole('link', { name: 'React Flow', exact: true }),
    ];
    const tops = [];
    for (const part of parts) tops.push((await part.boundingBox())?.y ?? Number.NaN);

    // At or below the canvas's bottom, half a pixel allowed for rounding.
    expect(tops.map((top) => top >= (canvas?.y ?? 0) + (canvas?.height ?? 0) - 0.5)).toStrictEqual([true, true, true, true, true]);
  });

  test('Minimap shows the minimap and hides it again, and an open minimap is seen over a box moved under it', async ({ page }) => {
    // Only the shop's namespace: its canvas lies whole in the window, so a box can be moved to the canvas's lower right.
    await openSettled(page, '/map/atlas-b?ns=shop', WIDE);
    const minimap = page.getByRole('button', { name: 'Minimap', exact: true });

    await minimap.click();
    await expect(minimap).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Mini Map', { exact: true })).toBeVisible();
    await minimap.click();
    await expect(minimap).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByLabel('Mini Map', { exact: true })).toBeHidden();

    await minimap.click();
    await expect(page.getByLabel('Mini Map', { exact: true })).toBeVisible();
    // Drags the map so that cart's box ends with its middle 100 px from the canvas's right and 60 px from its bottom.
    const canvas = await application(page).boundingBox();
    const cart = await page.getByTestId(`rf__node-${CART}`).boundingBox();
    if (!canvas || !cart) throw new Error('the canvas or cart is not drawn');
    const shift = { x: canvas.x + canvas.width - 100 - (cart.x + cart.width / 2), y: canvas.y + canvas.height - 60 - (cart.y + cart.height / 2) };
    const from = await emptyGround(page, shift);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + shift.x, from.y + shift.y, { steps: 10 });
    await page.mouse.up();
    await settled(page);

    expect(await coveredAtStart(page)).toContain(`the minimap over ${CART}`);
  });

  test('on a phone, Tab to postgres brings its box whole into the canvas, and the canvas is not scrolled', async ({ page }) => {
    await openSettled(page, '/map/atlas-b', PHONE);
    const postgres = page.getByRole('link', { name: /^postgres\b/ });
    await page.getByRole('link', { name: /^Internet\b/ }).focus();
    for (let i = 0; i < 40 && !(await postgres.evaluate((l) => l === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(postgres).toBeFocused();
    await settled(page);

    const box = await placeOnCanvas(page, POSTGRES);
    const canvas = await application(page).evaluate((e) => ({ width: e.clientWidth, height: e.clientHeight, scrollTop: e.scrollTop }));
    // Whole in the canvas, a pixel allowed for rounding.
    expect([box.x >= -1, box.y >= -1, box.x + box.width <= canvas.width + 1, box.y + box.height <= canvas.height + 1, canvas.scrollTop]).toStrictEqual([true, true, true, true, 0]);
  });

  test("ArrowUp on a focused box moves the map 80 px down", async ({ page }) => {
    await openSettled(page, '/map/atlas-b', WIDE);
    await page.getByRole('link', { name: /^cart\b/ }).focus();
    await settled(page);
    const before = await placeOnCanvas(page, CART);

    await page.keyboard.press('ArrowUp');
    await nextFrames(page);

    await expect.poll(async () => (await placeOnCanvas(page, CART)).y - before.y).toBeGreaterThanOrEqual(79);
    expect((await placeOnCanvas(page, CART)).y - before.y).toBeLessThanOrEqual(81);
  });

  // One namespace with one workload has no line, so with no view remembered the page starts in the Grid. Shown as the
  // Map it is a strip, and the canvas keeps its least height. The Map is measured and packed when it is first shown,
  // so the page is let settle after the switch.
  test('a map of one small namespace, shown as the Map, has a canvas 360 px tall', async ({ page }) => {
    await openSettled(page, '/map/atlas-b?ns=local-path-storage', WIDE);
    const view = page.getByRole('group', { name: 'View', exact: true });
    await expect(view.getByRole('button', { pressed: true })).toHaveAccessibleName('Grid');

    await view.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(view.getByRole('button', { pressed: true })).toHaveAccessibleName('Map');
    await expect(application(page)).toBeVisible();
    await settled(page);

    const height = (await application(page).boundingBox())?.height ?? Number.NaN;
    expect(Math.abs(height - 360)).toBeLessThanOrEqual(1);
  });

  // The server packs the map for the width the browser wrote last in the layout cookie, so once a page of this width
  // has been seen, the server draws the canvas as tall as the browser does, and nothing under it moves when the script runs.
  test("after one visit, the canvas is as tall before the page's script runs as after", async ({ page, context, browser }) => {
    const size = { width: 1280, height: 900 };
    await openSettled(page, '/map/atlas-b', size);
    await expect.poll(async () => (await layoutCookie(context)) ?? '').toMatch(/(^|&)mapWidth=\d+(&|$)/);
    const withScript = (await application(page).boundingBox())?.height ?? Number.NaN;

    const scriptless = await browser.newContext({ storageState: await context.storageState(), viewport: size, javaScriptEnabled: false });
    try {
      const without = await scriptless.newPage();
      await without.goto('/map/atlas-b');
      const height = (await without.getByRole('application', { name: 'Policy map of atlas-b', exact: true }).boundingBox())?.height ?? Number.NaN;

      expect(Math.abs(height - withScript), `${height} px without the script, ${withScript} px with it`).toBeLessThanOrEqual(1);
    } finally {
      await scriptless.close();
    }
  });

  test('a sideways wheel over the map moves the map, and an upright wheel scrolls the page', async ({ page }) => {
    await openSettled(page, '/map/atlas-b', WIDE);
    const ground = await emptyGround(page);
    const start = await placeOnCanvas(page, CART);

    await page.mouse.move(ground.x, ground.y);
    await page.mouse.wheel(120, 0);
    await expect.poll(async () => start.x - (await placeOnCanvas(page, CART)).x).toBeGreaterThan(30);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    const moved = await placeOnCanvas(page, CART);
    await page.mouse.wheel(0, 200);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await nextFrames(page);
    const after = await placeOnCanvas(page, CART);
    expect([Math.abs(after.x - moved.x) <= 1, Math.abs(after.y - moved.y) <= 1]).toStrictEqual([true, true]);
  });
});

// The Traffic map starts at a size its names can be read at too, with alike workloads in rows, and its page does not
// scroll sideways on any of these windows.
test.describe('the Traffic map at its start', () => {
  for (const size of SIZES) {
    test(`at ${atBy(size)} every workload name on atlas-b's Traffic map is drawn at 11 px or more`, async ({ page }) => {
      await openSettled(page, '/traffic/atlas-b', size);

      expect(await leastNameSize(page)).toBeGreaterThanOrEqual(11);
    });
  }

  for (const size of [...SIZES, PHONE]) {
    test(`at ${atBy(size)} atlas-b's Traffic page does not scroll sideways`, async ({ page }) => {
      await openSettled(page, '/traffic/atlas-b', size);

      expect(await pageWidths(page)).toStrictEqual([size.width, size.width]);
    });
  }
});
