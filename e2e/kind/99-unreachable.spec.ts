import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { boxOf } from './frame';
import { WIDE } from './map';

// Runs last: it stops atlas-b's only node, and scripts/e2e/up.sh starts it again.
test('a stopped cluster shows as unreachable with the age of its data, without a reload', async ({ page }) => {
  // docker stop waits up to 10 s for the node, then the page has 60 s.
  test.setTimeout(150_000);
  await page.goto('/');
  const row = page.getByRole('row', { name: /^atlas-b/ });
  await expect(row.getByRole('cell').nth(6)).toHaveText('sidecars', { timeout: 30_000 });

  execFileSync('docker', ['stop', 'atlas-b-control-plane'], { stdio: 'ignore' });

  // The page is not reloaded: the change stream renders it again once a probe fails. atlas-b is added on the page, so its
  // first cell holds its name and, under it, Remove, followed by the text of the dialog Remove opens, which the cell holds
  // while it is closed.
  await expect(row).toHaveText(
    /^atlas-bRemoveRemove atlas-b\?netatlas stops reading atlas-b and forgets it, for everyone signed in\. What it made in atlas-b stays: the page then shows the commands that remove it\.CancelRemoveUnreachable since \d\d:\d\d: the API server stopped answering\. Showing data from (\d+ seconds|1 minute) ago: 19 workloads, 9 policies\.(\d+ s|1 min) ago$/,
    { timeout: 60_000 },
  );
});

// Once a cluster does not answer, the header's status shows its words beside the ring, not the dot alone. It reads
// atlas-b stopped by the test above: the journeys run one at a time, in a file's order.
test('with atlas-b stopped, the header on pages of every cluster says how many clusters do not answer', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/map');
  const state = page.getByRole('status');

  await expect(state).toHaveText('1 of 2 clusters not answering', { useInnerText: true });
  await expect.poll(async () => (await boxOf(state.locator('xpath=..'))).width).toBeGreaterThan(100);
});
