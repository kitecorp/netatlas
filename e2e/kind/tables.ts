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
