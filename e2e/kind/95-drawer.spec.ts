import { expect, test, type Page } from '@playwright/test';
import { countRefreshes, drawer, nextFrames, openSettled, pageWidths, settled, THREE_REFRESHES, underDrawer, WIDE } from './map';

// A workload's panel is a drawer over the right of the page: the map keeps its width under it and stays usable beside
// it. It is not a dialog, so nothing is inert and the focus is not held in it; a box it would cover moves out from under it.

const OWNER = { width: 1008, height: 457 };
const PHONE = { width: 390, height: 844 };
const CART = 'shop/Deployment/cart';
/**
 * A workload whose box the map starts with in its right part at 1440 by 900: traffic's namespace stands right of
 * local-path-storage's, so server's box starts about 300 px right of where the 640 px drawer begins.
 */
const SERVER = 'traffic/Deployment/server';
const HINT = 'Choose a workload to see what may call it and what it may call.';

/** A workload's box link as drawn: the Map and the Grid each hold one, and only the shown view's is visible. */
const boxLink = (page: Page, id: string) => page.locator(`a[data-workload="${id}"]`).filter({ visible: true });
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true });
/** A group's button in the drawer, by the start of its title: its name holds the group's count after the title. */
const group = (page: Page, title: RegExp) => drawer(page).getByRole('button', { name: title });

async function chooseCart(page: Page): Promise<void> {
  await page.getByRole('link', { name: /^cart\b/ }).click();
  await expect(drawer(page)).toHaveAttribute('data-drawer', 'open');
  await expect(heading(page, 'cart')).toBeFocused();
  await settled(page);
}

/** What is open, read at once: the Namespaces dropdown, the drawer and full screen. */
const openParts = (page: Page) =>
  page.evaluate(() => {
    const namespaces = [...document.querySelectorAll('details')].find((d) => (d.querySelector('summary')?.textContent ?? '').startsWith('Namespaces: '));
    return [namespaces?.open ?? 'no Namespaces', document.querySelector('[data-drawer]')?.getAttribute('data-drawer') === 'open', document.documentElement.hasAttribute('data-full')];
  });

for (const [size, width] of [
  [WIDE, 640],
  [OWNER, 504],
  [PHONE, 390],
] as const) {
  test(`at ${size.width} by ${size.height} choosing cart opens its panel as a drawer ${width} px wide, with the focus on its name`, async ({ page }) => {
    await openSettled(page, '/map/atlas-b', size);
    await chooseCart(page);

    await expect(page.getByRole('complementary', { name: 'cart', exact: true })).toBeVisible();
    expect(Math.abs(((await drawer(page).boundingBox())?.width ?? Number.NaN) - width)).toBeLessThanOrEqual(1);
  });
}

for (const size of [WIDE, OWNER]) {
  test(`at ${size.width} by ${size.height} the drawer opens beside cart's box, not over it`, async ({ page }) => {
    await openSettled(page, '/map/atlas-b', size);
    await chooseCart(page);

    expect(await underDrawer(page, CART)).toBe(0);
  });
}

// The page opens with the drawer already open, and the map is put at its start after that: the chosen box is moved out
// from under the drawer then too. The first read is the row's premise, on the same map with nothing chosen.
test('at 1440 by 900 a page opened with server chosen shows its box beside the drawer, not under it', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);
  const start = await page.getByTestId(`rf__node-${SERVER}`).boundingBox();

  await openSettled(page, `/map/atlas-b?w=${SERVER}`, WIDE);
  await expect(drawer(page)).toHaveAttribute('data-drawer', 'open');
  await expect.poll(async () => [(start?.x ?? Number.NaN) >= WIDE.width - 640, await underDrawer(page, SERVER)]).toStrictEqual([true, 0]);
});

test('with the drawer open, Enter on another box shows that workload in it, with the focus on its name', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);
  await chooseCart(page);

  await page.getByRole('link', { name: /^recommender\b/ }).focus();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('complementary', { name: 'recommender', exact: true })).toBeVisible();
  await expect(heading(page, 'recommender')).toBeFocused();
});

test("Escape closes the drawer, gives the focus back to cart's box and names cart on the control, and cart's box opens it again", async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);
  await chooseCart(page);

  await page.keyboard.press('Escape');
  await expect(drawer(page)).not.toHaveAttribute('data-drawer', 'open');
  await expect(boxLink(page, CART)).toBeFocused();
  await expect(page.getByRole('button', { name: 'Workload panel: cart', exact: true })).toBeVisible();

  await boxLink(page, CART).click();
  await expect(drawer(page)).toHaveAttribute('data-drawer', 'open');
  await expect(page.getByRole('complementary', { name: 'cart', exact: true })).toBeVisible();
});

/** The tag and the workload of the element that holds the focus: `['BODY', null]` once the focus is lost. */
const focused = (page: Page) => page.evaluate(() => [document.activeElement?.tagName ?? null, document.activeElement?.getAttribute('data-workload') ?? null]);

// The panel of a box pressed with nothing chosen comes with the navigation to ?w=, and its heading takes the focus as it
// appears. An Escape pressed before it comes must not be undone by it: the heading would take the focus inside the
// closed drawer, and lose it to the page once the drawer is hidden. Unheld, the panel mostly comes before the Escape and
// the row would pass whatever the heading does, so the journey holds every request for cart's page, a prefetch too,
// until after the Escape.
test("an Escape pressed before cart's panel comes leaves the focus on cart's box when the panel comes", async ({ page }) => {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = 0;
  await page.route((url) => url.pathname === '/map/atlas-b' && url.searchParams.get('w') === CART, async (route) => {
    held += 1;
    await released;
    await route.continue();
  });
  await openSettled(page, '/map/atlas-b', WIDE);
  const title = drawer(page).getByRole('heading', { level: 2, name: 'cart', exact: true, includeHidden: true });

  await page.getByRole('link', { name: /^cart\b/ }).click();
  await expect(drawer(page)).toHaveAttribute('data-drawer', 'open');
  await expect(boxLink(page, CART)).toBeFocused();
  await expect.poll(() => held).toBeGreaterThan(0);
  await expect(title).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(drawer(page)).not.toHaveAttribute('data-drawer', 'open');

  release();
  await expect(title).toHaveCount(1);
  await expect.poll(() => new URL(page.url()).searchParams.get('w')).toBe(CART);
  await expect.poll(() => focused(page)).toStrictEqual(['A', CART]);
  // The closed drawer is hidden once its slide ends; a heading focused in it loses the focus to the page then.
  await expect(drawer(page)).toBeHidden();
  await expect.poll(() => focused(page)).toStrictEqual(['A', CART]);
});

// One thing per press, from the top down: the open dropdown, then the drawer, then full screen.
test('with Namespaces open, the drawer open and full screen on, each Escape closes one of them in that order', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);
  await chooseCart(page);
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.locator('summary', { hasText: /^Namespaces: / }).click();
  await expect.poll(() => openParts(page)).toStrictEqual([true, true, true]);

  const after = [];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Escape');
    await nextFrames(page);
    after.push(await openParts(page));
  }
  expect(after).toStrictEqual([
    [false, true, true],
    [false, false, true],
    [false, false, false],
  ]);
});

test("Kubescape saw starts folded while the map draws none of its lines and open while it does, and a folded group stays folded after a reload", async ({ page }) => {
  await openSettled(page, `/map/atlas-b?w=${CART}`, WIDE);
  await expect(group(page, /^Kubescape saw/)).toHaveAttribute('aria-expanded', 'false');

  await openSettled(page, `/map/atlas-b?show=networkpolicy,istio,observed&w=${CART}`, WIDE);
  await expect(group(page, /^Kubescape saw/)).toHaveAttribute('aria-expanded', 'true');

  await group(page, /^May call it/).focus();
  await page.keyboard.press('Enter');
  await expect(group(page, /^May call it/)).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(group(page, /^May call it/)).toHaveAttribute('aria-expanded', 'false');
});

test('on the Traffic page What stands out starts closed, and its control opens it', async ({ page }) => {
  await openSettled(page, '/traffic/atlas-b', WIDE);
  const control = page.getByRole('button', { name: 'What stands out', exact: true });
  await expect(control).toHaveAttribute('aria-expanded', 'false');

  await control.click();
  await expect(page.getByRole('region', { name: 'Traffic no policy covers' })).toBeVisible();
});

// Chosen by a box with nothing chosen before, then gone from the address by Back: the drawer stays open and shows the
// empty form a page opened with no workload chosen shows.
test('choosing cart and going Back leaves the drawer open on its empty form', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);
  await chooseCart(page);

  await page.goBack();
  await expect(page).toHaveURL(/\/map\/atlas-b$/);
  await expect(drawer(page)).toHaveAttribute('data-drawer', 'open');
  await expect(drawer(page).getByRole('heading', { name: 'Workload', exact: true })).toBeVisible();
  await expect(drawer(page).getByText(HINT, { exact: true })).toBeVisible();
});

// A ?w= for a workload the map does not draw: the drawer shows its empty form, and Escape gives the focus to its control.
test('a link to a workload the map does not draw opens the empty drawer, and Escape gives the focus to the control', async ({ page }) => {
  await openSettled(page, '/map/atlas-b?w=shop/Deployment/nope', WIDE);

  await expect(drawer(page).getByRole('heading', { name: 'Workload', exact: true })).toBeVisible();
  await expect(drawer(page).getByText(HINT, { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  const control = page.getByRole('button', { name: 'Workload panel', exact: true });
  await expect(control).toBeVisible();
  await expect(control).toBeFocused();
});

// The page renders again from the server whenever the cluster changes; the drawer closed by hand and a folded group
// are the page's own state and the layout cookie's, which the renders keep.
test('the drawer closed by hand and a folded group stay so through three live refreshes', async ({ page }) => {
  test.setTimeout(THREE_REFRESHES + 60_000);
  await openSettled(page, `/map/atlas-b?w=${CART}`, WIDE);
  await group(page, /^It may call/).click();
  await expect(group(page, /^It may call/)).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Close panel', exact: true }).click();
  await expect(drawer(page)).not.toHaveAttribute('data-drawer', 'open');
  const refreshes = countRefreshes(page, '/map/atlas-b');

  await expect.poll(refreshes, { timeout: THREE_REFRESHES }).toBeGreaterThanOrEqual(3);
  await settled(page);
  await expect(drawer(page)).not.toHaveAttribute('data-drawer', 'open');
  await page.getByRole('button', { name: 'Workload panel: cart', exact: true }).click();
  await expect(group(page, /^It may call/)).toHaveAttribute('aria-expanded', 'false');
});

test('a drawer open when the window narrows to a phone takes the whole width, and the page does not scroll sideways', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', OWNER);
  await chooseCart(page);

  await page.setViewportSize(PHONE);
  await settled(page);
  expect([Math.round((await drawer(page).boundingBox())?.width ?? Number.NaN), await pageWidths(page)]).toStrictEqual([390, [390, 390]]);
});

// The focus never sits under the open drawer: a box under it moves out from under it, and anything else under it closes it.
// After the drawer's own controls the Tab reaches the map's boxes, and the drawer is open at each of them: a drawer
// closed at the first Tab would leave nothing under it too, so the boxes are where the row tells the two apart.
test('at 1008 by 457, tabbing from Close panel never leaves the focus under the open drawer, which stays open at each box', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', OWNER);
  await chooseCart(page);
  await page.getByRole('button', { name: 'Close panel', exact: true }).focus();

  const hidden = [], boxes = [];
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    await settled(page);
    const stop = await page.evaluate(() => {
      const aside = document.querySelector('[data-drawer]'), active = document.activeElement;
      // A box of the map: its link inside one of React Flow's nodes.
      const box = active?.closest('.react-flow__node') ? active.getAttribute('data-workload') : null;
      const open = aside?.getAttribute('data-drawer') === 'open';
      if (!aside || !active || !open || aside.contains(active)) return { box, open, under: null };
      const a = aside.getBoundingClientRect(), r = active.getBoundingClientRect();
      const meets = r.right > a.left && r.left < a.right && r.bottom > a.top && r.top < a.bottom;
      return { box, open, under: meets ? (active.getAttribute('aria-label') ?? (active.textContent ?? '').trim().slice(0, 40)) : null };
    });
    if (stop.under !== null) hidden.push(`Tab ${i + 1}: ${stop.under}`);
    if (stop.box !== null) boxes.push(stop.open ? 'open' : `Tab ${i + 1}: ${stop.box} with the drawer closed`);
  }
  expect({ hidden, boxesReached: boxes.length > 0, closedAtABox: boxes.filter((b) => b !== 'open') }).toStrictEqual({ hidden: [], boxesReached: true, closedAtABox: [] });
});

/** Records how many animations the drawer runs at the moment it opens, read in the page as `data-drawer` turns `open`. */
async function animationsWhenOpened(page: Page): Promise<number> {
  await page.evaluate(() => {
    const seen = window as unknown as { drawerAnimations?: number };
    new MutationObserver(() => {
      const open = document.querySelector('[data-drawer="open"]');
      if (open && seen.drawerAnimations === undefined) seen.drawerAnimations = open.getAnimations().length;
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-drawer'] });
  });
  await chooseCart(page);
  return page.evaluate(() => (window as unknown as { drawerAnimations?: number }).drawerAnimations ?? Number.NaN);
}

test('with reduced motion the drawer opens with no animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSettled(page, '/map/atlas-b', WIDE);

  expect(await animationsWhenOpened(page)).toBe(0);
});

// The control of the row above: without reduced motion the same read sees the drawer's slide.
test('without reduced motion the drawer slides in', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openSettled(page, '/map/atlas-b', WIDE);

  expect(await animationsWhenOpened(page)).toBeGreaterThan(0);
});

// A group with nothing in it is its heading alone, with no button to fold it.
test('choosing recommender shows Selected by no policy as a heading with no button', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);
  await page.getByRole('link', { name: /^recommender\b/ }).click();

  await expect(page.getByRole('heading', { name: 'Selected by no policy', exact: true })).toBeVisible();
  await expect(drawer(page).getByRole('button', { name: /^Selected by/ })).toHaveCount(0);
});
