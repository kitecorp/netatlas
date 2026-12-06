import type { BrowserContextOptions, Locator, Page, PlaywrightWorkerArgs } from '@playwright/test';
import { nextFrames } from './map';
import { escaped } from './tables';
import { viewsColumn } from './views-menu';

/**
 * Runs `row` on a page of a Chromium of its own that draws its scroll bars. Playwright launches its browsers with
 * --hide-scrollbars, so a row about the room a scroll bar takes launches one without it; the browser closes after the
 * row, pass or fail.
 */
export async function withScrollbars(playwright: PlaywrightWorkerArgs['playwright'], options: BrowserContextOptions, row: (page: Page) => Promise<void>): Promise<void> {
  const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    await row(await browser.newPage(options));
  } finally {
    await browser.close();
  }
}

/** A phone's window, too narrow for the views column to stand beside the page. */
export const PHONE = { width: 390, height: 844 };

/** The narrowest phone the pages are made for, where a bar or a dropdown has the least room. */
export const SMALL_PHONE = { width: 360, height: 800 };

/** A short laptop window, about what a browser with its bars and the dock leaves of a small screen. */
export const SHORT = { width: 1008, height: 457 };

/**
 * A dropdown's summary, the element that takes the focus and opens the dropdown, found by its words. The words sit in a
 * box of their own inside it, so a long one can be cut, and a search by text alone would find that box, which takes no focus.
 */
export const dropdownSummary = (within: Page | Locator, words: RegExp): Locator => within.locator('summary').filter({ hasText: words });

/**
 * Chooses in one of a filter bar's dropdowns of radios, as a person does: a press on its summary while it reads
 * `<legend>: any`, then the choice in the group its legend names. With the page's scripts the form sends itself on the
 * choice; without them a Filter button sends it.
 */
export async function choose(page: Page, legend: string, choice: string): Promise<void> {
  await dropdownSummary(page, new RegExp(`^${escaped(legend)}: any$`)).click();
  await page.getByRole('group', { name: legend, exact: true }).getByRole('radio', { name: choice, exact: true }).check();
}

/**
 * Words the page draws, found by their whole text, apart from a status region that says the same words to a screen
 * reader: a filtered table's empty sentence is also what its region speaks once the filter has stayed the same for a
 * second, and a search by text alone would then find two elements.
 */
export const drawnText = (within: Page | Locator, text: string): Locator =>
  within.getByText(text, { exact: true }).locator('xpath=self::*[not(ancestor-or-self::*[@role="status"])]');

/**
 * The status regions of the page's main part, in their order: what a filter or a search left, and on the Alerts page the
 * notes a live refresh added. The header's live status is outside main.
 */
export const statusRegions = (page: Page): Locator => page.getByRole('main').getByRole('status');

/**
 * What each of `regions` says, as its words. A region that says again the sentence it said last ends it with a no-break
 * space, so that a screen reader takes it as new; that space is left out here, so a row compares the sentence itself.
 */
export const spokenTexts = (regions: Locator): Promise<string[]> => regions.evaluateAll((elements) => elements.map((e) => (e.textContent ?? '').replace(/\u00a0$/, '')));

/** The page's own search, apart from the search in the header. */
export const search = (page: Page) => page.getByRole('main').getByRole('searchbox', { name: 'Search', exact: true });

/**
 * The button that folds the views column away and brings it back on a window 784 px wide or wider. Its name stays
 * `Menu` in both states.
 */
export const menuButton = (page: Page) => page.getByRole('button', { name: 'Menu', exact: true });

/**
 * The phone's Menu: the summary of the disclosure that opens the list of pages under the bar, found by its words as
 * `dataSourcesSummary` finds its summary, since a summary has no role a search by role finds. It opens the list with no
 * script, so a page whose scripts fail to load can still be left by its menu.
 */
export const phoneMenu = (page: Page) => viewsColumn(page).locator('summary').filter({ hasText: /^\s*Menu\s*$/ });

/**
 * The cluster picker's summary, found as the views column's summary that is not the phone's Menu. The column holds
 * those two, and the Menu stays in the page when a wide window does not draw it. It is not found by the words it shows,
 * since a row that reads those words, as the cluster's name changes, would then find nothing.
 */
export const clusterPickerSummary = (page: Page) => viewsColumn(page).locator('summary').filter({ hasNotText: /^\s*Menu\s*$/ });

/** The disclosure around the phone's Menu, whose `open` says whether the list of pages shows. */
export const phoneMenuOpen = (page: Page) => phoneMenu(page).locator('xpath=ancestor::details[1]');

/** The summary of the cluster picker: its text is only a cluster's name, or an icon on a phone, so it is found by its name. */
export const clusterSummary = (page: Page, cluster: string) => viewsColumn(page).getByLabel(`Cluster: ${cluster}`, { exact: true });

/** The cluster picker itself, the disclosure around that summary, whose `open` says whether its list shows. */
export const clusterPicker = (page: Page, cluster: string) => clusterSummary(page, cluster).locator('xpath=ancestor::details[1]');

/**
 * A measured size or place compared with the one expected: the expected value itself when the measure is within the
 * tolerance of it, so a poll can wait for the literal, and otherwise the measure to a tenth of a pixel, which a failure prints.
 */
export const near = (value: number, expected: number, tolerance: number): number => (Math.abs(value - expected) <= tolerance ? expected : Math.round(value * 10) / 10);

/** The element's box, or NaN for each side while it is not drawn. */
export async function boxOf(target: Locator): Promise<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number }> {
  return (await target.boundingBox()) ?? { x: Number.NaN, y: Number.NaN, width: Number.NaN, height: Number.NaN };
}

/**
 * Where the element is once it stopped moving: a map fits itself and packs again after its script runs, so one read
 * right after the load can catch it on its way. The place is read until two reads two frames apart agree.
 */
export async function steadyPlace(page: Page, target: Locator): Promise<{ readonly x: number; readonly y: number }> {
  let last = await boxOf(target);
  for (let reads = 0; reads < 50; reads += 1) {
    await nextFrames(page);
    const now = await boxOf(target);
    if (now.x === last.x && now.y === last.y) return { x: now.x, y: now.y };
    last = now;
  }
  throw new Error(`the element still moved after 50 reads, last at ${last.x}, ${last.y}`);
}

/**
 * A point of the element where a press lands on the element itself, with nothing of its own content or anything
 * else drawn over it there. With `emptyContent`, a press may also land on an element inside it that holds no text and
 * is no control, as an empty spacer between a header's parts. It throws when no such point exists, so a row that
 * needs one stops there.
 */
export async function bareSpot(target: Locator, emptyContent = false): Promise<{ readonly x: number; readonly y: number }> {
  const spot = await target.evaluate((owner, loose) => {
    const bare = (hit: Element | null) =>
      hit === owner ||
      (loose && hit !== null && owner.contains(hit) && hit.children.length === 0 && (hit.textContent ?? '') === '' && hit.closest('a, button, input, select, textarea, summary, label, [role="status"]') === null);
    const r = owner.getBoundingClientRect();
    for (let y = Math.ceil(r.top) + 2; y < r.bottom - 2; y += 4) {
      for (let x = Math.ceil(r.left) + 2; x < r.right - 2; x += 4) {
        if (bare(document.elementFromPoint(x, y))) return { x, y };
      }
    }
    return null;
  }, emptyContent);
  if (spot === null) throw new Error('no point of the element is bare: its content or something over it covers all of it');
  return spot;
}
