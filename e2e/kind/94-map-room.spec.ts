import { expect, test, type Page } from '@playwright/test';
import { ensureManyWorkloads, MANY_NAMESPACE, removeManyWorkloads } from './many-workloads';
import { countRefreshes, coveredAtStart, emptyGround, enterFullScreen, leastNameSize, openSettled, pageWidths, placeOnCanvas, setLayoutCookie, settled, THREE_REFRESHES, WIDE } from './map';

// Full screen is the page's own room: the map, its toolbar and its legend fill the window, and the menu, the header and
// the rest of the page are inert under it. The legend folds to one line, remembered apart on the page and in full screen.

const SIZES = [
  { width: 1440, height: 900 },
  { width: 1008, height: 457 },
  { width: 390, height: 844 },
];
const FULL = { width: 1256, height: 610 };
const CART = 'shop/Deployment/cart';

const atBy = (s: { readonly width: number; readonly height: number }) => `${s.width} by ${s.height}`;
const fullScreen = (page: Page) => page.getByRole('button', { name: 'Full screen', exact: true });
const legend = (page: Page) => page.getByRole('button', { name: 'Legend', exact: true });
const application = (page: Page) => page.getByRole('application');

/** Whether the menu's navigation is inert, itself or by an element around it: the room makes the rest of the frame inert. */
const navigationInert = (page: Page) => page.getByRole('navigation', { name: 'Views', exact: true, includeHidden: true }).evaluate((e) => e.closest('[inert]') !== null);

/** Whether a box lies inside the window, a pixel allowed for rounding. */
async function insideWindow(page: Page, box: { x: number; y: number; width: number; height: number } | null): Promise<boolean> {
  const size = page.viewportSize();
  return box !== null && size !== null && box.x >= -1 && box.y >= -1 && box.x + box.width <= size.width + 1 && box.y + box.height <= size.height + 1;
}

/** Full screen fills the window and makes the rest inert; Escape leaves it and gives the focus back to its button. */
async function expectFullScreenAndBack(page: Page, path: string, size: { readonly width: number; readonly height: number }): Promise<void> {
  await openSettled(page, path, size);
  await enterFullScreen(page);

  expect([await navigationInert(page), await insideWindow(page, await application(page).boundingBox()), await pageWidths(page)]).toStrictEqual([true, true, [size.width, size.width]]);

  await page.keyboard.press('Escape');
  await expect(fullScreen(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(fullScreen(page)).toBeFocused();
  expect(await navigationInert(page)).toBe(false);
}

test.describe('the map in its room', () => {
  test.beforeAll(() => {
    // Making 30 workloads and waiting until each is available takes up to the fixture's 180 s wait.
    test.setTimeout(240_000);
    ensureManyWorkloads();
  });

  test.afterAll(() => {
    test.setTimeout(150_000);
    removeManyWorkloads();
  });

  // atlas-a's map of many has no line, so with no choice remembered it would start in the Grid.
  test.beforeEach(async ({ context, baseURL }) => {
    await setLayoutCookie(context, baseURL, 'view.atlas-a=map');
  });

  for (const size of SIZES) {
    test(`at ${atBy(size)} Full screen fills the window with the Policy map and makes the menu inert, and Escape leaves it`, async ({ page }) => {
      await expectFullScreenAndBack(page, '/map/atlas-b', size);
    });

    // In full screen the legend starts folded, so the map keeps the room and the legend's button stays in the window.
    test(`at ${atBy(size)} in full screen the folded legend keeps 12 px from the window's bottom, and the canvas is 240 px tall or more`, async ({ page }) => {
      await openSettled(page, '/map/atlas-b', size);
      await enterFullScreen(page);
      await expect(legend(page)).toHaveAttribute('aria-expanded', 'false');

      const button = await legend(page).boundingBox();
      const canvas = await application(page).boundingBox();
      expect([(button?.y ?? 0) + (button?.height ?? 0) <= size.height - 12, (canvas?.height ?? 0) >= 240]).toStrictEqual([true, true]);
    });
  }

  test('at 1440 by 900 Full screen fills the window with the Traffic map and makes the menu inert, and Escape leaves it', async ({ page }) => {
    await expectFullScreenAndBack(page, '/traffic/atlas-b', WIDE);
  });

  test('the legend starts open on the page and folded in full screen, and each place remembers its own', async ({ page }) => {
    await openSettled(page, '/map/atlas-b', WIDE);
    await expect(legend(page)).toHaveAttribute('aria-expanded', 'true');

    await enterFullScreen(page);
    await expect(legend(page)).toHaveAttribute('aria-expanded', 'false');
    await legend(page).click();
    await expect(legend(page)).toHaveAttribute('aria-expanded', 'true');

    await page.reload();
    await settled(page);
    await enterFullScreen(page);
    await expect(legend(page)).toHaveAttribute('aria-expanded', 'true');

    await page.keyboard.press('Escape');
    await expect(fullScreen(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(legend(page)).toHaveAttribute('aria-expanded', 'true');
  });

  // Folded, the legend's row is its button alone; the hint before the map is hidden from the eye and still read first.
  test('folding the legend on the page keeps the hint before the map for a screen reader, hidden from the eye', async ({ page }) => {
    await openSettled(page, '/map/atlas-b', WIDE);
    await legend(page).focus();
    await page.keyboard.press('Space');
    await expect(legend(page)).toHaveAttribute('aria-expanded', 'false');
    await settled(page);

    const hint = await page.evaluate(() => {
      const first = [...document.querySelectorAll('p')].find((p) => (p.textContent ?? '').startsWith('Choose a workload'));
      const map = document.querySelector('[role="application"]');
      if (!first || !map) return 'no hint or no map';
      return { beforeTheMap: (first.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, narrow: first.getBoundingClientRect().width <= 1 };
    });
    expect(hint).toStrictEqual({ beforeTheMap: true, narrow: true });
  });

  for (const path of ['/map/atlas-b', `/map/atlas-a?ns=${MANY_NAMESPACE}`]) {
    test(`at 1256 by 610 in full screen every name of ${path} is drawn at 11 px or more, and nothing floats over a box, a title or a label`, async ({ page }) => {
      await openSettled(page, path, FULL);
      await enterFullScreen(page);

      expect(await leastNameSize(page)).toBeGreaterThanOrEqual(11);
      expect(await coveredAtStart(page)).toStrictEqual([]);
    });
  }

  // A window under 640 px tall hides the hint and the kinds' names from the eye and takes 12 px paddings, so the map
  // starts in the window's top half; in full screen the toolbar is one row.
  test('at 1008 by 457 the canvas starts in the top half of the window, and in full screen the toolbar is one row', async ({ page }) => {
    await openSettled(page, '/map/atlas-b', { width: 1008, height: 457 });
    expect(((await application(page).boundingBox())?.y ?? Number.NaN) < 228).toBe(true);

    await enterFullScreen(page);
    const button = await fullScreen(page).boundingBox();
    const namespaces = await page.locator('summary', { hasText: /^Namespaces: / }).boundingBox();
    expect(Math.abs((button?.y ?? Number.NaN) - (namespaces?.y ?? Number.NaN))).toBeLessThanOrEqual(4);
  });

  // The page renders again from the server whenever the cluster changes; full screen is the page's own state above it.
  test('full screen stays on through three live refreshes', async ({ page }) => {
    test.setTimeout(THREE_REFRESHES + 60_000);
    await openSettled(page, '/map/atlas-b', WIDE);
    await enterFullScreen(page);
    const refreshes = countRefreshes(page, '/map/atlas-b');

    await expect.poll(refreshes, { timeout: THREE_REFRESHES }).toBeGreaterThanOrEqual(3);
    await settled(page);
    await expect(fullScreen(page)).toHaveAttribute('aria-pressed', 'true');
  });

  test('in full screen an upright wheel over the map moves the map', async ({ page }) => {
    await openSettled(page, '/map/atlas-b', WIDE);
    await enterFullScreen(page);
    const ground = await emptyGround(page);
    const start = await placeOnCanvas(page, CART);

    await page.mouse.move(ground.x, ground.y);
    await page.mouse.wheel(0, 120);

    await expect.poll(async () => start.y - (await placeOnCanvas(page, CART)).y).toBeGreaterThan(30);
  });
});

// Every box of a map is a link, so on a large cluster the boxes are hundreds of Tab stops between the toolbar and what
// follows the map. A link before the canvas skips them, to the first control after the canvas: the bar under it, which
// starts with Zoom In.
for (const [path, name] of [
  ['/map/atlas-b', 'Policy map of atlas-b'],
  ['/traffic/atlas-b', 'Traffic map of atlas-b'],
] as const) {
  test(`on ${path} the keyboard meets Skip the map just before the boxes, and it moves the focus to Zoom In`, async ({ page }) => {
    await openSettled(page, path, WIDE);
    const skip = page.getByRole('link', { name: 'Skip the map', exact: true });

    // The first box in the document is the first Tab stop on the canvas, so the stop before it is the one before the canvas.
    await page.getByRole('application', { name, exact: true }).getByRole('link').first().focus();
    await page.keyboard.press('Shift+Tab');
    await expect(skip).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Zoom In', exact: true })).toBeFocused();
  });
}
