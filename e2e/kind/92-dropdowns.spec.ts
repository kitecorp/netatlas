import { expect, test, type Page } from '@playwright/test';
import { bareSpot, boxOf, clusterPicker, clusterSummary, near, steadyPlace } from './frame';
import { WIDE } from './map';

// A press outside an open dropdown closes it: on the header it only closes it, on the map's empty ground it closes it
// and nothing else, on a box or another control it closes it and the box or control still acts. Escape closes it too.

/** The Namespaces picker's summary, whose words say how many namespaces the map shows. */
const namespacesSummary = (page: Page) => page.locator('summary').filter({ hasText: /^Namespaces: / });

/** The Namespaces picker, the disclosure around that summary. */
const namespacesPicker = (page: Page) => namespacesSummary(page).locator('xpath=ancestor::details[1]');

const policyMap = (page: Page) => page.getByRole('application', { name: 'Policy map of atlas-b', exact: true });

/** cart's box on the map: the link that chooses the workload. */
const cartBox = (page: Page) => policyMap(page).getByRole('link', { name: /^cart\b/ });

/** The map's ground: React Flow's pane, under every box, line and control it draws. */
const mapGround = (page: Page) => policyMap(page).locator('.react-flow__pane');

async function openNamespaces(page: Page): Promise<void> {
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');
  await namespacesSummary(page).click();
  await expect(namespacesPicker(page)).toHaveAttribute('open', '');
}

test("a press on the header's empty space closes the cluster picker", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');
  await clusterSummary(page, 'atlas-b').click();
  await expect(clusterPicker(page, 'atlas-b')).toHaveAttribute('open', '');

  const spot = await bareSpot(page.getByRole('banner'), true);
  await page.mouse.click(spot.x, spot.y);

  await expect(clusterPicker(page, 'atlas-b')).not.toHaveAttribute('open');
});

test("a press on the map's empty ground closes Namespaces, gives the focus back to its summary, and does not move the map", async ({ page }) => {
  await openNamespaces(page);
  const before = await steadyPlace(page, cartBox(page));
  const first = namespacesPicker(page).getByRole('checkbox').first();
  await first.focus();
  await expect(first).toBeFocused();

  // The press drags 40 px on its way up, as a hand does: were it let through to the map, the map would move with it.
  const spot = await bareSpot(mapGround(page));
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x + 40, spot.y + 40, { steps: 4 });
  await page.mouse.up();

  await expect(namespacesPicker(page)).not.toHaveAttribute('open');
  await expect(namespacesSummary(page)).toBeFocused();
  const after = await steadyPlace(page, cartBox(page));
  expect([near(after.x, before.x, 0.5), near(after.y, before.y, 0.5)]).toStrictEqual([before.x, before.y]);
});

test("a press on cart's box closes Namespaces, and the box opens cart's panel", async ({ page }) => {
  await openNamespaces(page);

  await cartBox(page).click();

  await expect(namespacesPicker(page)).not.toHaveAttribute('open');
  await expect(page.getByRole('complementary', { name: 'cart', exact: true })).toBeVisible();
});

test('a press on Istio closes Namespaces, and Istio still switches its lines', async ({ page }) => {
  await openNamespaces(page);
  const istio = page.getByRole('button', { name: 'Istio', exact: true });
  await expect(istio).toHaveAttribute('aria-pressed', 'true');

  await istio.click();

  await expect(namespacesPicker(page)).not.toHaveAttribute('open');
  await expect(istio).toHaveAttribute('aria-pressed', 'false');
});

test('Escape closes the cluster picker opened from the keyboard, and gives the focus back to its summary', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');
  const summary = clusterSummary(page, 'atlas-b');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(clusterPicker(page, 'atlas-b')).toHaveAttribute('open', '');
  // The focus moves into the list first, so the focus coming back to the summary is Escape's doing.
  await page.keyboard.press('Tab');
  await expect(summary).not.toBeFocused();

  await page.keyboard.press('Escape');

  await expect(clusterPicker(page, 'atlas-b')).not.toHaveAttribute('open');
  await expect(summary).toBeFocused();
});

// The control of the empty-ground row: the same drag on the ground with no dropdown open moves the map, so the row
// above would see a map moved by a press that reached it.
test("with no dropdown open, the same drag on the map's empty ground moves the map", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');
  const before = await steadyPlace(page, cartBox(page));

  const spot = await bareSpot(mapGround(page));
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x + 40, spot.y + 40, { steps: 4 });
  await page.mouse.up();

  await expect.poll(async () => near((await boxOf(cartBox(page))).x - before.x, 40, 1)).toBe(40);
});

// A press on the map's empty ground that the browser takes back, as when a touch turns into a scroll, ends in
// pointercancel and sends no click. The next click, here one a key makes, still acts. The same press ending in
// pointerup is the control: it shows the events below reach the page and Enter switches Istio.
for (const end of ['pointerup', 'pointercancel'] as const) {
  test(`after a press on the map's empty ground that ends in ${end}, Enter on Istio still switches its lines`, async ({ page }) => {
    await openNamespaces(page);
    const istio = page.getByRole('button', { name: 'Istio', exact: true });
    await expect(istio).toHaveAttribute('aria-pressed', 'true');
    await mapGround(page).dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true });
    // The press closed Namespaces as a press on the ground does, so the page took it for one.
    await expect(namespacesPicker(page)).not.toHaveAttribute('open');
    await mapGround(page).dispatchEvent(end, { pointerType: 'touch', isPrimary: true });

    await istio.press('Enter');

    await expect(istio).toHaveAttribute('aria-pressed', 'false');
  });
}
