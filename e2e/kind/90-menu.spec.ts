import { expect, test, type Page } from '@playwright/test';
import { boxOf, clusterPicker, clusterSummary, menuButton, near, PHONE, SHORT } from './frame';
import { layoutCookie, pageWidths, WIDE } from './map';
import { signOut, VIEWS, viewsColumn, whereInWindow } from './views-menu';

// The menu folds away to give the page the window: to a rail of the seven views' icons on a wide window, and to a bar
// above the page on a phone. The browser keeps the choice in the layout cookie, so it holds on every page and after a
// reload. Each test starts in a context of its own, with no layout cookie.

/** Written in the layout cookie once the menu is folded; the other keys of the cookie do not matter here. */
const FOLDED = /(?:^|&)menu=collapsed(?:&|$)/;

/** A phone narrower than PHONE, where each view of the folded bar has the least room. */
const SMALL_PHONE = { width: 360, height: 800 };

/** netatlas's mark at the head of the views column, named as journey 22 finds it. */
const mark = (page: Page) => viewsColumn(page).getByRole('img', { name: 'netatlas', exact: true });

/** Each view's link width in the column, or `at least 32` for one a finger can press; a narrower one prints its width. */
async function viewWidths(page: Page): Promise<(number | string)[]> {
  const links = await viewsColumn(page).getByRole('link').all();
  return (await Promise.all(links.map(async (link) => (await boxOf(link)).width))).map((width) => (width >= 32 ? 'at least 32' : width));
}

test('the Menu button folds the menu to a rail of the seven views from the keyboard, and brings it back', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');
  const menu = menuButton(page);
  const picker = clusterPicker(page, 'atlas-b');
  await clusterSummary(page, 'atlas-b').click();
  await expect(picker).toHaveAttribute('open', '');
  await expect(menu).toHaveAttribute('aria-expanded', 'true');

  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toHaveAttribute('title', 'Show the menu');
  await expect(menu).toBeFocused();
  // Folding closes the picker, whose list would otherwise hang out of a rail too narrow for it.
  await expect(picker).not.toHaveAttribute('open');
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).width, 64, 1)).toBe(64);
  // Each view's words stay its name for assistive technology, and its tooltip says it to the eye.
  const links = viewsColumn(page).getByRole('link');
  await expect(links).toHaveCount(VIEWS.length);
  for (const [i, name] of VIEWS.entries()) {
    await expect(links.nth(i)).toHaveAccessibleName(name);
    await expect(links.nth(i)).toHaveAttribute('title', name);
    // The rail shows each view by its icon alone.
    await expect(links.nth(i).locator('svg')).toBeVisible();
  }

  await page.keyboard.press('Space');
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(menu).toHaveAttribute('title', 'Hide the menu');
});

// The rail holds the seven views and Sign out in one column a laptop window shows whole, so Sign out is in view at a
// page's top without a scroll of the page or of the rail. atlas-b's Traffic page is longer than the window.
test('at 1440 by 900 the folded menu shows Sign out inside the window, with the page at its top', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/traffic/atlas-b');
  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).width, 64, 1)).toBe(64);

  expect({ signOut: await whereInWindow(signOut(page)), scrollY: await page.evaluate(() => window.scrollY) }).toStrictEqual({ signOut: 'inside the window', scrollY: 0 });
});

test('a folded menu stays folded on the next page and after a reload', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');
  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => layoutCookie(page.context())).toMatch(FOLDED);

  await page.goto('/traffic/atlas-b');
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');

  await page.reload();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
});

// The bar is one row of 61 px with all seven views in it: each view's link stays at least 32 px wide, a size a finger
// can press, and the bar does not push the page sideways. Seven views fit that one row only because the folded bar
// leaves out netatlas's mark; the mark shows again once Menu opens the menu. A second row would push every page on a
// phone 44 px lower.
test('on a phone the menu starts folded to a bar above the page, and the map starts in the window', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/map/atlas-b');

  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).height, 61, 1)).toBe(61);
  await expect.poll(async () => (await boxOf(page.getByRole('application', { name: 'Policy map of atlas-b', exact: true }))).y).toBeLessThan(PHONE.height);
  await expect(viewsColumn(page).getByRole('link')).toHaveCount(VIEWS.length);
  await expect.poll(() => viewWidths(page)).toStrictEqual(VIEWS.map(() => 'at least 32'));
  await expect.poll(() => pageWidths(page)).toStrictEqual([PHONE.width, PHONE.width]);
  await expect(mark(page)).toBeHidden();

  // The narrowest phone the bar is made for: the same one row, each view at its least width.
  await page.setViewportSize(SMALL_PHONE);
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).height, 61, 1)).toBe(61);
  await expect.poll(() => viewWidths(page)).toStrictEqual(VIEWS.map(() => 'at least 32'));
  await expect.poll(() => pageWidths(page)).toStrictEqual([SMALL_PHONE.width, SMALL_PHONE.width]);
  await expect(mark(page)).toBeHidden();

  // The hidden mark is still the menu's head: Menu brings it back with the open menu.
  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(mark(page)).toBeVisible();
});

test('on a short laptop window nothing scrolls sideways with the menu open or folded, and the folded menu ends with Sign out', async ({ page }) => {
  await page.setViewportSize(SHORT);
  await page.goto('/map/atlas-b');
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => pageWidths(page)).toStrictEqual([SHORT.width, SHORT.width]);

  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => pageWidths(page)).toStrictEqual([SHORT.width, SHORT.width]);
  // Folding hides words from the eye only, so Sign out still comes last; where the data comes from is in the header.
  await expect(viewsColumn(page)).toHaveText(/Sign out\s*$/);
  await expect(viewsColumn(page)).not.toContainText('Data sources');
});

test('a menu folded on a wide window becomes the bar on a phone, and the rail again on the wide window', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');
  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');

  await page.setViewportSize(PHONE);
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).height, 61, 1)).toBe(61);
  await expect.poll(() => viewWidths(page)).toStrictEqual(VIEWS.map(() => 'at least 32'));
  await expect.poll(() => pageWidths(page)).toStrictEqual([PHONE.width, PHONE.width]);
  await expect(mark(page)).toBeHidden();

  await page.setViewportSize(WIDE);
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).width, 64, 1)).toBe(64);
});

test('where the browser refuses the cookie, folding holds on the page and a reload shows the menu open again', async ({ page }) => {
  // The browser throws away every cookie the page writes, as one set to refuse a site's cookies does. Reading still
  // works, so the session cookie the server set keeps the person signed in.
  await page.addInitScript(() => {
    const cookie = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
    Object.defineProperty(Document.prototype, 'cookie', {
      configurable: true,
      get(this: Document): string {
        return String(cookie?.get?.call(this) ?? '');
      },
      set(): void {
        // Refused.
      },
    });
  });
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');

  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  // The control of the script above: the fold wrote nothing the browser kept.
  expect(await layoutCookie(page.context())).toBe(undefined);

  await page.reload();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
});
