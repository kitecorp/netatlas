import { expect, test, type Page } from '@playwright/test';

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

// WCAG 2.4.7: the demo video, a Tab stop, shows the site's focus mark when the keyboard reaches it. The mark is drawn
// around the video's frame, outside it, so the screen there changes when focus arrives.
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
      const band = { x: frame.x, y: frame.y - 8, width: 200, height: 8 };
      const focused = await page.screenshot({ clip: band });
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      const blurred = await page.screenshot({ clip: band });
      expect({ reached, changes: !focused.equals(blurred) }).toEqual({ reached: true, changes: true });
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

// The role's rules on the landing page take focus, so the keyboard can scroll them; focus there names what they are.
test("the block of the role's rules, which takes focus, is a region named by its caption", async ({ page }) => {
  await page.goto('/');
  const rules = page.getByRole('region', { name: "Every rule of the chart's read-only role charts/netatlas/files/reader-rules.yaml" });
  // Each region of that name, with the tab order it takes: one, the code block, in the order of the page.
  expect(await rules.evaluateAll((all) => all.map((element) => `${element.tagName.toLowerCase()} ${(element as HTMLElement).tabIndex}`))).toEqual(['pre 0']);
});

// Each clip link opens a video with no sound, so its description is the step of the demo's list that the clip shows:
// the Policy map's clip shows the map and the editor, steps 2 and 3.
test("each clip link is described by the steps of the demo's list that its clip shows", async ({ page }) => {
  await page.goto('/');
  const clips = page.getByRole('region', { name: 'From every cluster to one call' }).getByRole('link', { name: /^Watch the / });
  const described = [];
  for (const link of await clips.all()) {
    described.push({
      link: (await link.innerText()).replace(/, \d+ seconds$/, ''),
      steps: await link.evaluate((anchor) => {
        const list = [...document.querySelectorAll('#demo-steps > li')];
        return (anchor.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((id) => list.findIndex((step) => step.id === id) + 1);
      }),
    });
  }
  expect(described).toEqual([
    { link: 'Watch the Overview', steps: [1] },
    { link: 'Watch the Policy map', steps: [2, 3] },
    { link: 'Watch the Traffic view', steps: [4] },
    { link: 'Watch the Outbound view', steps: [5] },
    { link: 'Watch the Findings view', steps: [6] },
  ]);
  await expect(clips.first()).toHaveAccessibleDescription(/^The Overview: both clusters in one table/);
});

// WCAG 1.4.12: with the text spacing a reader may set (line height 1.5, letters 0.12 em, words 0.16 em, paragraphs
// 2 em apart), no width from 320 to 700 pixels makes the page scroll sideways; the top bar is the widest row.
test('with wider text spacing, the page does not scroll sideways at any width from 320 to 700 px', async ({ page }) => {
  await page.goto('/docs/install.html');
  await page.addStyleTag({ content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }' });
  await page.evaluate(() => document.fonts.ready);
  const sideways: number[] = [];
  for (let width = 320; width <= 700; width += 10) {
    await page.setViewportSize({ width, height: 800 });
    if ((await page.evaluate(() => document.documentElement.scrollWidth)) > width) sideways.push(width);
  }
  expect(sideways).toEqual([]);
});

// The diagram of how netatlas works: at each width, the smallest label of the drawing shown is drawn at least 14 pixels
// tall, the height the tall drawing's smallest label has on a phone 375 pixels wide.
test("the diagram's smallest label is drawn at least 14 px tall at every width", async ({ page }) => {
  const heights = [];
  for (const width of [375, 819, 820, 1000, 1199, 1200, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    const smallest = await page.evaluate(() => {
      const drawing = [...document.querySelectorAll('svg[role="img"]')].find((svg) => svg.getBoundingClientRect().width > 0);
      return Math.min(...[...(drawing?.querySelectorAll('text') ?? [])].map((text) => Math.round(text.getBoundingClientRect().height)));
    });
    heights.push({ width, atLeast14: smallest >= 14 });
  }
  expect(heights).toEqual([375, 819, 820, 1000, 1199, 1200, 1280].map((width) => ({ width, atLeast14: true })));
});

// WCAG 1.4.11: the outline of a cluster in the diagram, which shows what sits inside each cluster, has a contrast of 3:1
// or more against the stage it is drawn on, read from the pixels drawn across its left edge: on a phone, where the tall
// drawing is shown smaller than its own size, and on a laptop, where the wide one is.
for (const width of [375, 1280]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`at ${width} px in ${colorScheme}, the outline of a cluster in the diagram stands out 3:1 from the stage`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme });
      await page.goto('/');
      // The front cluster: the last of the three outlines, which the two behind it peek out from.
      const front = page.locator('svg[role="img"]').filter({ visible: true }).locator('rect[rx="16"]').last();
      await front.scrollIntoViewIfNeeded();
      const edge = await front.boundingBox();
      if (!edge) throw new Error('the diagram draws no cluster');
      // A row of pixels from 12 pixels outside the edge to 12 inside: the first is the stage, the most different one the line.
      const row = await pixels(page, { x: Math.round(edge.x) - 12, y: Math.round(edge.y + edge.height / 2), width: 24, height: 1 });
      const stage = row[0] ?? [0, 0, 0];
      const strongest = Math.max(...row.map((pixel) => contrast(pixel, stage)));
      expect(Math.round(strongest * 100) / 100).toBeGreaterThanOrEqual(3);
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
