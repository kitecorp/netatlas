import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

// The site serves its fonts from site/static/fonts/<family>/, copies of the @fontsource packages package.json pins,
// each with its licence. When a package is upgraded, its files are copied again, or this test fails, so the copies
// never drift from the version package.json names.
const site = process.env.SITE_DIR ?? '';
const families = ['inter', 'jetbrains-mono', 'space-grotesk'];

test('every font the site serves is its @fontsource package file, with the licence beside it', async () => {
  const served = (await readdir(join(site, 'fonts'), { recursive: true })).filter((name) => name.includes('/')).sort();
  const differing: string[] = [];
  for (const name of served) {
    const [family, file] = name.split('/') as [string, string];
    const packaged = join('node_modules/@fontsource', family, file === 'LICENSE' ? 'LICENSE' : join('files', file));
    const [ours, theirs] = await Promise.all([readFile(join(site, 'fonts', name)), readFile(packaged).catch(() => Buffer.alloc(0))]);
    if (!ours.equals(theirs)) differing.push(name);
  }
  expect({ families: [...new Set(served.map((name) => name.split('/')[0]))], licences: served.filter((name) => name.endsWith('/LICENSE')), differing }).toEqual({
    families,
    licences: families.map((family) => `${family}/LICENSE`),
    differing: [],
  });
});
