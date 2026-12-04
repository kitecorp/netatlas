import { expect, test } from '@playwright/test';
import { ATLAS_B, atlasBRecordTimes } from './global-setup';
import { createToken } from './kube';
import { atlasBServer, OWN_TOKEN_STEPS, pasteAndSetUp, shows, stepLines, tokenKubeconfig } from './paste';
import { doCallCell, FIGURES_WAIT } from './traffic';

// Runs in the project kind-late, after every journey of kind: global setup added atlas-b on the page, and the battery
// gives netatlas's tokens 10 minutes (addedClusters.tokenMinutes in e2e/values.template.yaml), so netatlas renews atlas-b's
// token about 5 minutes after that add, while the other journeys run. This journey reads that renewal from atlas-b's
// record, whose token it never prints, then takes atlas-b's values entry through Remove and Add it with a token of
// netatlas's own account. That token and the record must not reach the report CI uploads, so nothing of this journey is
// recorded, the paste goes in through fillSecret, and every wait while it may sit in the box polls a plain value.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

/** The token's life the battery gives netatlas, in minutes. */
const TOKEN_MINUTES = 10;
/**
 * How long after global setup's setup the renewal may come, at most: netatlas renews at half the token's life, 5
 * minutes, and tries again a minute after a failed try; one more minute is margin.
 */
const RENEWAL_LIMIT_MS = 7 * 60_000;
/** Between two reads of the record, each one kubectl call. */
const READ_EVERY_MS = 5_000;
/** How long a page may take to show what the server already holds; it renders again on each change. */
const PAGE_MS = 30_000;
/** A setup ends within its own 60 s. */
const SETUP_MS = 60_000;

/**
 * What atlas-b's record says of its token, from its three times alone: the token's life to the minute, and whether a
 * renewal wrote it. A setup writes `issuedAt` just before `at`, in the same run; a renewal keeps `at` and writes a later
 * `issuedAt`, with a token from a new TokenRequest. The life is counted to the minute because the API server gives the
 * expiry in whole seconds and netatlas takes `issuedAt` when the answer arrives, so a 10-minute token reads a moment
 * short of 600 000 ms.
 */
function tokenOfRecord(): { minutes: number; renewed: boolean } | 'atlas-b has no record with its three times' {
  const times = atlasBRecordTimes();
  if (times === undefined) return 'atlas-b has no record with its three times';
  return { minutes: Math.round((times.expiresAt - times.issuedAt) / 60_000), renewed: times.issuedAt > times.at };
}

test("netatlas renews its token in atlas-b, a token of the battery's 10 minutes, and goes on reading atlas-b", async ({ page }) => {
  // The wait below is at most the 7 minutes from global setup's setup, then the overview's two checks, and half a minute
  // for the reads.
  test.setTimeout(RENEWAL_LIMIT_MS + 2 * PAGE_MS + 30_000);
  const setUp = atlasBRecordTimes();
  if (setUp === undefined) throw new Error("atlas-a's netatlas-clusters holds no record of atlas-b with its three times: global setup adds atlas-b");

  // The journeys before this one take part of the 5 minutes: the wait is what is left of the limit, counted from the
  // record's own time, and at least one read when the renewal already came.
  const left = setUp.at + RENEWAL_LIMIT_MS - Date.now();
  await expect
    .poll(tokenOfRecord, { message: "atlas-b's record in atlas-a's netatlas-clusters", timeout: Math.max(left, READ_EVERY_MS), intervals: [READ_EVERY_MS] })
    .toStrictEqual({ minutes: TOKEN_MINUTES, renewed: true });

  // netatlas asks for the token it holds at each request, so it reads atlas-b with the new one, as with the old.
  await page.goto('/');
  const row = page.getByRole('row', { name: /^atlas-b / });
  await expect(row.getByRole('cell', { name: '1.37', exact: true })).toBeVisible({ timeout: PAGE_MS });
  // Its Updated cell, by position: the row's last, cell 9 once its findings are read as two cells.
  await expect(row.getByRole('cell').nth(9)).toHaveText(/^\d+ s ago$/, { timeout: PAGE_MS });
});

test("atlas-b's values entry waits after Remove, and Add it with a token of netatlas's own account reads it again with its Prometheus", async ({ page }) => {
  // A setup, then the first traffic figures, and a minute for the pages.
  test.setTimeout(SETUP_MS + FIGURES_WAIT + 60_000);
  // A run stopped between Remove and Add it leaves atlas-b waiting: the next run's global setup adds it again.

  await test.step('Remove puts atlas-b back to waiting to be added on the page', async () => {
    await page.goto('/');
    const row = page.getByRole('row', { name: /^atlas-b / });
    await row.getByRole('button', { name: 'Remove atlas-b', exact: true }).click();
    await page.getByRole('dialog', { name: 'Remove atlas-b?', exact: true }).getByRole('button', { name: 'Remove', exact: true }).click();
    // The row stays, since the values list atlas-b: it says atlas-b waits, offers Add it, and has no Remove.
    await expect(row).toContainText('atlas-b has not been added on the page yet.', { timeout: PAGE_MS });
    await expect(row.getByRole('link', { name: 'Add it on the page: atlas-b', exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Remove atlas-b', exact: true })).toHaveCount(0);
  });

  await test.step("Add it opens the form with atlas-b's name, and a token of netatlas's own account sets atlas-b up", async () => {
    await page.getByRole('row', { name: /^atlas-b / }).getByRole('link', { name: 'Add it on the page: atlas-b', exact: true }).click();
    // Checked before the paste, while the page holds nothing secret.
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('atlas-b');
    await pasteAndSetUp(page, tokenKubeconfig(atlasBServer(), 'netatlas', createToken(ATLAS_B, 'netatlas-access', 'netatlas', '10m')));
    await expect.poll(() => shows(page, 'set up'), { timeout: SETUP_MS }).toBe(true);
    expect(await stepLines(page)).toStrictEqual(OWN_TOKEN_STEPS);
  });

  // The Prometheus comes from atlas-b's values entry, and netatlas reads it only while atlas-b has a record.
  await test.step("atlas-b's Outbound page shows the client's calls again", async () => {
    await page.goto('/outbound/atlas-b');
    await expect(await doCallCell(page, /^outside-http\.example/)).toHaveText(/^\s*traffic \/ client\s*\d+(\.\d)? req\/s\s*$/, { timeout: FIGURES_WAIT });
  });
});
