import { expect, test, type Page } from '@playwright/test';
import { bareSpot, boxOf, clusterPicker, clusterSummary, dropdownSummary, near, steadyPlace } from './frame';
import { lineCheckbox, linesDropdown, linesGroup, linesSummary, nextRefresh, openLines, openSettled, THREE_REFRESHES, WIDE } from './map';

// A press outside an open dropdown closes it: on the header it only closes it, on the map's empty ground it closes it
// and nothing else, on a box or another control it closes it and the box or control still acts. Escape closes it too.

/** The Namespaces picker's summary, whose words say how many namespaces the map shows. */
const namespacesSummary = (page: Page) => dropdownSummary(page, /^Namespaces: /);

/** The Namespaces picker, the disclosure around that summary. */
const namespacesPicker = (page: Page) => namespacesSummary(page).locator('xpath=ancestor::details[1]');

const policyMap = (page: Page) => page.getByRole('application', { name: 'Policy map of atlas-b', exact: true });

/** cart's box on the map: the link that chooses the workload. */
const cartBox = (page: Page) => policyMap(page).getByRole('link', { name: /^cart\b/ });

/** The map's ground: React Flow's pane, under every box, line and control it draws. */
const mapGround = (page: Page) => policyMap(page).locator('.react-flow__pane');

/** Opens atlas-b's Policy map at 1440 by 900 once the page's script runs and the map holds still, then opens Namespaces. */
async function openNamespaces(page: Page): Promise<void> {
  await openSettled(page, '/map/atlas-b', WIDE);
  await namespacesSummary(page).click();
  await expect(namespacesPicker(page)).toHaveAttribute('open', '');
}

async function openLinesWide(page: Page): Promise<void> {
  await page.setViewportSize(WIDE);
  await page.goto('/map/atlas-b');
  await openLines(page);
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

/** The open Namespaces list, a group named by its legend; a closed dropdown hides it. */
const namespacesList = (page: Page) => page.getByRole('group', { name: 'Namespaces shown', exact: true });

/** How far the open Namespaces list reaches into the window's top for the press after a live refresh: its last 45 px. */
const LIST_IN_THE_WINDOW = 45;

// The browser keeps a point of the page still while the page around it changes (scroll anchoring). With the window
// scrolled so that the open list, drawn over the page under its summary, reaches into the window's top, the browser
// takes a row of the list as that point once it has laid the page out again after the scroll. A press on a box closed
// the list, and the page then moved 44 px between the press and the release, so the release landed on the map's ground
// and the box opened nothing. A live refresh lays the page out again, and the row waits for one because it is an event of
// the page, not a time. The list reaching into the window's top and cart wholly in sight are checked first: the page
// moves only then, though not every time they hold. The press is the mouse's own, at the box's middle, because
// locator.click() scrolls the page first and checks what it hits at the press alone.
test("after a live refresh, a press on cart's box with the Namespaces list reaching into the window's top keeps cart in place, closes Namespaces and opens cart's panel", async ({ page }) => {
  test.setTimeout(THREE_REFRESHES + 60_000);
  await openNamespaces(page);
  await namespacesList(page).evaluate((list, reach) => window.scrollTo(0, list.getBoundingClientRect().bottom + window.scrollY - reach), LIST_IN_THE_WINDOW);
  await nextRefresh(page, '/map/atlas-b');

  const list = await namespacesList(page).boundingBox();
  const cart = await cartBox(page).boundingBox();
  expect({
    listReachesTheTop: list !== null && list.y < 0 && list.y + list.height > 0,
    cartInSight: cart !== null && cart.y >= 0 && cart.y + cart.height <= WIDE.height,
  }).toStrictEqual({ listReachesTheTop: true, cartInSight: true });
  if (cart === null) throw new Error("cart's box has no place on the page");

  await page.mouse.move(cart.x + cart.width / 2, cart.y + cart.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  // Read as the release returns. A move of the page comes between the press and the release, so it is on the page
  // then; the panel comes later, with the server's answer to the box's link, and the drawer opens over the page's
  // right side, fixed in the window, so neither moves cart up or down.
  const after = await cartBox(page).boundingBox();

  expect({ moved: (after?.y ?? Number.NaN) - cart.y }).toStrictEqual({ moved: 0 });
  await expect(namespacesPicker(page)).not.toHaveAttribute('open');
  await expect(page.getByRole('complementary', { name: 'cart', exact: true })).toBeVisible();
});

test('a press on the Lines summary closes Namespaces and opens Lines', async ({ page }) => {
  await openNamespaces(page);
  await expect(linesDropdown(page)).not.toHaveAttribute('open');

  await linesSummary(page).click();

  await expect(namespacesPicker(page)).not.toHaveAttribute('open');
  await expect(linesDropdown(page)).toHaveAttribute('open', '');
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
// pointerup is the control: it shows the events below reach the page and Enter opens Lines.
for (const end of ['pointerup', 'pointercancel'] as const) {
  test(`after a press on the map's empty ground that ends in ${end}, Enter on the Lines summary still opens Lines`, async ({ page }) => {
    await openNamespaces(page);
    await expect(linesDropdown(page)).not.toHaveAttribute('open');
    await mapGround(page).dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true });
    // The press closed Namespaces as a press on the ground does, so the page took it for one.
    await expect(namespacesPicker(page)).not.toHaveAttribute('open');
    await mapGround(page).dispatchEvent(end, { pointerType: 'touch', isPrimary: true });

    await linesSummary(page).press('Enter');

    await expect(linesDropdown(page)).toHaveAttribute('open', '');
  });
}

// The toolbar's one dropdown for the kinds of line. A cluster lists the kinds it can have, and what Kubescape saw
// starts off, as its switch did; the ways in from outside start on.
test.describe('the Lines dropdown', () => {
  test('its summary counts the kinds the map draws, and opened it lists each kind as a checkbox', async ({ page }) => {
    await page.setViewportSize(WIDE);
    await page.goto('/map/atlas-b');
    await expect(linesSummary(page)).toHaveText('Lines: 3 of 4');

    await openLines(page);

    const boxes = linesGroup(page).getByRole('checkbox');
    await expect(boxes).toHaveCount(4);
    for (const [i, name] of ['NetworkPolicy', 'Istio', 'Kubescape saw', 'Ways in'].entries()) await expect(boxes.nth(i)).toHaveAccessibleName(name);
    expect(await Promise.all((await boxes.all()).map((box) => box.isChecked()))).toStrictEqual([true, true, false, true]);
  });

  // A choice redraws the map from the address, and the dropdown stays open with the focus where the person left it,
  // so the next kind is one press away.
  test('checking Kubescape saw counts it, writes it to the address, and keeps the dropdown open with the focus on it', async ({ page }) => {
    await openLinesWide(page);
    const kubescape = lineCheckbox(page, 'Kubescape saw');

    await kubescape.click();

    await expect(linesSummary(page)).toHaveText('Lines: 4 of 4');
    await expect.poll(() => new URL(page.url()).searchParams.get('show')).toBe('networkpolicy,istio,observed,ways-in');
    await expect(linesDropdown(page)).toHaveAttribute('open', '');
    await expect(kubescape).toBeFocused();
  });

  test("a press on the map's empty ground closes Lines, gives the focus back to its summary, and does not move the map", async ({ page }) => {
    await openLinesWide(page);
    const before = await steadyPlace(page, cartBox(page));
    const first = lineCheckbox(page, 'NetworkPolicy');
    await first.focus();
    await expect(first).toBeFocused();

    // The same drag as the Namespaces row's: were the press let through to the map, the map would move with it.
    const spot = await bareSpot(mapGround(page));
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    await page.mouse.move(spot.x + 40, spot.y + 40, { steps: 4 });
    await page.mouse.up();

    await expect(linesDropdown(page)).not.toHaveAttribute('open');
    await expect(linesSummary(page)).toBeFocused();
    const after = await steadyPlace(page, cartBox(page));
    expect([near(after.x, before.x, 0.5), near(after.y, before.y, 0.5)]).toStrictEqual([before.x, before.y]);
  });

  test('Escape closes Lines opened from the keyboard, and gives the focus back to its summary', async ({ page }) => {
    await page.setViewportSize(WIDE);
    await page.goto('/map/atlas-b');
    const summary = linesSummary(page);
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(linesDropdown(page)).toHaveAttribute('open', '');
    // The focus moves to a checkbox first, so the focus coming back to the summary is Escape's doing.
    await page.keyboard.press('Tab');
    await expect(summary).not.toBeFocused();

    await page.keyboard.press('Escape');

    await expect(linesDropdown(page)).not.toHaveAttribute('open');
    await expect(summary).toBeFocused();
  });
});
