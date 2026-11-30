import type { Page } from '@playwright/test';
import { viewsColumn } from '../kind/views-menu';

/** The page's height and where the views column ends on it, both in the page's own whole pixels. */
async function heights(page: Page): Promise<{ readonly page: number; readonly column: number }> {
  const column = await viewsColumn(page).evaluate((e) => Math.round(e.getBoundingClientRect().bottom + window.scrollY));
  return { page: await page.evaluate(() => document.documentElement.scrollHeight), column };
}

/** Two frames, so what a new window size sets off in the page has run before the next measure. */
const twoFrames = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/**
 * kitecorp/netatlas#56: before a picture of a whole page. A views column that stays in view is at most as tall as the
 * window, so on a page longer than the window it ends where the window does, and a picture of the whole page would show
 * the page's left side empty below it. Then the window is made as tall as the page, and the column spans it. A part of
 * the page sized by the window's height would make the page taller again and bring the empty strip back, so the page
 * is measured once more and the picture stops with the reason. Where the column already reaches the page's end, the
 * window is left as it is. A column that stays in view moves with the page's scroll, so the page is measured from its
 * top, where a picture of the whole page starts.
 */
export async function windowAsTallAsThePage(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  const before = await heights(page);
  if (before.column >= before.page) return;
  const width = page.viewportSize()?.width;
  if (width === undefined) throw new Error('The page has no window size to change.');
  await page.setViewportSize({ width, height: before.page });
  await twoFrames(page);
  const after = await heights(page);
  if (after.page !== before.page) {
    throw new Error(
      `The page was ${before.page} px tall, and ${after.page} px once the window was made ${before.page} px tall: a part of it follows the window's height, so no window shows the whole page with the views column beside all of it.`,
    );
  }
  if (after.column < after.page) {
    throw new Error(`The views column ends at ${after.column} px, before the end of the ${after.page} px page, even in a window as tall as the page.`);
  }
}
