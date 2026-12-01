import { expect, test, type Page } from '@playwright/test';
import { signIn, signInFile } from '../sign-in';

// This file signs in through the page with the server's own password, in a context of its own, and signs out there, so
// it ends only the session it made: the session the sign-in project saved, which the other specs start with, stays
// signed in. It types the password, so nothing of it is recorded (a trace keeps each action's values; a screenshot or
// video could catch the field), and the page snapshot Playwright adds to a failure is off for this run
// (playwright.config.ts).
test.use({ storageState: { cookies: [], origins: [] }, trace: 'off', screenshot: 'off', video: 'off' });

const OVERVIEW_HEADING = { name: 'Overview', level: 1, exact: true } as const;
const SIGN_IN_HEADING = { name: 'Sign in to netatlas', exact: true } as const;

/** The path the page is on, without the host. */
const pathOf = (page: Page) => new URL(page.url()).pathname;

/**
 * Run in the second tab before its page: the page's live status never hears a `change` event. This server's one
 * cluster, fixture-down, refuses every connection, and each of its failed probes (at start, then 5, 10, 20, 40, 80, 160
 * and 300 s apart) is a cluster change its stream sends; a change makes the page render again from the server, which,
 * once the session has ended, sends it to /sign-in by that other way. Without the events, the stream's own end is the
 * one way there, and that is the way this row holds: the page of a quiet cluster.
 */
const NO_CHANGE_EVENTS = `
  const add = EventSource.prototype.addEventListener;
  EventSource.prototype.addEventListener = function (type, ...rest) {
    if (type !== 'change') add.call(this, type, ...rest);
  };
`;

// What the stream's 25 s ping, the browser's 3 s retry and the page's one question to the clusters take together, with
// room to spare.
const LEFT_OPEN_MS = 60_000;

// A page left open in another tab follows the session with no click and no reload in it: its stream ends at the next
// ping after the sign-out, the browser's next try is refused 401 and closes it for good, and the page then asks
// GET /api/clusters, is answered 401, and goes to the sign-in page. The page asks that once, from the overview, before it
// leaves; the sign-in page asks it again itself, from /sign-in, which the row leaves out.
test('a page left open in another tab goes to the sign-in page within 60 s of a sign-out in the first, asking the clusters first', async ({ page }) => {
  test.setTimeout(LEFT_OPEN_MS + 60_000);
  await signIn(page, signInFile('passwordFile'));
  await expect(page.getByRole('heading', OVERVIEW_HEADING)).toBeVisible();

  const second = await page.context().newPage();
  await second.addInitScript({ content: NO_CHANGE_EVENTS });
  // Each question the second tab asks of the clusters, with the path it was on when it asked and the answer's status.
  const clustersAsked: Promise<[from: string, status: number | null]>[] = [];
  second.on('request', (request) => {
    if (new URL(request.url()).pathname !== '/api/clusters') return;
    const from = pathOf(second);
    clustersAsked.push(request.response().then((answer) => [from, answer?.status() ?? null]));
  });
  const stream = second.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/events');
  await second.goto('/');
  expect((await stream).status()).toBe(200);
  await expect(second.getByRole('heading', OVERVIEW_HEADING)).toBeVisible();

  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect.poll(() => pathOf(page)).toBe('/sign-in');

  await expect.poll(() => pathOf(second), { timeout: LEFT_OPEN_MS }).toBe('/sign-in');
  await expect(second.getByRole('heading', SIGN_IN_HEADING)).toBeVisible();
  expect((await Promise.all(clustersAsked)).filter(([from]) => from === '/')).toStrictEqual([['/', 401]]);
});
