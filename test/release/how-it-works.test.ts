import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// The README's picture is drawn by hand (npm run screenshots) and committed beside its source, so a source changed
// without drawing the picture again fails here. It is shown as an image, which runs no script and draws no HTML.
it('the committed picture was drawn from the committed source, and holds no script', () => {
  const source = readFileSync('docs/screenshots/how-it-works.mmd');
  const svg = readFileSync('docs/screenshots/how-it-works.svg', 'utf8');
  expect([svg.match(/sha256 ([0-9a-f]{64})/)?.[1], (svg.match(/<script/g) ?? []).length, (svg.match(/<foreignObject/g) ?? []).length])
    .toStrictEqual([createHash('sha256').update(source).digest('hex'), 0, 0]);
});

// GitHub shows a README picture about 830 px wide, so a picture much wider than that is scaled until its text cannot be
// read. GitHub's dark theme puts the picture on a dark page, where mermaid's dark lines and labels need a white ground:
// the step that draws the picture (e2e/screenshots/how-it-works.spec.ts) checks a pixel of that ground before it
// writes the file.
it('the committed picture is at most 1000 wide', () => {
  const svg = readFileSync('docs/screenshots/how-it-works.svg', 'utf8');
  const width = Number(svg.match(/<svg[^>]* viewBox="[-\d.]+ [-\d.]+ ([\d.]+) [\d.]+"/)?.[1]);
  expect([Number.isFinite(width), width <= 1000]).toStrictEqual([true, true]);
});
