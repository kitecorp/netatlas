import type { Locator, Page } from '@playwright/test';

/** Text to match as itself inside a regular expression: a host's dots or a route's slashes mean nothing more. */
export const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The cells of the row whose first cell reads `name` whole, the header that names the row among them, in the order the
 * row shows them. A row's accessible name is its cells' words with white space between cells, so the name must be
 * followed by white space or end there: `cart` never finds `cart-db`, and `shop.example.com/` is found though it ends
 * in no letter. A first cell whose end is not known (a pod's name ends with letters its ReplicaSet gives it) is found by
 * a pattern over the row's name instead. `within` is the page, or the part of it that holds one table where the page
 * shows several (the Workloads table of one cluster), so a name in another table is not found.
 */
export function rowCells(within: Page | Locator, name: string | RegExp): Locator {
  return cellsOf(within.getByRole('row', { name: typeof name === 'string' ? new RegExp(`^${escaped(name)}(?=\\s|$)`) : name }));
}

/**
 * The cells of one row, the header that names it among them where it holds one, in the order the row shows them. A
 * row under a header that spans several rows holds no header of its own, so it is found by its place, not its name.
 */
export const cellsOf = (row: Locator): Locator => row.getByRole('rowheader').or(row.getByRole('cell'));

/**
 * A cell of several lines, the lines in their order with nothing else around them. Lines drawn one under the other may
 * come with white space between them or none, so only white space is let in between.
 */
export const linesOf = (...lines: readonly string[]): RegExp => new RegExp(`^\\s*${lines.map(escaped).join('\\s*')}\\s*$`);

/**
 * The words of one column of the table inside `box` (a scrolling region), row by row from the top, the column found by
 * its header's words. A row with fewer cells than the header, such as the one cell of an empty table's line, is no row
 * of the column. Read in one go, so a table drawn again between two reads cannot mix two versions.
 */
export const columnTexts = (box: Locator, header: string): Promise<string[]> =>
  box.evaluate((element, name) => {
    const table = element.querySelector('table');
    const heads = [...(table?.tHead?.rows[0]?.cells ?? [])].map((cell) => cell.textContent?.trim() ?? '');
    const at = heads.indexOf(name);
    if (table === null || at === -1) return [`no column ${name}: the header reads ${heads.join(' | ')}`];
    return [...table.tBodies].flatMap((body) => [...body.rows]).filter((row) => row.cells.length === heads.length).map((row) => row.cells[at]?.textContent?.trim() ?? '');
  }, header);
