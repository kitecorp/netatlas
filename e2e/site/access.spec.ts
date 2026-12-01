import { expect, test, type Locator, type Page } from '@playwright/test';

// What a keyboard, a screen reader or a zoomed screen meets on the built site, measured in the browser as a person
// would find it: where a focused element is drawn, what changes on the screen when focus arrives, the names the
// accessibility tree gives, how many pixels a label is drawn at, and the colours of the pixels drawn.

/** The pages with the most Tab stops: the landing page, and the longest docs page, with its list of sections. */
const longPages = ['/', '/docs/findings.html'];

/**
 * Presses Tab from the top of the page until focus leaves the page or comes back to its first stop, and returns how
 * many stops it made.
 */
async function tabToTheEnd(page: Page): Promise<number> {
  let stops = 0;
  await page.keyboard.press('Tab');
  await page.evaluate(() => document.activeElement?.setAttribute('data-first-stop', ''));
  while (stops < 300) {
    stops++;
    await page.keyboard.press('Tab');
    const done = await page.evaluate(() => document.activeElement === null || document.activeElement === document.body || document.activeElement.hasAttribute('data-first-stop'));
    if (done) break;
  }
  return stops;
}

/** The pixels of a part of the screen, each as [red, green, blue], read from a screenshot in the page. */
async function pixels(page: Page, clip: { x: number; y: number; width: number; height: number }): Promise<number[][]> {
  const png = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${data}`;
    await picture.decode();
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no 2d canvas');
    context.drawImage(picture, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, picture.width, picture.height);
    const found: number[][] = [];
    for (let at = 0; at < bytes.length; at += 4) found.push([bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0]);
    return found;
  }, png);
}

/** WCAG's contrast ratio of two colours, each [red, green, blue]. */
function contrast(a: number[], b: number[]): number {
  const luminance = (rgb: number[]) => {
    const [r = 0, g = 0, bl = 0] = rgb.map((value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

// WCAG 2.4.11: moving back up a page with Shift+Tab, the browser scrolls each element it focuses to the top edge, where
// the sticky top bar is. No focused element may be drawn under the bar. 320 by 200 pixels is a 1280 by 800 screen at
// 400% zoom.
for (const viewport of [
  { width: 375, height: 800 },
  { width: 1280, height: 800 },
  { width: 320, height: 200 },
]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`${viewport.width} by ${viewport.height}, ${colorScheme}`, () => {
      // Focus then scrolls at once, so where the element is drawn is read after the scroll.
      test.use({ viewport, colorScheme, reducedMotion: 'reduce' });

      for (const path of longPages) {
        test(`moving back through ${path} with Shift+Tab, no focused element is under the top bar`, async ({ page }) => {
          await page.goto(path);
          const stops = await tabToTheEnd(page);
          const under: string[] = [];
          for (let stop = 0; stop < stops; stop++) {
            await page.keyboard.press('Shift+Tab');
            const hidden = await page.evaluate(() => {
              const focused = document.activeElement;
              const bar = document.querySelector('body > header');
              if (!focused || !bar || bar.contains(focused)) return null;
              const box = focused.getBoundingClientRect();
              const drawn = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
              return drawn && bar.contains(drawn) ? (focused.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) : null;
            });
            if (hidden !== null) under.push(hidden);
          }
          expect(stops).toBeGreaterThan(10);
          expect(under).toEqual([]);
        });
      }
    });
  }
}

/**
 * How far a focus mark stands out from what it is drawn on: a band of the screen is read with focus where it is, then
 * again with focus taken away, and each pixel is compared with itself. The strongest pair is the mark against its
 * ground; a mark drawn in its ground's colour changes the bytes of the band but not what a reader sees.
 */
async function markContrast(page: Page, band: { x: number; y: number; width: number; height: number }): Promise<number> {
  const focused = await pixels(page, band);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const blurred = await pixels(page, band);
  return Math.round(Math.max(...focused.map((pixel, at) => contrast(pixel, blurred[at] ?? pixel))) * 100) / 100;
}

// WCAG 2.4.7: the demo video, a Tab stop, shows the site's focus mark when the keyboard reaches it. The mark is drawn
// around the video's frame, outside it, and stands out 3:1 from the ground there.
for (const width of [375, 1280]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`at ${width} px, ${colorScheme}, the demo video shows a focus mark when the keyboard reaches it`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.goto('/');
      let reached = false;
      for (let stop = 0; stop < 30 && !reached; stop++) {
        await page.keyboard.press('Tab');
        reached = await page.evaluate(() => document.activeElement?.tagName === 'VIDEO');
      }
      const frame = await page.locator('video').locator('xpath=..').boundingBox();
      if (!frame) throw new Error('the video has no frame on the screen');
      // The 8 pixels above the frame's top edge, along its first 200 pixels.
      const ratio = await markContrast(page, { x: frame.x, y: frame.y - 8, width: 200, height: 8 });
      expect({ reached, atLeast3: ratio >= 3 }, `the contrast of the mark: ${ratio}`).toEqual({ reached: true, atLeast3: true });
    });
  }
}

// WCAG 2.4.7: each command of the Install section is a Tab stop, so the keyboard can scroll a long one on a narrow
// screen. Its focus mark is drawn 3 pixels outside it, on the command's own dark ground, and stands out 3:1 there in
// both schemes.
for (const width of [375, 1280]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`at ${width} px, ${colorScheme}, each command of the Install section shows a focus mark when the keyboard reaches it`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.goto('/');
      const commands = page.getByRole('region', { name: 'Install', exact: true }).locator('pre');
      await expect(commands).toHaveCount(3);
      const marks = [];
      for (let at = 0; at < 3; at++) {
        const command = commands.nth(at);
        let reached = false;
        for (let stop = 0; stop < 40 && !reached; stop++) {
          await page.keyboard.press('Tab');
          reached = await command.evaluate((element) => element === document.activeElement);
        }
        const box = await command.boundingBox();
        if (!box) throw new Error(`command ${at + 1} has no box on the screen`);
        // The 8 pixels above the command's top edge, across its middle, where the mark runs straight.
        const ratio = await markContrast(page, { x: Math.round(box.x + box.width / 2) - 50, y: Math.round(box.y) - 8, width: 100, height: 8 });
        marks.push({ command: at + 1, reached, ratio });
      }
      expect(
        marks.map(({ command, reached, ratio }) => ({ command, reached, atLeast3: ratio >= 3 })),
        `the contrast of each mark: ${JSON.stringify(marks)}`,
      ).toEqual([1, 2, 3].map((command) => ({ command, reached: true, atLeast3: true })));
    });
  }
}

// A docs page's list of its sections is a navigation landmark of its own, named, beside the bar's, and the footer's two.
test('the list of sections of a docs page is a navigation named On this page', async ({ page }) => {
  await page.goto('/docs/findings.html');
  const named = async (name: string) => page.getByRole('navigation', { name, exact: true }).count();
  expect({
    landmarks: await page.getByRole('navigation').count(),
    main: await named('Main'),
    onThisPage: await named('On this page'),
    documentation: await named('Documentation'),
    project: await named('Project'),
  }).toEqual({ landmarks: 4, main: 1, onThisPage: 1, documentation: 1, project: 1 });
  await expect(page.getByRole('navigation', { name: 'On this page' }).getByRole('link').first()).toHaveText('Install Kubescape');
});

/**
 * Sets on the page the text spacing WCAG 1.4.12 says a reader may set (line height 1.5, letters 0.12 em, words 0.16 em,
 * paragraphs 2 em apart), as a reader's own style sheet would, and waits for the fonts it is drawn in.
 */
async function widenTextSpacing(page: Page) {
  await page.addStyleTag({ content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }' });
  await page.evaluate(() => document.fonts.ready);
}

// WCAG 1.4.12: with that text spacing, no width from 320 to 700 pixels makes the page scroll sideways; the top bar is
// the widest row.
test('with wider text spacing, the page does not scroll sideways at any width from 320 to 700 px', async ({ page }) => {
  await page.goto('/docs/install.html');
  await widenTextSpacing(page);
  const sideways: number[] = [];
  for (let width = 320; width <= 700; width += 10) {
    await page.setViewportSize({ width, height: 800 });
    if ((await page.evaluate(() => document.documentElement.scrollWidth)) > width) sideways.push(width);
  }
  expect(sideways).toEqual([]);
});

/**
 * Whether the words of a link are drawn, and on how many lines. They are drawn when their text runs, from side to side,
 * within the element that holds them, which clips what overflows it, and the browser finds that element at the middle
 * of the text, so nothing covers it and it is on the screen. Words kept for a screen reader alone sit in a box of a
 * pixel that clips them away. Only the sides are compared: an inline element's box can be shorter than its text's (in
 * this bar by 2 px above and below), with nothing clipped.
 */
const wordsOf = (link: Locator) =>
  link.evaluate((anchor) => {
    const walker = document.createTreeWalker(anchor, NodeFilter.SHOW_TEXT);
    let text: Node | null = walker.nextNode();
    while (text && !text.textContent?.trim()) text = walker.nextNode();
    const holder = text?.parentElement;
    if (!text || !holder) return 'no words';
    const range = document.createRange();
    range.selectNodeContents(text);
    const words = range.getBoundingClientRect();
    const box = holder.getBoundingClientRect();
    const within = words.width > 0 && words.left >= box.left - 0.5 && words.right <= box.right + 0.5;
    const found = document.elementFromPoint(words.left + words.width / 2, words.top + words.height / 2);
    if (!within || !found || !holder.contains(found)) return 'not drawn';
    const lines = new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size;
    return `drawn on ${lines} line${lines === 1 ? '' : 's'}`;
  });

// The top bar's Star on GitHub shows its words wherever the bar's one row fits them with the text spacing above too,
// from 438 px; narrower it shows its star alone, and a screen reader still names the link Star on GitHub. Which of the
// two the bar shows follows the screen's width alone, so 437 and 438 px read the same in CI's Linux Chromium as on a
// Mac. With the spacing, the row with the words fits from 438 px in Linux Chromium and from 437 px on a Mac, so 438 px
// is the narrowest width where both hold it.
test('Star on GitHub shows its words from 438 px, on one line and within the screen, with and without wider text spacing', async ({ page }) => {
  const read = [];
  for (const spacing of ['without', 'with'] as const) {
    await page.setViewportSize({ width: 437, height: 800 });
    await page.goto('/docs/install.html');
    // The words' width is the width of their face, so it is measured once the faces have loaded.
    await page.evaluate(() => document.fonts.ready);
    if (spacing === 'with') await widenTextSpacing(page);
    for (const width of [437, 438]) {
      await page.setViewportSize({ width, height: 800 });
      const star = page.getByRole('banner').getByRole('link', { name: 'Star on GitHub', exact: true });
      read.push({
        spacing,
        width,
        named: await star.count(),
        words: await wordsOf(star),
        scrollWidth: await page.evaluate(() => document.documentElement.scrollWidth),
      });
    }
  }
  expect(read).toEqual([
    { spacing: 'without', width: 437, named: 1, words: 'not drawn', scrollWidth: 437 },
    { spacing: 'without', width: 438, named: 1, words: 'drawn on 1 line', scrollWidth: 438 },
    { spacing: 'with', width: 437, named: 1, words: 'not drawn', scrollWidth: 437 },
    { spacing: 'with', width: 438, named: 1, words: 'drawn on 1 line', scrollWidth: 438 },
  ]);
});

/** The home page's two drawings, each by the start of the title that names it for a screen reader. */
const drawings = [
  { drawing: 'the cluster map', name: /^Two example clusters/ },
  { drawing: 'the Policy map', name: /^The Policy map of one cluster/ },
] as const;

// The home page's two drawings, the map of two clusters on the first screen and the Policy map further down: at each
// width, from a phone 320 pixels wide, where each is shown smaller than its own size, to a laptop, the smallest label of
// each is drawn at least 14 pixels tall.
test("each drawing's smallest label is drawn at least 14 px tall at every width", async ({ page }) => {
  const widths = [320, 375, 700, 819, 820, 900, 990, 1000, 1199, 1200, 1280];
  const read = [];
  const smallest = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    for (const { drawing, name } of drawings) {
      const heights = await page
        .getByRole('img', { name })
        .evaluateAll((svgs) => svgs.flatMap((svg) => [...svg.querySelectorAll('text')].map((text) => Math.round(text.getBoundingClientRect().height))));
      smallest.push({ width, drawing, px: Math.min(...heights) });
      read.push({ width, drawing, atLeast14: heights.length > 0 && Math.min(...heights) >= 14 });
    }
  }
  expect(read, `the smallest label of each drawing: ${JSON.stringify(smallest)}`).toEqual(
    widths.flatMap((width) => drawings.map(({ drawing }) => ({ width, drawing, atLeast14: true }))),
  );
});

// WCAG 1.4.11: the outlines that show what sits inside what, a cluster's and a namespace's, have a contrast of 3:1 or
// more against the ground they are drawn on, read from the pixels drawn across each one's left edge: on a phone, where
// each drawing is shown smaller than its own size, and on a laptop. They are cluster-a's frame, the first rect of the
// cluster map; the namespace that holds cluster-a's first workload, its second rect; and namespace shop, the first
// rect of the Policy map.
for (const width of [375, 1280]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`at ${width} px in ${colorScheme}, the outlines of a cluster and of a namespace stand out 3:1 from their ground`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      await page.goto('/');
      for (const { name } of drawings) await expect(page.getByRole('img', { name })).toHaveCount(1);
      const [clusterMap, policyMap] = drawings;
      const rects = (name: RegExp) => page.getByRole('img', { name }).locator('rect');
      const outlines = [
        { outline: "cluster-a's frame", rect: rects(clusterMap.name).nth(0) },
        { outline: 'a namespace of cluster-a', rect: rects(clusterMap.name).nth(1) },
        { outline: 'namespace shop of the Policy map', rect: rects(policyMap.name).nth(0) },
      ];
      const ratios = [];
      for (const { outline, rect } of outlines) {
        await rect.scrollIntoViewIfNeeded();
        const edge = await rect.boundingBox();
        if (!edge) throw new Error(`the drawing has no ${outline}`);
        // A row of pixels from 4 pixels outside the edge to 4 inside: the first is the ground, the most different one
        // the line. No more than 4: at 375 px the namespace's edge is 9 pixels from its cluster's own line.
        const row = await pixels(page, { x: Math.round(edge.x) - 4, y: Math.round(edge.y + edge.height / 2), width: 8, height: 1 });
        const ground = row[0] ?? [0, 0, 0];
        ratios.push({ outline, ratio: Math.round(Math.max(...row.map((pixel) => contrast(pixel, ground))) * 100) / 100 });
      }
      expect(ratios.map(({ outline, ratio }) => ({ outline, atLeast3: ratio >= 3 })), `the contrast of each outline: ${JSON.stringify(ratios)}`).toEqual(
        outlines.map(({ outline }) => ({ outline, atLeast3: true })),
      );
    });
  }
}

// At 400% zoom a sticky top bar would take a third of the screen, so on a short screen it scrolls away with the page;
// on a laptop's screen it stays.
test('the top bar scrolls away on a short screen and stays on a laptop screen', async ({ page }) => {
  const stays = [];
  for (const viewport of [
    { width: 320, height: 200 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/docs/findings.html');
    await page.evaluate(() => window.scrollTo(0, 600));
    const bar = await page.getByRole('banner').boundingBox();
    stays.push({ viewport: `${viewport.width}x${viewport.height}`, inSight: bar !== null && bar.y + bar.height > 0 });
  }
  expect(stays).toEqual([
    { viewport: '320x200', inSight: false },
    { viewport: '1280x800', inSight: true },
  ]);
});
