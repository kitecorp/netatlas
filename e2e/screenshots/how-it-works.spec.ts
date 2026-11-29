import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

// The README's picture of how netatlas works, drawn from its mermaid source into docs/screenshots/ and committed
// beside it. The site publishes no script, so the picture is drawn here, in Playwright's browser, and shipped as an
// SVG. The source's own init line turns HTML labels off, so every label is SVG text: GitHub and the site show an
// SVG as an image, and an image does not draw the HTML inside a <foreignObject>. The same line fixes handDrawnSeed:
// without it mermaid draws some outlines with random points, so each drawing of an unchanged source differed.

// Playwright loads this file as CommonJS, so __dirname is this folder.
const folder = join(__dirname, '../../docs/screenshots');

declare const mermaid: {
  initialize(config: { startOnLoad: boolean }): void;
  render(id: string, source: string): Promise<{ svg: string }>;
};

test('how-it-works.svg: drawn from how-it-works.mmd', async ({ page }) => {
  const source = readFileSync(join(folder, 'how-it-works.mmd'));
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ path: 'node_modules/mermaid/dist/mermaid.min.js' });
  const svg = await page.evaluate(async (text) => {
    mermaid.initialize({ startOnLoad: false });
    return (await mermaid.render('how-it-works', text)).svg;
  }, source.toString('utf8'));

  // mermaid draws on no ground, and its dark lines and labels between the boxes vanish on GitHub's dark theme, so a
  // white rectangle goes first, under everything else. mermaid's viewBox starts a few units past 0, so a rectangle at 0
  // with the viewBox's size left a dark strip along the right and bottom edges; one twice the size, from -50%, covers it.
  const grounded = svg.replace(/^<svg[^>]*>/, (open) => `${open}<rect x="-50%" y="-50%" width="200%" height="200%" fill="#ffffff"/>`);
  // The ground is checked as GitHub shows the picture, drawn as an image: the pixel at its top left corner, which no
  // box reaches, must be white. It is checked before the file is written, so a picture without it is never committed.
  const corner = await page.evaluate(async (markup) => {
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context?.drawImage(image, 0, 0);
    return [...(context?.getImageData(1, 1, 1, 1).data ?? [])];
  }, grounded);
  expect(corner).toStrictEqual([255, 255, 255, 255]);
  // The hash ties the picture to the source it was drawn from; test/release/how-it-works.test.ts compares them.
  const sha = createHash('sha256').update(source).digest('hex');
  writeFileSync(join(folder, 'how-it-works.svg'), `<!-- drawn from how-it-works.mmd, sha256 ${sha} -->\n${grounded}\n`);
  expect([(svg.match(/<script/g) ?? []).length, (svg.match(/<foreignObject/g) ?? []).length]).toStrictEqual([0, 0]);
});
