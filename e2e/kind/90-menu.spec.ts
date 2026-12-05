import { expect, test, type Locator, type Page } from '@playwright/test';
import { boxOf, clusterPicker, clusterSummary, menuButton, near, PHONE, phoneMenu, phoneMenuOpen, SHORT, SMALL_PHONE, withScrollbars } from './frame';
import { drawer, layoutCookie, openSettled, pageWidths, WIDE } from './map';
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

// Folded, the column has no room for two buttons with words, so Theme is one square that shows the theme in use and
// switches to the other, its name saying both. The page holds both forms of the switch and shows one, so a screen reader
// meets only the one that shows. The square adds a row to the rail, which still ends with Sign out inside the window.
test('at 1440 by 900 the folded menu holds Theme as one square named for the theme in use, which switches it, with nothing scrolling sideways and Sign out inside the window', async ({
  page,
}) => {
  const square = (name: string) => viewsColumn(page).getByRole('button', { name, exact: true });
  const group = viewsColumn(page).getByRole('group', { name: 'Theme', exact: true });
  await openSettled(page, '/traffic/atlas-b', WIDE);
  await expect(group).toBeVisible();
  await expect(viewsColumn(page).getByRole('button', { name: /^Theme: / })).toHaveCount(0);

  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).width, 64, 1)).toBe(64);
  await expect(square('Theme: Dark. Switch to White')).toBeVisible();
  await expect(group).toHaveCount(0);

  await square('Theme: Dark. Switch to White').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'white');
  await expect(square('Theme: White. Switch to Dark')).toBeVisible();
  await expect(square('Theme: Dark. Switch to White')).toHaveCount(0);
  await expect.poll(() => pageWidths(page)).toStrictEqual([WIDE.width, WIDE.width]);

  expect({ signOut: await whereInWindow(signOut(page)), scrollY: await page.evaluate(() => window.scrollY) }).toStrictEqual({ signOut: 'inside the window', scrollY: 0 });
});

/** A laptop window too short for the whole views column: its head, ten views and foot are taller than 700 px. */
const SHORT_LAPTOP = { width: 1440, height: 700 };

/** The last view of the column, Access, found by its name. */
const lastView = (page: Page) => viewsColumn(page).getByRole('link', { name: VIEWS[VIEWS.length - 1] ?? '', exact: true });

/** The box the views scroll in: the last view's parent, since the list carries no role or name of its own. */
const viewsList = (page: Page) => lastView(page).locator('xpath=..');

/** The open menu's Theme switch. */
const themeGroup = (page: Page) => viewsColumn(page).getByRole('group', { name: 'Theme', exact: true });

/**
 * Whether the element is whole in sight: `cut by the list's edge` when it is not whole inside the box that scrolls it,
 * which cuts what lies outside it though that may be inside the window; else `outside the window` when it is not whole
 * inside the window; else `whole in sight`.
 */
async function inSight(target: Locator, scroller: Locator): Promise<string> {
  const [box, room] = [await boxOf(target), await boxOf(scroller)];
  const height = target.page().viewportSize()?.height ?? Number.NaN;
  const within = (top: number, bottom: number) => box.y >= top - 0.5 && box.y + box.height <= bottom + 0.5;
  if (!within(room.y, room.y + room.height)) return "cut by the list's edge";
  return within(0, height) ? 'whole in sight' : 'outside the window';
}

/** Where the element and the box that scrolls it are, top to bottom in whole pixels, for a failure's message. */
async function placesSaid(target: Locator, scroller: Locator): Promise<string> {
  const [box, room] = [await boxOf(target), await boxOf(scroller)];
  return `the element from ${Math.round(box.y)} to ${Math.round(box.y + box.height)} px, the list shows ${Math.round(room.y)} to ${Math.round(room.y + room.height)} px`;
}

/** How far the window and the views column are scrolled down. */
const scrolled = async (page: Page) => ({ page: await page.evaluate(() => window.scrollY), column: await viewsColumn(page).evaluate((nav) => nav.scrollTop) });

// In a window too short for the whole column the views scroll between the head and the foot, so Theme, Sign out and
// the fold button are in view without any scroll; a view below the list's edge comes into sight when it takes the focus,
// as a keyboard reaches it, and stays above the foot.
test('at 1440 by 700 with the menu open, the head and the foot are in view, and the last view comes into sight above the foot once it has the focus', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', SHORT_LAPTOP);
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');

  expect({
    theme: await whereInWindow(themeGroup(page)),
    signOut: await whereInWindow(signOut(page)),
    fold: await whereInWindow(menuButton(page)),
    scrolled: await scrolled(page),
    widths: await pageWidths(page),
  }).toStrictEqual({
    theme: 'inside the window',
    signOut: 'inside the window',
    fold: 'inside the window',
    scrolled: { page: 0, column: 0 },
    widths: [SHORT_LAPTOP.width, SHORT_LAPTOP.width],
  });
  expect(await inSight(lastView(page), viewsList(page)), await placesSaid(lastView(page), viewsList(page))).toBe("cut by the list's edge");

  await lastView(page).focus();
  await expect(lastView(page)).toBeFocused();
  await expect
    .poll(async () => {
      const [view, theme] = [await boxOf(lastView(page)), await boxOf(themeGroup(page))];
      return { sight: await inSight(lastView(page), viewsList(page)), aboveTheFoot: view.y + view.height <= theme.y + 0.5 };
    })
    .toStrictEqual({ sight: 'whole in sight', aboveTheFoot: true });
});

/** A laptop window between the height from which the views scroll alone (558 px) and the folded column's full height. */
const SHORTER_LAPTOP = { width: 1440, height: 600 };

/** How much the views column holds beyond what it shows: 0 when only the list of views scrolls, or nothing does. */
const columnOverflow = (page: Page) => viewsColumn(page).evaluate((nav) => nav.scrollHeight - nav.clientHeight);

// Folded, everything in the rail but the list fits 600 px, so the list alone scrolls and the column has nothing to
// scroll: a box inside the list that stood outside it would give the column room to scroll into empty space.
test('at 1440 by 600 with the menu folded, the column has nothing to scroll, and the Theme square and Sign out are inside the window', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', SHORTER_LAPTOP);
  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).width, 64, 1)).toBe(64);
  const square = viewsColumn(page).getByRole('button', { name: 'Theme: Dark. Switch to White', exact: true });

  await expect
    .poll(async () => {
      const [wide, shown] = await pageWidths(page);
      return { column: await columnOverflow(page), theme: await whereInWindow(square), signOut: await whereInWindow(signOut(page)), pageSideways: wide - shown };
    })
    .toStrictEqual({ column: 0, theme: 'inside the window', signOut: 'inside the window', pageSideways: 0 });
});

// Open at 600 px, the views scroll alone and the list keeps room for four. Whole views, from frame.css's sums: the
// column is the window's 600 px, less its padding (40), its head (92: Menu 40, a gap of 8, the cluster picker 44), Theme
// (74), Sign out (44) and three gaps of 24 between the four parts (72; the battery signs in with a password, so no name
// stands above Sign out): 278 px for the list, which reaches 4 px higher by its margin, 282 px tall. In it, from its top:
// Overview 4 to 48, Workloads 52 to 96, the group label Network 108 to 141 (a gap of 4, its margin of 8, its line 1,
// padding 12, word 16 and padding 4), Policy map 145 to 189, Policies 193 to 237, and Traffic from 241, cut at 282. So 4.
test('at 1440 by 600 with the menu open, the column has nothing to scroll, the head and the foot are in the window, and the list shows four views whole', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', SHORTER_LAPTOP);
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');

  await expect
    .poll(async () => {
      let whole = 0;
      for (const name of VIEWS) if ((await inSight(viewsColumn(page).getByRole('link', { name, exact: true }), viewsList(page))) === 'whole in sight') whole += 1;
      const [wide, shown] = await pageWidths(page);
      return {
        column: await columnOverflow(page),
        scrolled: await scrolled(page),
        theme: await whereInWindow(themeGroup(page)),
        signOut: await whereInWindow(signOut(page)),
        fold: await whereInWindow(menuButton(page)),
        pageSideways: wide - shown,
        wholeViews: whole,
      };
    })
    .toStrictEqual({
      column: 0,
      scrolled: { page: 0, column: 0 },
      theme: 'inside the window',
      signOut: 'inside the window',
      fold: 'inside the window',
      pageSideways: 0,
      wholeViews: 4,
    });
});

test('at 1440 by 700 with the menu folded, the Theme square and Sign out are inside the window', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', SHORT_LAPTOP);
  await menuButton(page).click();
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => near((await boxOf(viewsColumn(page))).width, 64, 1)).toBe(64);

  const square = viewsColumn(page).getByRole('button', { name: 'Theme: Dark. Switch to White', exact: true });
  await expect(square).toBeVisible();
  expect({ theme: await whereInWindow(square), signOut: await whereInWindow(signOut(page)) }).toStrictEqual({ theme: 'inside the window', signOut: 'inside the window' });
});

// Where the column fits, the list has nothing to scroll, so the views stand as they did before the list could scroll.
// Folded, the list of views asks for a thin scroll bar and spans the rail, so a bar drawn beside the squares takes room
// the rail already has: no square is squeezed and the list never scrolls sideways. A Mac draws its bar over the content
// and Linux beside it, so the row does not read the bar; its width goes into the failure only.
test('at 1440 by 700 in a browser that draws its scroll bars, the folded list keeps its 44 px squares, scrolls only down, and leaves the Theme square and Sign out in the window', async ({
  playwright,
  baseURL,
  context,
}) => {
  await withScrollbars(playwright, { baseURL, viewport: SHORT_LAPTOP, storageState: await context.storageState() }, async (page) => {
    await openSettled(page, '/map/atlas-b', SHORT_LAPTOP);
    await menuButton(page).click();
    await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(async () => near((await boxOf(viewsColumn(page))).width, 64, 1)).toBe(64);

    const square = viewsColumn(page).getByRole('button', { name: 'Theme: Dark. Switch to White', exact: true });
    const bar = await viewsList(page).evaluate((list) => (list instanceof HTMLElement ? list.offsetWidth - list.clientWidth : Number.NaN));
    await expect
      .poll(
        async () => {
          const squares: (readonly [number, number])[] = [];
          for (const name of VIEWS) {
            const box = await boxOf(viewsColumn(page).getByRole('link', { name, exact: true }));
            squares.push([near(box.width, 44, 0.5), near(box.height, 44, 0.5)]);
          }
          const [sideways, down] = await viewsList(page).evaluate((list) => [list.scrollWidth - list.clientWidth, list.scrollHeight > list.clientHeight] as const);
          const [pageWide, pageShown] = await pageWidths(page);
          return { squares, sideways, down, theme: await whereInWindow(square), signOut: await whereInWindow(signOut(page)), pageSideways: pageWide - pageShown };
        },
        { message: `the folded list's scroll bar takes ${bar} px of its box in this browser` },
      )
      .toStrictEqual({ squares: VIEWS.map(() => [44, 44]), sideways: 0, down: true, theme: 'inside the window', signOut: 'inside the window', pageSideways: 0 });
  });
});

test('at 1440 by 900 with the menu open, the list of views does not scroll', async ({ page }) => {
  await openSettled(page, '/map/atlas-b', WIDE);
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');

  // What the list holds beyond what it shows, in pixels.
  await expect.poll(() => viewsList(page).evaluate((list) => list.scrollHeight - list.clientHeight)).toBe(0);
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
