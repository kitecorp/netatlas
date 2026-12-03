import { expect, test, type Locator, type Page } from '@playwright/test';
import { CART_ALLOW } from './editor';
import { boxOf, PHONE, SHORT } from './frame';
import { pageWidths, WIDE } from './map';
import { ensureManyWorkloads, MANY_NAMESPACE, removeManyWorkloads } from './many-workloads';

// The policy editor fits its window: on a laptop its three columns stand side by side with each lock alone in a narrow
// column, on a short or a phone window they stack in the order a call takes, and nothing scrolls sideways.

/** The window of a laptop the editor did not fit before: its third column was cut, and the canvas scrolled sideways. */
const LAPTOP = { width: 1287, height: 765 };

/** The three column heads, in the order a call takes. */
const HEADS = ['Who may call in', 'The pods this policy covers', 'What they may call'];

const lockOf = (page: Page, side: 'in' | 'out') => page.getByRole('button', { name: side === 'in' ? /^Calls in are/ : /^Calls out are/ });

interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * The canvas: the box that holds the three parts and their locks, which scrolled sideways where the window was too
 * narrow for them. It has no words of its own to be named by, so it carries this one attribute.
 */
const canvas = (page: Page) => page.locator('[data-editor-canvas]');

/** One side of the editor, a group named by its head: who may call in, or what the pods may call. */
const sideOf = (page: Page, side: 'in' | 'out') => page.getByRole('group', { name: side === 'in' ? 'Who may call in' : 'What they may call', exact: true });

/** The coverage card, the middle part, a group named by its head. */
const coverageCard = (page: Page) => page.getByRole('group', { name: 'The pods this policy covers', exact: true });

/** The three groups of rules on each side, each a group named by its title; cart-allow is in shop. */
const GROUP_NAMES = ['Outside the cluster', 'In namespace shop', 'Across the cluster'];

/** How far each canvas on the page scrolls sideways, what it holds beyond what it shows: one canvas, so one entry. */
const canvasSideways = (page: Page) => canvas(page).evaluateAll((boxes) => boxes.map((box) => box.scrollWidth - box.clientWidth));

async function edgesOf(target: Locator): Promise<Edges> {
  const b = await boxOf(target);
  return { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height };
}

/** The parts of the canvas that do not lie inside the canvas's box, within a pixel, named. */
async function outsideTheCanvas(page: Page): Promise<readonly string[]> {
  const box = await edgesOf(canvas(page));
  if (Number.isNaN(box.left)) return ['the canvas is not drawn'];
  const parts: (readonly [string, Edges])[] = [
    ...(await Promise.all(HEADS.map(async (head) => [head, await edgesOf(page.getByText(head, { exact: true }))] as const))),
    ['the lock of calls in', await edgesOf(lockOf(page, 'in'))],
    ['the lock of calls out', await edgesOf(lockOf(page, 'out'))],
    ['the coverage card', await edgesOf(coverageCard(page))],
  ];
  // A part that is not drawn has NaN edges, which no comparison holds, so it is named here too.
  const inside = (e: Edges) => e.left >= box.left - 1 && e.top >= box.top - 1 && e.right <= box.right + 1 && e.bottom <= box.bottom + 1;
  return parts.filter(([, e]) => !inside(e)).map(([name]) => name);
}

/** The column heads from the top down; heads whose tops are within a pixel of each other share an entry. */
async function headsFromTheTop(page: Page): Promise<readonly string[]> {
  const tops = await Promise.all(HEADS.map(async (head) => [head, (await boxOf(page.getByText(head, { exact: true }))).y] as const));
  const rows: { top: number; names: string[] }[] = [];
  for (const [head, top] of [...tops].sort((a, b) => a[1] - b[1])) {
    const row = rows.at(-1);
    if (row !== undefined && top - row.top <= 1) row.names.push(head);
    else rows.push({ top, names: [head] });
  }
  return rows.map((r) => r.names.join(' = '));
}

/**
 * The words of each name that the browser drew on two lines. A name's words are its parts between spaces, with a
 * hyphen kept with the part before it, so `kube-` may end a line, and each word's lines are read from its own range.
 */
const wordsOnTwoTops = (names: Locator) =>
  names.evaluateAll((elements) =>
    elements.flatMap((el) => {
      const text = el.firstChild;
      if (!(text instanceof Text) || el.childNodes.length !== 1) return [`(a name that is not one piece of text: ${el.textContent ?? ''})`];
      const found: string[] = [];
      for (const word of text.data.matchAll(/[^\s-]+-?/g)) {
        const start = word.index ?? 0;
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, start + word[0].length);
        const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
        if (tops.size > 1) found.push(word[0]);
      }
      return found;
    }),
  );

for (const size of [WIDE, LAPTOP, SHORT, PHONE]) {
  test(`at ${size.width} by ${size.height} the editor scrolls nothing sideways, and its heads, locks and coverage card lie inside the canvas`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(CART_ALLOW);

    await expect.poll(() => pageWidths(page)).toStrictEqual([size.width, size.width]);
    await expect.poll(() => canvasSideways(page)).toStrictEqual([0]);
    await expect.poll(() => outsideTheCanvas(page)).toStrictEqual([]);
  });
}

test('on a short laptop window the columns stack in the order a call takes', async ({ page }) => {
  await page.setViewportSize(SHORT);
  await page.goto(CART_ALLOW);

  await expect.poll(() => headsFromTheTop(page)).toStrictEqual(HEADS);
});

test('on a laptop each side keeps its groups wide enough to read, and each lock stands alone with its word for assistive technology only', async ({ page }) => {
  await page.setViewportSize(LAPTOP);
  await page.goto(CART_ALLOW);
  // Each side holds three groups of rules, each found by its title. A group that is not drawn reads NaN, never wide enough.
  await expect
    .poll(async () => {
      const narrow: string[] = [];
      for (const side of ['in', 'out'] as const) {
        for (const name of GROUP_NAMES) {
          const width = (await boxOf(sideOf(page, side).getByRole('group', { name, exact: true }))).width;
          if (!(width >= 245)) narrow.push(`${side}: ${name}: ${width} px`);
        }
      }
      return narrow;
    })
    .toStrictEqual([]);
  for (const side of ['in', 'out'] as const) {
    const lock = lockOf(page, side);
    await expect.poll(async () => (await boxOf(lock)).width).toBeLessThanOrEqual(64);
    // cart-allow restricts both sides, so each lock's word is Restricted; it stays in the lock, its box a pixel wide.
    await expect.poll(async () => (await boxOf(lock.getByText('Restricted', { exact: true }))).width).toBeLessThanOrEqual(1);
    await expect(lock).toHaveAttribute('title', 'Restricted');
  }
});

test('a long group name wraps only at its spaces and after its hyphens', async ({ page }) => {
  await page.goto(CART_ALLOW);
  // Both sides' namespace groups get the name of a long namespace with hyphens, as a monitoring install names its own.
  const shop = page.getByText('In namespace shop', { exact: true });
  await expect(shop).toHaveCount(2);
  await shop.evaluateAll((names) => {
    for (const name of names) name.textContent = 'In namespace kube-prometheus-stack';
  });
  const long = page.getByText('In namespace kube-prometheus-stack', { exact: true });
  await expect(long).toHaveCount(2);

  for (const size of [LAPTOP, SHORT, PHONE]) {
    await page.setViewportSize(size);
    await expect.poll(() => wordsOnTwoTops(long)).toStrictEqual([]);
  }

  // The control: a name made too narrow for its words, and let to break anywhere, breaks inside a word, which the
  // reading above finds. The name is a flex item of the group's head, where a width is only a starting size and the
  // item grows back to the row, so it also leaves the flex sizing and is capped.
  await long.first().evaluate((name) => {
    if (!(name instanceof HTMLElement)) return;
    name.style.display = 'block';
    name.style.flex = 'none';
    name.style.minWidth = '0';
    name.style.width = '60px';
    name.style.maxWidth = '60px';
    name.style.overflowWrap = 'anywhere';
    name.style.wordBreak = 'break-all';
  });
  expect(await wordsOnTwoTops(long.first())).not.toStrictEqual([]);
});

// What a policy does not cover is a count that unfolds into a list, with a filter once the list is long. Its words
// read the cluster: cart-allow in atlas-a's shop covers cart, and leaves frontend and recommender out.

/** A fold of the coverage card: the disclosure whose summary reads these words. */
const foldOf = (page: Page, summary: string) => page.getByText(summary, { exact: true }).locator('xpath=ancestor::details[1]');

const notCoveredList = (page: Page) => page.getByRole('list', { name: 'Workloads not covered', exact: true }).getByRole('listitem');

const notCoveredFilter = (page: Page) => page.getByLabel('Filter the workloads not covered', { exact: true });

test("cart-allow's coverage card counts the two workloads it does not cover, and lists them once opened", async ({ page }) => {
  await page.goto(CART_ALLOW);
  const fold = foldOf(page, 'Not covered: 2 workloads');
  await expect(fold).not.toHaveAttribute('open');

  await page.getByText('Not covered: 2 workloads', { exact: true }).click();

  await expect(fold).toHaveAttribute('open', '');
  await expect(notCoveredList(page)).toHaveText(['frontend', 'recommender']);
  // Two names need no filter.
  await expect(notCoveredFilter(page)).toHaveCount(0);
});

test("the editor's intro says how to use the locks in two sentences", async ({ page }) => {
  await page.goto(CART_ALLOW);

  await expect(page.getByText('Click a lock to open or restrict a side. Nothing reaches the cluster until you review and save.', { exact: true })).toBeVisible();
});

test.describe('a policy in a namespace of 30 workloads', () => {
  /** app-01-allow covers app-01, whose 8 pods are more than the card lists, and leaves the other 29 workloads out. */
  const APP_01_ALLOW = `/policies/atlas-a/${MANY_NAMESPACE}/networkpolicies/app-01-allow`;

  /** A pod of app-01: its Deployment's name, the ReplicaSet's hash and the pod's own part. */
  const APP_01_POD = /\bapp-01-[a-z0-9]+-[a-z0-9]{5}\b/g;

  test.beforeAll(() => {
    // The Deployments may take up to 180 s to be available. The fixture applies its objects, so what a stopped run left does not get in the way.
    test.setTimeout(240_000);
    ensureManyWorkloads();
  });

  test.afterAll(() => {
    test.setTimeout(150_000);
    removeManyWorkloads();
  });

  test('the card lists five pods with a fold for the rest, and the workloads not covered unfold into a list with a filter', async ({ page }) => {
    // netatlas reads the new namespace from its watch: the page has the policy once the store holds it.
    await expect
      .poll(
        async () => {
          await page.goto(APP_01_ALLOW);
          return page.getByRole('heading', { level: 2, name: 'app-01-allow', exact: true }).count();
        },
        { timeout: 60_000 },
      )
      .toBe(1);

    // The card's pods: five names show, and the fold under them counts the other three. The pods it holds folded are not drawn.
    await expect(page.getByText('and 3 more pods', { exact: true })).toBeVisible();
    await expect(foldOf(page, 'and 3 more pods')).not.toHaveAttribute('open');
    await expect.poll(async () => (await page.getByRole('main').innerText()).match(APP_01_POD)?.length ?? 0).toBe(5);

    const fold = foldOf(page, 'Not covered: 29 workloads');
    await expect(fold).not.toHaveAttribute('open');
    await page.getByText('Not covered: 29 workloads', { exact: true }).click();
    await expect(fold).toHaveAttribute('open', '');
    await expect(notCoveredList(page)).toHaveText([
      'app-02',
      'app-03',
      'app-04',
      'app-05',
      'app-06',
      'app-07',
      'app-08',
      'app-09',
      'app-10',
      'app-11',
      'app-12',
      'app-13',
      'app-14',
      'app-15',
      'app-16',
      'app-17',
      'app-18',
      'app-19',
      'app-20',
      'app-21',
      'app-22',
      'app-23',
      'app-24',
      'app-25',
      'app-26',
      'app-27',
      'app-28',
      'app-29',
      'app-30',
    ]);

    const filter = notCoveredFilter(page);
    await expect(filter).toHaveAttribute('placeholder', 'Filter');
    await filter.fill('app-2');
    await expect(notCoveredList(page)).toHaveText(['app-20', 'app-21', 'app-22', 'app-23', 'app-24', 'app-25', 'app-26', 'app-27', 'app-28', 'app-29']);
    await filter.fill('zzz');
    await expect(page.getByText('No workload matches.', { exact: true })).toBeVisible();
    await expect(notCoveredList(page)).toHaveCount(0);
  });
});
