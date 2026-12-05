import { expect, type Locator, type Page } from '@playwright/test';

/** The views the column lists, in its order. */
export const VIEWS = ['Overview', 'Workloads', 'Policy map', 'Policies', 'Traffic', 'Outbound', 'Exposure', 'Findings', 'Alerts', 'Access'];

/** The views column. */
export const viewsColumn = (page: Page) => page.getByRole('navigation', { name: 'Views', exact: true });

/** The column's last control, which a column that scrolls on its own must still bring into view. */
export const signOut = (page: Page) => viewsColumn(page).getByRole('button', { name: 'Sign out', exact: true });

/**
 * The summary of the header's Data sources disclosure. A summary has no role of its own to find it by, so it is the
 * header's summary whose words are Data sources.
 */
export const dataSourcesSummary = (page: Page) => page.getByRole('banner').locator('summary').filter({ hasText: /^\s*Data sources\s*$/ });

/**
 * The mark the Data sources summary carries while a source answers for no cluster: a ring, drawn as the list draws
 * that source's line, named for assistive technology. It is named by `aria-label`, not by text, so the summary's words
 * stay Data sources and `dataSourcesSummary` still finds it by them.
 */
export const sourceDownMark = (page: Page) => dataSourcesSummary(page).getByRole('img', { name: 'A source does not answer', exact: true });

/** The disclosure around that summary, whose `open` says whether its list shows. */
export const dataSourcesPicker = (page: Page) => dataSourcesSummary(page).locator('xpath=ancestor::details[1]');

/** The list of where the data comes from, one line per source. A closed disclosure hides it. */
export const dataSourcesList = (page: Page) => page.getByRole('banner').getByRole('list', { name: 'Data sources', exact: true });

/** Opens the header's Data sources list with a press on its summary, as a person does. */
export async function openDataSources(page: Page): Promise<void> {
  await dataSourcesSummary(page).click();
  await expect(dataSourcesPicker(page)).toHaveAttribute('open', '');
}

/** kitecorp/netatlas#56: where an element's box is against the window's top and bottom edges. */
export async function whereInWindow(target: Locator): Promise<string> {
  const box = await target.boundingBox();
  const height = target.page().viewportSize()?.height;
  if (box === null || height === undefined) return 'not drawn';
  if (box.y + box.height <= 0) return 'above the window';
  if (box.y >= height) return 'below the window';
  return box.y >= 0 && box.y + box.height <= height ? 'inside the window' : 'across an edge of the window';
}

/** Where a box's sides are against a left and a right edge, as `sidesInWindow` writes them. */
export type Sides = { readonly left: number | 'inside'; readonly right: number | 'inside' };

/**
 * Where a box is against a left and a right edge: `inside` for a side within them, and the side's place in pixels for
 * one past an edge, which a failure prints.
 */
export const sidesWithin = (box: { readonly x: number; readonly width: number }, left: number, right: number): Sides => ({
  left: box.x >= left ? 'inside' : box.x,
  right: box.x + box.width <= right ? 'inside' : box.x + box.width,
});

/** Where an element's box is against the window's left and right edges (`sidesWithin`). */
export async function sidesInWindow(target: Locator): Promise<Sides> {
  const box = (await target.boundingBox()) ?? { x: Number.NaN, width: Number.NaN };
  return sidesWithin(box, 0, target.page().viewportSize()?.width ?? Number.NaN);
}

/**
 * kitecorp/netatlas#56: where the views column's box is, in whole pixels from the window's top left corner, and where
 * the page's main part is against it: below it in the narrow layout, beside it in the wide one, and over it when one
 * covers the other.
 */
export async function columnPlace(page: Page): Promise<{ readonly top: number; readonly left: number; readonly main: string }> {
  const column = await viewsColumn(page).boundingBox();
  const main = await page.getByRole('main').boundingBox();
  if (column === null || main === null) throw new Error('the views column or the main part is not drawn');
  const place = main.y >= column.y + column.height ? 'below the column' : main.x >= column.x + column.width ? 'beside the column' : 'over the column';
  return { top: Math.round(column.y), left: Math.round(column.x), main: place };
}

/**
 * kitecorp/netatlas#37: in the Views navigation, the ten views and no other link, each with one visible icon hidden
 * from assistive technology, so a link is still named by its words alone. Journey 22 runs it, and the README's
 * pictures run it before each is taken.
 */
export async function expectViewIcons(page: Page): Promise<void> {
  const nav = page.getByRole('navigation', { name: 'Views' });

  // The cluster dropdown's links are inside the column too, but hidden while it is closed, as it is on a page's load.
  const links = nav.getByRole('link');
  await expect(links).toHaveText(VIEWS);
  for (const [i, name] of VIEWS.entries()) {
    const link = links.nth(i);
    await expect(link).toHaveAccessibleName(name);
    const icon = link.locator('svg');
    await expect(icon).toHaveCount(1);
    await expect(icon).toBeVisible();
    await expect(icon).toHaveAttribute('aria-hidden', 'true');
  }
}

/**
 * kitecorp/netatlas#38: the column's head is netatlas's logo, the mark before the name, and a screen reader hears it as
 * one picture named netatlas rather than a drawing and a word. The view icons are hidden, so none of them counts here.
 */
export async function expectLogo(page: Page): Promise<void> {
  const logo = page.getByRole('navigation', { name: 'Views' }).getByRole('img', { name: 'netatlas', exact: true });
  await expect(logo).toHaveCount(1);
  await expect(logo).toBeVisible();
}
