import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PHONE, SHORT } from './frame';
import { pageWidths, WIDE } from './map';
import {
  columnPlace,
  dataSourcesList,
  dataSourcesPicker,
  dataSourcesSummary,
  expectLogo,
  expectViewIcons,
  openDataSources,
  sidesInWindow,
  signOut,
  sourceDownMark,
  VIEWS,
  viewsColumn,
  whereInWindow,
} from './views-menu';

// kitecorp/netatlas#37: each view in the views column has its icon before its name, the group labels read as labels and
// not as views, and the keyboard still goes through the views in the order the column shows them. The icons are hidden
// from assistive technology, so a link is still named by its words alone.

test('the views menu lists eight views, each with one icon hidden from assistive technology', async ({ page }) => {
  await page.goto('/');
  await expectViewIcons(page);
});

// This row and the next guard what the column already does: they pass before the icons are drawn as well.
test('the group labels are not links', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Views' });

  for (const label of ['Network', 'Security']) {
    await expect(nav.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(nav.getByRole('link', { name: /^(Network|Security)$/ })).toHaveCount(0);
});

test('the keyboard reaches the eight views in order', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Views' });

  // The icons take no focus of their own, so each Tab moves from one view's link to the next.
  await nav.getByRole('link', { name: 'Overview', exact: true }).focus();
  await expect(nav.getByRole('link', { name: 'Overview', exact: true })).toBeFocused();
  for (const name of VIEWS.slice(1)) {
    await page.keyboard.press('Tab');
    await expect(nav.getByRole('link', { name, exact: true })).toBeFocused();
  }
});

// Exposure, the ways into a cluster from outside it, is a view of one cluster as Outbound is, so its link opens the
// Exposure page of the cluster the page shows.
test("the Exposure link opens the cluster's Exposure page, marked as the current page there", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');

  await viewsColumn(page).getByRole('link', { name: 'Exposure', exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/exposure/atlas-b');
  await expect(viewsColumn(page).getByRole('link', { name: 'Exposure', exact: true })).toHaveAttribute('aria-current', 'page');
});

// kitecorp/netatlas#38: the column's head is netatlas's logo.
test('the menu head is the logo, named netatlas', async ({ page }) => {
  await page.goto('/');
  await expectLogo(page);
});

// The tab icon is the mark's own file, served as it is in the repository, so a change to the file is what the tab shows.
test("the browser tab shows netatlas's mark", async ({ page }) => {
  await page.goto('/');
  const icon = page.locator('link[rel="icon"]');
  // One icon, so the browser has no other to choose; it also stops the row here when the page links none.
  await expect(icon).toHaveCount(1);

  const answer = await page.request.get((await icon.getAttribute('href')) ?? '');
  expect([answer.status(), answer.headers()['content-type']]).toEqual([200, 'image/svg+xml']);
  // Playwright loads this file as CommonJS, so __dirname is this folder.
  expect(await answer.text()).toBe(await readFile(join(__dirname, '../../src/app/icon.svg'), 'utf8'));
});

// kitecorp/netatlas#56: where the column stands beside the page, it stays in view while the page scrolls, so the views
// and Sign out are on screen at every part of a long page, and a window shorter than the column
// scrolls the column on its own. Where the column stands above the page, on a phone, it stays where it is and scrolls
// away with the page, as before. atlas-b's Traffic page is longer than a 1440 by 900 window: the Traffic map's box alone
// is taller than the window (e2e/kind/map.ts).

/** How far the page itself is scrolled. */
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

test("at the end of atlas-b's Traffic page, the column's first view and Sign out are inside the window", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/traffic/atlas-b');
  await expect(page.getByRole('application', { name: 'Traffic map of atlas-b', exact: true })).toBeVisible();

  // The page is longer than the window, so the scroll to its end moves it, and a column that scrolled with the page
  // would have left the window.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
  const overview = viewsColumn(page).getByRole('link', { name: 'Overview', exact: true });
  await expect.poll(async () => ({ overview: await whereInWindow(overview), signOut: await whereInWindow(signOut(page)) })).toStrictEqual({
    overview: 'inside the window',
    signOut: 'inside the window',
  });
});

// A short laptop window, shorter than the column's content with the eight views and Sign out.
test('on a window shorter than the column, the wheel over the column brings Sign out into view and the page stays put', async ({ page }) => {
  await page.setViewportSize(SHORT);
  await page.goto('/traffic/atlas-b');
  const line = signOut(page);
  await expect(line).toHaveCount(1);
  expect({ signOut: await whereInWindow(line), scrollY: await scrollY(page) }).toStrictEqual({ signOut: 'below the window', scrollY: 0 });

  // One turn of the wheel, longer than the whole column. Chromium keeps one turn on the box it started in (measured on
  // a page of its own at Playwright 1.65), so a column that scrolls takes all of it and the page does not move.
  await viewsColumn(page).getByText('Network', { exact: true }).hover();
  await page.mouse.wheel(0, 1_000);

  await expect.poll(async () => ({ signOut: await whereInWindow(line), scrollY: await scrollY(page) })).toStrictEqual({ signOut: 'inside the window', scrollY: 0 });
});

// A guard, as at 48a0db1: where the column's content fits the window, there is nothing in the column to scroll, so a
// wheel turn over it scrolls the page, and what keeps the page still under a short window must not hold it here.
test('on a window the column fits, a wheel turn over the column scrolls the page by the turn', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/traffic/atlas-b');
  expect(await scrollY(page)).toBe(0);

  await viewsColumn(page).getByText('Network', { exact: true }).hover();
  await page.mouse.wheel(0, 300);

  await expect.poll(() => scrollY(page)).toBe(300);
});

// A browser that draws classic scrollbars takes their width from the window: at 790 px such a page is 775 px wide
// inside, so the wide layout, which starts at 784 px, has less room than the window's width. The column still stands
// beside the page and does not wrap above it, where, staying in view, it would cover the page as it scrolls. Playwright
// launches Chromium with --hide-scrollbars, so this row launches its own without it and styles the scrollbar 15 px
// wide, as such a browser draws it.
test('on a 790 px window with classic scrollbars, the column stands beside the page', async ({ playwright, baseURL }) => {
  const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 790, height: 900 } });
    await page.goto('/traffic/atlas-b');
    await page.addStyleTag({ content: '::-webkit-scrollbar { width: 15px } ::-webkit-scrollbar-thumb { background: #888 }' });

    // The scrollbar takes its room, so the row reads the layout this browser gets.
    await expect.poll(() => page.evaluate(() => document.documentElement.clientWidth)).toBe(775);
    await expect.poll(() => columnPlace(page)).toStrictEqual({ top: 0, left: 0, main: 'beside the column' });
  } finally {
    await browser.close();
  }
});

// A guard: the narrow layout is as it was, its values measured at 48a0db1. A column that stayed in view here would
// cover the top of the page, and would read top 0 once the page is scrolled. A phone starts with the menu folded to a
// 61 px bar, so the page may be too short to scroll far: the row scrolls by 40.
test('on a phone, the column stays above the page and scrolls away with it', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/traffic/atlas-b');
  expect(await columnPlace(page)).toStrictEqual({ top: 0, left: 0, main: 'below the column' });

  await page.evaluate(() => window.scrollTo(0, 40));
  await expect.poll(() => columnPlace(page)).toStrictEqual({ top: -40, left: 0, main: 'below the column' });
});

// Where the data comes from is a list in the header, opened from its summary, so the column holds the views alone. The
// counts are the battery's: both clusters answer, atlas-b's Prometheus answers, and Kubescape is read in atlas-b only,
// which can take up to 90 s after an install.
test("the header's Data sources list names each source with its count, and the column names none", async ({ page }) => {
  await page.goto('/');
  await openDataSources(page);

  await expect(dataSourcesList(page).getByRole('listitem')).toHaveText(['Kubernetes API, 2 of 2', 'Prometheus, 1 of 1', 'Kubescape, 1 of 2'], { timeout: 90_000 });
  await expect(viewsColumn(page)).not.toContainText('Kubernetes API');
  // Each source answers for at least one cluster, so the summary carries no mark; journey 09 reads it with one that does not.
  await expect(sourceDownMark(page)).toHaveCount(0);
});

test('Escape closes the Data sources list and gives the focus back to its summary, and a press on the page title closes it too', async ({ page }) => {
  await page.goto('/');
  await openDataSources(page);

  await page.keyboard.press('Escape');
  await expect(dataSourcesPicker(page)).not.toHaveAttribute('open');
  await expect(dataSourcesSummary(page)).toBeFocused();

  await openDataSources(page);
  await page.getByRole('banner').getByRole('heading', { level: 1 }).click();
  await expect(dataSourcesPicker(page)).not.toHaveAttribute('open');
});

// Sign out ends the column. Data sources is drawn at the header's right end, so it comes after the header's controls
// and the search in the document too: the keyboard meets the header's parts in the order the eye does. The Overview's
// header holds the search and no other control.
test('the keyboard reaches the search after Sign out, then the Data sources summary, and opens the list with Enter', async ({ page }) => {
  await page.goto('/');
  await signOut(page).focus();

  await page.keyboard.press('Tab');
  await expect(page.getByRole('banner').getByRole('searchbox', { name: 'Search', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dataSourcesSummary(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dataSourcesPicker(page)).toHaveAttribute('open', '');
});

test('on a phone the open Data sources list lies inside the window, and the page does not scroll sideways', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/');
  await openDataSources(page);

  await expect.poll(() => sidesInWindow(dataSourcesList(page))).toStrictEqual({ left: 'inside', right: 'inside' });
  await expect.poll(() => pageWidths(page)).toStrictEqual([PHONE.width, PHONE.width]);
});
