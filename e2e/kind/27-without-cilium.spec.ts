import { expect, test, type Page } from '@playwright/test';
import { linesDropdown, openLines, openSettled, WIDE } from './map';

// Neither cluster serves Cilium's kinds, so netatlas says nothing about Cilium in them: a person who does not run it
// reads no word about it on any page, in the Lines dropdown, the legend or a workload's panel, and the Overview's
// counts and enforcers are what they were before netatlas read Cilium at all.

/**
 * Every match of `pattern` in what the page says: the text it draws (`innerText`, which leaves out what is hidden) and
 * the names and tooltips its elements carry for a screen reader or a pointer. One check reads both, so the known hit
 * each page has and the word it must not have are found the same way.
 */
async function saidOnPage(page: Page, pattern: RegExp): Promise<string[]> {
  return page.evaluate(
    ({ source, flags }) => {
      const named = [...document.querySelectorAll('[aria-label], [title], [alt]')].flatMap((e) => ['aria-label', 'title', 'alt'].map((a) => e.getAttribute(a) ?? ''));
      return [...[document.body.innerText, ...named].join('\n').matchAll(new RegExp(source, flags))].map((m) => m[0]);
    },
    { source: pattern.source, flags: pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g` },
  );
}

/**
 * Waits until the page says `known`, which it says once it shows the cluster's data (by default `NetworkPolicy`, the
 * word a page of policies has), so the check below reads a page that holds its data and not one still loading. The
 * first read of a cluster can take up to 90 s.
 */
async function expectKnownHit(page: Page, known = 'NetworkPolicy'): Promise<void> {
  await expect.poll(() => saidOnPage(page, new RegExp(known)), { timeout: 90_000 }).toContain(known);
}

// The Traffic map speaks of calls, not policy kinds, so its known hit is the line from client to server it draws once the
// cluster is read; Outbound, a page of its own, names NetworkPolicy beside each workload that may call out.
for (const [path, known] of [
  ['/', 'NetworkPolicy'],
  ['/policies', 'NetworkPolicy'],
  ['/traffic/atlas-b', 'From client to server'],
  ['/outbound/atlas-b', 'NetworkPolicy'],
  ['/policies/atlas-a/shop/networkpolicies/cart-allow', 'NetworkPolicy'],
] as const) {
  test(`${path} says ${known} and never Cilium`, async ({ page }) => {
    await page.goto(path);
    await expectKnownHit(page, known);

    expect(await saidOnPage(page, /cilium/i)).toStrictEqual([]);
  });
}

// What hides behind a press is opened first, so its words are drawn: the Lines dropdown, the legend and cart's panel,
// each of whose folded groups is opened too.
test("atlas-b's Policy map with the legend, the Lines dropdown and cart's panel open says NetworkPolicy and never Cilium", async ({ page }) => {
  await openSettled(page, '/map/atlas-b?w=shop/Deployment/cart', WIDE);
  const panel = page.getByRole('complementary', { name: 'cart', exact: true });
  await expect(panel).toBeVisible();
  for (const group of await panel.locator('button[aria-expanded]').all()) {
    if ((await group.getAttribute('aria-expanded')) === 'false') await group.click();
    await expect(group).toHaveAttribute('aria-expanded', 'true');
  }
  await openLines(page);
  await expect(page.getByRole('button', { name: 'Legend', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(linesDropdown(page)).toHaveAttribute('open', '');
  await expect(panel).toBeVisible();
  await expectKnownHit(page);

  expect(await saidOnPage(page, /cilium/i)).toStrictEqual([]);
});

// The values the overview journey reads: Cilium's kinds add no policy to a cluster that does not serve them, and its
// settings name no enforcer there.
test("the Overview's policy counts and enforcers are what they were before netatlas read Cilium", async ({ page }) => {
  await page.goto('/');
  const clusters = page.getByRole('region', { name: 'Clusters' });
  const headers = clusters.getByRole('columnheader');
  await expect(headers.nth(3)).toHaveText('Policies');
  await expect(headers.nth(5)).toHaveText('Policies enforced by');

  for (const [cluster, policies] of [
    [/^atlas-a /, '6'],
    [/^atlas-b /, '9'],
  ] as const) {
    const cells = clusters.getByRole('row', { name: cluster }).getByRole('cell');
    await expect(cells.nth(3)).toHaveText(policies, { timeout: 90_000 });
    await expect(cells.nth(5)).toHaveText('none found: policies may not be enforced');
  }
});
