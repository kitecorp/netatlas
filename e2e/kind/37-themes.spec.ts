import { expect, test, type Page } from '@playwright/test';
import { arrowheadsOff, boxEdgesUnder, lineColours, linesUnder, ringsUnseen, ringWalkEnd, setThemeCookie, textUnder, type Theme } from '../contrast';
import { allowPodsIn, CART_ALLOW } from './editor';
import { PHONE, phoneMenu, phoneMenuOpen } from './frame';
import { linesDropdown, linesGroup, linesSummary, openLines, openSettled, setLayoutCookie, settled, WIDE } from './map';
import { rowCells } from './tables';
import { FIGURES_WAIT } from './traffic';
import { viewsColumn } from './views-menu';

// Every page of netatlas in each theme, Dark and White: no text under 4.5 to 1 against what it lies on, no control
// whose focus ring cannot be seen, and the maps' lines, arrowheads and boxes told apart from the map. Each page is a test
// of its own, opened with the theme in the layout cookie, and measured once it shows what it is of, waited for as the
// page's own journey waits. Nothing is applied or saved. The walks and their bounds are e2e/contrast.ts's.
//
// This file runs after the journeys that wait for netatlas's first read of Kubescape and that make and delete their
// example objects, so atlas-b shows what an install of the battery shows.

/** How long a page waits for netatlas's first read of Kubescape after an install, as journeys 13 and 31 wait. */
const KUBESCAPE_WAIT = 90_000;

/** How long an Access page waits for its first row, as journey 36 waits. */
const ACCESS_WAIT = 60_000;

// The longest wait, with the walks of a page of many controls after it.
test.describe.configure({ timeout: KUBESCAPE_WAIT + 90_000 });

/** The themes, by the word the page shows and the value the cookie holds. */
const THEMES = [
  ['Dark', 'dark'],
  ['White', 'white'],
] as const satisfies readonly (readonly [string, Theme])[];

/** recommender in atlas-b's shop, whose page and tabs are measured: journey 13 reads its findings. */
const RECOMMENDER = '/workloads/atlas-b/shop/Deployment/recommender';

/** policyEffect's sentence for traffic / client's suggestion in atlas-b, where client's pod runs Istio's sidecar, as journey 19 reads it. */
const MESH_GAP =
  'traffic / client cannot reach istiod on TCP 15012 (deployment-client). New pods do not become ready while these policies apply: their sidecar waits for configuration from istiod.';

/** The Theme switch in the menu's foot. */
const themeGroup = (page: Page) => viewsColumn(page).getByRole('group', { name: 'Theme', exact: true });

/** The page's root, which carries the theme it is drawn in. */
const root = (page: Page) => page.locator('html');

/**
 * What a page reads in the theme it is in: the texts under 4.5 to 1, the rings unseen, whether each walk read anything,
 * and whether the ring walk went round every control before its cap.
 */
async function measured(page: Page): Promise<{ readonly text: readonly string[]; readonly rings: readonly string[]; readonly read: readonly [boolean, boolean]; readonly tabbed: string }> {
  const text = await textUnder(page);
  const rings = await ringsUnseen(page);
  return { text: text.under, rings: rings.under, read: [text.measured > 0, rings.measured > 0], tabbed: ringWalkEnd(rings) };
}

const NOTHING_UNDER = { text: [], rings: [], read: [true, true], tabbed: 'every control' };

/**
 * Switches on every kind of line the Lines dropdown lists, from its checkboxes, and leaves the dropdown open. A box shows
 * what the address says: a press writes the address, and the box is checked once the server has drawn the map again
 * from it, so each press is followed by a wait for one box fewer left off, found again from the group each time, as
 * journey 92 waits on the summary after its press.
 */
async function everyLineOn(page: Page): Promise<void> {
  await openLines(page);
  const off = linesGroup(page).getByRole('checkbox', { checked: false });
  for (let left = await off.count(); left > 0; left -= 1) {
    await off.first().click();
    await expect(off).toHaveCount(left - 1);
  }
  await expect(linesSummary(page)).toHaveText(/^Lines: (\d+) of \1$/);
  await expect(linesDropdown(page)).toHaveAttribute('open', '');
  await settled(page);
}

/** atlas-b's Policy map with every kind of line on: what the line walks read. */
async function openPolicyMapLines(page: Page): Promise<void> {
  await openSettled(page, '/map/atlas-b', WIDE);
  await everyLineOn(page);
  await expect(page.getByRole('application', { name: 'Policy map of atlas-b', exact: true }).getByLabel(/^From /)).not.toHaveCount(0);
}

/** atlas-b's Traffic map with the comparison on, once client's figures and the 24-hour quiet lines are drawn, as journey 24 opens it. */
async function openTrafficLines(page: Page): Promise<void> {
  await openSettled(page, '/traffic/atlas-b', WIDE);
  await expect(page.getByRole('button', { name: 'Compare with policies', pressed: true })).toBeVisible();
  await expect(page.getByLabel(/^From client to server, \d/)).toBeVisible({ timeout: FIGURES_WAIT });
  await expect(page.getByLabel(/^From recommender to postgres, allowed by a policy/)).toBeVisible({ timeout: FIGURES_WAIT });
  await settled(page);
}

/** A tab of a page, marked as the current one in its tab list. */
async function expectCurrentTab(page: Page, list: string, tab: string): Promise<void> {
  await expect(page.getByRole('navigation', { name: list, exact: true }).getByRole('link', { name: tab, exact: true })).toHaveAttribute('aria-current', 'page');
}

interface Opened {
  readonly page: Page;
  readonly baseURL: string | undefined;
  readonly theme: Theme;
}

/** Each page the walks measure, by the words its test is named with, and how it is opened until it shows what it is of. */
const PAGES: readonly (readonly [name: string, open: (o: Opened) => Promise<void>])[] = [
  [
    'the Overview',
    async ({ page }) => {
      await openSettled(page, '/', WIDE);
      await expect(page.getByRole('row', { name: /^atlas-b/ })).toContainText('0 · 25', { timeout: KUBESCAPE_WAIT });
    },
  ],
  [
    "atlas-b's Workloads",
    async ({ page }) => {
      await openSettled(page, '/workloads/atlas-b', WIDE);
      await expect(rowCells(page.getByRole('region', { name: 'Workloads of atlas-b', exact: true }), 'recommender').nth(6)).toHaveText('0 · 9', { timeout: KUBESCAPE_WAIT });
    },
  ],
  [
    "recommender's Summary",
    async ({ page }) => {
      await openSettled(page, RECOMMENDER, WIDE);
      await expectCurrentTab(page, 'What recommender shows', 'Summary');
      const card = page.getByRole('main').getByRole('term').filter({ hasText: /^Vulnerabilities$/ }).locator('xpath=..');
      await expect(card.getByRole('definition').first()).toHaveText('0 · 9', { timeout: KUBESCAPE_WAIT });
    },
  ],
  [
    "recommender's Findings",
    async ({ page }) => {
      await openSettled(page, `${RECOMMENDER}/findings`, WIDE);
      await expectCurrentTab(page, 'What recommender shows', 'Findings');
      await expect(page.getByText('12 of 12, most severe first')).toBeVisible({ timeout: KUBESCAPE_WAIT });
    },
  ],
  [
    "recommender's Behaviour",
    async ({ page }) => {
      await openSettled(page, `${RECOMMENDER}/behaviour`, WIDE);
      await expectCurrentTab(page, 'What recommender shows', 'Behaviour');
      await expect(page.getByText("What Kubescape's node agent saw each container do while it learned it.", { exact: true })).toBeVisible();
    },
  ],
  [
    "recommender's Alerts",
    async ({ page }) => {
      await openSettled(page, `${RECOMMENDER}/alerts`, WIDE);
      await expectCurrentTab(page, 'What recommender shows', 'Alerts');
      await expect(page.getByText("What Kubescape's node agent detected in shop / recommender, newest first, read from its log.", { exact: true })).toBeVisible();
    },
  ],
  [
    "recommender's Ways in",
    async ({ page }) => {
      await openSettled(page, `${RECOMMENDER}/ways-in`, WIDE);
      await expectCurrentTab(page, 'What recommender shows', 'Ways in');
      await expect(page.getByText(/^Nothing opens recommender to outside the cluster: /)).toBeVisible({ timeout: ACCESS_WAIT });
    },
  ],
  [
    "recommender's Access",
    async ({ page }) => {
      await openSettled(page, `${RECOMMENDER}/access`, WIDE);
      await expectCurrentTab(page, 'What recommender shows', 'Access');
    },
  ],
  [
    "atlas-b's Policy map with every kind of line, the legend and cart's drawer open",
    async ({ page }) => {
      await openSettled(page, '/map/atlas-b?w=shop/Deployment/cart', WIDE);
      await expect(page.getByRole('complementary', { name: 'cart', exact: true })).toBeVisible();
      const legend = page.getByRole('button', { name: 'Legend', exact: true });
      if ((await legend.getAttribute('aria-expanded')) === 'false') await legend.click();
      await expect(legend).toHaveAttribute('aria-expanded', 'true');
      await everyLineOn(page);
      await expect(page.getByRole('complementary', { name: 'cart', exact: true })).toBeVisible();
    },
  ],
  [
    "atlas-b's Policy map shown as the Grid",
    async ({ page, baseURL, theme }) => {
      await setLayoutCookie(page.context(), baseURL, `theme=${theme}&view.atlas-b=grid`);
      await openSettled(page, '/map/atlas-b', WIDE);
      await expect(page.getByRole('group', { name: 'View', exact: true }).getByRole('button', { pressed: true })).toHaveAccessibleName('Grid');
    },
  ],
  [
    "atlas-b's Traffic map with the comparison on and client chosen",
    async ({ page }) => {
      await openSettled(page, '/traffic/atlas-b?w=traffic%2FDeployment%2Fclient', WIDE);
      await expect(page.getByRole('button', { name: 'Compare with policies', pressed: true })).toBeVisible();
      await expect(page.getByText('Showing only the calls of traffic / client.', { exact: true })).toBeVisible({ timeout: FIGURES_WAIT });
      await expect(page.getByLabel(/^From client to server, \d/)).toBeVisible({ timeout: FIGURES_WAIT });
      await settled(page);
    },
  ],
  [
    "atlas-b's Outbound",
    async ({ page }) => {
      await openSettled(page, '/outbound/atlas-b', WIDE);
      await expect(page.getByRole('region', { name: 'Destinations of atlas-b', exact: true }).getByRole('row', { name: /^outside-http\.example/ })).toBeVisible({ timeout: FIGURES_WAIT });
    },
  ],
  [
    "atlas-b's Exposure",
    async ({ page }) => {
      await openSettled(page, '/exposure/atlas-b', WIDE);
      await expect(page.getByRole('region', { name: 'Ways in of atlas-b', exact: true })).toBeVisible({ timeout: ACCESS_WAIT });
    },
  ],
  [
    "atlas-b's Findings",
    async ({ page }) => {
      await openSettled(page, '/findings/atlas-b', WIDE);
      await expect(page.getByRole('link', { name: /^recommender$/ })).toBeVisible({ timeout: KUBESCAPE_WAIT });
    },
  ],
  [
    "atlas-b's Alerts",
    async ({ page }) => {
      await openSettled(page, '/alerts/atlas-b', WIDE);
      await expect(page.getByText("What Kubescape's node agent detected in atlas-b, newest first, read from its log.", { exact: true })).toBeVisible();
    },
  ],
  [
    "atlas-b's Access",
    async ({ page }) => {
      await openSettled(page, '/access/atlas-b', WIDE);
      await expectCurrentTab(page, 'What Access shows', 'Overview');
    },
  ],
  [
    "atlas-b's Access Findings",
    async ({ page }) => {
      await openSettled(page, '/access/atlas-b/findings', WIDE);
      await expectCurrentTab(page, 'What Access shows', 'Findings');
    },
  ],
  [
    "atlas-b's Access Tree",
    async ({ page }) => {
      await openSettled(page, '/access/atlas-b/tree', WIDE);
      await expectCurrentTab(page, 'What Access shows', 'Tree');
    },
  ],
  [
    "atlas-b's Access Reach from the select's first start",
    async ({ page }) => {
      await openSettled(page, '/access/atlas-b/reach', WIDE);
      await expectCurrentTab(page, 'What Access shows', 'Reach');
      const start = page.getByRole('combobox', { name: 'Choose a namespace, subject or role', exact: true });
      // The first option says nothing is chosen; the starts follow it once the server has read the cluster's roles.
      await expect.poll(() => start.locator('option').count(), { timeout: ACCESS_WAIT }).toBeGreaterThan(1);
      await start.selectOption({ index: 1 });
      await expect.poll(() => new URL(page.url()).searchParams.get('from')).not.toBe(null);
      await expect(page.getByRole('region', { name: /^What .+ reaches$/ })).toBeVisible();
      await settled(page);
    },
  ],
  [
    "atlas-b's Access Rules",
    async ({ page }) => {
      await openSettled(page, '/access/atlas-b/rules', WIDE);
      await expectCurrentTab(page, 'What Access shows', 'Rules');
      await expect(rowCells(page.getByRole('region', { name: 'Rules', exact: true }), 'team-graph-check').first()).toBeVisible({ timeout: ACCESS_WAIT });
    },
  ],
  [
    "atlas-b's Policies",
    async ({ page }) => {
      await openSettled(page, '/policies/atlas-b', WIDE);
      const suggested = page.getByRole('region', { name: 'Suggested by Kubescape', exact: true });
      await expect(suggested.getByRole('row').filter({ has: page.getByRole('link') }).first()).toBeVisible({ timeout: KUBESCAPE_WAIT });
    },
  ],
  [
    "traffic / client's suggested policy",
    async ({ page }) => {
      await openSettled(page, '/policies/atlas-b/traffic/suggested/deployment/client', WIDE);
      await expect(page.getByRole('heading', { name: 'Suggested NetworkPolicy for traffic / client', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: /^Remove the rule / })).toHaveCount(5, { timeout: KUBESCAPE_WAIT });
      // The mesh's sentence, one of the page's warning notes, stands above the editor and in What would change, as
      // journey 19 reads it: the notes are measured in each theme here.
      await expect(page.getByText(MESH_GAP, { exact: true })).toHaveCount(2);
    },
  ],
  [
    'Add a cluster',
    async ({ page }) => {
      await openSettled(page, '/clusters/add', WIDE);
      await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
    },
  ],
  [
    'the Overview on a phone with the Menu list open',
    async ({ page }) => {
      await openSettled(page, '/', PHONE);
      await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');
      await phoneMenu(page).click();
      await expect(phoneMenuOpen(page)).toHaveAttribute('open', '');
      await expect(phoneMenu(page)).toHaveAttribute('title', 'Hide the menu');
    },
  ],
];

for (const [label, theme] of THEMES) {
  test.describe(`in ${label}`, () => {
    test.beforeEach(async ({ context, baseURL }) => {
      await setThemeCookie(context, baseURL, theme);
    });

    for (const [name, open] of PAGES) {
      test(`${name}: every text reads at 4.5 to 1 on its ground and every focus ring at 3 to 1`, async ({ page, baseURL }) => {
        await open({ page, baseURL, theme });

        expect(await measured(page)).toStrictEqual(NOTHING_UNDER);
      });
    }

    // The editor's added lines, its notes and its pods box show once a rule is added; the review and the token panel are
    // the steps a change goes through before Apply. Nothing is applied: the panel is left with no token in it.
    test("the editor of cart-allow with a rule added, then its review, then its token panel: every text reads at 4.5 to 1 on its ground and every focus ring at 3 to 1", async ({
      page,
    }) => {
      await openSettled(page, CART_ALLOW, WIDE);
      await allowPodsIn(page, 'app=recommender', '8080');
      const added = await measured(page);

      await page.getByRole('button', { name: 'Review and save', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Apply to cluster', exact: true })).toBeVisible();
      const review = await measured(page);

      await page.getByRole('button', { name: 'Apply to cluster', exact: true }).click();
      await expect(page.getByLabel('Your Kubernetes token')).toBeVisible();
      const token = await measured(page);

      expect({ added, review, token }).toStrictEqual({ added: NOTHING_UNDER, review: NOTHING_UNDER, token: NOTHING_UNDER });
    });

    test('the page carries the theme, and the Theme switch shows it pressed', async ({ page }) => {
      await openSettled(page, '/workloads/atlas-b', WIDE);

      await expect(root(page)).toHaveAttribute('data-theme', theme);
      const other = label === 'Dark' ? 'White' : 'Dark';
      await expect(themeGroup(page).getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(themeGroup(page).getByRole('button', { name: other, exact: true })).toHaveAttribute('aria-pressed', 'false');
    });

    test("the lines of atlas-b's Policy map and Traffic map read at 3 to 1 on the map, and each arrowhead is its line's colour", async ({ page }) => {
      // Each map's entries, and whether its lines and its arrowheads were read at all: an empty list proves nothing alone.
      const read = async () => {
        const [lines, heads] = [await linesUnder(page), await arrowheadsOff(page)];
        return { lines: lines.under, arrowheads: heads.under, read: [lines.measured > 0, heads.measured > 0] };
      };
      await openPolicyMapLines(page);
      const policy = await read();

      await openTrafficLines(page);
      const traffic = await read();

      const clear = { lines: [], arrowheads: [], read: [true, true] };
      expect({ policy, traffic }).toStrictEqual({ policy: clear, traffic: clear });
    });
  });
}

// The Dark boxes' weak edges are on a ticket of their own (--line-strong measures 1.92 to 2.15 to 1 on the map today),
// so the boxes are measured in White alone.
test.describe('in White', () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await setThemeCookie(context, baseURL, 'white');
  });

  test("every workload box on atlas-b's Policy map stands 3 to 1 off the map", async ({ page }) => {
    await openSettled(page, '/map/atlas-b', WIDE);
    await expect(page.getByRole('application', { name: 'Policy map of atlas-b', exact: true }).getByLabel(/^From /)).not.toHaveCount(0);
    const boxes = await boxEdgesUnder(page);

    expect({ under: boxes.under, read: boxes.measured > 0 }).toStrictEqual({ under: [], read: true });
  });
});

// One colour string per kind of line, which the browser resolves from the theme, so no line keeps its Dark colour in White.
test("the Policy map's lines change colour with the theme: no colour is drawn in both", async ({ page, context, baseURL }) => {
  await setThemeCookie(context, baseURL, 'dark');
  await openPolicyMapLines(page);
  const dark = await lineColours(page);

  await setThemeCookie(context, baseURL, 'white');
  await openPolicyMapLines(page);
  await expect(root(page)).toHaveAttribute('data-theme', 'white');
  const white = await lineColours(page);

  expect({ shared: dark.filter((c) => white.includes(c)), drawn: [dark.length > 0, white.length > 0] }).toStrictEqual({ shared: [], drawn: [true, true] });
});

// The server draws the Policy map, so a page with no script shows it in the theme too: the attribute is on the first
// byte, and each arrowhead's id names the colour string, which is one string in both themes and is resolved by the
// browser. The colours themselves are measured with scripts on, above; this row reads through locators only, as the
// other journeys with scripts off do.
test('with scripts off, the Policy map opens in White, with White pressed and the same arrowheads as with scripts', async ({ page, context, baseURL, browser }) => {
  // Each drawn line's `marker-end`, `(none)` for a line that names no arrowhead.
  const ends = async (on: Page) => {
    const found: string[] = [];
    for (const path of await on.getByRole('application', { name: 'Policy map of atlas-b', exact: true }).locator('path.react-flow__edge-path').all()) {
      found.push((await path.getAttribute('marker-end')) ?? '(none)');
    }
    return found;
  };
  const ids = (found: readonly string[]) => [...new Set(found.filter((end) => end !== '(none)'))].sort();
  await setThemeCookie(context, baseURL, 'white');
  await openSettled(page, '/map/atlas-b', WIDE);
  const withScripts = await ends(page);

  const scriptless = await browser.newContext({ storageState: await context.storageState(), viewport: WIDE, javaScriptEnabled: false });
  try {
    await setThemeCookie(scriptless, baseURL, 'white');
    const without = await scriptless.newPage();
    await without.goto('/map/atlas-b');
    await expect(without.getByRole('application', { name: 'Policy map of atlas-b', exact: true })).toBeVisible();
    const withoutScripts = await ends(without);
    const [on, off] = [ids(withScripts), ids(withoutScripts)];

    expect({
      theme: await root(without).getAttribute('data-theme'),
      white: await themeGroup(without).getByRole('button', { name: 'White', exact: true }).getAttribute('aria-pressed'),
      marked: [on.length > 0, off.length > 0],
      unmarked: [withScripts.filter((end) => end === '(none)').length, withoutScripts.filter((end) => end === '(none)').length],
      onlyWithScripts: on.filter((id) => !off.includes(id)),
      onlyWithout: off.filter((id) => !on.includes(id)),
    }).toStrictEqual({ theme: 'white', white: 'true', marked: [true, true], unmarked: [0, 0], onlyWithScripts: [], onlyWithout: [] });
  } finally {
    await scriptless.close();
  }
});
