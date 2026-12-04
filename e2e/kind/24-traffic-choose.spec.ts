import { expect, test, type Locator, type Page, type ViewportSize } from '@playwright/test';
import { countRefreshes, emptyGround, enterFullScreen, openSettled, pageWidths, placeOnCanvas, settled, THREE_REFRESHES, WIDE } from './map';
import { near, PHONE, SHORT } from './frame';
import { FIGURES_WAIT, IDLE_EDGE } from './traffic';

// A press on a box of the Traffic map chooses that workload through the address (`w`): only its calls are drawn, the
// boxes at their other ends say how they are tied to it, and no box moves. The choice is cleared by Show all calls,
// Escape, a press on the empty ground or a second press on the box, and each choice and each clear is one step of the
// browser's history. atlas-b's client calls server, the shop's recommender and two servers outside the cluster; its
// calls are read from the map before the choice, since Istio may also have drawn a call that failed while a pod was
// starting.

const PATH = '/traffic/atlas-b';
const CLIENT = 'traffic/Deployment/client';
const SERVER = 'traffic/Deployment/server';
const CART = 'shop/Deployment/cart';

/** The address once client is chosen, and with no choice. */
const CHOSEN = /\/traffic\/atlas-b\?w=traffic%2FDeployment%2Fclient$/;
const NO_CHOICE = /\/traffic\/atlas-b$/;

/** The line above the map while client is chosen, with at least one of its lines drawn. */
const CHOSEN_LINE = 'Showing only the calls of traffic / client.';

const map = (page: Page) => page.getByRole('application', { name: 'Traffic map of atlas-b', exact: true });
const boxLink = (page: Page, id: string) => map(page).getByTestId(`rf__node-${id}`).getByRole('link');
const showAll = (page: Page) => page.getByRole('button', { name: 'Show all calls', exact: true });
const fullScreen = (page: Page) => page.getByRole('button', { name: 'Full screen', exact: true });

/** Each line the map draws, by its two ends (`From client to server`), sorted: the figures after them change on each poll. */
async function callsDrawn(page: Page): Promise<string[]> {
  const names = await map(page)
    .getByLabel(/^From /)
    .evaluateAll((lines) => lines.map((line) => line.getAttribute('aria-label') ?? ''));
  return names.map((name) => name.split(',')[0] ?? '').toSorted();
}

/** A call client makes or takes, by its two ends. */
const ofClient = (call: string) => call.startsWith('From client to ') || call.endsWith(' to client');

/** Every box's place on the map, to a tenth of a pixel, by its node id, so a failure names the box that moved. */
async function boxPlaces(page: Page): Promise<Record<string, { readonly x: number; readonly y: number }>> {
  const ids = await map(page)
    .locator('[data-testid^="rf__node-"]')
    .evaluateAll((boxes) => boxes.map((box) => (box.getAttribute('data-testid') ?? '').slice('rf__node-'.length)));
  const places: Record<string, { readonly x: number; readonly y: number }> = {};
  for (const id of ids.toSorted()) {
    const { x, y } = await placeOnCanvas(page, id);
    places[id] = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  }
  return places;
}

/** A tenth of a pixel, with a rounded small negative read as 0, which a literal 0 equals. */
const tenths = (n: number) => Math.round(n * 10) / 10 + 0;

/**
 * The map's box on the page, in the page's own coordinates so a scroll of the page does not count, and every box's place
 * on the canvas: a line above the map that grows or shrinks moves the first, and a change of the map's view the second.
 */
async function placesOnPage(page: Page): Promise<{ readonly map: Record<string, number>; readonly boxes: Awaited<ReturnType<typeof boxPlaces>> }> {
  const box = await map(page).evaluate((app) => {
    const r = app.getBoundingClientRect();
    return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height };
  });
  return { map: { x: tenths(box.x), y: tenths(box.y), width: tenths(box.width), height: tenths(box.height) }, boxes: await boxPlaces(page) };
}

const INSIDE = 'inside the toolbar and the window';

/**
 * Where an element of the chosen-workload line lies, once the page is scrolled to it: `inside the toolbar and the window`,
 * or its box with the toolbar's and the window's, which a failure prints. The toolbar is the nearest element around both
 * its lead (`Requests measured by Istio over ...`) and the element, so the read names no class of the page. Half a pixel
 * allows for rounding.
 */
async function placeInToolbar(page: Page, target: Locator): Promise<unknown> {
  await target.scrollIntoViewIfNeeded();
  const lead = await page.getByText(/^Requests measured by Istio over /).elementHandle();
  return target.evaluate((element, lead) => {
    let toolbar = lead?.parentElement ?? null;
    while (toolbar && !toolbar.contains(element)) toolbar = toolbar.parentElement;
    const r = element.getBoundingClientRect();
    const t = toolbar?.getBoundingClientRect();
    const view = { left: 0, top: 0, right: document.documentElement.clientWidth, bottom: document.documentElement.clientHeight };
    const within = (a: DOMRect, b: { left: number; top: number; right: number; bottom: number }) =>
      a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;
    if (t && within(r, t) && within(r, view)) return 'inside the toolbar and the window';
    const sides = (b: { left: number; top: number; right: number; bottom: number } | undefined) => (b ? [b.left, b.top, b.right, b.bottom].map((n) => Math.round(n)) : 'none');
    return { element: sides(r), toolbar: sides(t), window: sides(view) };
  }, lead);
}

/**
 * Starts recording every text a live region of the page holds from now on, and returns the read of what it recorded. A
 * region is an element a screen reader follows for changes: one with `aria-live`, or the role status or alert. A text
 * counts only while its region is drawn, so that it reaches assistive technology: a region under `visibility: hidden` or
 * `display: none` is left out of what a screen reader hears. The browser's own observer records each change as it
 * happens, so a text the page shows for a moment only is recorded too.
 */
async function recordLiveWords(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const heard = new Set<string>();
    (window as unknown as { liveWords: Set<string> }).liveWords = heard;
    const read = () => {
      for (const region of document.querySelectorAll('[aria-live], [role="status"], [role="alert"]')) {
        const text = (region.textContent ?? '').trim();
        if (text && region.checkVisibility({ visibilityProperty: true })) heard.add(text);
      }
    };
    new MutationObserver(read).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  return () => page.evaluate(() => [...(window as unknown as { liveWords: Set<string> }).liveWords]);
}

/** Opens atlas-b's Traffic map, at 1440 by 900 unless a size is given, once client's figures and the 24-hour idle lines are drawn. */
async function openWithFigures(page: Page, path = PATH, size: ViewportSize = WIDE): Promise<void> {
  await openSettled(page, path, size);
  await expect(page.getByLabel(/^From client to server, \d/)).toBeVisible({ timeout: FIGURES_WAIT });
  await expect(page.getByLabel(IDLE_EDGE, { exact: true })).toBeVisible({ timeout: FIGURES_WAIT });
  await settled(page);
}

/** Chooses client with a press on its box, and waits until the map has drawn the choice. */
async function chooseClient(page: Page): Promise<void> {
  await boxLink(page, CLIENT).click();
  await expect(page).toHaveURL(CHOSEN);
  await expect(page.getByText(CHOSEN_LINE, { exact: true })).toBeVisible();
  await settled(page);
}

test('choosing client draws only the calls client makes and takes', async ({ page }) => {
  await openWithFigures(page);
  const clientCalls = (await callsDrawn(page)).filter(ofClient);

  await chooseClient(page);

  await expect.poll(() => callsDrawn(page)).toStrictEqual(clientCalls);
});

test('the line above the map names the chosen workload and offers Show all calls', async ({ page }) => {
  await openWithFigures(page);
  await chooseClient(page);

  await expect(page.getByText(CHOSEN_LINE, { exact: true })).toBeVisible();
  await expect(showAll(page)).toBeVisible();
});

test('choosing a workload moves no box', async ({ page }) => {
  await openWithFigures(page);
  const before = await boxPlaces(page);

  await chooseClient(page);

  await expect.poll(() => boxPlaces(page)).toStrictEqual(before);
});

// cart neither calls client nor takes its calls, so it is dimmed and keeps its words.
test('the chosen box is marked current, a box it calls says so, and a box with no call to it keeps its words', async ({ page }) => {
  await openWithFigures(page);
  const cartWords = (await boxLink(page, CART).textContent()) ?? '';

  await chooseClient(page);

  await expect(boxLink(page, CLIENT)).toHaveAttribute('aria-current', 'true');
  await expect(boxLink(page, SERVER)).toHaveAccessibleName(/, takes calls from the chosen workload$/);
  await expect(boxLink(page, CART)).toHaveText(cartWords);
});

test('a reload keeps the choice and its calls', async ({ page }) => {
  await openWithFigures(page);
  const clientCalls = (await callsDrawn(page)).filter(ofClient);
  await chooseClient(page);

  await page.reload();

  await expect(page).toHaveURL(CHOSEN);
  await expect.poll(() => callsDrawn(page)).toStrictEqual(clientCalls);
});

test('Escape clears the choice: every call is drawn again and every box stays in place', async ({ page }) => {
  await openWithFigures(page);
  const calls = await callsDrawn(page);
  const places = await boxPlaces(page);
  await chooseClient(page);

  await page.keyboard.press('Escape');

  await expect(page).toHaveURL(NO_CHOICE);
  await expect.poll(() => callsDrawn(page)).toStrictEqual(calls);
  await expect.poll(() => boxPlaces(page)).toStrictEqual(places);
});

// Show all calls stands in the toolbar above the map, before the boxes, so the keyboard reaches it backwards from the box
// that was chosen; the bound only stops a row that never reaches it.
test('from the keyboard, Show all calls clears the choice and gives the focus back to the box that was chosen', async ({ page }) => {
  await openWithFigures(page);
  await chooseClient(page);

  for (let i = 0; i < 80 && !(await showAll(page).evaluate((button) => button === document.activeElement)); i++) await page.keyboard.press('Shift+Tab');
  await expect(showAll(page)).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(NO_CHOICE);
  await expect(boxLink(page, CLIENT)).toBeFocused();
});

// A clear changes what the map shows as much as a choice does, so a screen reader hears it, as it hears each choice.
test('Show all calls says Showing every call. to a screen reader', async ({ page }) => {
  await openWithFigures(page);
  await chooseClient(page);
  const liveWords = await recordLiveWords(page);

  await showAll(page).click();
  await expect(page).toHaveURL(NO_CHOICE);

  await expect.poll(liveWords).toContain('Showing every call.');
});

// Back after a clear shows the choice again, so a person who cleared by mistake gets it back the way a browser does.
test('choosing client and clearing with Escape are two steps of history: Back shows client chosen, and Back again every call', async ({ page }) => {
  await openWithFigures(page);
  await chooseClient(page);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(NO_CHOICE);

  await page.goBack();
  await expect(page).toHaveURL(CHOSEN);
  await expect(page.getByText(CHOSEN_LINE, { exact: true })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(NO_CHOICE);
});

test('Escape closes What stands out before it clears the choice', async ({ page }) => {
  await openWithFigures(page);
  await chooseClient(page);
  const drawer = page.locator('[data-drawer]');
  await page.getByRole('button', { name: 'What stands out', exact: true }).click();
  await expect(drawer).toHaveAttribute('data-drawer', 'open');

  await page.keyboard.press('Escape');
  await expect(drawer).not.toHaveAttribute('data-drawer', 'open');
  await expect(page).toHaveURL(CHOSEN);

  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(NO_CHOICE);
});

test('in full screen, Escape clears the choice first and leaves full screen next', async ({ page }) => {
  await openWithFigures(page);
  await enterFullScreen(page);
  await chooseClient(page);

  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(NO_CHOICE);
  await expect(fullScreen(page)).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.press('Escape');
  await expect(fullScreen(page)).toHaveAttribute('aria-pressed', 'false');
});

// The page renders again from the server whenever the cluster changes; the choice is in the address, which the renders keep.
test('the choice and every box stay through three live refreshes', async ({ page }) => {
  test.setTimeout(THREE_REFRESHES + 60_000);
  await openWithFigures(page);
  const places = await boxPlaces(page);
  await chooseClient(page);
  const refreshes = countRefreshes(page, PATH);

  await expect.poll(refreshes, { timeout: THREE_REFRESHES }).toBeGreaterThanOrEqual(3);
  await settled(page);
  await expect(page).toHaveURL(CHOSEN);
  expect(await boxPlaces(page)).toStrictEqual(places);
});

// A shared link may name a workload whose namespace is not shown: the map cannot draw that choice, so it is no choice.
test('a choice of a workload in a namespace not shown draws every line, with no Show all calls', async ({ page }) => {
  await openSettled(page, `${PATH}?ns=shop`, WIDE);
  await expect(map(page).getByLabel(/^From /).first()).toBeVisible({ timeout: FIGURES_WAIT });
  await settled(page);
  const calls = await callsDrawn(page);

  await openSettled(page, `${PATH}?ns=shop&w=traffic%2FDeployment%2Fclient`, WIDE);

  await expect.poll(() => callsDrawn(page)).toStrictEqual(calls);
  await expect(showAll(page)).toHaveCount(0);
});

test('a press on the empty ground clears the choice, a drag over it does not, and a second press on the chosen box does', async ({ page }) => {
  await openWithFigures(page);
  await chooseClient(page);

  // A drag moves the map by the drag, so the drag is seen to have reached the map before the address is read.
  const shift = { x: 60, y: 40 };
  const before = await placeOnCanvas(page, CART);
  const from = await emptyGround(page, shift);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + shift.x, from.y + shift.y, { steps: 10 });
  await page.mouse.up();
  await settled(page);
  const after = await placeOnCanvas(page, CART);
  expect({ x: near(after.x - before.x, shift.x, 1), y: near(after.y - before.y, shift.y, 1) }).toStrictEqual(shift);
  await expect(page).toHaveURL(CHOSEN);

  const ground = await emptyGround(page);
  await page.mouse.click(ground.x, ground.y);
  await expect(page).toHaveURL(NO_CHOICE);

  await chooseClient(page);
  await boxLink(page, CLIENT).click();
  await expect(page).toHaveURL(NO_CHOICE);
});

// The line of the chosen workload has a row of the toolbar that is kept for it while nothing is chosen, so it is read
// whole and its button is in reach on a short laptop window and on a phone, and its coming and going moves no part of the
// map. client is chosen from the keyboard: the map brings a box the keyboard reaches into sight, so the press needs no
// box in the window first, and that move is done before anything is measured.
for (const size of [SHORT, PHONE]) {
  test(`at ${size.width} by ${size.height} the chosen workload's line and Show all calls lie inside the toolbar and the window, and choosing and clearing move no box`, async ({ page }) => {
    await openWithFigures(page, PATH, size);
    await boxLink(page, CLIENT).focus();
    await settled(page);
    const before = await placesOnPage(page);

    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(CHOSEN);
    const line = page.getByText(CHOSEN_LINE, { exact: true });
    await expect(line).toBeVisible();
    await settled(page);

    expect({ line: await placeInToolbar(page, line), button: await placeInToolbar(page, showAll(page)), widths: await pageWidths(page) }).toStrictEqual({
      line: INSIDE,
      button: INSIDE,
      widths: [size.width, size.width],
    });
    expect(await placesOnPage(page)).toStrictEqual(before);

    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(NO_CHOICE);
    await settled(page);
    expect(await placesOnPage(page)).toStrictEqual(before);
  });
}
