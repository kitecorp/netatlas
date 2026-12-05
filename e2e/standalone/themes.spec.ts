import { expect, test, type Page } from '@playwright/test';
import { ringsUnseen, ringWalkEnd, setThemeCookie, textUnder, type Theme } from '../contrast';
import { PHONE, phoneMenu, phoneMenuOpen } from '../kind/frame';
import { layoutCookie, nextFrames, openSettled, setLayoutCookie, WIDE } from '../kind/map';
import { viewsColumn } from '../kind/views-menu';
import { PAGES } from './pages';

// The Theme switch, Dark or White, at the foot of the menu: with scripts it changes the page at once and writes the
// layout cookie in the browser; without them it is a form the server answers, back to the same address. The server
// reads the cookie for the first byte of every page, the sign-in page among them. Every page is measured in each theme
// with the walks of e2e/contrast.ts. This server's one cluster, fixture-down, refuses every connection, so its pages
// show the frame and what they say of a cluster they cannot reach. Each test starts in a context of its own, signed in
// unless it says otherwise, with no layout cookie.

/** The session cookie the sign-in sets, which a row clears to reach the sign-in page while the browser keeps the rest. */
const SESSION_COOKIE = 'netatlas-session';

/** The Theme switch in the menu's foot. */
const themeGroup = (page: Page) => viewsColumn(page).getByRole('group', { name: 'Theme', exact: true });

/** One of the switch's two buttons. */
const themeButton = (page: Page, name: 'Dark' | 'White') => themeGroup(page).getByRole('button', { name, exact: true });

/** The page's root, which carries the theme it is drawn in. */
const root = (page: Page) => page.locator('html');

/** Where the page is: its path and its query, without the host. */
const address = (page: Page) => {
  const url = new URL(page.url());
  return url.pathname + url.search;
};

/**
 * A page of the list at this server's cluster. The list names a cluster no registry holds, which answers the default
 * page Next.js draws for an address it does not know, with none of netatlas's look; fixture-down's page is drawn in
 * the frame, so it is the one measured.
 */
const atFixtureDown = (path: string) => path.replace('/no-such-cluster', '/fixture-down');

/**
 * Each walk's entries for one page, its text first, then its rings; whether the ring walk went round every control; and
 * which walk read nothing. Every page of the list is drawn in the frame, with the menu's links, and the sign-in page has
 * its form, so each has text and a control: a walk that reads none proves nothing, whatever its entries say.
 */
async function measured(page: Page): Promise<{ readonly under: readonly string[]; readonly tabbed: string; readonly unread: readonly string[] }> {
  const text = await textUnder(page);
  const rings = await ringsUnseen(page);
  const unread = [...(text.measured === 0 ? ['no text read'] : []), ...(rings.measured === 0 ? ['no control reached'] : [])];
  return { under: [...text.under, ...rings.under], tabbed: ringWalkEnd(rings), unread };
}

const THEMES = [
  ['Dark', 'dark'],
  ['White', 'white'],
] as const satisfies readonly (readonly [string, Theme])[];

for (const [label, theme] of THEMES) {
  test(`in ${label}, every page and the sign-in page read every text at 4.5 to 1 on its ground and every focus ring at 3 to 1`, async ({ page, context, baseURL, browser }) => {
    // Some 36 pages, each walked twice.
    test.setTimeout(6 * 60_000);
    await setThemeCookie(context, baseURL, theme);
    const results: (readonly [string, readonly string[], string])[] = [];
    const unread: string[] = [];
    for (const [, listed] of PAGES) {
      const path = atFixtureDown(listed);
      await page.goto(path);
      await expect(root(page)).toHaveAttribute('data-theme', theme);
      await nextFrames(page);
      const read = await measured(page);
      results.push([path, read.under, read.tabbed]);
      unread.push(...read.unread.map((what) => `${path}: ${what}`));
    }

    const signedOut = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    try {
      await setThemeCookie(signedOut, baseURL, theme);
      const signIn = await signedOut.newPage();
      await signIn.goto('/sign-in');
      await expect(signIn.getByRole('heading', { name: 'Sign in to netatlas', exact: true })).toBeVisible();
      const read = await measured(signIn);
      results.push(['/sign-in', read.under, read.tabbed]);
      unread.push(...read.unread.map((what) => `/sign-in: ${what}`));
    } finally {
      await signedOut.close();
    }

    expect({ results, unread }).toStrictEqual({
      results: [...PAGES.map(([, listed]) => [atFixtureDown(listed), [], 'every control']), ['/sign-in', [], 'every control']],
      unread: [],
    });
  });
}

/** Presses White with the page's script running, and waits until the browser has written the choice. */
async function chooseWhite(page: Page): Promise<void> {
  await themeButton(page, 'White').click();
  await expect(root(page)).toHaveAttribute('data-theme', 'white');
  await expect.poll(async () => new URLSearchParams((await layoutCookie(page.context())) ?? '').get('theme')).toBe('white');
}

// The page's script writes the cookie and the attribute: nothing is sent, nothing loads again, and the focus stays on
// the button pressed, as on the View switch. The cookie's other keys are the frame's and are not read here.
test('with scripts, White pressed turns the page White at once, keeps the focus and the address, and sends nothing', async ({ page, context }) => {
  const sent: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/theme') sent.push(`${request.method()} ${request.url()}`);
  });
  await openSettled(page, '/workloads', WIDE);
  await expect(root(page)).toHaveAttribute('data-theme', 'dark');

  await chooseWhite(page);

  expect({
    white: await themeButton(page, 'White').getAttribute('aria-pressed'),
    dark: await themeButton(page, 'Dark').getAttribute('aria-pressed'),
    focused: await themeButton(page, 'White').evaluate((button) => button === document.activeElement),
    address: address(page),
    sent,
    cookie: new URLSearchParams((await layoutCookie(context)) ?? '').get('theme'),
  }).toStrictEqual({ white: 'true', dark: 'false', focused: true, address: '/workloads', sent: [], cookie: 'white' });
});

// The session's cookie alone is cleared, so the server still holds the session: what reaches the sign-in page is the
// layout cookie the browser kept.
test('White stays after a reload and reaches the sign-in page; a browser with no cookie opens the sign-in page in Dark', async ({ page, context, browser }) => {
  await openSettled(page, '/workloads', WIDE);
  await chooseWhite(page);

  await page.reload();
  await expect(root(page)).toHaveAttribute('data-theme', 'white');
  await expect(themeButton(page, 'White')).toHaveAttribute('aria-pressed', 'true');

  await context.clearCookies({ name: SESSION_COOKIE });
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Sign in to netatlas', exact: true })).toBeVisible();
  await expect(root(page)).toHaveAttribute('data-theme', 'white');

  const fresh = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const first = await fresh.newPage();
    await first.goto('/sign-in');
    await expect(first.getByRole('heading', { name: 'Sign in to netatlas', exact: true })).toBeVisible();
    await expect(root(first)).toHaveAttribute('data-theme', 'dark');
  } finally {
    await fresh.close();
  }
});

test('the Theme group holds two buttons, Dark and White', async ({ page }) => {
  await openSettled(page, '/workloads', WIDE);

  await expect(themeGroup(page).getByRole('button')).toHaveText(['Dark', 'White']);
  await expect(themeButton(page, 'Dark')).toHaveCount(1);
  await expect(themeButton(page, 'White')).toHaveCount(1);
});

// A phone shows the switch inside the list Menu opens, with the views and Sign out.
test('on a phone the Theme group shows once Menu opens the list, and White there turns the page White', async ({ page }) => {
  await openSettled(page, '/workloads', PHONE);
  await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');
  await expect(themeGroup(page)).toBeHidden();

  await phoneMenu(page).click();
  await expect(phoneMenuOpen(page)).toHaveAttribute('open', '');
  await expect(themeGroup(page)).toBeVisible();

  await chooseWhite(page);
  await expect(themeButton(page, 'White')).toHaveAttribute('aria-pressed', 'true');
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });

  /** Presses a theme's button, a submit button of the switch's form, and reads the server's answer to the form. */
  async function press(page: Page, name: 'Dark' | 'White'): Promise<number> {
    const answer = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/theme');
    await themeButton(page, name).click();
    return (await answer).status();
  }

  // The folded menu's one square sends the other theme than the one in use: with scripts its press ignores the form's
  // value, so only a press without them shows what the form sends. The cookie keeps the fold through each answer.
  test('with the menu folded, the one Theme square is a form too: each press comes back to the same address in the other theme', async ({ page, context, baseURL }) => {
    const square = (name: string) => viewsColumn(page).getByRole('button', { name, exact: true });
    await page.setViewportSize(WIDE);
    await setLayoutCookie(context, baseURL, 'theme=dark&menu=collapsed');
    await page.goto('/workloads?q=api');
    await expect(root(page)).toHaveAttribute('data-theme', 'dark');
    const folded = { square: await square('Theme: Dark. Switch to White').count(), group: await themeGroup(page).count() };

    // A press, the server's answer to the form, and the page it comes back to once it is drawn in `theme`.
    const pressAndRead = async (name: string, theme: Theme, next: string) => {
      const answer = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/theme');
      await square(name).click();
      const status = (await answer).status();
      await expect(root(page)).toHaveAttribute('data-theme', theme);
      return { status, address: address(page), theme: await root(page).getAttribute('data-theme'), square: await square(next).count() };
    };
    const white = await pressAndRead('Theme: Dark. Switch to White', 'white', 'Theme: White. Switch to Dark');
    const dark = await pressAndRead('Theme: White. Switch to Dark', 'dark', 'Theme: Dark. Switch to White');

    expect({ folded, white, dark }).toStrictEqual({
      folded: { square: 1, group: 0 },
      white: { status: 303, address: '/workloads?q=api', theme: 'white', square: 1 },
      dark: { status: 303, address: '/workloads?q=api', theme: 'dark', square: 1 },
    });
  });

  // The form posts to the server, which writes the cookie and sends the page back to the address it was on, query
  // and all, where the server draws it in the new theme.
  test('the switch is a form: each press comes back to the same address in the theme pressed', async ({ page }) => {
    await page.goto('/workloads?q=api');
    await expect(root(page)).toHaveAttribute('data-theme', 'dark');
    await expect(themeButton(page, 'Dark')).toHaveAttribute('aria-pressed', 'true');

    const toWhite = await press(page, 'White');
    await expect(root(page)).toHaveAttribute('data-theme', 'white');
    const white = { status: toWhite, address: address(page), white: await themeButton(page, 'White').getAttribute('aria-pressed') };

    const toDark = await press(page, 'Dark');
    await expect(root(page)).toHaveAttribute('data-theme', 'dark');
    const dark = { status: toDark, address: address(page), dark: await themeButton(page, 'Dark').getAttribute('aria-pressed') };

    expect({ white, dark }).toStrictEqual({
      white: { status: 303, address: '/workloads?q=api', white: 'true' },
      dark: { status: 303, address: '/workloads?q=api', dark: 'true' },
    });
  });

  // With no script the phone's list stays open, so the switch is in reach.
  test('on a phone the list stays open, and the Theme group shows in it', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/workloads');

    await expect(themeGroup(page)).toBeVisible();
  });
});
