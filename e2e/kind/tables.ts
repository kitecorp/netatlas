import type { Locator, Page } from '@playwright/test';

/**
 * The cells of the row whose text starts with `name`, the header that names the row among them, in the order the row
 * shows them. `within` is the page, or the part of it that holds one table where the page shows several (the Workloads
 * table of one cluster), so a name in another table is not found.
 */
export function rowCells(within: Page | Locator, name: string): Locator {
  const row = within.getByRole('row', { name: new RegExp(`^${name}\\b`) });
  return row.getByRole('rowheader').or(row.getByRole('cell'));
}
