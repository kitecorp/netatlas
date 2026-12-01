import { expect, test } from '@playwright/test';

// register() runs from a bundle separate from the route handlers and pages, so this proves both
// read the one store it fills, in the server the container image runs. The probe names no cluster, so
// the poll reads GET /api/clusters, which answers to the session the sign-in project saved.
test('the state register() writes is the state route handlers and pages read', async ({ page }) => {
  await expect
    .poll(async () => (await page.request.get('/api/clusters')).json(), { timeout: 30_000 })
    .toEqual({ clusters: [{ name: 'fixture-down', state: 'unreachable' }] });
  await page.goto('/');
  await expect(page.getByRole('row', { name: /fixture-down/ })).toContainText('the API server refused the connection');
});
