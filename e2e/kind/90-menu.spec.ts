import { expect, test, type Page } from '@playwright/test';
import { boxOf, clusterPicker, clusterSummary, menuButton, near, PHONE, phoneMenu, phoneMenuOpen, SHORT, SMALL_PHONE } from './frame';
import { drawer, layoutCookie, pageWidths, WIDE } from './map';
import { columnPlace, expectViewIcons, sidesInWindow, signOut, VIEWS, viewsColumn, whereInWindow } from './views-menu';

// The menu folds away to give the page the window: to a rail of the ten views' icons on a wide window, and on a phone
// to a bar above the page with netatlas's mark, the cluster and a Menu disclosure, which opens every page by name under
// the bar, with or without the page's scripts. On a wide window the browser keeps the fold in the layout cookie, so it
// holds on every page and after a reload; a phone keeps nothing, and starts every page with its list folded. Each test
// starts in a context of its own, with no layout cookie.

/** Written in the layout cookie once the menu is folded; the other keys of the cookie do not matter here. */
const FOLDED = /(?:^|&)menu=collapsed(?:&|$)/;

/** Written in the layout cookie once a folded menu is opened again on a wide window. */
const OPENED = /(?:^|&)menu=expanded(?:&|$)/;

/** A large phone, the widest window the phone's bar is measured at. */
const LARGE_PHONE = { width: 430, height: 932 };

/** The phones the bar is measured at, from the narrowest. */
const PHONES = [SMALL_PHONE, PHONE, LARGE_PHONE];

/** Where each view's link opens from atlas-b's Policy map, in the order of `VIEWS`. */
const PATHS = ['/', '/workloads/atlas-b', '/map/atlas-b', '/policies/atlas-b', '/traffic/atlas-b', '/outbound/atlas-b', '/exposure/atlas-b', '/findings/atlas-b', '/alerts/atlas-b', '/access/atlas-b'];

const atBy = (s: { readonly width: number; readonly height: number }) => `${s.width} by ${s.height}`;

/** netatlas's mark at the head of the views column, named as journey 22 finds it. */
const mark = (page: Page) => viewsColumn(page).getByRole('img', { name: 'netatlas', exact: true });

/** The logo's word, which the phone's bar keeps for assistive technology and hides from the eye. */
const markWord = (page: Page) => viewsColumn(page).getByText('netatlas', { exact: true });

/** The column's links: the views wherever they are drawn, and the cluster list's choices while that list is open. */
const columnLinks = (page: Page) => viewsColumn(page).getByRole('link');

/** Which of the column's links is marked as the current page: `page` for it, null for every other. */
const currentMarks = (page: Page) => columnLinks(page).evaluateAll((links) => links.map((link) => link.getAttribute('aria-current')));

/** A box's width and height, each `at least 44` where a finger can press it, and otherwise the measure, which a failure prints. */
const pressable = (box: { readonly width: number; readonly height: number }) => ({
  width: box.width >= 44 ? 'at least 44' : box.width,
  height: box.height >= 44 ? 'at least 44' : box.height,
});

/**
 * The phone's folded bar: one row 61 px tall with the mark and Menu, which a finger can press, and no link, since the
 * bar draws no view and the cluster list is closed. The bar's size settles as the page's styles and script come in, so
 * it is waited for, never read once.
 */
async function expectFoldedBar(page: Page): Promise<void> {
  await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');
  await expect
    .poll(async () => ({ column: near((await boxOf(viewsColumn(page))).height, 61, 1), menu: pressable(await boxOf(phoneMenu(page))) }))
    .toStrictEqual({ column: 61, menu: { width: 'at least 44', height: 'at least 44' } });
  await expect(columnLinks(page)).toHaveCount(0);
  await expect(mark(page)).toBeVisible();
}

/**
 * Opens the phone's list with a press on Menu, as a person does, and waits until the page's script says it is open. The
 * browser opens the disclosure by itself on the press, scripts or not; only the script writes Menu's title `Hide the
 * menu`, in the render that marks the list open for Escape, so a row that presses Escape after this presses it once
 * something listens.
 */
async function openList(page: Page): Promise<void> {
  await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');
  await phoneMenu(page).click();
  await expect(phoneMenuOpen(page)).toHaveAttribute('open', '');
  await expect(phoneMenu(page)).toHaveAttribute('title', 'Hide the menu');
}

test('the Menu button folds the menu to a rail of the ten views from the keyboard, and brings it back', async ({ page }) => {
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
  // Only the phone's bar shows Menu's word; the rail keeps the icon alone.
  await expect(menu.getByText('Menu', { exact: true })).toBeHidden();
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

// The rail holds the ten views and Sign out in one column a laptop window shows whole, so Sign out is in view at a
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

// The bar holds no view: ten do not fit 360 px at a finger's size beside the cluster picker and Menu. It keeps the
// mark, the cluster's name, cut where it is long, and Menu at the row's end; Menu says its word, since a phone has no
// tooltip to read. Only one Menu is drawn at a width, so the wide window's button is not there to be found.
for (const size of PHONES) {
  test(`on a phone the menu is a bar with the mark, the cluster and a Menu button, and no view, at ${atBy(size)}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/map/atlas-b');
    await expectFoldedBar(page);

    const menu = phoneMenu(page);
    await expect(menu.getByText('Menu', { exact: true })).toBeVisible();
    await expect(menu).toHaveAccessibleName('Menu');
    await expect(menu).toHaveAttribute('title', 'Show the menu');
    await expect(menuButton(page)).toHaveCount(0);
    await expect(viewsColumn(page).getByText('Network', { exact: true })).toBeHidden();
    await expect(signOut(page)).toBeHidden();
    const cluster = clusterSummary(page, 'atlas-b');
    await expect
      .poll(async () => {
        const word = await boxOf(markWord(page));
        const name = await boxOf(cluster.getByText('atlas-b', { exact: true }));
        const summary = await boxOf(cluster);
        const button = await boxOf(menu);
        return {
          word: word.width <= 1 ? 'at most 1' : word.width,
          name: name.width >= 40 ? 'at least 40' : name.width,
          menu: button.x >= summary.x + summary.width ? 'after the cluster' : { menuLeft: button.x, clusterRight: summary.x + summary.width },
          menuSides: await sidesInWindow(menu),
          widths: await pageWidths(page),
        };
      })
      .toStrictEqual({ word: 'at most 1', name: 'at least 40', menu: 'after the cluster', menuSides: { left: 'inside', right: 'inside' }, widths: [size.width, size.width] });
    await expect.poll(async () => (await boxOf(page.getByRole('application', { name: 'Policy map of atlas-b', exact: true }))).y).toBeLessThan(size.height);
  });
}

// The list lies under the bar and pushes the page down rather than cover it; the bar's row stays where it was.
for (const size of PHONES) {
  test(`Menu opens every page by name under the bar, the current page marked, at ${atBy(size)}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/map/atlas-b');
    const menu = phoneMenu(page);
    await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');
    const before = await boxOf(menu);

    await menu.click();
    await expect(phoneMenuOpen(page)).toHaveAttribute('open', '');
    await expect(menu).toHaveAttribute('title', 'Hide the menu');
    // Each view by its icon and its name, in the column's order.
    await expectViewIcons(page);
    await expect.poll(() => currentMarks(page)).toStrictEqual([null, null, 'page', null, null, null, null, null, null, null]);
    for (const label of ['Network', 'Security']) await expect(viewsColumn(page).getByText(label, { exact: true })).toBeVisible();
    await expect
      .poll(async () => {
        const links = await columnLinks(page).all();
        const first = await boxOf(columnLinks(page).first());
        const button = await boxOf(menu);
        return {
          places: await Promise.all(links.map(whereInWindow)),
          heights: await Promise.all(links.map(async (link) => pressable(await boxOf(link)).height)),
          signOut: await whereInWindow(signOut(page)),
          menuTop: button.y,
          firstView: first.y >= button.y + button.height ? 'under Menu' : { firstTop: first.y, menuBottom: button.y + button.height },
          column: await columnPlace(page),
          widths: await pageWidths(page),
        };
      })
      .toStrictEqual({
        places: VIEWS.map(() => 'inside the window'),
        heights: VIEWS.map(() => 'at least 44'),
        signOut: 'inside the window',
        menuTop: before.y,
        firstView: 'under Menu',
        column: { top: 0, left: 0, main: 'below the column' },
        widths: [size.width, size.width],
      });
  });
}

// Choosing a page loads it whole, and the new page starts with its list folded.
test('every page is two presses away on a phone', async ({ page }) => {
  await page.setViewportSize(PHONE);
  for (const [i, name] of VIEWS.entries()) {
    await test.step(name, async () => {
      await page.goto('/map/atlas-b');
      await openList(page);

      await viewsColumn(page).getByRole('link', { name, exact: true }).click();
      await expect.poll(() => new URL(page.url()).pathname).toBe(PATHS[i]);
      // The page before kept its list open, so a folded Menu is the new page's, once its script runs.
      await openList(page);
      await expect.poll(() => currentMarks(page)).toStrictEqual(VIEWS.map((each) => (each === name ? 'page' : null)));
    });
  }
});

// A page whose scripts fail to load still draws its frame, as the server rendered it: Menu opens the list of pages by
// itself, and a link of the list loads its page.
test("on a phone Menu opens the list of pages and a link of it leads to its page when the page's scripts fail to load", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.route('**/_next/static/**/*.js', (route) => route.abort());
  await page.goto('/workloads/atlas-b');
  await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');
  // Only before the press: with no script, nothing changes the title once the list is open.
  await expect(phoneMenu(page)).toHaveAttribute('title', 'Show the menu');
  await expect(columnLinks(page)).toHaveCount(0);

  await phoneMenu(page).click();
  await expect(phoneMenuOpen(page)).toHaveAttribute('open', '');
  const links = columnLinks(page);
  await expect(links).toHaveCount(VIEWS.length);
  for (const [i, name] of VIEWS.entries()) await expect(links.nth(i)).toHaveAccessibleName(name);

  await viewsColumn(page).getByRole('link', { name: 'Policy map', exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/map/atlas-b');
});

test('Escape closes the open list and gives the focus back to Menu', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/map/atlas-b');
  await openList(page);
  // The focus moves into the list first, so giving it back to Menu is something Escape does.
  await viewsColumn(page).getByRole('link', { name: 'Overview', exact: true }).focus();

  await page.keyboard.press('Escape');
  await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');
  await expect(phoneMenu(page)).toBeFocused();
  await expect(columnLinks(page)).toHaveCount(0);
});

// One Escape closes one thing: the cluster list lies over the open list, so it closes first.
test('with the cluster list open over the open list, the first Escape closes the cluster list and the second the open list', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/map/atlas-b');
  await openList(page);
  await clusterSummary(page, 'atlas-b').click();
  await expect(clusterPicker(page, 'atlas-b')).toHaveAttribute('open', '');

  await page.keyboard.press('Escape');
  await expect(clusterPicker(page, 'atlas-b')).not.toHaveAttribute('open');
  await expect(clusterSummary(page, 'atlas-b')).toBeFocused();
  await expect(phoneMenuOpen(page)).toHaveAttribute('open', '');

  await page.keyboard.press('Escape');
  await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');
  await expect(phoneMenu(page)).toBeFocused();
});

// On a phone a workload's drawer lies over the bar and its open list, so Escape closes the drawer the person sees first,
// and the list, which is then in sight again, only with the next press.
test('on a phone the open list closes last: the first Escape closes the drawer over it, the second the list', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/map/atlas-b');
  await openList(page);
  await page.getByRole('link', { name: /^cart\b/ }).click();
  await expect(drawer(page)).toHaveAttribute('data-drawer', 'open');
  // The drawer opens in the page's own state, so the list is still open under it.
  await expect(phoneMenuOpen(page)).toHaveAttribute('open', '');

  await page.keyboard.press('Escape');
  await expect(drawer(page)).not.toHaveAttribute('data-drawer', 'open');
  await expect(phoneMenuOpen(page)).toHaveAttribute('open', '');

  await page.keyboard.press('Escape');
  await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');
  await expect(phoneMenu(page)).toBeFocused();
});

// The control is the wide window's fold below, which writes menu=collapsed. The map writes the width it was packed for
// in the same cookie, so the row reads the menu's own key. A press writes before Menu changes, so the key is read after.
// A phone starts every page folded whatever the cookie says, so a reload would read folded either way: the cookie is
// the check.
test('a phone keeps no open list: the press writes nothing', async ({ page, context }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/map/atlas-b');
  await openList(page);

  expect(new URLSearchParams((await layoutCookie(context)) ?? '').get('menu')).toBe(null);
});

test('at 360 px the cluster list opened from the bar lies inside the window', async ({ page }) => {
  await page.setViewportSize(SMALL_PHONE);
  await page.goto('/map/atlas-b');
  await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');

  await clusterSummary(page, 'atlas-b').click();
  await expect(clusterPicker(page, 'atlas-b')).toHaveAttribute('open', '');
  await expect
    .poll(async () => ({ list: await sidesInWindow(viewsColumn(page).getByRole('list', { name: 'Clusters', exact: true })), widths: await pageWidths(page) }))
    .toStrictEqual({ list: { left: 'inside', right: 'inside' }, widths: [SMALL_PHONE.width, SMALL_PHONE.width] });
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

// A phone starts folded whatever a wide window chose: folded, which it writes, or opened again.
test('a menu folded on a wide window becomes the bar on a phone, and the rail again on the wide window', async ({ page, context }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');
  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => layoutCookie(context)).toMatch(FOLDED);

  await page.setViewportSize(PHONE);
  await expectFoldedBar(page);

  await page.setViewportSize(WIDE);
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).width, 64, 1)).toBe(64);

  // The second press on the wide window opens the menu again and writes that.
  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => layoutCookie(context)).toMatch(OPENED);
  await page.setViewportSize(PHONE);
  await page.reload();
  await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');
  await expect(columnLinks(page)).toHaveCount(0);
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
