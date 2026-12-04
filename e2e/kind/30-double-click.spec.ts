import { expect, test, type Locator, type Page } from '@playwright/test';
import { emptyGround, openSettled, settled, WIDE } from './map';

// The maps are drawings. A double click on one, where a person aims at a box, a title, a label or the ground between
// them, must leave no text selected. The sentence above the Policy map stays ordinary text a double click selects, so
// an empty selection on a map is the map's own doing, not a read that can only come back empty.

const POLICY_MAP = '/map/atlas-b';
const TRAFFIC_MAP = '/traffic/atlas-b';
const CART = 'shop/Deployment/cart';
const CLIENT = 'traffic/Deployment/client';
/** The sentence above the Policy map. The drawer holds the same words, hidden while it is closed. */
const HINT = 'Choose a workload to see what may call it and what it may call.';

/** A node of the map as React Flow draws it, by its test id `rf__node-<node id>`. */
const node = (page: Page, id: string) => page.getByRole('application').getByTestId(`rf__node-${id}`);

/** The text selected on the page now, as the browser would copy it. */
const selectedText = (page: Page) => page.evaluate(() => window.getSelection()?.toString() ?? '');

interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * The middle of the first letter the element draws, in the window, once the page is scrolled to bring the element to
 * the window's middle: a double click there lands on a word, which the browser selects wherever text is selectable. A
 * line's label is SVG text, so its letter's box is the SVG text's own extent for it, mapped to the window. Throws when
 * the element draws no letter in the window, so a row never double clicks somewhere it did not mean to.
 */
async function firstLetter(target: Locator): Promise<Point> {
  await expect(target).toBeVisible();
  const point = await target.evaluate((owner) => {
    const r = owner.getBoundingClientRect();
    window.scrollBy(0, r.top + r.height / 2 - window.innerHeight / 2);
    const inWindow = (p: Point) => (p.x > 0 && p.x < window.innerWidth && p.y > 0 && p.y < window.innerHeight ? p : null);
    const walker = document.createTreeWalker(owner, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const at = (text.textContent ?? '').search(/\S/);
      if (at === -1) continue;
      const holder = text.parentNode;
      if (holder instanceof SVGTextContentElement) {
        const letter = holder.getExtentOfChar((holder.textContent ?? '').search(/\S/));
        const toWindow = holder.getScreenCTM();
        if (!toWindow) continue;
        const middle = new DOMPoint(letter.x + letter.width / 2, letter.y + letter.height / 2).matrixTransform(toWindow);
        return inWindow({ x: middle.x, y: middle.y });
      }
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + 1);
      const letter = range.getBoundingClientRect();
      // A letter with no width is not drawn, as in text hidden from the eye for a screen reader.
      if (letter.width === 0) continue;
      return inWindow({ x: letter.x + letter.width / 2, y: letter.y + letter.height / 2 });
    }
    return null;
  });
  if (point === null) throw new Error('the element draws no letter in the window');
  return point;
}

/**
 * Double clicks at `point` with the pointer, any selection cleared first, and reads the selected text twice: at once,
 * and again once what the click leads to has come (`landed`) and the page holds still. The browser selects a word as the
 * second press is handled, before the pointer's promise settles, and a later render can keep or drop a selection but
 * never make one: so the read at once is what proves no text was selected, and the read afterwards says whether a
 * selection stayed. The page's path comes with them, so a click that left the page shows.
 */
async function doubleClick(page: Page, point: Point, landed?: () => Promise<void>): Promise<{ atOnce: string; afterwards: string; path: string }> {
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.mouse.dblclick(point.x, point.y);
  const atOnce = await selectedText(page);
  await landed?.();
  await settled(page);
  return { atOnce, afterwards: await selectedText(page), path: new URL(page.url()).pathname };
}

test.describe('a double click on the Policy map', () => {
  // A box is a link: a click chooses its workload, which opens the drawer on it and names it in the address. The
  // selection is read again once that has happened, so the choice cannot hide what the double click left.
  test("on a workload's box chooses it and leaves no text selected", async ({ page }) => {
    await openSettled(page, POLICY_MAP, WIDE);

    const result = await doubleClick(page, await firstLetter(node(page, CART)), async () => {
      await expect.poll(() => new URL(page.url()).searchParams.get('w')).toBe(CART);
      await expect(page.getByRole('complementary', { name: 'cart', exact: true })).toBeVisible();
    });

    expect(result).toStrictEqual({ atOnce: '', afterwards: '', path: '/map/atlas-b' });
  });

  test("on a namespace frame's title leaves no text selected", async ({ page }) => {
    await openSettled(page, POLICY_MAP, WIDE);

    const result = await doubleClick(page, await firstLetter(node(page, 'title:namespace:shop')));

    expect(result).toStrictEqual({ atOnce: '', afterwards: '', path: '/map/atlas-b' });
  });

  test("on a line's label leaves no text selected", async ({ page }) => {
    await openSettled(page, POLICY_MAP, WIDE);
    // An edge is a group with the role img and the spoken label `From <caller> to <callee>`; its label is its SVG text.
    const label = page.getByRole('application').getByLabel(/^From /).first().locator('css=text');

    const result = await doubleClick(page, await firstLetter(label));

    expect(result).toStrictEqual({ atOnce: '', afterwards: '', path: '/map/atlas-b' });
  });

  test('on empty ground leaves no text selected', async ({ page }) => {
    await openSettled(page, POLICY_MAP, WIDE);

    const result = await doubleClick(page, await emptyGround(page));

    expect(result).toStrictEqual({ atOnce: '', afterwards: '', path: '/map/atlas-b' });
  });
});

test.describe('a double click on the Traffic map', () => {
  // A press on a box chooses its workload through the address, and a press on the chosen box clears the choice. The
  // second press of a double click does nothing, so a double click chooses as one press does, however fast the server
  // draws the first choice. The selection and the choice are read again once the choice is drawn.
  test("on a workload's box chooses it, leaves no text selected and stays on the page", async ({ page }) => {
    await openSettled(page, TRAFFIC_MAP, WIDE);

    const result = await doubleClick(page, await firstLetter(node(page, CLIENT)), async () => {
      await expect.poll(() => new URL(page.url()).searchParams.get('w')).toBe(CLIENT);
      await expect(node(page, CLIENT).getByRole('link')).toHaveAttribute('aria-current', 'true');
    });

    expect({ ...result, chosen: new URL(page.url()).searchParams.get('w') }).toStrictEqual({ atOnce: '', afterwards: '', path: '/traffic/atlas-b', chosen: CLIENT });
  });

  test('on empty ground leaves no text selected', async ({ page }) => {
    await openSettled(page, TRAFFIC_MAP, WIDE);

    const result = await doubleClick(page, await emptyGround(page));

    expect(result).toStrictEqual({ atOnce: '', afterwards: '', path: '/traffic/atlas-b' });
  });
});

// The read above can find a selection: the same double click on a word of the page's own text selects that word.
test('a double click on the first word of the sentence above the Policy map selects that word', async ({ page }) => {
  await openSettled(page, POLICY_MAP, WIDE);
  const hint = page.getByText(HINT, { exact: true }).filter({ visible: true });
  await expect(hint).toHaveCount(1);

  const result = await doubleClick(page, await firstLetter(hint));

  expect(result).toStrictEqual({ atOnce: 'Choose', afterwards: 'Choose', path: '/map/atlas-b' });
});
