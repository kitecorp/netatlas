import { expect, test } from '@playwright/test';
import { boxOf } from './frame';
import { WIDE } from './map';

// While every cluster answers, the header's status is a green dot alone: its words are for assistive technology and
// its tooltip. Both clusters of the battery answer here; journey 99 stops one and reads the words that then show.

for (const [path, title] of [
  ['/map', /^Live$/],
  ['/map/atlas-b', /^Live, updated \d+ s ago$/],
] as const) {
  test(`on ${path}, while all is well, the header's status is a dot whose words are spoken and in its tooltip`, async ({ page }) => {
    await page.setViewportSize(WIDE);
    await page.goto(path);
    const state = page.getByRole('status');
    // The dot, the state and the age share one element, whose title is the tooltip.
    const status = state.locator('xpath=..');

    await expect(state).toHaveText('Live', { useInnerText: true });
    await expect.poll(async () => (await boxOf(status)).width).toBeLessThanOrEqual(16);
    await expect(status).toHaveAttribute('title', title);
  });
}
