import { expect, test, type Locator, type Page } from '@playwright/test';
import { ACCESS_OBJECTS_MS, deleteAccessObjects, makeAccessObjects, makeSecondNamespaceObjects } from './access-objects';
import { boxOf, choose, drawnText, dropdownSummary, search, spokenTexts, statusRegions } from './frame';
import { pageWidths } from './map';
import { cellsOf, escaped, linesOf, rowCells } from './tables';
import { sidesInWindow, viewsColumn } from './views-menu';

// Who may do what in atlas-b: its Roles, ClusterRoles, RoleBindings and ClusterRoleBindings, checked against Krane's
// risk rules. The example objects of access-objects.ts give atlas-b, in the namespace access-example, a service account
// bound cluster-wide to every verb on every resource (wide, which wide-client runs as), a service account no binding
// names (unbound, which unbound-client runs as), a Role that reads secrets bound to a group and to two users whose names
// the page must show as their characters, the same Role under the name the battery's allow list hides from Krane's rule
// for secrets, and a binding to a Role that does not exist. A second namespace, access-example-two, holds a Role that reads
// secrets bound to one user, so a choice of one namespace has a row of the other to leave out. The battery's custom rules
// (e2e/values.template.yaml) add a rule written as a graph query and turn off Krane's rule for namespaces with many
// subjects. The objects are made before the tests that read them and deleted after them, pass or fail, so the journeys
// before this one count atlas-b as it was.
//
// A subject's kind and its name are read with one space between them, as a screen reader reads the text: the kind
// drawn apart from the name by its look alone would be read as one word with it.

/**
 * How long a page waits for the first row it reads: the objects are in place before the first test, the reader's watch
 * hands each event over at once, the store makes its snapshot 250 ms after the first event of a burst
 * (src/server/sources/direct.ts), the rules are evaluated once for that snapshot, and the page renders again at most
 * every 2 s (src/components/frame/LiveStatus.tsx).
 */
const FIRST_READ = 60_000;

// The longest wait, with the time a test of this file takes besides it.
test.describe.configure({ timeout: FIRST_READ + 60_000 });

/** The narrowest window the pages are made for, as tall as a small phone held upright. */
const NARROW = { width: 320, height: 640 };

/** The narrowest window, as short as the smallest phone: every Access page with a drawing is taller, so the page scrolls. */
const SHORT_PHONE = { width: 320, height: 480 };

/** The rules whose blocks the tests read, by their ids in Krane's file. */
const CLUSTER_WIDE = 'subjects-with-open-cluster-wide-access';
const SECRETS = 'risky-get-secrets';
const MISSING_ROLES = 'subjects-with-non-existing-roles';

/** The tabs of the Access page, each with the address its link opens, in the tab list's order. */
const TABS = [
  ['Overview', '/access/atlas-b'],
  ['Findings', '/access/atlas-b/findings'],
  ['Tree', '/access/atlas-b/tree'],
  ['Reach', '/access/atlas-b/reach'],
  ['Rules', '/access/atlas-b/rules'],
] as const;

/** The Findings tab with the search that keeps the example objects' rows and leaves out the rows of kind's own bindings. */
const FINDINGS = '/access/atlas-b/findings?q=access-example';

/** Reach, started from the account bound cluster-wide. */
const REACH_FROM_WIDE = '/access/atlas-b/reach?from=ServiceAccount%3Aaccess-example%2Fwide';

/** What a group's row says of its members, which netatlas cannot see. */
const GROUP_NOTE = "A group's members are kept by your identity provider, which netatlas does not read.";

/** The Tree's sentence for the group's one line: the namespace, the subject, what it may do, and the Role that grants it. */
const AUDITORS_READBACK = 'Namespace access-example lets Group access-example:auditors get secrets (core), through Role access-example / secret-reader.';

/** The tab list of the Access page. */
const accessTabs = (page: Page) => page.getByRole('navigation', { name: 'What Access shows', exact: true });

/** The menu's link to Access. */
const accessInMenu = (page: Page) => viewsColumn(page).getByRole('link', { name: 'Access', exact: true });

/** A rule's table: the box that scrolls it carries the rule's id. */
const block = (page: Page, id: string) => page.getByRole('region', { name: `Subjects of ${id}`, exact: true });

/** Every rule's table on the page. */
const blocks = (page: Page) => page.getByRole('region', { name: /^Subjects of / });

/**
 * The row of a rule's table whose Subject cell reads the subject's kind, a space, its name, then its notes, and nothing
 * else. A filter's inner locator is read inside each row, so it starts at the page.
 */
const subjectRow = (page: Page, table: Locator, kind: string, name: string, ...notes: string[]) =>
  table.getByRole('row').filter({ has: page.getByRole('rowheader').filter({ hasText: linesOf(`${kind} ${name}`, ...notes) }) });

/** The rows of a rule's table: each starts with its Subject cell, a row header, which the head row does not hold. */
const bodyRows = (page: Page, table: Locator) => table.getByRole('row').filter({ has: page.getByRole('rowheader') });

/**
 * Checks that the table holds one such row, and its Role and Namespaces cells, the two after its Subject. What a row of a
 * service account says after them, the workloads that run as it, is read where a test needs it.
 */
async function expectRow(row: Locator, role: string, namespaces: string): Promise<void> {
  await expect(row).toHaveCount(1);
  await expect(cellsOf(row).nth(1)).toHaveText(role);
  await expect(cellsOf(row).nth(2)).toHaveText(namespaces);
}

/** The row of the account bound cluster-wide in the block of the rule for cluster-wide access. */
const wideRow = (page: Page) => subjectRow(page, block(page, CLUSTER_WIDE), 'ServiceAccount', 'access-example / wide');

/** The Findings tab once it lists the example objects: the account bound cluster-wide is what every test of it reads first. */
async function openFindings(page: Page, path = FINDINGS): Promise<void> {
  await page.goto(path);
  await expect(wideRow(page)).toHaveCount(1, { timeout: FIRST_READ });
}

/**
 * Opens a page without scripts once it shows `ready`. Such a page is never drawn again by itself, so it is loaded again
 * until the server has read the example objects; once read, the first load shows them.
 */
async function openWithoutScripts(page: Page, path: string, ready: Locator): Promise<void> {
  await expect
    .poll(
      async () => {
        await page.goto(path);
        return ready.count();
      },
      { timeout: FIRST_READ },
    )
    .toBe(1);
}

/** Where the page is, as its address's own parameter reads it, whatever the form or the link wrote it as. */
const param = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);

/**
 * A leaf of the Tree: a button inside the list item of a subject, whose words start with the subject's kind, a space and
 * its name. A namespace's item starts with the namespace and a role's with the role, so the subject's own item is the
 * one found.
 */
const treeLeaf = (page: Page, kind: string, name: string, leaf: string) =>
  page
    .getByRole('main')
    .getByRole('listitem')
    .filter({ hasText: new RegExp(`^\\s*${escaped(`${kind} ${name}`)}`) })
    .getByRole('button', { name: leaf, exact: true });

/** The Tree's leaves that read as pressed: the chosen line's alone. */
const pressedLeaves = (page: Page) => page.getByRole('main').getByRole('button', { pressed: true });

/** The status region of the Tree, which reads the chosen line back, so a screen reader announces each change of it. */
const treeStatus = (page: Page) => page.getByRole('main').getByRole('status');

/** The name under which a test marks the window or an element, to tell later whether the page still holds the same one. */
const MARK = 'accessJourneyMark';

/** Marks the document the window shows: a new document, which a full page load makes, holds no mark. */
const markDocument = (page: Page) =>
  page.evaluate((mark) => {
    Reflect.set(window, mark, 'the same document');
  }, MARK);

/** Whether the window still shows the marked document, and whether the element has the keyboard's focus. */
const placeOf = (target: Locator) =>
  target.evaluate(
    (element, mark) => ({
      document: String(Reflect.get(window, mark) ?? 'a new document'),
      focus: element === document.activeElement ? 'on it' : `on ${document.activeElement?.tagName.toLowerCase() ?? 'nothing'}`,
    }),
    MARK,
  );

/**
 * One finger's swipe, sent as touch events through the browser's protocol: it touches at `from`, moves by `by` in 16 equal
 * steps, and lifts. A negative `by.x` moves it left and a positive `by.y` moves it down. A finger that leaves the window
 * is no longer on the page, so every point of the way must lie inside it; a swipe that would leave it stops the row here.
 */
async function swipeWithOneFinger(page: Page, from: { readonly x: number; readonly y: number }, by: { readonly x: number; readonly y: number }): Promise<void> {
  const steps = 16;
  const screen = page.viewportSize() ?? { width: 0, height: 0 };
  const end = { x: from.x + by.x, y: from.y + by.y };
  const inside = (p: { x: number; y: number }) => p.x >= 0 && p.x < screen.width && p.y >= 0 && p.y < screen.height;
  if (!inside(from) || !inside(end)) throw new Error(`the swipe from ${from.x}, ${from.y} to ${end.x}, ${end.y} leaves the ${screen.width} by ${screen.height} window`);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
    for (let step = 1; step <= steps; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (by.x * step) / steps, y: from.y + (by.y * step) / steps }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach();
  }
}

/** Whether the window is scrolled down from the page's top. */
const windowPlace = (page: Page) => page.evaluate(() => (window.scrollY > 0 ? 'below the top' : 'at the top'));

/**
 * The namespaces the Tree shows, in its order: the words of each item of its outer list, before the list nested in it.
 * The outer list is the one whose items hold the leaves, the buttons of the form field `line` the Tree sends, so no other
 * list of the page is read.
 */
const treeNamespaces = (page: Page): Promise<string[]> =>
  page.getByRole('main').evaluate((main) => {
    const outermost = (leaf: Element): Element | null => {
      let item = leaf.closest('li');
      for (let up = item?.parentElement?.closest('li'); up; up = up.parentElement?.closest('li')) item = up;
      return item;
    };
    const items = [...new Set([...main.querySelectorAll('button[name="line"]')].map(outermost))];
    return items.map((item) =>
      [...(item?.childNodes ?? [])]
        .filter((node) => !(node instanceof HTMLUListElement || node instanceof HTMLOListElement))
        .map((node) => node.textContent ?? '')
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
  });

/** Reach's choice of where to start. */
const reachStart = (page: Page) => page.getByRole('combobox', { name: 'Choose a namespace, subject or role', exact: true });

/** Reach's drawing from one start, named for what it shows. */
const reachOf = (page: Page, start: string) => page.getByRole('region', { name: `What ${start} reaches`, exact: true });

/** A box of the drawing, found by its words as drawn. */
const node = (drawing: Locator, text: string) => drawing.getByText(text, { exact: true }).filter({ visible: true });

/** The list Reach shows with nothing chosen. */
const nothingBinds = (page: Page) => page.getByRole('region', { name: 'The subjects and roles nothing binds', exact: true });

/** The line of that list naming the account unbound-client runs as. */
const unboundLine = (page: Page) => nothingBinds(page).getByRole('listitem').filter({ hasText: linesOf('ServiceAccount access-example / unbound') });

/** Reach's address for a start, as the select writes it. */
const reachFrom = (start: string) => `/access/atlas-b/reach?${new URLSearchParams({ from: start }).toString()}`;

/** Whether the element has the keyboard's focus now. */
const isFocused = (target: Locator) => target.evaluate((element) => element === document.activeElement);

/** The table of one cluster's workloads, as journey 31 reads it. */
const workloads = (page: Page) => page.getByRole('region', { name: 'Workloads of atlas-b', exact: true });

/**
 * At a narrow window, the box's content is wider than the box, while the box lies inside the window and the page is as
 * wide as the window.
 */
async function expectWiderThanItsBox(page: Page, box: Locator): Promise<void> {
  await expect
    .poll(async () => ({
      content: await box.evaluate((e) => (e.scrollWidth > e.clientWidth ? 'wider than its box' : `${e.scrollWidth} px in a box of ${e.clientWidth} px`)),
      box: await sidesInWindow(box),
      widths: await pageWidths(page),
    }))
    .toStrictEqual({ content: 'wider than its box', box: { left: 'inside', right: 'inside' }, widths: [NARROW.width, NARROW.width] });
}

/** As expectWiderThanItsBox, and a scroll of the box moves the box alone. */
async function expectScrollsInsideItsBox(page: Page, box: Locator): Promise<void> {
  await expectWiderThanItsBox(page, box);
  // To the content's end, however far it reaches past the box.
  const scrolled = await box.evaluate((e) => {
    e.scrollLeft = e.scrollWidth;
    return e.scrollLeft > 0 ? 'scrolled' : 'did not scroll';
  });
  expect({ scrolled, page: await page.evaluate(() => window.scrollX) }).toStrictEqual({ scrolled: 'scrolled', page: 0 });
}

test('Access asks for a cluster, and the menu marks Access as the current page', async ({ page }) => {
  await page.goto('/access');
  await expect(page.getByText('Choose a cluster to see its Roles and bindings.', { exact: true })).toBeVisible();
  await expect(accessInMenu(page)).toHaveAttribute('aria-current', 'page');
});

// The tabs are links, so each is an address of its own and works without scripts.
test('each tab of Access is a page of its own, marked as the current tab, with Access the current page of the menu', async ({ page }) => {
  await page.goto('/access/atlas-b');
  await expect(accessTabs(page).getByRole('link')).toHaveText(TABS.map(([name]) => name));
  for (const [name, path] of TABS) {
    await accessTabs(page).getByRole('link', { name, exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe(path);
    await expect(accessTabs(page).getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(accessTabs(page).locator('[aria-current="page"]')).toHaveCount(1);
    await expect(accessInMenu(page)).toHaveAttribute('aria-current', 'page');
  }
});

// The battery's custom rules write a rule as a graph query and turn Krane's rule for namespaces with many subjects off.
// Krane's rule for PodSecurityPolicy is not evaluated, since Kubernetes no longer has PodSecurityPolicy.
test('the Rules tab lists each rule with its grade, whether it is on, where it comes from, and why netatlas did not evaluate it', async ({ page }) => {
  await page.goto('/access/atlas-b/rules');
  const rules = page.getByRole('region', { name: 'Rules', exact: true });
  await expect(rowCells(rules, 'team-graph-check')).toHaveText(
    ['team-graph-check', 'warning', 'on', "this install's custom rules", 'netatlas does not run graph queries or Ruby, so it did not evaluate team-graph-check.'],
    { timeout: FIRST_READ },
  );
  await expect(rowCells(rules, 'subjects-with-privileged-psp-not-scoped-to-ns')).toHaveText([
    'subjects-with-privileged-psp-not-scoped-to-ns',
    'danger',
    'on',
    "Krane's file",
    'PodSecurityPolicy was removed in Kubernetes 1.25.',
  ]);
  await expect(rowCells(rules, 'namespaces-with-many-subjects')).toHaveText([
    'namespaces-with-many-subjects',
    'info',
    'off',
    "Krane's file, changed by this install's custom rules",
    "This install's custom rules turn it off.",
  ]);
});

test.describe("atlas-b's Roles and bindings, with the example objects", () => {
  test.beforeAll(() => {
    // The objects may first have to go: a run stopped before its afterAll.
    test.setTimeout(ACCESS_OBJECTS_MS + 30_000);
    deleteAccessObjects();
    makeAccessObjects();
    makeSecondNamespaceObjects();
  });

  test.afterAll(() => {
    test.setTimeout(ACCESS_OBJECTS_MS);
    deleteAccessObjects();
  });

  test('the Overview counts the rules by grade, names the subjects with the most danger rules, and credits Krane', async ({ page }) => {
    await page.goto('/access/atlas-b');
    // The account is bound cluster-wide to every verb on every resource, so every danger rule that reads a role names it.
    const most = page.getByRole('region', { name: 'Subjects with the most danger rules', exact: true });
    await expect(most.getByRole('listitem').filter({ hasText: new RegExp(`^\\s*${escaped('ServiceAccount access-example / wide')}\\s*\\d+ danger\\s*$`) })).toHaveCount(1, {
      timeout: FIRST_READ,
    });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Access');
    await expect(page.getByText("Who may do what in atlas-b: its Roles and bindings, checked against Krane's risk rules.", { exact: true })).toBeVisible();
    await expect(accessTabs(page).getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
    // Each card: its grade as its term, then its count and the word under it.
    const grades = ['danger', 'warning', 'info', 'passed'];
    const terms = page.getByRole('main').getByRole('term');
    await expect(terms).toHaveText(grades);
    for (const grade of grades) {
      await expect(terms.filter({ hasText: new RegExp(`^${grade}$`) }).locator('xpath=..').getByRole('definition')).toHaveText([/^\d+$/, 'rules']);
    }
    await expect(page.getByRole('link', { name: 'Rules from Krane, Apache License 2.0.', exact: true })).toHaveAttribute('href', 'https://github.com/appvia/krane');
  });

  test("Findings names the account bound cluster-wide with the workload that runs as it, the group, the users as written, what the allow list hides, and the binding to a missing Role", async ({
    page,
  }) => {
    await openFindings(page);
    const wide = block(page, CLUSTER_WIDE);
    await expectRow(wideRow(page), 'ClusterRole access-example-wide', 'every namespace');
    await expect(wide.getByText('Workloads that run as it', { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(wide.getByRole('link', { name: 'access-example / wide-client', exact: true })).toHaveAttribute('href', '/workloads/atlas-b/access-example/Deployment/wide-client/access');

    const secrets = block(page, SECRETS);
    await expectRow(subjectRow(page, secrets, 'Group', 'access-example:auditors', GROUP_NOTE), 'Role access-example / secret-reader', 'access-example');
    // The name holds markup, which the row shows as its characters: no element is made of it.
    const markup = subjectRow(page, secrets, 'User', '<b>access-example-user</b>');
    await expectRow(markup, 'Role access-example / secret-reader', 'access-example');
    await expect(markup.locator('b')).toHaveCount(0);
    // The control that turns the text after it right to left is shown as the replacement character, so the name reads as written.
    await expectRow(subjectRow(page, secrets, 'User', 'access-example-�resu'), 'Role access-example / secret-reader', 'access-example');
    // The allow list hides the Role allowed-secret-reader from this rule: no row names it, and the block says one is hidden.
    await expect(secrets.getByText(/allowed-secret-reader/)).toHaveCount(0);
    await expect(secrets.locator('xpath=ancestor::section[1]').getByText('The allow list hides 1 row of this rule.', { exact: true })).toBeVisible();

    await expectRow(subjectRow(page, block(page, MISSING_ROLES), 'ServiceAccount', 'access-example / wide'), 'Role access-example / no-such-role', 'access-example');
  });

  // Each filter starts from the example objects' rows, so what it leaves is its own doing. The form sends every field, so
  // the address is read for the filter's own field only.
  test('Grade danger keeps the rule for cluster-wide access and leaves out the rule for secrets, a warning', async ({ page }) => {
    await openFindings(page);
    // Seen before the filter, so its absence after it is the filter's doing.
    await expect(block(page, SECRETS)).toHaveCount(1);
    await choose(page, 'Grade', 'danger');
    await expect(page).toHaveURL(/[?&]grade=danger(&|$)/);
    await expect(dropdownSummary(page, /^Grade: danger$/)).toHaveCount(1);
    await expect(block(page, SECRETS)).toHaveCount(0);
    await expect(wideRow(page)).toHaveCount(1);
  });

  test("Subject kind Group keeps the group's row alone in the rule for secrets", async ({ page }) => {
    await openFindings(page);
    const secrets = block(page, SECRETS);
    // A user's row, seen before the filter.
    await expect(subjectRow(page, secrets, 'User', '<b>access-example-user</b>')).toHaveCount(1);
    await choose(page, 'Subject kind', 'Group');
    await expect(page).toHaveURL(/[?&]kind=Group(&|$)/);
    await expect(dropdownSummary(page, /^Subject kind: Group$/)).toHaveCount(1);
    await expect(bodyRows(page, secrets)).toHaveCount(1);
    await expect(subjectRow(page, secrets, 'Group', 'access-example:auditors', GROUP_NOTE)).toHaveCount(1);
  });

  // A grant in every namespace is a grant in the chosen one too, so the filter keeps it.
  test('Namespaces access-example-two keeps its own row and the row bound in every namespace, and leaves out the rows of access-example', async ({ page }) => {
    await openFindings(page);
    const secrets = block(page, SECRETS);
    const auditors = subjectRow(page, secrets, 'Group', 'access-example:auditors', GROUP_NOTE);
    const secondReader = subjectRow(page, secrets, 'User', 'access-example-two-reader');
    // Both seen before the filter, so what goes is the filter's doing.
    await expect(secondReader).toHaveCount(1, { timeout: FIRST_READ });
    await expect(auditors).toHaveCount(1);
    await dropdownSummary(page, /^Namespaces$/).click();
    await page.getByRole('group', { name: 'Namespaces', exact: true }).getByRole('checkbox', { name: 'access-example-two', exact: true }).check();
    await expect(page).toHaveURL(/[?&]ns=access-example-two(&|$)/);
    await expect(dropdownSummary(page, /^Namespaces: access-example-two$/)).toHaveCount(1);
    await expect(auditors).toHaveCount(0);
    await expectRow(secondReader, 'Role access-example-two / secret-reader', 'access-example-two');
    await expectRow(wideRow(page), 'ClusterRole access-example-wide', 'every namespace');
  });

  test('a search that matches no finding says so', async ({ page }) => {
    await openFindings(page);
    await search(page).fill('nothing-matches');
    await search(page).press('Enter');
    await expect(page).toHaveURL(/[?&]q=nothing-matches(&|$)/);
    await expect(drawnText(page, 'No finding matches these filters.')).toBeVisible();
    await expect(blocks(page)).toHaveCount(0);
  });

  // The tab counts the rows it matched, which it knows, so with none left its region speaks the table's own sentence, a
  // second after the search.
  test('after a search that matches no finding, a screen reader hears that no finding matches', async ({ page }) => {
    await openFindings(page);
    await search(page).fill('nothing-matches');
    await search(page).press('Enter');
    await expect(page).toHaveURL(/[?&]q=nothing-matches(&|$)/);
    await expect(blocks(page)).toHaveCount(0);
    await expect.poll(() => spokenTexts(statusRegions(page))).toStrictEqual(['No finding matches these filters.']);
  });

  // The first leaf is chosen while the address names none, and it is under every namespace, so this one starts unpressed,
  // and the status region already reads the first leaf back. A press changes the page in place: a full page load would
  // put the focus back at the page's start, and a status region made by the press would announce nothing.
  test('a leaf of the Tree pressed with the keyboard is chosen in place: it keeps the focus, is the one leaf pressed, and the status region reads it back', async ({
    page,
  }) => {
    await page.goto('/access/atlas-b/tree');
    const leaf = treeLeaf(page, 'Group', 'access-example:auditors', 'get secrets (core)');
    await expect(leaf).toHaveAttribute('aria-pressed', 'false', { timeout: FIRST_READ });
    // The leaf is a submit button of the Tree's form: the address carries the line it sends.
    await expect(leaf).toHaveAttribute('value', /./);
    const line = await leaf.getAttribute('value');
    await expect(treeStatus(page)).toHaveCount(1);
    await treeStatus(page).evaluate((region, mark) => {
      Reflect.set(region, mark, 'there before the press');
    }, MARK);
    await leaf.focus();
    await markDocument(page);
    await page.keyboard.press('Enter');
    await expect(leaf).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => param(page, 'line')).toBe(line);
    await expect(treeStatus(page)).toHaveText(AUDITORS_READBACK);
    await expect
      .poll(async () => ({
        ...(await placeOf(leaf)),
        status: await treeStatus(page).evaluate((region, mark) => String(Reflect.get(region, mark) ?? 'made by the press'), MARK),
      }))
      .toStrictEqual({ document: 'the same document', focus: 'on it', status: 'there before the press' });
    await expect(pressedLeaves(page)).toHaveCount(1);
  });

  // What is granted in every namespace is granted in the chosen one too, so its lines stay beside the chosen namespace's.
  test("the Tree's Namespaces filter keeps the lines of every namespace and of access-example, and no other namespace", async ({ page }) => {
    await page.goto('/access/atlas-b/tree');
    await expect(treeLeaf(page, 'Group', 'access-example:auditors', 'get secrets (core)')).toHaveCount(1, { timeout: FIRST_READ });
    // Before the filter the Tree also holds the namespace of kind's own RoleBindings, so what the filter leaves is its doing.
    expect(await treeNamespaces(page)).toContain('kube-system');
    await dropdownSummary(page, /^Namespaces$/).click();
    await page.getByRole('group', { name: 'Namespaces', exact: true }).getByRole('checkbox', { name: 'access-example', exact: true }).check();
    await expect(page).toHaveURL(/[?&]ns=access-example(&|$)/);
    await expect.poll(() => treeNamespaces(page)).toStrictEqual(['every namespace', 'access-example']);
  });

  test('with nothing chosen, Reach lists the service account a workload runs as that no binding names', async ({ page }) => {
    await page.goto('/access/atlas-b/reach');
    await expect(unboundLine(page)).toHaveCount(1, { timeout: FIRST_READ });
    await expect(nothingBinds(page).getByText('Roles Kubernetes or a cloud provider made are left out.', { exact: true })).toBeVisible();
  });

  // The account's roles, what they grant, then where: the Role allowed-secret-reader in access-example, the ClusterRole
  // in every namespace. One step shows its roles alone.
  test('choosing the account bound cluster-wide draws what it reaches, and one step keeps its roles alone', async ({ page }) => {
    await page.goto('/access/atlas-b/reach');
    await expect(unboundLine(page)).toHaveCount(1, { timeout: FIRST_READ });
    await reachStart(page).selectOption({ label: 'ServiceAccount access-example / wide' });
    await expect.poll(() => param(page, 'from')).toBe('ServiceAccount:access-example/wide');
    const drawing = reachOf(page, 'ServiceAccount access-example / wide');
    for (const text of ['ClusterRole access-example-wide', 'Role access-example / allowed-secret-reader', '* * (*)', 'every namespace']) {
      await expect(node(drawing, text)).toHaveCount(1);
    }
    // The namespace the Role grants in, written as the select writes it, and a link that starts the drawing from it. Its
    // name is the box's whole text, however the box breaks it into lines.
    await expect(drawing.getByRole('link', { name: 'Namespace access-example', exact: true })).toHaveCount(1);

    const one = page.getByRole('group', { name: 'Steps', exact: true }).getByRole('button', { name: '1', exact: true });
    await one.click();
    await expect.poll(() => param(page, 'steps')).toBe('1');
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    // The roles are drawn, so what is gone is the step's doing.
    await expect(node(drawing, 'ClusterRole access-example-wide')).toHaveCount(1);
    await expect(node(drawing, '* * (*)')).toHaveCount(0);
  });

  // A choice changes the page in place: a full page load would open the new page at its top with the focus on nothing,
  // and a keyboard user would have to come back to the select for each next choice. What an arrow key does to a closed
  // select differs between systems (on macOS it opens the list), so the choice is made by selectOption, which sends the
  // select the same input and change events a choice does, and leaves the focus where it is. The second choice proves the
  // select still chooses after a change in place.
  test("a choice in Reach's select redraws in place, twice: the same document, the select keeps the focus, the drawing shows the new start, and the page stays below its top", async ({
    page,
  }) => {
    await page.setViewportSize(SHORT_PHONE);
    await page.goto(reachFrom('Namespace:access-example-two'));
    const second = reachOf(page, 'Namespace access-example-two');
    const first = reachOf(page, 'Namespace access-example');
    await expect(second).toHaveCount(1, { timeout: FIRST_READ });
    await reachStart(page).focus();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await markDocument(page);
    const kept = { document: 'the same document', focus: 'on it', window: 'below the top' };
    const placeNow = async () => ({ ...(await placeOf(reachStart(page))), window: await windowPlace(page) });
    expect(await placeNow()).toStrictEqual(kept);

    // From the smaller drawing to the larger one first, so the page does not shrink under the window's place.
    await reachStart(page).selectOption({ label: 'Namespace access-example' });
    await expect(first).toHaveCount(1);
    await expect(second).toHaveCount(0);
    await expect.poll(placeNow).toStrictEqual(kept);

    await reachStart(page).selectOption({ label: 'Namespace access-example-two' });
    await expect(second).toHaveCount(1);
    await expect(first).toHaveCount(0);
    await expect.poll(placeNow).toStrictEqual(kept);
  });

  // The element after the drawing takes the focus: the next Tab goes on from there, and Enter there does not leave the app.
  test('Skip the drawing moves the focus past the drawing, to the first thing after it inside the app', async ({ page }) => {
    await page.goto(REACH_FROM_WIDE);
    const drawing = reachOf(page, 'ServiceAccount access-example / wide');
    await expect(drawing.getByRole('link', { name: 'ClusterRole access-example-wide', exact: true })).toHaveCount(1, { timeout: FIRST_READ });
    await page.getByRole('link', { name: 'Skip the drawing', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect
      .poll(() =>
        drawing.evaluate((box) => {
          const focused = document.activeElement;
          if (focused === null || focused === document.body) return { id: '', place: 'nothing has the focus', leaves: '' };
          const place = box.contains(focused)
            ? 'inside the drawing'
            : box.compareDocumentPosition(focused) & Node.DOCUMENT_POSITION_FOLLOWING
              ? 'after the drawing'
              : 'before the drawing';
          return { id: focused.id, place, leaves: focused.closest('a[target="_blank"], a[href^="http"]') === null ? 'stays in the app' : 'a link out of the app' };
        }),
      )
      .toStrictEqual({ id: 'after-drawing', place: 'after the drawing', leaves: 'stays in the app' });
  });

  // Each box that is a namespace, subject or role is a link that starts the drawing from it. Each Tab from Skip the
  // drawing stays inside the drawing until it reaches the role.
  test("from Skip the drawing the keyboard reaches the ClusterRole's box, and Enter starts Reach from it", async ({ page }) => {
    await page.goto(REACH_FROM_WIDE);
    const drawing = reachOf(page, 'ServiceAccount access-example / wide');
    const role = drawing.getByRole('link', { name: 'ClusterRole access-example-wide', exact: true });
    await expect(role).toHaveCount(1, { timeout: FIRST_READ });
    await page.getByRole('link', { name: 'Skip the drawing', exact: true }).focus();
    // At most one Tab per place in the drawing the keyboard can stop at, the drawing's own box among them.
    const stops = await drawing.evaluate((box) => box.querySelectorAll('a[href], button, [tabindex]:not([tabindex="-1"])').length + 1);
    for (let tab = 0; tab < stops && !(await isFocused(role)); tab += 1) {
      await page.keyboard.press('Tab');
      expect(await drawing.evaluate((box) => (box.contains(document.activeElement) ? 'inside the drawing' : (document.activeElement?.textContent ?? 'nothing')))).toBe(
        'inside the drawing',
      );
    }
    await expect(role).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => param(page, 'from')).toBe('ClusterRole:access-example-wide');
    await expect(reachOf(page, 'ClusterRole access-example-wide')).toBeVisible();
  });

  test('Workloads names the account each example workload runs as, in its list, its card and its Access tab', async ({ page }) => {
    await page.goto('/workloads/atlas-b?ns=access-example');
    // Runs as is the cell after Pods, as journey 31 reads the header.
    await expect(rowCells(workloads(page), 'wide-client').nth(3)).toHaveText('wide', { timeout: FIRST_READ });
    await expect(rowCells(workloads(page), 'unbound-client').nth(3)).toHaveText('unbound');

    await workloads(page).getByRole('link', { name: 'wide-client', exact: true }).click();
    await expect(page).toHaveURL(/\/workloads\/atlas-b\/access-example\/Deployment\/wide-client$/);
    // The card's term, then its value; it has no note.
    const card = page.getByRole('main').getByRole('term').filter({ hasText: /^Runs as$/ }).locator('xpath=..');
    await expect(card.getByRole('definition')).toHaveText(['wide']);

    const tabs = page.getByRole('navigation', { name: 'What wide-client shows', exact: true });
    await expect(tabs.getByRole('link').last()).toHaveText('Access');
    await tabs.getByRole('link', { name: 'Access', exact: true }).click();
    await expect(page).toHaveURL(/\/workloads\/atlas-b\/access-example\/Deployment\/wide-client\/access$/);
    await expect(tabs.getByRole('link', { name: 'Access', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('Runs as ServiceAccount access-example / wide', { exact: true })).toBeVisible();
    await expectRow(wideRow(page), 'ClusterRole access-example-wide', 'every namespace');
  });

  // unbound is named by no binding, and the battery's custom rules turn off the one rule that names the built-in groups
  // every service account belongs to. The battery's allow list holds a role's name, so the sentence says that the allow
  // list may hide a rule that names it.
  test("the Access tab of a workload whose account no rule names says so, apart from what the allow list hides", async ({ page }) => {
    await page.goto('/workloads/atlas-b/access-example/Deployment/unbound-client/access');
    await expect(
      page.getByText("No rule of Krane's names ServiceAccount access-example / unbound or a group it belongs to, apart from what this install's allow list hides.", {
        exact: true,
      }),
    ).toBeVisible({
      timeout: FIRST_READ,
    });
    await expect(page.getByText('Runs as ServiceAccount access-example / unbound', { exact: true })).toBeVisible();
    await expect(blocks(page)).toHaveCount(0);
  });

  test('at 320 by 640 the table of the rule for secrets scrolls sideways inside its box, and the page does not', async ({ page }) => {
    await page.setViewportSize(NARROW);
    await openFindings(page);
    await expectScrollsInsideItsBox(page, block(page, SECRETS));
  });

  // Each page waits until it is drawn, the Overview first until it shows that the example objects were read, so the
  // pages after it, read from the same store, hold them too. Then each is measured: none may force a width of its own.
  test("at 320 by 640 the Overview, the Tree, the Rules tab and a workload's Access tab are as wide as the window", async ({ page }) => {
    await page.setViewportSize(NARROW);
    const pages: readonly (readonly [string, (page: Page) => Locator])[] = [
      ['/access/atlas-b', (p) => p.getByRole('region', { name: 'Subjects with the most danger rules', exact: true }).getByRole('listitem').filter({ hasText: 'access-example / wide' })],
      ['/access/atlas-b/tree', (p) => p.getByRole('main').getByRole('button', { name: 'get secrets (core)', exact: true }).first()],
      ['/access/atlas-b/rules', (p) => rowCells(p.getByRole('region', { name: 'Rules', exact: true }), 'team-graph-check').first()],
      ['/workloads/atlas-b/access-example/Deployment/wide-client/access', (p) => p.getByText('Runs as ServiceAccount access-example / wide', { exact: true })],
    ];
    for (const [path, ready] of pages) {
      await page.goto(path);
      await expect(ready(page)).toHaveCount(1, { timeout: FIRST_READ });
      await expect.poll(() => pageWidths(page), { message: path }).toStrictEqual([NARROW.width, NARROW.width]);
    }
  });

  // Each swipe is sent as the touch events of one finger (it touches, moves in 16 equal steps, and lifts), so the browser
  // decides what it scrolls by the page's touch rules, as it does for a finger: where the page allows no pan, nothing
  // moves. Chromium's scroll gesture command is not used: in Linux's headless Chromium it scrolls nothing at all, not even
  // a plain box that scrolls. Nothing in this row scrolls the drawing by script.
  test.describe('on a phone, by touch', () => {
    test.use({ viewport: NARROW, hasTouch: true });

    test("a swipe across Reach's drawing scrolls the drawing sideways, and a swipe down over it scrolls the page", async ({ page }) => {
      await page.goto(REACH_FROM_WIDE);
      const drawing = reachOf(page, 'ServiceAccount access-example / wide');
      await expect(node(drawing, 'ClusterRole access-example-wide')).toHaveCount(1, { timeout: FIRST_READ });
      await expectWiderThanItsBox(page, drawing);
      // The page, not the drawing, scrolled so the drawing's top is 100 px under the window's top: the page is then below
      // its own top, so a swipe down has room to move it back.
      await drawing.evaluate((box) => window.scrollBy(0, box.getBoundingClientRect().top - 100));
      const box = await boxOf(drawing);
      const top = Math.max(box.y, 0);
      // Near the drawing's right side, so the finger moving left stays on the screen, and halfway down what shows of it.
      const start = { x: Math.round(box.x + box.width - 24), y: Math.round(top + (Math.min(box.y + box.height, NARROW.height) - top) / 2) };
      const scrolls = () => drawing.evaluate((e) => ({ drawing: e.scrollLeft, pageX: window.scrollX, pageY: window.scrollY }));
      const before = await scrolls();
      expect({
        hit: await drawing.evaluate((e, { x, y }) => (e.contains(document.elementFromPoint(x, y)) ? 'on the drawing' : 'beside the drawing'), start),
        drawing: before.drawing === 0 ? 'at its start' : `${before.drawing} px in`,
        page: before.pageY > 0 ? 'below its top' : 'at its top',
      }).toStrictEqual({ hit: 'on the drawing', drawing: 'at its start', page: 'below its top' });

      // The finger moves left, which scrolls what is under it toward its right end.
      await swipeWithOneFinger(page, start, { x: -160, y: 0 });
      await expect
        .poll(async () => {
          const now = await scrolls();
          return { drawing: now.drawing > 0 ? 'scrolled sideways' : 'at its start', pageX: now.pageX, pageY: now.pageY === before.pageY ? 'where it was' : `moved to ${now.pageY}` };
        })
        .toStrictEqual({ drawing: 'scrolled sideways', pageX: 0, pageY: 'where it was' });

      // The finger moves down, which scrolls the page back toward its top.
      await swipeWithOneFinger(page, start, { x: 0, y: 120 });
      await expect.poll(async () => ((await scrolls()).pageY < before.pageY ? 'moved toward its top' : 'where it was')).toBe('moved toward its top');
    });
  });

  // Without scripts a choice sends nothing, so the page offers a button that sends the form, and the server draws what it
  // asks for.
  test.describe('without scripts', () => {
    test.use({ javaScriptEnabled: false });

    test('the Filter button sends the chosen grade, and the blocks follow it', async ({ page }) => {
      await openWithoutScripts(page, FINDINGS, wideRow(page));
      await expect(block(page, SECRETS)).toHaveCount(1);
      await choose(page, 'Grade', 'danger');
      await page.getByRole('button', { name: 'Filter', exact: true }).click();
      await expect(page).toHaveURL(/[?&]grade=danger(&|$)/);
      await expect(block(page, SECRETS)).toHaveCount(0);
      await expect(wideRow(page)).toHaveCount(1);
    });

    test('a press on a leaf of the Tree loads its line and reads it back', async ({ page }) => {
      const leaf = treeLeaf(page, 'Group', 'access-example:auditors', 'get secrets (core)');
      await openWithoutScripts(page, '/access/atlas-b/tree', leaf);
      await expect(leaf).toHaveAttribute('aria-pressed', 'false');
      await expect(leaf).toHaveAttribute('value', /./);
      const line = await leaf.getAttribute('value');
      await leaf.click();
      await expect.poll(() => param(page, 'line')).toBe(line);
      // The page opens at the read-back, not at its top.
      await expect(page).toHaveURL(/#read-back$/);
      await expect(leaf).toHaveAttribute('aria-pressed', 'true');
      await expect(pressedLeaves(page)).toHaveCount(1);
      await expect(page.getByText(AUDITORS_READBACK, { exact: true })).toBeVisible();
    });

    test('the Show button draws what the chosen account reaches', async ({ page }) => {
      await openWithoutScripts(page, '/access/atlas-b/reach', unboundLine(page));
      await reachStart(page).selectOption({ label: 'ServiceAccount access-example / wide' });
      await page.getByRole('button', { name: 'Show', exact: true }).click();
      await expect.poll(() => param(page, 'from')).toBe('ServiceAccount:access-example/wide');
      // The page opens at the drawing, not at its top.
      await expect(page).toHaveURL(/#reach-drawing$/);
      await expect(node(reachOf(page, 'ServiceAccount access-example / wide'), 'ClusterRole access-example-wide')).toHaveCount(1);
    });
  });
});
