import { expect, type Locator, type Page } from '@playwright/test';

/** The views the column lists, in its order. */
export const VIEWS = ['Overview', 'Policy map', 'Policies', 'Traffic', 'Findings'];

/** The views column. */
export const viewsColumn = (page: Page) => page.getByRole('navigation', { name: 'Views', exact: true });

/**
 * The last line of the column's Data sources block, whichever source it names: the last element after the block's
 * label. The block has no name of its own to find it by, and its lines' words change with what each cluster answers.
 */
export const lastSourceLine = (page: Page) => viewsColumn(page).getByText('Data sources', { exact: true }).locator('xpath=following-sibling::*[last()]');

/** kitecorp/netatlas#56: where an element's box is against the window's top and bottom edges. */
export async function whereInWindow(target: Locator): Promise<string> {
  const box = await target.boundingBox();
  const height = target.page().viewportSize()?.height;
  if (box === null || height === undefined) return 'not drawn';
  if (box.y + box.height <= 0) return 'above the window';
  if (box.y >= height) return 'below the window';
  return box.y >= 0 && box.y + box.height <= height ? 'inside the window' : 'across an edge of the window';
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
 * kitecorp/netatlas#37: in the Views navigation, the five views and no other link, each with one visible icon hidden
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
