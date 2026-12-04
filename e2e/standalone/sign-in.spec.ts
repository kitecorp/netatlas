import { expect, test, type Page } from '@playwright/test';

// The sign-in page in the server the container image runs. Journey 26 signs in and out against the kind battery; these
// rows hold what it cannot reach there: a name that is not loopback, answers netatlas gives only when something is
// wrong, and the page opened with a session. No row here types the server's password: the session ones start with the
// state the sign-in project saved, and the others answer the sign-in themselves or never send it.

const NEEDS_HTTPS = 'Signing in needs https, or http://localhost through kubectl port-forward.';
const COOKIE_DROPPED = "Your browser did not keep netatlas's sign-in cookie. Open netatlas on http://localhost, or over https.";
const OVERVIEW_HEADING = { name: 'Overview', level: 1, exact: true } as const;

// Rows type into the password field, so nothing of this file is recorded.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const pathOf = (page: Page) => new URL(page.url()).pathname;

/** The form's message. Next.js adds its own route announcer, also an alert and empty, outside the page's main. */
const formMessage = (page: Page) => page.getByRole('main').getByRole('alert');

/** Fills the form with a password that signs in to nothing and sends it. */
async function sendWrongPassword(page: Page): Promise<void> {
  await page.getByLabel('Username', { exact: true }).fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('wrong-under-test');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

test.describe('without a session', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  // t.default.svc is one of the Service names e2e/fixtures/settings.json lists, so the server answers to it, and
  // Chromium's --host-resolver-rules sends it to this server's address. Plain http on a name that is not loopback is no
  // secure context, as a page opened through any other name would be.
  test('on plain http under a name that is not loopback, the form sends nothing and says why', async ({ playwright, baseURL }) => {
    const name = 't.default.svc';
    const browser = await playwright.chromium.launch({ args: [`--host-resolver-rules=MAP ${name} 127.0.0.1`] });
    try {
      const page = await browser.newPage({ storageState: { cookies: [], origins: [] } });
      const sessionRequests: string[] = [];
      page.on('request', (r) => {
        if (new URL(r.url()).pathname === '/api/session') sessionRequests.push(r.method());
      });
      const address = new URL('/sign-in', baseURL);
      address.hostname = name;
      await page.goto(address.href);
      await expect(formMessage(page)).toHaveText(NEEDS_HTTPS);

      await sendWrongPassword(page);
      // The form's handler runs inside the click, so a request it sent left the page before this one: its request
      // event comes first.
      const marker = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/health');
      await page.evaluate(() => void fetch('/api/health'));
      await marker;
      expect(sessionRequests).toStrictEqual([]);
      await expect(formMessage(page)).toHaveText(NEEDS_HTTPS);
    } finally {
      await browser.close();
    }
  });

  // The sign-in is answered here with a 204 that sets no cookie, as a browser that dropped the cookie sees it; the page
  // then asks GET /api/clusters with no cookie, and the server answers 401.
  test('after a 204, a 401 from GET /api/clusters says the browser did not keep the cookie', async ({ page }) => {
    await page.route('**/api/session', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 204 }) : route.fallback()));
    await page.goto('/sign-in');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();

    await sendWrongPassword(page);
    await expect(formMessage(page)).toHaveText(COOKIE_DROPPED);
    expect(pathOf(page)).toBe('/sign-in');
  });

  // A message the page has no copy of, so it can only have come from the answer.
  test("a 503 from the sign-in shows the server's message as it came", async ({ page }) => {
    const message = "netatlas's password in t-login-values is missing or shorter than 15 characters. Set one of 15 or more.";
    await page.route('**/api/session', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 503, json: { message } }) : route.fallback()));
    await page.goto('/sign-in');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();

    await sendWrongPassword(page);
    await expect(formMessage(page)).toHaveText(message);
  });
});

test('the sign-in page opened with a session goes on to the overview', async ({ page }) => {
  await page.goto('/sign-in');
  await expect.poll(() => pathOf(page)).toBe('/');
  await expect(page.getByRole('heading', OVERVIEW_HEADING)).toBeVisible();
});

// In reading order: after the views, Sign out is the last thing the column says. The data sources are in the header.
test('Sign out is the last item of the views column', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Views' })).toHaveText(/Sign out\s*$/);
  await expect(page.getByRole('navigation', { name: 'Views' })).not.toContainText('Data sources');
});
