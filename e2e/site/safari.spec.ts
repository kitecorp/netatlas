import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

// Safari's engine, WebKit, puts no box that scrolls sideways in the Tab order by itself, as Chromium and Firefox do, so
// a Safari reader on the keyboard could not scroll a code block or a table to its end. Each such box takes focus
// itself. The site's WebKit project runs this file alone (playwright.site.config.ts). The build writes each
// docs/<name>.md as docs/<name>.html, so the pages are read from docs/ and a new page is never left out; the docs index
// and the privacy note are built from no file there, so they are named.
// Playwright loads this file as CommonJS, so __dirname is this folder.
const pages = [
  '/',
  '/docs/',
  '/privacy.html',
  ...readdirSync(join(__dirname, '../../docs'))
    .filter((file) => file.endsWith('.md'))
    .sort()
    .map((file) => `/docs/${file.replace(/\.md$/, '')}.html`),
];

// Each row visits every page and presses Tab through it, so its time grows with the pages and their links, and
// Playwright's default of 30 s for one test stops being enough as pages are added. On CI's Linux WebKit, where Tab
// stops at every link, a page took up to about 2 s (on 1 December 2026 the 1280 px row passed 30 s with 17 pages). A
// page gets several times that, so a slow runner does not fail a row, and a page that hangs still does.
const ALLOWANCE_PER_PAGE_MS = 10_000;

for (const width of [375, 1280]) {
  test(`at ${width} px, Tab reaches every code block and table that scrolls sideways, on every page`, async ({ page }) => {
    test.setTimeout(pages.length * ALLOWANCE_PER_PAGE_MS);
    await page.setViewportSize({ width, height: 800 });
    const missed: string[] = [];
    // A page named here that the site does not build would be answered 404 and pass with nothing to reach.
    const unbuilt: string[] = [];
    let boxes = 0;
    for (const path of pages) {
      if ((await page.goto(path))?.status() !== 200) unbuilt.push(path);
      await page.evaluate(() => document.fonts.ready);
      // Every element focus reaches, from the top of the page to its end.
      await page.evaluate(() => {
        const reached = new Set<Element>();
        document.addEventListener('focusin', (event) => reached.add(event.target as Element));
        Object.assign(window, { reached });
      });
      for (let stop = 0; stop < 300; stop++) {
        await page.keyboard.press('Tab');
        const done = await page.evaluate(() => {
          const focused = document.activeElement;
          const { reached } = window as unknown as { reached: Set<Element> };
          return focused === null || focused === document.body || (reached.size > 1 && focused === [...reached][0]);
        });
        if (done) break;
      }
      const found = await page.evaluate(() => {
        const { reached } = window as unknown as { reached: Set<Element> };
        const scrolling = [...document.querySelectorAll('pre, table')].filter((box) => box.scrollWidth > box.clientWidth + 1);
        // Focus on the box, or on a link in it, which the browser scrolls into sight, lets the keyboard scroll it.
        const way = (box: Element) => [...reached].some((element) => box.contains(element));
        return { scrolling: scrolling.length, missed: scrolling.filter((box) => !way(box)).map((box) => (box.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)) };
      });
      boxes += found.scrolling;
      missed.push(...found.missed.map((text) => `${path}: ${text}`));
    }
    expect(unbuilt).toEqual([]);
    expect(boxes).toBeGreaterThan(0);
    expect(missed).toEqual([]);
  });
}
