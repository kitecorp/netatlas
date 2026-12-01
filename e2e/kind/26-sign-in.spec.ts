import { expect, test, type Page } from '@playwright/test';
import { signIn, signInFile } from '../sign-in';

// This journey starts with no session and signs in and out in its own context, so it ends only the session it made:
// the session the sign-in project saved, which the other journeys start with, stays signed in. It types the battery's
// password, so nothing of it is recorded (a trace keeps each action's values; a screenshot or video could catch the
// field), and the page snapshot Playwright adds to a failure is off for this run (playwright.kind.config.ts).
test.use({ storageState: { cookies: [], origins: [] }, trace: 'off', screenshot: 'off', video: 'off' });

const SIGN_IN_HEADING = { name: 'Sign in to netatlas', exact: true } as const;
const OVERVIEW_HEADING = { name: 'Overview', level: 1, exact: true } as const;

/** The path the page is on, without the host, so the check does not depend on how the redirect wrote its address. */
const pathOf = (page: Page) => new URL(page.url()).pathname;

test('a person without a session is sent to the sign-in page, signs in there, and signs out', async ({ page }) => {
  await page.goto('/');
  await expect.poll(() => pathOf(page)).toBe('/sign-in');
  await expect(page.getByRole('heading', SIGN_IN_HEADING)).toBeVisible();

  // wrong-under-test signs in to nothing: it is not the battery's password, which is made per install.
  await page.getByLabel('Username', { exact: true }).fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('wrong-under-test');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('That username and password do not match.', { exact: true })).toBeVisible();

  await signIn(page, signInFile('passwordFile'));
  await expect(page.getByRole('heading', OVERVIEW_HEADING)).toBeVisible();

  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect.poll(() => pathOf(page)).toBe('/sign-in');
  await expect(page.getByRole('heading', SIGN_IN_HEADING)).toBeVisible();

  // Signed out stays signed out: the overview, opened again, sends the browser back to sign in.
  await page.goto('/');
  await expect.poll(() => pathOf(page)).toBe('/sign-in');
  await expect(page.getByRole('heading', SIGN_IN_HEADING)).toBeVisible();
});

// A page left open in another tab follows the session: it leaves for the sign-in page within 60 s of the sign-out, by
// whichever way comes first. On the battery that is often a cluster's change, whose render the server answers with the
// sign-in page; otherwise its live stream ends at the next ping and GET /api/clusters answers 401.
// e2e/standalone/sign-out.spec.ts holds the stream's way alone. The second page waits for its stream to open before the
// first signs out, so the stream it holds is one the session opened.
const LEFT_OPEN_MS = 60_000;

test('a page left open in another tab goes to the sign-in page within 60 s of a sign-out in the first', async ({ page }) => {
  test.setTimeout(LEFT_OPEN_MS + 60_000);
  await signIn(page, signInFile('passwordFile'));
  await expect(page.getByRole('heading', OVERVIEW_HEADING)).toBeVisible();

  const second = await page.context().newPage();
  const stream = second.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/events');
  await second.goto('/');
  expect((await stream).status()).toBe(200);
  await expect(second.getByRole('heading', OVERVIEW_HEADING)).toBeVisible();

  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect.poll(() => pathOf(page)).toBe('/sign-in');

  await expect.poll(() => pathOf(second), { timeout: LEFT_OPEN_MS }).toBe('/sign-in');
  await expect(second.getByRole('heading', SIGN_IN_HEADING)).toBeVisible();
});
