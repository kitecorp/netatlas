import type { Locator, Page } from '@playwright/test';

/**
 * How long a journey waits for atlas-b's traffic figures. Right after an install netatlas may not have
 * polled Prometheus since its figures arrived, so they may come after the page opens: the waits never
 * reload, and rely on the page rendering again on each traffic poll.
 */
export const FIGURES_WAIT = 60_000;

/**
 * The spoken label of atlas-b's edge from recommender to postgres, which a policy allows and nobody calls.
 * Until netatlas's 24-hour query has answered, that edge reads as quiet in the last 5 minutes instead.
 */
export const IDLE_EDGE = 'From recommender to postgres, allowed by a policy, no calls recorded in the last 24 hours';

/**
 * The Do call cell of the Outbound row whose name matches, found by its column's header: the Kubescape saw column
 * follows it, so a row's last cell is not Do call. A row's destination is its row header, so its cells start at Ports.
 * The table is rendered on the server, so its headers are there once the page has loaded.
 */
export async function doCallCell(page: Page, row: RegExp): Promise<Locator> {
  const column = (await page.getByRole('columnheader').allTextContents()).findIndex((t) => t.trim().startsWith('Do call'));
  return page.getByRole('row', { name: row }).getByRole('cell').nth(column - 1);
}
