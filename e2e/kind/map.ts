import { expect, type Browser, type BrowserContext, type Locator, type Page, type Request, type ViewportSize } from '@playwright/test';

/**
 * A laptop screen. `SCALED` and `FULL_SIZE` below are the sizes that tell a map well scaled down from one at 100%.
 */
export const WIDE = { width: 1440, height: 900 };

/**
 * A screen where atlas-b's Traffic map is drawn well below 100%. The list of what stands out is a drawer that starts
 * closed, so it takes no width beside the map, and the map is at 100% from about 1280 px wide. At 1008 by 900, where
 * the menu still shows (it folds only under 784 px), the browser draws the map at about 0.82: its box is about 1244 px
 * tall against 1502 px at `FULL_SIZE`. Measured on the local clusters with the menu open.
 */
const SCALED = { width: 1008, height: 900 };

/** A screen where atlas-b's Traffic map fits its box at 100%: the box is 1645 px wide and 1502 px tall at 1920 by 900. */
const FULL_SIZE = { width: 1920, height: 900 };

/** A wider screen, where the map's box is wider again and the map still fits it at 100%. */
const WIDER = { width: 2560, height: 900 };

/**
 * atlas-b's namespaces the map shows by default, kube-system and the root namespace istio-system being hidden.
 * The checks below need these and never forbid more: a namespace a journey made, left by a run that was stopped
 * before it deleted it, is drawn too, and truthfully.
 */
const ATLAS_B_NAMESPACES = ['ingress', 'local-path-storage', 'payments', 'shop', 'traffic'];

/** React Flow gives each node it draws the test id `rf__node-<node id>`; a namespace box's node id is `namespace:<name>`. */
const namespaceBoxes = (page: Page) => page.getByTestId(/^rf__node-namespace:/);

/** Waits until the map draws a box for each of atlas-b's default namespaces. */
async function expectAtlasBNamespaces(page: Page): Promise<void> {
  for (const name of ATLAS_B_NAMESPACES) await expect(page.getByTestId(`rf__node-namespace:${name}`)).toBeVisible();
}

/** The map's lines: each edge is drawn as a group with the spoken label `From <caller> to <callee>`. */
const edgeLines = (map: Locator) => map.getByLabel(/^From /);

/**
 * The map's lines, once it has drawn one. A page that has just opened shows its boxes before its lines, so a count
 * made at once finds no line, and the check that counts labels against lines then passes having compared nothing.
 */
async function drawnLines(map: Locator): Promise<Locator> {
  const lines = edgeLines(map);
  await expect(lines).not.toHaveCount(0);
  return lines;
}

/** The message a read of the map's lines fails with when it finds none. */
const LINES_TO_READ = 'the map draws lines to read';

/** What a read of the map's lines gives back, besides what it read: how many lines it found. */
interface LinesRead {
  readonly found: number;
}

/**
 * Runs `step` again until it finds one of the map's lines, within the expect timeout, and gives back that read. The step
 * finds the lines and reads them in one call in the page, because a live refresh can draw the map again between two
 * calls, and it runs again whole. It finds a line by its role img, which the server's drawing gives no edge: React Flow
 * takes the map's `edgesFocusable={false}` into its store only in an effect, which runs once the page's script has
 * started, so until then every edge is a group with a Tab stop. A read made in that time finds the lines by their label
 * and reads none of them. A map that never draws a line fails with `LINES_TO_READ`.
 */
async function readLines<R extends LinesRead>(step: () => Promise<R>): Promise<R> {
  // Set by each try; expect.poll returns only once a try found a line, so it holds that try's read.
  let seen!: R;
  await expect.poll(async () => (seen = await step()).found, { message: LINES_TO_READ }).toBeGreaterThan(0);
  return seen;
}

/** Each namespace box's title, `namespace <name>`, wherever the map draws it: in the box's corner, or in a layer above the lines. */
export const namespaceTitles = (page: Page) => page.getByRole('application').getByText(/^namespace /);

/**
 * The boxes atlas-b's map draws with its default namespaces, on either page: its workloads, and the Internet, which
 * one component draws too. The traffic page can draw more, all truthful: a call that failed while a pod was still
 * starting draws a box for the service nobody answered (`service:<host>`) for the 5 minutes the figures cover. So
 * the checks need these boxes and never forbid others.
 */
const ATLAS_B_BOXES = [
  'rf__node-ingress/Deployment/gateway',
  'rf__node-local-path-storage/Deployment/local-path-provisioner',
  'rf__node-outside',
  'rf__node-payments/Deployment/api',
  'rf__node-payments/Deployment/postgres',
  'rf__node-shop/Deployment/cart',
  'rf__node-shop/Deployment/frontend',
  'rf__node-shop/Deployment/recommender',
  'rf__node-traffic/Deployment/client',
  'rf__node-traffic/Deployment/server',
];

interface Box {
  readonly x: number;
  readonly y: number;
  readonly right: number;
  readonly bottom: number;
}

/** Two rectangles overlap when they share more than an edge; half a pixel allows for rounding in the scaled map. */
const overlap = (a: Box, b: Box) => a.x < b.right - 0.5 && b.x < a.right - 0.5 && a.y < b.bottom - 0.5 && b.y < a.bottom - 0.5;

/**
 * The room an edge label keeps from a namespace box's border, in the map's own pixels: the room the layout gives a label
 * on each side between two namespaces (src/server/layout.test.ts holds the same rule on the layout).
 */
const LABEL_ROOM = 8;

/** The room two edge labels keep between them, in the map's own pixels, so that neither crowds the other. */
const LABELS_APART = 4;

/**
 * How far rectangle `a` keeps from `b`'s border: from inside when it lies wholly inside, from outside when it lies wholly
 * outside (its largest gap across or down), and undefined when it lies across the border.
 */
function clearOfBorder(a: Box, b: Box): number | undefined {
  const inside = Math.min(a.x - b.x, b.right - a.right, a.y - b.y, b.bottom - a.bottom);
  if (inside >= 0) return inside;
  const outside = Math.max(b.x - a.right, a.x - b.right, b.y - a.bottom, a.y - b.bottom);
  return outside >= 0 ? outside : undefined;
}

/**
 * What the edge labels of the map lie on, each as `<label> on <what>`: the workload boxes and the Internet by their test
 * ids, the namespace titles by their text. `frames` names each label that keeps less than 8 px from a namespace box's
 * border, inside it or outside, as `<label> <n> px from namespace <name>'s border` (n in the map's own pixels) or
 * `<label> across namespace <name>'s border`: a label across a border hides it, and one close to it crowds it.
 * `crowded` names each two labels less than 4 px apart, as `<label> and <label> <n> px apart`: the larger of their gaps
 * across and down, 0 when they overlap both ways.
 */
export interface LabelsOn {
  readonly boxes: readonly string[];
  readonly titles: readonly string[];
  readonly frames: readonly string[];
  readonly crowded: readonly string[];
}

/**
 * Reads the map of atlas-b open on the page and says which edge labels lie on a box or on a namespace title, which keep
 * less than 8 px from a namespace box's border, and which two keep less than 4 px apart. `label` matches every text an edge label of that page shows. A
 * label is measured as it is drawn: its text on its background, which React Flow puts in one group, so the group's
 * rectangle is the whole label. React Flow sizes that background in the browser and hides the label until then, so the
 * labels are read once all show. The map may be drawn scaled, so distances are read in the map's own pixels, by the
 * scale its client box is drawn at.
 */
export async function edgeLabelsOn(page: Page, label: RegExp): Promise<LabelsOn> {
  const map = page.getByRole('application');
  // Every node but the namespace boxes, by React Flow's test id `rf__node-<node id>`.
  const boxes = map.getByTestId(/^rf__node-(?!namespace:)/);
  const labels = map.getByText(label);
  // One label per edge, so a label the pattern misses fails here rather than passing unseen.
  await expect(labels).toHaveCount(await (await drawnLines(map)).count());
  for (const l of await labels.all()) await expect(l).toBeVisible();

  // All read in one call, so the map cannot move between them.
  const seen = await boxes
    .or(namespaceTitles(page))
    .or(labels)
    .or(namespaceBoxes(page))
    .evaluateAll((els) =>
      els.map((e) => {
        const id = e.getAttribute('data-testid'), text = e.textContent ?? '';
        // A namespace box is told by its test id, `rf__node-namespace:<name>`, before any text is read.
        const frame = id?.startsWith('rf__node-namespace:') ? id.slice('rf__node-namespace:'.length) : undefined;
        // No edge label and no workload's box says `namespace ...`, so the text tells a title wherever it is drawn.
        const kind = frame !== undefined ? 'frame' : text.startsWith('namespace ') ? 'title' : id !== null ? 'box' : 'label';
        const r = (kind === 'label' ? (e.parentElement ?? e) : e).getBoundingClientRect();
        return { kind, name: frame ?? (kind === 'box' ? (id ?? '') : text), rect: { x: r.x, y: r.y, right: r.right, bottom: r.bottom } };
      }),
    );
  const of = (kind: string) => seen.filter((s) => s.kind === kind);
  // Each list holds at least one name, so a read that found no box, no title or no namespace box fails here.
  expect(of('box').map((b) => b.name)).toEqual(expect.arrayContaining(ATLAS_B_BOXES));
  expect(of('title').map((t) => t.name)).toEqual(expect.arrayContaining(ATLAS_B_NAMESPACES.map((n) => `namespace ${n}`)));
  expect(of('frame').map((f) => f.name)).toEqual(expect.arrayContaining(ATLAS_B_NAMESPACES));

  const lyingOn = (under: typeof seen) => of('label').flatMap((l) => under.filter((u) => overlap(l.rect, u.rect)).map((u) => `${l.name} on ${u.name}`));
  // The client box is among the boxes the check above needs.
  const client = of('box').find((b) => b.name === 'rf__node-traffic/Deployment/client');
  const scale = client ? (client.rect.right - client.rect.x) / WORKLOAD_WIDTH : Number.NaN;
  const nearBorders = of('label').flatMap((l) =>
    of('frame').flatMap((f) => {
      const clear = clearOfBorder(l.rect, f.rect);
      if (clear === undefined) return [`${l.name} across namespace ${f.name}'s border`];
      // Half a pixel allows for rounding in the scaled map, as `overlap` does.
      return clear < LABEL_ROOM * scale - 0.5 ? [`${l.name} ${Math.round(clear / scale)} px from namespace ${f.name}'s border`] : [];
    }),
  );
  const drawn = of('label');
  const crowded = drawn.flatMap((a, i) =>
    drawn.slice(i + 1).flatMap((b) => {
      const gap = Math.max(b.rect.x - a.rect.right, a.rect.x - b.rect.right, b.rect.y - a.rect.bottom, a.rect.y - b.rect.bottom, 0);
      // Half a pixel allows for rounding in the scaled map, as `overlap` does.
      return gap < LABELS_APART * scale - 0.5 ? [`${a.name} and ${b.name} ${Math.round(gap / scale)} px apart`] : [];
    }),
  );
  return { boxes: lyingOn(of('box')), titles: lyingOn(of('title')), frames: nearBorders, crowded };
}

/** Every workload box is 176 pixels wide at 100%, so the width it is drawn at over 176 is the scale of the map. */
const WORKLOAD_WIDTH = 176;

/** The scale the map is drawn at, read from atlas-b's client box. */
const scaleOf = async (page: Page) => ((await page.getByTestId('rf__node-traffic/Deployment/client').boundingBox())?.width ?? 0) / WORKLOAD_WIDTH;

/**
 * Checks that the box lies whole inside the map box. Playwright's viewport ratio is an IntersectionObserver's,
 * which clips the box by every ancestor that clips its content, so a box the map box cuts off reads below 1.
 * The check asks for 0.99, since Chromium reads a box drawn wholly inside at 0.99999994. The ratio also needs
 * the box on the screen, and a map laid out top to bottom can reach below a 900 pixel screen, so the page alone
 * is scrolled to the box first: `scrollIntoViewIfNeeded` would also scroll the map box, which clips the map,
 * and could bring a box it cuts off into view. Both run again until the check holds, because the map may be
 * fitted to its box after the scroll, which moves the box.
 */
async function expectWholeInMapBox(box: Locator): Promise<void> {
  await expect(async () => {
    await box.evaluate((e) => {
      const r = e.getBoundingClientRect();
      window.scrollBy(0, r.top + r.height / 2 - window.innerHeight / 2);
    });
    await expect(box).toBeInViewport({ ratio: 0.99, timeout: 1_000 });
    // toPass alone has no time limit; 5 s is Playwright's expect timeout.
  }).toPass({ timeout: 5_000 });
}

/** Checks that every namespace box the map draws, atlas-b's own among them, lies whole inside the map box. */
async function expectNamespacesInMapBox(page: Page): Promise<void> {
  await expectAtlasBNamespaces(page);
  for (const box of await namespaceBoxes(page).all()) await expectWholeInMapBox(box);
}

/**
 * Opens a map of atlas-b at 1440 by 900 and checks that every namespace box lies whole inside the map box. The
 * server draws the map at 100% from the top left, where atlas-b's maps are a little wider than this box, so the
 * check runs again until the browser has fitted the map (`expectWholeInMapBox`).
 */
export async function expectMapFits(page: Page, path: string): Promise<void> {
  await page.setViewportSize(WIDE);
  await page.goto(path);
  await expectNamespacesInMapBox(page);
}

/**
 * Opens a map of atlas-b at 1440 by 900, checks that it fits its box (`expectMapFits`), then that Zoom In
 * makes the map larger. Returns the scale read once those checks pass, which may be before the browser scaled
 * the map.
 */
export async function expectMapFitsAndZooms(page: Page, path: string): Promise<number> {
  await expectMapFits(page, path);

  // Read once the checks above pass. They hold whether or not the browser has scaled the map (`expectMapFits`), so
  // this is the scale the map is drawn at then, scaled or not; Zoom In must make the map larger than that.
  const fitted = await scaleOf(page);
  await page.getByRole('button', { name: 'Zoom In', exact: true }).click();
  await expect.poll(() => scaleOf(page)).toBeGreaterThan(fitted);
  return fitted;
}

/** The height the map's box is drawn at, in CSS pixels, once the map is on the screen. */
async function boxHeight(map: Locator): Promise<number> {
  await expect(map).toBeVisible();
  return (await map.boundingBox())?.height ?? Number.NaN;
}

/**
 * The height of the box of the map named `name` on the page at `path`, opened in a browser context of its own at the
 * screen's size, with the page's script or without it. With the script, the height is read once the script has run
 * and the box has settled: the page asks for its change stream (/api/events) only from its script, once it runs
 * (src/components/frame/LiveStatus.tsx), and the box takes its fitted height a frame or two after the script has
 * measured its width, so the read waits for that request and then for the height to hold over two frames.
 */
async function mapBoxHeight(browser: Browser, baseURL: string | undefined, path: string, name: string, screen: ViewportSize, javaScriptEnabled: boolean): Promise<number> {
  return (await mapBox(browser, baseURL, path, name, screen, javaScriptEnabled)).height;
}

/** The width and height of the box of the map, read as `mapBoxHeight` reads its height. */
async function mapBox(browser: Browser, baseURL: string | undefined, path: string, name: string, screen: ViewportSize, javaScriptEnabled: boolean): Promise<{ width: number; height: number }> {
  const context = await browser.newContext({ baseURL, viewport: screen, javaScriptEnabled });
  try {
    const page = await context.newPage();
    if (javaScriptEnabled) await whenScriptRuns(page, () => page.goto(path));
    else await page.goto(path);
    const map = page.getByRole('application', { name, exact: true });
    if (javaScriptEnabled) {
      await expect
        .poll(async () => {
          const before = await boxHeight(map);
          await nextFrames(page);
          return (await boxHeight(map)) - before;
        })
        .toBe(0);
    }
    const height = await boxHeight(map);
    return { width: (await map.boundingBox())?.width ?? Number.NaN, height };
  } finally {
    await context.close();
  }
}

/**
 * Checks that the box of atlas-b's map on `path` is as tall before the page's script runs as after, at a size where
 * the map is scaled down. The script fits the map to its box's width, which the server cannot measure; a box drawn at
 * the map's height at 100% would shrink once the script ran and move up everything under it. The box at `SCALED` is
 * first shown lower than at `FULL_SIZE`, so a map that fits its box at 100%, and has one height either way, cannot
 * pass this check by itself. Where the box is wider than the map at 100%, the script draws the map no larger than
 * that, so the height the server writes stops at the map's own height: the box is as tall at `WIDER` as at
 * `FULL_SIZE`, though it is wider there.
 */
export async function expectBoxKeepsItsHeight(browser: Browser, baseURL: string | undefined, path: string, name: string): Promise<void> {
  const fullSize = await mapBoxHeight(browser, baseURL, path, name, FULL_SIZE, true);
  const withScript = await mapBoxHeight(browser, baseURL, path, name, SCALED, true);
  expect(withScript, `scaled down at ${SCALED.width} by ${SCALED.height}: lower than the ${fullSize} px at ${FULL_SIZE.width} by ${FULL_SIZE.height}`).toBeLessThan(fullSize);
  const withoutScript = await mapBoxHeight(browser, baseURL, path, name, SCALED, false);
  expect(Math.abs(withoutScript - withScript), `the box is ${withoutScript} px tall without the page's script and ${withScript} px with it`).toBeLessThanOrEqual(1);
  const atFullSize = await mapBox(browser, baseURL, path, name, FULL_SIZE, false);
  const wider = await mapBox(browser, baseURL, path, name, WIDER, false);
  expect(wider.width, `wider at ${WIDER.width} by ${WIDER.height} than the ${atFullSize.width} px at ${FULL_SIZE.width} by ${FULL_SIZE.height}`).toBeGreaterThan(atFullSize.width);
  expect(wider.height, `without the page's script, as tall at ${WIDER.width} by ${WIDER.height} as at ${FULL_SIZE.width} by ${FULL_SIZE.height}, where the map is drawn at 100% either way`).toBe(atFullSize.height);
}

/**
 * The titles of the namespace boxes on the map open on the page that an edge's line is drawn over, by title. A
 * line may pass behind a title; it may not be painted over the title's text. Each line is followed along its path
 * a pixel at a time, and at each point inside a title's text the browser says what it paints there, topmost first
 * (`elementsFromPoint`). That list holds only what takes pointer events, and React Flow turns them off for an
 * edge nobody can click and a node nobody can drag; so the read turns them on for the lines and the titles, which
 * changes what a point hits, never what is painted over what. The page is scrolled to each title first, because
 * the browser answers only for points on the screen. Fails when it finds no line (`readLines`), or when no line crosses
 * any title at all, so a map whose lines all miss the titles cannot pass unchecked.
 */
export async function titlesUnderLines(page: Page): Promise<readonly string[]> {
  const map = page.getByRole('application');
  const read = await readLines(() =>
    namespaceTitles(page)
      .or(edgeLines(map))
      .evaluateAll((els) => {
        // Once the browser has drawn the map, an edge is a group with the role img and its spoken label (the server's drawing
        // gives it the role group, `readLines`), and its first path is the line (React Flow's BaseEdge).
        const found = els.filter((e) => e.getAttribute('role') === 'img');
        const lines = found.flatMap((g) => g.querySelector('path') ?? []);
        const titles = els.filter((e): e is HTMLElement => e instanceof HTMLElement);
        for (const e of [...lines, ...titles]) e.style.pointerEvents = e instanceof HTMLElement ? 'auto' : 'visibleStroke';
        const crossed = new Set<string>(), over = new Set<string>();
        for (const title of titles) {
          const name = title.textContent ?? '';
          const text = document.createRange();
          text.selectNodeContents(title);
          const first = text.getBoundingClientRect();
          window.scrollBy(0, first.top + first.height / 2 - window.innerHeight / 2);
          const r = text.getBoundingClientRect();
          for (const line of lines) {
            const toScreen = line.getScreenCTM();
            if (!toScreen) continue;
            for (let at = 0, length = line.getTotalLength(); at <= length; at += 1) {
              const p = line.getPointAtLength(at).matrixTransform(toScreen);
              if (p.x <= r.left || p.x >= r.right || p.y <= r.top || p.y >= r.bottom) continue;
              // Only where the browser finds both: the text's box can reach past the title's own, where nothing of it is painted.
              const painted = document.elementsFromPoint(p.x, p.y), lineAt = painted.indexOf(line), titleAt = painted.indexOf(title);
              if (lineAt === -1 || titleAt === -1) continue;
              crossed.add(name);
              if (lineAt < titleAt) over.add(name);
            }
          }
        }
        for (const e of [...lines, ...titles]) e.style.pointerEvents = '';
        return { found: found.length, crossed: [...crossed], over: [...over].sort() };
      }),
  );
  expect(read.crossed, 'some line of the map crosses a namespace title, so the check has a point to read').not.toStrictEqual([]);
  return read.over;
}

/**
 * Each line of the map that passes over a box it does not start or end at, as `<the line's spoken label> over <the box's
 * test id>`. A line is read as it is drawn, every pixel of its path in the page's coordinates, and a box as its rectangle
 * less 2 px each side, so a line that starts or ends on a box's edge, as a routed line does, is not over it. The read
 * fails when it finds no line (`readLines`), reads fewer lines than it finds, or misses one of atlas-b's boxes, so an
 * empty answer is never an empty read.
 */
export async function linesOverBoxes(page: Page): Promise<readonly string[]> {
  const map = page.getByRole('application');
  const seen = await readLines(() =>
    map
      .getByTestId(/^rf__node-(?!namespace:)/)
      .or(edgeLines(map))
      .evaluateAll((els) => {
        // An edge's group has a test id too (`rf__edge-<id>`), so the boxes are what is not a line.
        const boxes = els
          .filter((e) => e.getAttribute('role') !== 'img' && !(e.textContent ?? '').startsWith('namespace '))
          .map((e) => {
            const r = e.getBoundingClientRect();
            return { name: e.getAttribute('data-testid') ?? '', left: r.left + 2, top: r.top + 2, right: r.right - 2, bottom: r.bottom - 2 };
          });
        const found = els.filter((e) => e.getAttribute('role') === 'img');
        const over: string[] = [];
        let read = 0;
        for (const g of found) {
          const line = g.querySelector('path'), toScreen = line?.getScreenCTM();
          if (!line || !toScreen) continue;
          read += 1;
          const crossed = new Set<string>();
          for (let at = 0, length = line.getTotalLength(); at <= length; at += 1) {
            const p = line.getPointAtLength(at).matrixTransform(toScreen);
            for (const b of boxes) if (p.x > b.left && p.x < b.right && p.y > b.top && p.y < b.bottom) crossed.add(b.name);
          }
          for (const name of crossed) over.push(`${g.getAttribute('aria-label')} over ${name}`);
        }
        return { boxes: boxes.map((b) => b.name), found: found.length, read, over: over.sort() };
      }),
  );
  expect(seen.read, 'every line found is read').toBe(seen.found);
  expect(seen.boxes).toEqual(expect.arrayContaining(ATLAS_B_BOXES));
  return seen.over;
}

/** The least room between a label's own line and either end of the label's box, in the map's own pixels. */
const LINE_IN_LABEL = 8;

/**
 * Each edge label whose own line does not pass through its box at least 8 px from the box's two ends (its left and right
 * sides), as `<label> lies off its own line` when no point of the line is inside the box, or `<label>'s own line passes
 * <n> px from its box's end`, n in the map's own pixels. A label may sit off the middle of its line, across it, to keep
 * clear of a namespace box's border; it still reads as its line's label while the line runs well inside it. A line is
 * read as it is drawn, a point every pixel of its path, and a label as `edgeLabelsOn` reads it: its group's rectangle.
 * `label` matches every text an edge label of the page shows. The read fails when it finds no line (`readLines`), or a
 * line without one label, so an empty answer is never an empty read.
 */
export async function labelsOffTheirLines(page: Page, label: RegExp): Promise<readonly string[]> {
  const map = page.getByRole('application');
  const lines = await drawnLines(map);
  const labels = map.getByText(label);
  await expect(labels).toHaveCount(await lines.count());
  for (const l of await labels.all()) await expect(l).toBeVisible();
  const client = 'rf__node-traffic/Deployment/client';
  const seen = await readLines(() =>
    map
      .getByTestId(client)
      .or(lines)
      .evaluateAll(
        (els, { client, workloadWidth, room, source, flags }) => {
          const scale = (els.find((e) => e.getAttribute('data-testid') === client)?.getBoundingClientRect().width ?? 0) / workloadWidth;
          const pattern = new RegExp(source, flags);
          const found = els.filter((e) => e.getAttribute('role') === 'img');
          const off: string[] = [];
          let read = 0;
          for (const g of found) {
            const line = g.querySelector('path'), toScreen = line?.getScreenCTM();
            const texts = [...g.querySelectorAll('text')].filter((t) => pattern.test(t.textContent ?? ''));
            const text = texts[0], box = text?.parentElement?.getBoundingClientRect();
            if (!line || !toScreen || texts.length !== 1 || !text || !box) continue;
            read += 1;
            // The most room any point of the line inside the box leaves to the nearer of the box's two ends.
            let best = Number.NEGATIVE_INFINITY;
            for (let at = 0, length = line.getTotalLength(); at <= length; at += 1) {
              const p = line.getPointAtLength(at).matrixTransform(toScreen);
              if (p.x > box.left && p.x < box.right && p.y > box.top && p.y < box.bottom) best = Math.max(best, Math.min(p.x - box.left, box.right - p.x));
            }
            const name = text.textContent ?? '';
            if (best === Number.NEGATIVE_INFINITY) off.push(`${name} lies off its own line`);
            // Half a pixel allows for rounding in the scaled map, as `overlap` does.
            else if (best < room * scale - 0.5) off.push(`${name}'s own line passes ${Math.round(best / scale)} px from its box's end`);
          }
          return { scale, found: found.length, read, off };
        },
        { client, workloadWidth: WORKLOAD_WIDTH, room: LINE_IN_LABEL, source: label.source, flags: label.flags },
      ),
  );
  expect(seen.scale, 'the map is drawn at a scale read from its client box').toBeGreaterThan(0);
  expect(seen.read, 'every line found is read with its one label').toBe(seen.found);
  return seen.off;
}

/**
 * The room a line keeps from a namespace box's side it runs beside, in the map's own pixels: the room a namespace box
 * leaves inside its own sides for its workloads (src/server/layout.ts).
 */
const LINE_ROOM = 16;

/**
 * Each line of the map that runs beside a namespace box's side, less than 16 px from it, inside the box or outside, as
 * `<the line's spoken label> runs <n> px beside namespace <name>`, n the closest it comes in the map's own pixels. A line
 * is read as it is drawn, a point every pixel of its path in the page's coordinates. A stretch is a run of those points
 * where the path moves along one side (more along it than across it), less than 16 px from it and level with it, all on
 * one side of it: where the line crosses the side, a new stretch starts. A stretch that moves along the side by more than
 * a pixel runs beside it; a line that only crosses a side square-on, as every line leaving a namespace does, moves across
 * it and is never beside it. The read fails when it finds no line (`readLines`), reads fewer lines than it finds,
 * misses one of atlas-b's namespace boxes or cannot read the map's scale, so an empty answer is never an empty read.
 */
export async function linesBesideFrames(page: Page): Promise<readonly string[]> {
  const map = page.getByRole('application');
  const client = 'rf__node-traffic/Deployment/client';
  const seen = await readLines(() =>
    namespaceBoxes(page)
      .or(map.getByTestId(client))
      .or(edgeLines(map))
      .evaluateAll(
        (els, { client, workloadWidth, room }) => {
          const scale = (els.find((e) => e.getAttribute('data-testid') === client)?.getBoundingClientRect().width ?? 0) / workloadWidth;
          // Half a pixel allows for rounding in the scaled map, as `overlap` does.
          const near = room * scale - 0.5;
          const sides = els.flatMap((e) => {
            const id = e.getAttribute('data-testid') ?? '';
            if (!id.startsWith('rf__node-namespace:')) return [];
            const r = e.getBoundingClientRect(), name = id.slice('rf__node-namespace:'.length);
            // Each side as where it lies across the axis it runs along, and its two ends along that axis.
            return [
              { name, vertical: true, at: r.left, from: r.top, to: r.bottom },
              { name, vertical: true, at: r.right, from: r.top, to: r.bottom },
              { name, vertical: false, at: r.top, from: r.left, to: r.right },
              { name, vertical: false, at: r.bottom, from: r.left, to: r.right },
            ];
          });
          const found = els.filter((e) => e.getAttribute('role') === 'img');
          // The closest each line comes to each namespace box it runs beside, by `<line>\n<namespace>`.
          const beside = new Map<string, number>();
          let read = 0;
          for (const g of found) {
            const line = g.querySelector('path'), toScreen = line?.getScreenCTM();
            if (!line || !toScreen) continue;
            read += 1;
            const points: DOMPoint[] = [];
            for (let at = 0, length = line.getTotalLength(); at <= length; at += 1) points.push(line.getPointAtLength(at).matrixTransform(toScreen));
            for (const side of sides) {
              let stretch: { before: boolean; low: number; high: number; closest: number } | undefined;
              const end = () => {
                if (stretch && stretch.high - stretch.low > 1) {
                  const key = `${g.getAttribute('aria-label')}\n${side.name}`;
                  beside.set(key, Math.min(beside.get(key) ?? Number.POSITIVE_INFINITY, stretch.closest));
                }
                stretch = undefined;
              };
              const offOf = (p: DOMPoint) => (side.vertical ? p.x - side.at : p.y - side.at), alongOf = (p: DOMPoint) => (side.vertical ? p.y : p.x);
              for (const [i, p] of points.entries()) {
                const off = offOf(p), along = alongOf(p), previous = points[i - 1];
                // From the point before: a line coming up to the side or leaving it moves across it, not along it.
                const movesAlong = previous !== undefined && Math.abs(along - alongOf(previous)) > Math.abs(off - offOf(previous));
                if (!movesAlong || Math.abs(off) >= near || along < side.from || along > side.to) {
                  end();
                  continue;
                }
                // Which side of the side's line the point lies on, before it or not; a change means the line crossed it.
                const before = off < 0;
                if (stretch && stretch.before !== before) end();
                stretch = stretch
                  ? { before, low: Math.min(stretch.low, along), high: Math.max(stretch.high, along), closest: Math.min(stretch.closest, Math.abs(off)) }
                  : { before, low: along, high: along, closest: Math.abs(off) };
              }
              end();
            }
          }
          return { scale, frames: [...new Set(sides.map((s) => s.name))], found: found.length, read, beside: [...beside] };
        },
        { client, workloadWidth: WORKLOAD_WIDTH, room: LINE_ROOM },
      ),
  );
  expect(seen.scale, 'the map is drawn at a scale read from its client box').toBeGreaterThan(0);
  expect(seen.read, 'every line found is read').toBe(seen.found);
  expect(seen.frames).toEqual(expect.arrayContaining(ATLAS_B_NAMESPACES));
  return seen.beside
    .map(([key, closest]) => {
      const [line, name] = key.split('\n');
      return `${line} runs ${Math.round(closest / seen.scale)} px beside namespace ${name}`;
    })
    .sort();
}

/** The cookie the server reads for the menu, the legend, the views, the groups and the width the map was packed for. */
export const LAYOUT_COOKIE = 'netatlas-layout';

/** Sets the layout cookie of a context to `value`, before its pages open. */
export async function setLayoutCookie(context: BrowserContext, baseURL: string | undefined, value: string): Promise<void> {
  if (baseURL === undefined) throw new Error('the journeys run with a baseURL');
  await context.addCookies([{ name: LAYOUT_COOKIE, value, url: baseURL }]);
}

/** The layout cookie's value in the context, undefined when it has none. */
export async function layoutCookie(context: BrowserContext): Promise<string | undefined> {
  return (await context.cookies()).find((c) => c.name === LAYOUT_COOKIE)?.value;
}

/** Two of the browser's frames: what a change of size or a fit draws is on the page after them. */
export const nextFrames = (page: Page): Promise<void> => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/**
 * Waits until what the page draws holds still: each map's box and the place and scale React Flow draws it at
 * (`.react-flow__viewport`), the same over two frames. The browser packs the map again for its own width and fits it
 * once its script has measured the box, so a read made before then reads the server's drawing.
 */
export async function settled(page: Page): Promise<void> {
  const read = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[role="application"], .react-flow__viewport')]
        .map((e) => `${e instanceof HTMLElement ? e.style.transform : ''} ${JSON.stringify(e.getBoundingClientRect())}`)
        .join('|'),
    );
  await expect
    .poll(async () => {
      const before = await read();
      await nextFrames(page);
      return (await read()) === before;
    })
    .toBe(true);
}

/**
 * Runs `navigate`, a goto or a reload, and waits until the new page's script runs, told by the change stream the script
 * asks for (/api/events, src/components/frame/LiveStatus.tsx). Until then the page is the server's drawing, which
 * already holds still, so `settled` can pass on it, and a key pressed then is lost.
 */
async function whenScriptRuns(page: Page, navigate: () => Promise<unknown>): Promise<void> {
  // Listened for before the navigation, so a request sent while it loads is not missed.
  const started = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/events');
  await navigate();
  await started;
}

/** Opens `path` in a window of `size` and waits until the page's script runs (`whenScriptRuns`) and what it draws holds still (`settled`). */
export async function openSettled(page: Page, path: string, size: ViewportSize): Promise<void> {
  await page.setViewportSize(size);
  await whenScriptRuns(page, () => page.goto(path));
  await settled(page);
}

/** Reloads the page and waits until its script runs (`whenScriptRuns`) and what it draws holds still (`settled`). */
export async function reloadSettled(page: Page): Promise<void> {
  await whenScriptRuns(page, () => page.reload());
  await settled(page);
}

/** How wide the page scrolls against how wide the window shows it: the two are equal when nothing scrolls sideways. */
export const pageWidths = (page: Page): Promise<readonly [number, number]> => page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth] as const);

/** Turns full screen on from the keyboard, as a person who tabs to its button does, and waits until the room holds still. */
export async function enterFullScreen(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: 'Full screen', exact: true });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await settled(page);
}

/** The summary of the toolbar's Lines dropdown, whose words say how many of the kinds it lists the map draws. */
export const linesSummary = (page: Page) => page.locator('summary').filter({ hasText: /^Lines: / });

/** The Lines dropdown, the disclosure around that summary, whose `open` says whether its checkboxes show. */
export const linesDropdown = (page: Page) => linesSummary(page).locator('xpath=ancestor::details[1]');

/** The group of the Lines dropdown's checkboxes. A closed dropdown hides it, so it is found only while the dropdown is open. */
export const linesGroup = (page: Page) => page.getByRole('group', { name: 'Lines', exact: true });

/** One kind of line's checkbox in the Lines dropdown, by its name. */
/** The page's drawer, on either map, which says by `data-drawer` whether it is open. */
export const drawer = (page: Page) => page.locator('[data-drawer]');

export const lineCheckbox = (page: Page, name: string) => linesGroup(page).getByRole('checkbox', { name, exact: true });

/** Opens the Lines dropdown with a press on its summary, as a person does, and waits until it is open. */
export async function openLines(page: Page): Promise<void> {
  await linesSummary(page).click();
  await expect(linesDropdown(page)).toHaveAttribute('open', '');
}

/**
 * How far the map's box of the workload `id` reaches under the open drawer, in CSS pixels: the box's right edge less
 * the drawer's left edge, 0 when the box ends at or left of it, and NaN while no drawer is open. Read once the drawer
 * has stopped sliding in: a drawer on its way in starts further right, so it would read a box under its last place as
 * beside it.
 */
export async function underDrawer(page: Page, id: string): Promise<number> {
  return page.getByTestId(`rf__node-${id}`).evaluate(async (box) => {
    const drawer = document.querySelector('[data-drawer="open"]');
    if (drawer === null) return Number.NaN;
    await Promise.all(drawer.getAnimations().map((a) => a.finished.catch(() => undefined)));
    return Math.max(0, box.getBoundingClientRect().right - drawer.getBoundingClientRect().left);
  });
}

/**
 * The size a workload's name is drawn at on the map, in CSS pixels: a box's name is 12 px in a box 176 px wide at 100%,
 * so 12 times the narrowest workload box drawn over 176. A workload's node id is `<namespace>/<kind>/<name>`; the
 * namespace boxes, their titles and the Internet hold no slash or a colon. Fails when the map draws no workload box.
 */
export async function leastNameSize(page: Page): Promise<number> {
  const widths = await page
    .getByRole('application')
    .locator('[data-testid^="rf__node-"]')
    .evaluateAll((els) =>
      els.flatMap((e) => {
        const id = (e.getAttribute('data-testid') ?? '').slice('rf__node-'.length);
        return id.includes('/') && !id.includes(':') && e.getClientRects().length ? [e.getBoundingClientRect().width] : [];
      }),
    );
  expect(widths.length, 'the map draws workload boxes to measure').toBeGreaterThan(0);
  return (12 * Math.min(...widths)) / WORKLOAD_WIDTH;
}

/**
 * What floats over a map and meets what a person reads on it, as `<what floats> over <what it covers>`: each of React
 * Flow's panels (`.react-flow__panel`) and its minimap (`.react-flow__minimap`) inside a map's application, against each
 * workload's link (named by its node id, or by its `data-workload` in the Grid), each namespace's title and each line's
 * label (`.react-flow__edge-textwrapper`), each clipped to its map and to the window, as the person sees them. A floating
 * part is `the minimap` or `a panel holding <its words>`. Fails when it finds no workload link to read, so an empty
 * answer is never an empty read.
 */
export async function coveredAtStart(page: Page): Promise<readonly string[]> {
  const read = await page.evaluate(() => {
    const drawn = (e: Element) => e.getClientRects().length > 0;
    const maps = [...document.querySelectorAll('[role="application"]')].filter(drawn);
    const floating = maps.flatMap((m) => [...m.querySelectorAll('.react-flow__panel, .react-flow__minimap')]).filter(drawn);
    const nodeId = (e: Element) => e.closest('[data-testid^="rf__node-"]')?.getAttribute('data-testid')?.slice('rf__node-'.length);
    const content = [
      ...[...document.querySelectorAll('.react-flow__node a[href], a[data-workload]')].map((e) => ({ e, name: e.getAttribute('data-workload') ?? nodeId(e) ?? '' })),
      ...[...document.querySelectorAll('[data-testid^="rf__node-title:"]')].map((e) => ({ e, name: (e.textContent ?? '').trim() })),
      ...[...document.querySelectorAll('.react-flow__edge-textwrapper')].map((e) => ({ e, name: (e.textContent ?? '').trim() })),
    ].filter((c) => drawn(c.e));
    const hits: string[] = [];
    for (const f of floating) {
      const a = f.getBoundingClientRect();
      if (!a.width || !a.height) continue;
      const what = f.classList.contains('react-flow__minimap') ? 'the minimap' : `a panel holding ${(f.textContent ?? '').trim().slice(0, 24)}`;
      for (const c of content) {
        const r = c.e.getBoundingClientRect();
        const clip = c.e.closest('[role="application"]')?.getBoundingClientRect() ?? { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
        const left = Math.max(r.left, clip.left, 0), top = Math.max(r.top, clip.top, 0), right = Math.min(r.right, clip.right, innerWidth), bottom = Math.min(r.bottom, clip.bottom, innerHeight);
        if (right <= left || bottom <= top) continue;
        // Half a pixel allows for rounding in the scaled map, as `overlap` does.
        if (Math.min(a.right, right) - Math.max(a.left, left) > 0.5 && Math.min(a.bottom, bottom) - Math.max(a.top, top) > 0.5) hits.push(`${what} over ${c.name}`);
      }
    }
    return { workloads: content.filter((c) => c.e.matches('a')).length, hits };
  });
  expect(read.workloads, 'a workload link to read').toBeGreaterThan(0);
  return read.hits;
}

/** A box's place and size on the canvas: from the map's application's top left corner, in CSS pixels. */
export async function placeOnCanvas(page: Page, id: string): Promise<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number }> {
  return page.getByRole('application').evaluate((app, id) => {
    const node = [...app.querySelectorAll('[data-testid]')].find((e) => e.getAttribute('data-testid') === `rf__node-${id}`);
    if (!node) throw new Error(`no box ${id} on the map`);
    const a = app.getBoundingClientRect(), r = node.getBoundingClientRect();
    return { x: r.x - a.x, y: r.y - a.y, width: r.width, height: r.height };
  }, id);
}

/**
 * A box's place on the map itself, in the map's own pixels: the position React Flow gave its node, which the view's zoom
 * and pan leave as it is, so two pages whose start views differ still compare. React Flow 12 draws every node at that
 * position with a translate on the element it tests as `rf__node-<id>` (node_modules/@xyflow/react/dist/esm/index.mjs,
 * NodeWrapper's `positionAbsolute`), read here as the browser computes it.
 */
export async function placeOnMap(page: Page, id: string): Promise<{ readonly x: number; readonly y: number }> {
  return page
    .getByRole('application')
    .getByTestId(`rf__node-${id}`)
    .evaluate((node) => {
      const at = new DOMMatrixReadOnly(getComputedStyle(node).transform);
      return { x: at.e, y: at.f };
    });
}

/** The id of every node the map draws, sorted: its boxes, the namespaces' frames and their titles. */
export const drawnNodeIds = (page: Page): Promise<string[]> =>
  page
    .getByRole('application')
    .locator('[data-testid^="rf__node-"]')
    .evaluateAll((nodes) => nodes.map((node) => (node.getAttribute('data-testid') ?? '').slice('rf__node-'.length)).toSorted());

/**
 * A point of the map's empty ground in the window, where the browser finds React Flow's pane (`.react-flow__pane`) and
 * no box: where a press or a wheel reaches the map itself. With `shift`, a point that lies on the map and in the window
 * once moved by it too, so a drag from it ends on the map.
 */
export async function emptyGround(page: Page, shift: { readonly x: number; readonly y: number } = { x: 0, y: 0 }): Promise<{ readonly x: number; readonly y: number }> {
  const point = await page.getByRole('application').evaluate((app, shift) => {
    const a = app.getBoundingClientRect();
    const inside = (x: number, y: number) => x > a.left + 4 && x < a.right - 4 && y > a.top + 4 && y < a.bottom - 4 && x > 0 && x < innerWidth && y > 0 && y < innerHeight;
    for (let y = a.top + 8; y < a.bottom; y += 16) {
      for (let x = a.left + 8; x < a.right; x += 16) {
        if (!inside(x, y) || !inside(x + shift.x, y + shift.y)) continue;
        if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y };
      }
    }
    return null;
  }, shift);
  if (point === null) throw new Error('no empty ground of the map in the window');
  return point;
}

/**
 * Counts the page's live refreshes from now on: each one is Next.js's `router.refresh()`, which fetches the page's
 * server render again (a request with the `RSC: 1` header to the page's own path). A link's prefetch sends the same
 * header with `Next-Router-Prefetch: 1` and is not counted. A refresh is counted once its answer has arrived.
 */
export function countRefreshes(page: Page, pathname: string): () => number {
  let count = 0;
  page.on('requestfinished', (request) => {
    if (isRefreshOf(request, pathname)) count += 1;
  });
  return () => count;
}

/** Whether `request` is one of the page's live refreshes of `pathname`, as `countRefreshes` counts them. */
function isRefreshOf(request: Request, pathname: string): boolean {
  const headers = request.headers();
  return headers.rsc === '1' && headers['next-router-prefetch'] === undefined && new URL(request.url()).pathname === pathname;
}

/**
 * Waits until the page's next live refresh of `pathname` has its answer, within `THREE_REFRESHES`. The wait starts when
 * this is called, so call it before the steps it must cover.
 */
export async function nextRefresh(page: Page, pathname: string): Promise<void> {
  await page.waitForEvent('requestfinished', { predicate: (request) => isRefreshOf(request, pathname), timeout: THREE_REFRESHES });
}

/**
 * How long a page may take to bring three live refreshes: each change of the cluster's store renders the page again,
 * at most one render every 2 s (REFRESH_MS, src/components/frame/LiveStatus.tsx), and the probes alone change the store
 * every 15 s (PROBE_INTERVAL_MS, src/model/status.ts).
 */
export const THREE_REFRESHES = 60_000;
