import { expect, test } from '@playwright/test';
import { boxOf, clusterPicker, clusterSummary, menuButton, near, PHONE, SHORT } from './frame';
import { layoutCookie, pageWidths, WIDE } from './map';
import { VIEWS, viewsColumn } from './views-menu';

// The menu folds away to give the page the window: to a rail of the five views' icons on a wide window, and to a bar
// above the page on a phone. The browser keeps the choice in the layout cookie, so it holds on every page and after a
// reload. Each test starts in a context of its own, with no layout cookie.

/** Written in the layout cookie once the menu is folded; the other keys of the cookie do not matter here. */
const FOLDED = /(?:^|&)menu=collapsed(?:&|$)/;

test('the Menu button folds the menu to a rail of the five views from the keyboard, and brings it back', async ({ page }) => {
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
  }

  await page.keyboard.press('Space');
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(menu).toHaveAttribute('title', 'Hide the menu');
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

test('on a phone the menu starts folded to a bar above the page, and the map starts in the window', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/map/atlas-b');

  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).height, 61, 1)).toBe(61);
  await expect.poll(async () => (await boxOf(page.getByRole('application', { name: 'Policy map of atlas-b', exact: true }))).y).toBeLessThan(PHONE.height);
});

test('on a short laptop window nothing scrolls sideways with the menu open or folded, and the folded menu ends with Data sources and Sign out', async ({ page }) => {
  await page.setViewportSize(SHORT);
  await page.goto('/map/atlas-b');
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => pageWidths(page)).toStrictEqual([SHORT.width, SHORT.width]);

  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => pageWidths(page)).toStrictEqual([SHORT.width, SHORT.width]);
  // Folding hides words from the eye only: the column still says where the data comes from, and Sign out comes last.
  await expect(viewsColumn(page)).toHaveText(/Data sources[\s\S]*Sign out\s*$/);
});

test('a menu folded on a wide window becomes the bar on a phone, and the rail again on the wide window', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');
  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');

  await page.setViewportSize(PHONE);
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).height, 61, 1)).toBe(61);
  await expect.poll(() => pageWidths(page)).toStrictEqual([PHONE.width, PHONE.width]);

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
