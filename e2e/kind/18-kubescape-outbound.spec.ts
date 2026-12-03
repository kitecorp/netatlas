import { expect, test, type Page } from '@playwright/test';

// atlas-b's records are the container profiles scripts/e2e/kubescape.sh writes from src/model/fixtures/kubescape/, as
// journey 17 says. In them Kubescape saw traffic / client call 172.18.0.3, the outside address of the trial, not
// atlas-b's own: on TCP 8080 by the name outside-http.example., the host of the ServiceEntry traffic/outside-http, and
// on TCP 8078 by the address alone. The records ended, so client is not still learning. netatlas reads them when it
// starts and every 5 minutes after, so the first assertion on what they show waits up to 90 s.

/** How long the first assertion on what the records show waits. */
const RECORDS_WAIT = 90_000;

// That wait is as long as the config's test timeout, so each test here has room for its other steps.
test.describe.configure({ timeout: 150_000 });

/** atlas-b's table, in the Outbound part of its Traffic page. */
const destinations = (page: Page) => page.getByRole('table', { name: 'Destinations of atlas-b', exact: true });

test("atlas-b's Outbound says what Kubescape saw of the ServiceEntry host, with the address under the host", async ({ page }) => {
  await page.goto('/traffic/atlas-b');

  // The column follows Do call, so a row's cells are Ports, May call, Do call and Kubescape saw.
  await expect(destinations(page).getByRole('columnheader')).toHaveText(['Destination', 'Ports', 'May call', 'Do call', 'Kubescape saw']);
  const row = destinations(page).getByRole('row', { name: /^outside-http\.example/ });
  await expect(row.getByRole('rowheader')).toHaveText(/^\s*outside-http\.example\s*172\.18\.0\.3\s*$/, { timeout: RECORDS_WAIT });
  // A regex is tested on the raw text, so the anchors allow whitespace.
  await expect(row.getByRole('cell').nth(3)).toHaveText(/^\s*traffic \/ client\s*TCP 8080\s*$/);
});

test('an address Kubescape saw that no ServiceEntry names is a row of its own, which says Istio has no record of it', async ({ page }) => {
  await page.goto('/traffic/atlas-b');

  const row = destinations(page).getByRole('row', { name: /^172\.18\.0\.3/ });
  await expect(row).toHaveCount(1, { timeout: RECORDS_WAIT });
  // The address has no name of its own on TCP 8078: the row says the one Kubescape saw for it on the other port.
  await expect(row.getByRole('rowheader')).toHaveText(/^\s*172\.18\.0\.3\s*Kubescape saw the name outside-http\.example for this address on TCP 8080\s*$/);
  const cells = row.getByRole('cell');
  await expect(cells.nth(0)).toHaveText('TCP 8078');
  // Istio counted none of these calls, so Do call says why in place of a figure.
  await expect(cells.nth(2)).toHaveText(
    'Istio has no record of calls to this address. Istio names no destination for TCP or TLS to a host it does not know (the Unregistered rows may be these calls), and measures neither DNS over UDP nor callers outside the mesh.',
  );
  await expect(cells.nth(3)).toHaveText(/^\s*traffic \/ client\s*TCP 8078\s*$/);
});

// The panel is the short form of Outbound, which always lists what Kubescape saw, so the map's toggle for the lines
// Kubescape saw is left as it is.
test("the Internet node's panel counts the destinations only Kubescape saw and links to Outbound on the Traffic page", async ({ page }) => {
  await page.goto('/map/atlas-b');
  await page.getByRole('link', { name: /^Internet/ }).click();

  const panel = page.getByRole('complementary', { name: 'Outside the cluster', exact: true });
  await expect(panel.getByRole('link', { name: '1 destination only Kubescape saw', exact: true })).toHaveAttribute('href', '/traffic/atlas-b#outbound', { timeout: RECORDS_WAIT });
});

// atlas-a has no Kubescape, so its part of Outbound with All clusters chosen says so, with the way to install it.
test("atlas-a's part of Outbound says that Kubescape is not installed there", async ({ page }) => {
  await page.goto('/traffic');

  const atlasA = page.getByRole('region', { name: 'atlas-a', exact: true });
  await expect(atlasA.getByText('Kubescape is not installed in this cluster', { exact: true })).toBeVisible({ timeout: RECORDS_WAIT });
  await expect(atlasA.getByRole('link', { name: 'How to install Kubescape for netatlas', exact: true })).toHaveAttribute('href', 'https://netatlas.dev/docs/kubescape.html');
});
