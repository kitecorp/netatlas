import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// The site's Open Graph picture, site/static/social.png: what a link to the site shows in a chat or a post, and the
// repository's social preview. GitHub wants that one as a PNG under 1 MB, best at 1280 by 640. npm run social draws it
// again from e2e/social/card.html after the Overview picture is taken again; the file it writes is committed.
const file = 'site/static/social.png';

// The card's name is netatlas's logo, the mark before the name, read as one picture named netatlas; the Overview's
// picture has a name of its own.
test('the card shows the logo, one picture named netatlas', async ({ page }) => {
  await page.goto('/e2e/social/card.html');

  await expect(page.getByRole('img', { name: 'netatlas', exact: true })).toHaveCount(1);
});

test('the Open Graph picture is drawn at 1280 by 640, with the name and its line in the fonts of the site', async ({ page }) => {
  await page.goto('/e2e/social/card.html');
  const ready = await page.evaluate(async () => {
    const picture = document.querySelector('img');
    if (!picture) throw new Error('the card shows no picture');
    await picture.decode();
    await document.fonts.ready;
    return {
      text: document.body.innerText.split('\n').filter((line) => line.trim()),
      fonts: [...new Set([...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family.replaceAll('"', '')))].sort(),
      picture: new URL(picture.currentSrc).pathname,
    };
  });
  expect(ready).toEqual({
    text: ['netatlas', 'Open-source security UI for Kubernetes clusters'],
    fonts: ['Inter', 'Space Grotesk'],
    picture: '/docs/screenshots/overview.png',
  });
  await page.screenshot({ path: file });
  // A PNG's header chunk holds its width and its height as 32-bit numbers at bytes 16 and 20.
  const png = await readFile(file);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 640]);
});
