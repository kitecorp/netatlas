import { expect, test, type Locator, type Page } from '@playwright/test';
import { boxOf, choose, drawnText, dropdownSummary, PHONE, phoneMenu, phoneMenuOpen, search, spokenTexts, statusRegions } from './frame';
import { applyOwned, ATLAS_B, fieldManagers, kubectl, readOwned, type OwnedObject } from './kube';
import { countRefreshes, pageWidths, THREE_REFRESHES, WIDE } from './map';
import { deleteStandIn, makeStandIn, makeStandInRules, QUIET_LINES, replaceStandInLines, runningPod, STAND_IN_MS, STAND_IN_NAMESPACE, standInLines } from './node-agent-stand-in';
import { cellsOf, columnTexts, escaped, linesOf, rowCells } from './tables';
import { sidesInWindow, sidesWithin } from './views-menu';

// What Kubescape's node agent detected, read from its log. atlas-b runs Kubescape's storage alone, with no node agent,
// and atlas-a has no Kubescape. The tests make a stand-in for the node agent in atlas-b (node-agent-stand-in.ts) step by
// step: first nothing, then a node agent with rules and no rule binding, then a binding, then recorded alert lines. They
// run in order, each on the state the one before it left, and the file deletes the stand-in at its end, pass or fail.
//
// netatlas keeps the alerts it read in memory, also once the stand-in is gone, until it reads atlas-b afresh: global
// setup adds atlas-b on the page at the start of every run, which gives netatlas a new reading of atlas-b with no alert
// kept, so each run of this file starts from none. After this file, in the same run, /alerts/atlas-b still lists the
// four alerts under the sentence that no node agent runs, and every Workloads cell of atlas-b reads `no node agent runs`.

/**
 * How long a page waits for what a poll read: netatlas polls the node agents' logs and Kubescape's rules once a minute,
 * and the page renders again at most every 2 s once the alerts change (src/components/frame/LiveStatus.tsx).
 */
const POLL = 90_000;

// A test that makes or changes the stand-in waits for its pod and then for a poll.
test.describe.configure({ mode: 'serial', timeout: STAND_IN_MS + POLL + 30_000 });

/** The narrowest window the pages are made for. */
const NARROW = { width: 320, height: 800 };

const NO_AGENT = "Kubescape's node agent does not run in this cluster, so nothing detects threats here.";
const NOT_INSTALLED = 'Kubescape is not installed in this cluster';
const NO_BINDING =
  'Kubescape has no rule binding in this cluster, so its node agent raises no alert. Runtime detection needs its chart values capabilities.runtimeDetection: enable and alertCRD.installDefault: true.';

/**
 * A time as the page draws an alert's time and the times of its reads: the time alone on the viewer's today, with the
 * day before it on another day, so a run that crosses midnight shows the day.
 */
const TIME_TEXT = String.raw`(\d{1,2} [A-Z][a-z]{2} )?\d\d:\d\d`;

/** A row's Time. */
const TIME = new RegExp(`^${TIME_TEXT}$`);

/** The line above the table once the stand-in and its rules are read, with the time of the last read. */
const READ_LINE = new RegExp(`^${escaped('Read from 1 of 1 node agents, last at ')}${TIME_TEXT}${escaped('. Rules on: 2 of 3, in 1 rule binding.')}$`);

/** The table's one cell while nothing is kept, with the time of netatlas's first read of the stand-in. */
const EMPTY_READ = new RegExp(
  `^${escaped("No alert in the node agents' logs read since ")}${TIME_TEXT}${escaped('. Kubescape raises alerts only while runtime detection is on, which netatlas cannot see, and only after it ends learning a container.')}$`,
);

/** The one cell of a workload's Alerts tab while the workload has no alert, with the time of netatlas's first read. */
const EMPTY_WORKLOAD = new RegExp(
  `^${escaped("No alert of this workload in the node agents' logs read since ")}${TIME_TEXT}${escaped('. Kubescape raises alerts only while runtime detection is on, which netatlas cannot see, and only after it ends learning a container.')}$`,
);

/** The Workload cells of the stand-in's four alerts, newest first. */
const RECOMMENDER = 'shop / recommender';
const PROVISIONER = 'local-path-storage / local-path-provisioner';
const SHELL_POD = 'pod shell-5d8858fd7d-rk7qd';
const ALERT_SINK_POD = 'pod alert-sink-565957d79-cktqs';
const NEWEST_FIRST = [ALERT_SINK_POD, SHELL_POD, PROVISIONER, RECOMMENDER];

/** What happened in recommender's app container, and the process under it. */
const CP_MESSAGE = 'Unexpected process launched: cp with PID 32303';
const CP_PROCESS = '/bin/cp /bin/busybox /dev/shm/echo';

/** The alert-sink alert's message, which holds markup that the page must show as its characters. */
const MARKUP_MESSAGE = 'Unexpected capability used: <a href="https://example.com/">CAP_SYS_ADMIN</a> with PID 14513';

/** The line the stand-in wrote without its namespace. */
const UNREAD = 'netatlas could not read 1 alert line of atlas-b-control-plane: RuntimeK8sDetails.namespace.';

/** The table's box, which carries the table's name. */
const alertsTable = (page: Page) => page.getByRole('region', { name: 'Alerts', exact: true });

/** The rows of the table's body: the head row has the role row too, and holds no cell. */
const bodyRows = (page: Page) => alertsTable(page).getByRole('row').filter({ has: page.getByRole('cell') });

/** The row of the alert whose Workload cell reads `workload`. A filter's inner locator is read inside each row, so it starts at the page. */
const alertRow = (page: Page, workload: string) => bodyRows(page).filter({ has: page.getByText(workload, { exact: true }) });

/** A state's title, which stands in place of the table while netatlas keeps no alert of the cluster. */
const stateTitle = (page: Page, words: string) => page.getByRole('heading', { level: 2, name: words, exact: true });

/** The Workload column of the alerts table, waited for until it reads `expected`. */
const expectWorkloads = (page: Page, expected: readonly string[], timeout?: number) => expect.poll(() => columnTexts(alertsTable(page), 'Workload'), { timeout }).toStrictEqual(expected);

/** The table of one cluster's workloads, as journey 31 reads it. */
const workloads = (page: Page, cluster: string) => page.getByRole('region', { name: `Workloads of ${cluster}`, exact: true });

/** A workload's Alerts cell: after its name, Kind, Pods, Runs as, Policies, Ways in, Vulnerabilities and Failed controls. */
const alertsCell = (page: Page, name: string) => rowCells(workloads(page, 'atlas-b'), name).nth(8);

/** The workload the Workloads table lists by that name, once or not at all. A namespace's group row links nowhere. */
const listed = (page: Page, name: string) =>
  workloads(page, 'atlas-b')
    .getByRole('rowheader')
    .filter({ has: page.getByRole('link') })
    .filter({ hasText: new RegExp(`^${escaped(name)}$`) });

/** atlas-b's Alerts page once it lists the stand-in's four alerts, newest first: what every test after they are read starts from. */
async function openAlerts(page: Page): Promise<void> {
  await page.goto('/alerts/atlas-b');
  await expectWorkloads(page, NEWEST_FIRST, POLL);
}

/**
 * Holds the status regions of `main` as they are now, and gives a read of whether they are still those very nodes and
 * nothing inside them changed: a node added or removed, or words changed. A region drawn again as a new node would be
 * spoken again by a screen reader, so the same words alone do not prove that nothing was said.
 */
async function holdStatusRegions(page: Page): Promise<() => Promise<string>> {
  await page.getByRole('main').evaluate((main) => {
    const regions = [...main.querySelectorAll('[role="status"]')];
    const changes = { count: 0 };
    const observer = new MutationObserver((records) => {
      changes.count += records.length;
    });
    for (const region of regions) observer.observe(region, { childList: true, subtree: true, characterData: true });
    Object.assign(window, { heldStatusRegions: { regions, changes } });
  });
  return () =>
    page.getByRole('main').evaluate((main) => {
      const held = (window as unknown as { heldStatusRegions: { regions: Element[]; changes: { count: number } } }).heldStatusRegions;
      const now = [...main.querySelectorAll('[role="status"]')];
      if (now.length !== held.regions.length || now.some((region, i) => region !== held.regions[i])) return `other regions: ${now.length} now, ${held.regions.length} before`;
      return held.changes.count === 0 ? `the same ${now.length} regions, unchanged` : `the same ${now.length} regions, ${held.changes.count} changes inside them`;
    });
}

/**
 * Holds the node inside the status region at `index` of `main` (on the Alerts page 0 is the notes' region, 1 the
 * filter's), and gives a read of whether the region still holds that very node. The filter's region draws what it says
 * in a node of its own for each filter, so a screen reader announces a new node even when its words are the ones it said.
 */
async function holdSpokenNode(page: Page, index: number): Promise<() => Promise<string>> {
  await page.getByRole('main').evaluate((main, at) => {
    Object.assign(window, { heldSpokenNode: main.querySelectorAll('[role="status"]')[at]?.firstElementChild ?? null });
  }, index);
  return () =>
    page.getByRole('main').evaluate((main, at) => {
      const now = main.querySelectorAll('[role="status"]')[at]?.firstElementChild ?? null;
      if (now === null) return 'no node';
      return now === (window as unknown as { heldSpokenNode: Element | null }).heldSpokenNode ? 'the same node' : 'a new node';
    }, index);
}

/** RoleBinding netatlas-logs in Kubescape's namespace, which lets netatlas read the node agent's log in atlas-b. */
const LOGS_BINDING = 'netatlas-logs';

/** The note of a cluster whose node agent's log netatlas may not read. */
const REFUSED = "netatlas may not read the node agent's log here.";

/** What the refused state offers for atlas-b, a cluster added on the page. */
const SET_UP_AGAIN = 'Set it up again: paste a kubeconfig for atlas-b.';

/** The access release's upgrade, which makes the binding again where atlas-b sits beside such a release. */
const UPGRADE_HINT = "If you installed netatlas's chart in access mode in atlas-b, upgrade it:";
const UPGRADE_COMMAND = /^helm upgrade netatlas oci:\/\/ghcr\.io\/kitecorp\/charts\/netatlas --version \d+\.\d+\.\d+ --kube-context <cluster-to-read> --namespace netatlas-access --reset-then-reuse-values$/;

/** The binding as atlas-b holds it, with its owner, kept by the last test once it read it, so it can be put back as it was. */
let keptLogsBinding: OwnedObject | undefined;

/** The binding, as kubectl names it. */
const LOGS_BINDING_TARGET = `rolebinding/${LOGS_BINDING}`;

/** The block of the commands that grant the log again: the section around the offer to set atlas-b up again. */
const grantBlock = (page: Page) => drawnText(page, SET_UP_AGAIN).locator('xpath=ancestor::section[1]');

/** The filters' form, found as the form around the page's own search. */
const filtersForm = (page: Page) => search(page).locator('xpath=ancestor::form[1]');

/** Where the commands' block is: under the refused note and above the filters' form, or the places when it is not. */
async function offerPlace(page: Page): Promise<string | { readonly noteBottom: number; readonly blockTop: number; readonly blockBottom: number; readonly filtersTop: number }> {
  const note = await boxOf(drawnText(page, REFUSED));
  const block = await boxOf(grantBlock(page));
  const filters = await boxOf(filtersForm(page));
  const noteBottom = note.y + note.height;
  const blockBottom = block.y + block.height;
  return block.y >= noteBottom - 1 && blockBottom <= filters.y + 1 ? 'under the note, above the filters' : { noteBottom, blockTop: block.y, blockBottom, filtersTop: filters.y };
}

/** Where the process's line starts against the message's last line: under it, or both tops when it is not. */
const processPlace = (cell: Locator) =>
  cell.evaluate((td) => {
    const message = td.firstChild;
    const process = td.querySelector('span');
    if (message === null || process === null) return 'the cell holds no message and process';
    const range = document.createRange();
    range.selectNodeContents(message);
    const messageBottom = range.getBoundingClientRect().bottom;
    const processTop = process.getBoundingClientRect().top;
    return processTop >= messageBottom - 1 ? 'under the message' : { messageBottom, processTop };
  });

// The stand-in may first have to go: a run stopped inside this file.
test.beforeAll(() => {
  test.setTimeout(STAND_IN_MS + 30_000);
  deleteStandIn();
});

// Pass or fail, the stand-in goes. Its deletion is seen by the next poll, up to a minute later, so the file waits until
// the Workloads list says again that no node agent runs: a journey after this one never reads the stand-in's last
// minute. The alerts read stay kept, as the file's head says.
test.afterAll(async ({ browser }) => {
  test.setTimeout(STAND_IN_MS + POLL + 30_000);
  // The last test applies the log's binding again itself; a test stopped at its time limit skips that, so it is applied
  // here too, owned by the manager that owned it. Applying the object it kept changes nothing where the binding is back.
  if (keptLogsBinding !== undefined) applyOwned(ATLAS_B, keptLogsBinding);
  deleteStandIn();
  const page = await browser.newPage();
  try {
    await page.goto('/workloads/atlas-b');
    await expect(alertsCell(page, 'recommender')).toHaveText('no node agent runs', { timeout: POLL });
  } finally {
    await page.close();
  }
});

test('before the stand-in, atlas-b says no node agent runs, and atlas-a that Kubescape is not installed, with the link to install it', async ({ page }) => {
  await page.goto('/alerts/atlas-b');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alerts');
  await expect(page.getByText("What Kubescape's node agent detected in atlas-b, newest first, read from its log.", { exact: true })).toBeVisible();
  await expect(stateTitle(page, NO_AGENT)).toBeVisible({ timeout: POLL });
  // The state stands in place of the table.
  await expect(alertsTable(page)).toHaveCount(0);

  await page.goto('/alerts/atlas-a');
  await expect(stateTitle(page, NOT_INSTALLED)).toBeVisible({ timeout: POLL });
  await expect(page.getByRole('link', { name: 'How to install Kubescape for netatlas', exact: true })).toBeVisible();
  await expect(alertsTable(page)).toHaveCount(0);
});

test("the state with Kubescape not installed links to the docs' page on installing Kubescape for netatlas", async ({ page }) => {
  await page.goto('/alerts/atlas-a');
  await expect(page.getByRole('link', { name: 'How to install Kubescape for netatlas', exact: true })).toHaveAttribute('href', 'https://netatlas.dev/docs/kubescape.html', {
    timeout: POLL,
  });
});

// A node agent whose log holds only its own lines, with Kubescape's rules and no rule binding: netatlas cannot see
// whether runtime detection is on, so the page names the binding that is missing and the values that make one.
test('a node agent with rules and no rule binding: the page says the node agent raises no alert, and which values turn detection on', async ({ page }) => {
  makeStandInRules(false);
  makeStandIn(QUIET_LINES);

  await page.goto('/alerts/atlas-b');
  await expect(stateTitle(page, NO_BINDING)).toBeVisible({ timeout: POLL });
  await expect(alertsTable(page)).toHaveCount(0);
});

// The state's title holds `capabilities.runtimeDetection:`, a word with no place to break, wider than the room a 320 px
// window leaves it; the title breaks it, so the page keeps to the window.
test('at 320 by 800 the state with no rule binding fits the window: the page does not scroll sideways', async ({ page }) => {
  await page.setViewportSize(NARROW);
  await page.goto('/alerts/atlas-b');
  await expect(stateTitle(page, NO_BINDING)).toBeVisible({ timeout: POLL });
  await expect.poll(() => pageWidths(page)).toStrictEqual([NARROW.width, NARROW.width]);
});

// The binding names R0001 by its ID and R0006 by its name; R0002 is off. The log holds no alert, so the table says what
// was read and since when, and that runtime detection may be off, which netatlas cannot see.
test('with a rule binding, the line says what was read from how many node agents and which rules are on, and the empty table names what was read since when', async ({ page }) => {
  makeStandInRules(true);

  await page.goto('/alerts/atlas-b');
  await expect(page.getByText(READ_LINE)).toBeVisible({ timeout: POLL });
  await expect(alertsTable(page).getByRole('cell')).toHaveText([EMPTY_READ]);
});

// A new stand-in pod writes the recorded alert lines (standInLines). netatlas reads a new pod's log from its last 24 hours.
test('the alerts read are listed newest first, each with its time, workload, container, rule, severity, what happened and node, and a line netatlas could not read is named', async ({ page }) => {
  replaceStandInLines(standInLines(new Date(), runningPod('shop', 'recommender')));

  await page.goto('/alerts/atlas-b');
  // recommender and the provisioner are workloads atlas-b holds, so their cells link them; the pods of rt and alert-sink
  // are not atlas-b's, so their cells name the pod.
  await expectWorkloads(page, NEWEST_FIRST, POLL);
  await expect.poll(() => columnTexts(alertsTable(page), 'Time')).toStrictEqual(NEWEST_FIRST.map(() => expect.stringMatching(TIME)));
  const recommender = alertRow(page, RECOMMENDER);
  await expect(cellsOf(recommender)).toHaveText([TIME, RECOMMENDER, 'app', 'R0001 Unexpected process launched', 'severity 1', linesOf(CP_MESSAGE, CP_PROCESS), 'atlas-b-control-plane']);
  await expect(recommender.getByRole('link', { name: RECOMMENDER, exact: true })).toHaveCount(1);
  await expect(alertRow(page, SHELL_POD).getByRole('link')).toHaveCount(0);
  // The process is a line of its own, under the message.
  await expect.poll(() => processPlace(cellsOf(recommender).nth(5))).toBe('under the message');
  // The note comes with the poll, after the page's first draw, so the notes' region says it too.
  await expect(drawnText(page, UNREAD)).toBeVisible();
});

test("an alert's message is shown as its text: the markup it holds is neither drawn nor made a link", async ({ page }) => {
  await openAlerts(page);
  const row = alertRow(page, ALERT_SINK_POD);
  // Its process tree names no path and no command line, so the cell holds the message alone.
  const whatHappened = cellsOf(row).nth(5);
  await expect(whatHappened).toHaveText(MARKUP_MESSAGE);
  await expect(whatHappened.locator('*')).toHaveCount(0);
  await expect(row.getByRole('link')).toHaveCount(0);
});

// Each filter starts from the whole list, so what it leaves is its own doing. The form sends every field, so the
// address is read for the filter's own field only.
test('Lowest severity 5 keeps the alert of severity 5 alone', async ({ page }) => {
  await openAlerts(page);
  await choose(page, 'Lowest severity', '5');
  await expect(page).toHaveURL(/[?&]severity=5(&|$)/);
  await expectWorkloads(page, [PROVISIONER]);
});

test('Rule R0004 keeps the alert of that rule alone', async ({ page }) => {
  await openAlerts(page);
  await choose(page, 'Rule', 'R0004');
  await expect(page).toHaveURL(/[?&]rule=R0004(&|$)/);
  await expectWorkloads(page, [ALERT_SINK_POD]);
});

// The page shows the note of the line netatlas could not read, so the count may be short: `or more`. The notes' region
// speaks only notes that came after the first draw, and none did. A filter's region speaks once the filter has stayed
// the same for a second, so it is read with a waiting assertion.
test('after Rule R0004 a screen reader hears that 1 or more alerts match, and a live refresh with nothing new says nothing more', async ({ page }) => {
  await openAlerts(page);
  await choose(page, 'Rule', 'R0004');
  await expect(page).toHaveURL(/[?&]rule=R0004(&|$)/);
  await expectWorkloads(page, [ALERT_SINK_POD]);
  await expect.poll(() => spokenTexts(statusRegions(page))).toStrictEqual(['', '1 or more alerts match these filters.']);

  // Two live refreshes render the page again with the same filter: the regions stay the very nodes they were, unchanged.
  const regions = await holdStatusRegions(page);
  const refreshes = countRefreshes(page, '/alerts/atlas-b');
  await expect.poll(() => (refreshes() >= 2 ? 'two live refreshes' : `${refreshes()} live refreshes`), { timeout: THREE_REFRESHES }).toBe('two live refreshes');
  expect(await regions()).toBe('the same 2 regions, unchanged');
  expect(await spokenTexts(statusRegions(page))).toStrictEqual(['', '1 or more alerts match these filters.']);
});

// A filter the address brings is no choice made on the page: the first draw already shows its rows, and a live refresh
// keeps the address. Live refreshes come at least 2 s apart, so whatever the first one would have made the region say,
// a second later, is in the page before the second is counted.
test('opened with Rule R0004 in its address, the page says nothing of the filter, also after two live refreshes', async ({ page }) => {
  await page.goto('/alerts/atlas-b?rule=R0004');
  await expectWorkloads(page, [ALERT_SINK_POD], POLL);
  const regions = await holdStatusRegions(page);
  const refreshes = countRefreshes(page, '/alerts/atlas-b');
  await expect.poll(() => (refreshes() >= 2 ? 'two live refreshes' : `${refreshes()} live refreshes`), { timeout: THREE_REFRESHES }).toBe('two live refreshes');
  expect(await regions()).toBe('the same 2 regions, unchanged');
  expect(await spokenTexts(statusRegions(page))).toStrictEqual(['', '']);
});

// The search alert-sink keeps the one alert Rule R0004 kept, so the count's words do not change. The second filter is
// still a choice the person made: the region draws its sentence in a new node, which a screen reader announces, and
// its words end with a no-break space that spokenTexts leaves out.
test('a search after Rule R0004 that keeps the same alert is said again, in a new node', async ({ page }) => {
  await openAlerts(page);
  await choose(page, 'Rule', 'R0004');
  await expect(page).toHaveURL(/[?&]rule=R0004(&|$)/);
  await expectWorkloads(page, [ALERT_SINK_POD]);
  await expect.poll(() => spokenTexts(statusRegions(page))).toStrictEqual(['', '1 or more alerts match these filters.']);
  const spokenNode = await holdSpokenNode(page, 1);

  await search(page).fill('alert-sink');
  await search(page).press('Enter');
  await expect(page).toHaveURL(/[?&]q=alert-sink(&|$)/);
  await expectWorkloads(page, [ALERT_SINK_POD]);
  await expect
    .poll(async () => ({ node: await spokenNode(), texts: await spokenTexts(statusRegions(page)) }))
    .toStrictEqual({ node: 'a new node', texts: ['', '1 or more alerts match these filters.'] });
});

// No policy selects recommender or the provisioner in atlas-b, so both are open; a pod atlas-b does not hold has no
// workload that could be open.
test('Open only keeps the alerts of open workloads and leaves out those of pods atlas-b does not hold', async ({ page }) => {
  await openAlerts(page);
  await page.getByRole('checkbox', { name: 'Open only', exact: true }).check();
  await expect(page).toHaveURL(/[?&]open=1(&|$)/);
  await expectWorkloads(page, [PROVISIONER, RECOMMENDER]);
});

// Of the four alerts only recommender's is in shop: the provisioner's is in local-path-storage, and the two pods are in
// namespaces of their own.
test('Namespaces shop keeps the alerts of that namespace alone', async ({ page }) => {
  await openAlerts(page);
  await dropdownSummary(page, /^Namespaces$/).click();
  await page.getByRole('group', { name: 'Namespaces', exact: true }).getByRole('checkbox', { name: 'shop', exact: true }).click();
  await expect(page).toHaveURL(/[?&]ns=shop(&|$)/);
  await expect(dropdownSummary(page, /^Namespaces: shop$/)).toHaveCount(1);
  await expectWorkloads(page, [RECOMMENDER]);
});

// busybox is in no workload's name and no rule's: only the process of the two cp alerts, recommender's and the one in
// rt's pod, holds it.
test('the search finds an alert by its process', async ({ page }) => {
  await openAlerts(page);
  await search(page).fill('busybox');
  await search(page).press('Enter');
  await expect(page).toHaveURL(/[?&]q=busybox(&|$)/);
  await expectWorkloads(page, [SHELL_POD, RECOMMENDER]);
});

test('a search that matches no alert says so', async ({ page }) => {
  await openAlerts(page);
  await search(page).fill('nothing-matches');
  await search(page).press('Enter');
  await expect(page).toHaveURL(/[?&]q=nothing-matches(&|$)/);
  await expect(alertsTable(page).getByRole('cell')).toHaveText(['No alert matches these filters.']);
});

// Without scripts a choice sends nothing, so the page offers a Filter button that sends the form, and the server lists
// what the filters leave. The alerts are kept by now, so the page that comes back lists them at once.
test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });

  test('the Filter button sends the Alerts filters, and the list follows them', async ({ page }) => {
    await page.goto('/alerts/atlas-b');
    await expect(bodyRows(page)).toHaveCount(NEWEST_FIRST.length);
    await page.getByRole('checkbox', { name: 'Open only', exact: true }).check();
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await expect(page).toHaveURL(/[?&]open=1(&|$)/);
    await expect(page.getByRole('checkbox', { name: 'Open only', exact: true })).toBeChecked();
    // The open workloads' alerts, newest first, as the row with scripts has them.
    await expect(cellsOf(bodyRows(page).nth(0)).nth(1)).toHaveText(PROVISIONER);
    await expect(cellsOf(bodyRows(page).nth(1)).nth(1)).toHaveText(RECOMMENDER);
    await expect(bodyRows(page)).toHaveCount(2);
  });
});

// The form is the same element before and after the address changes, so the control just used keeps the focus. The
// severities are those the alerts and the rules hold, so the one after `any` is read from the group, not written here.
test('a filter set with the keyboard keeps the focus on its control', async ({ page }) => {
  await openAlerts(page);
  const open = page.getByRole('checkbox', { name: 'Open only', exact: true });
  await open.focus();
  await page.keyboard.press('Space');
  await expect(page).toHaveURL(/[?&]open=1(&|$)/);
  await expect(open).toBeChecked();
  await expect(open).toBeFocused();
  // In a dropdown: Enter opens it, Tab reaches the chosen severity, any, and the arrow key chooses the next one.
  await dropdownSummary(page, /^Lowest severity: any$/).focus();
  await page.keyboard.press('Enter');
  const radios = page.getByRole('group', { name: 'Lowest severity', exact: true }).getByRole('radio');
  const next = (await radios.nth(1).getAttribute('value')) ?? 'no value';
  expect(next, 'the radio after any holds a severity').toMatch(/^[1-9]\d*$/);
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowDown');
  await expect(page).toHaveURL(new RegExp(`[?&]severity=${next}(&|$)`));
  const chosen = page.getByRole('group', { name: 'Lowest severity', exact: true }).getByRole('radio', { name: next, exact: true });
  await expect(chosen).toBeChecked();
  await expect(chosen).toBeFocused();
});

// The fold starts open, so the rules show without a press; its summary closes it and opens it again.
test('Rules in force starts open, counts the rules on, lists each rule with what binds it, and folds from its summary', async ({ page }) => {
  await openAlerts(page);
  const summary = dropdownSummary(page, /^\s*Rules in force\s*2\s*$/);
  const fold = summary.locator('xpath=ancestor::details[1]');
  const rules = page.getByRole('region', { name: 'Rules in force', exact: true });
  await expect(fold).toHaveAttribute('open', '');
  // Its rows by ID, each in the order ID, Name, On or off, Severity, MITRE tactic, MITRE technique, Bindings.
  const rows = [
    'R0001', 'Unexpected process launched', 'on', 'severity 1', 'TA0002', 'T1059', 'stand-in-binding',
    'R0002', 'Files Access Anomalies in container', 'off', 'severity 1', 'TA0009', 'T1005', 'none',
    'R0006', 'Unexpected service account token access', 'on', 'severity 5', 'TA0006', 'T1528', 'stand-in-binding',
  ];
  await expect(rules.getByRole('cell')).toHaveText(rows);

  await summary.click();
  await expect(fold).not.toHaveAttribute('open');
  await expect(rules).toBeHidden();
  await summary.click();
  await expect(fold).toHaveAttribute('open', '');
  await expect(rules.getByRole('cell')).toHaveText(rows);
});

// The stand-in's log also holds a line netatlas could not read, so a count may be higher than what was read: every
// count of atlas-b says `or more`. recommender and the provisioner each have one alert in the last 24 hours.
test("a workload's alerts: its Alerts tab, its cell in the Workloads list with With alerts, and its Summary card", async ({ page }) => {
  await openAlerts(page);
  await alertsTable(page).getByRole('link', { name: RECOMMENDER, exact: true }).click();
  await expect(page).toHaveURL(/\/workloads\/atlas-b\/shop\/Deployment\/recommender\/alerts$/);
  const tabs = page.getByRole('navigation', { name: 'What recommender shows', exact: true });
  await expect(tabs.getByRole('link', { name: 'Alerts', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText("What Kubescape's node agent detected in shop / recommender, newest first, read from its log.", { exact: true })).toBeVisible();
  await expectWorkloads(page, [RECOMMENDER]);

  await page.goto('/workloads/atlas-b');
  await expect(alertsCell(page, 'recommender')).toHaveText('1 or more');
  await expect(alertsCell(page, 'local-path-provisioner')).toHaveText('1 or more');
  await expect(alertsCell(page, 'frontend')).toHaveText('0 or more');
  // Seen before the filter, so its absence after it is the filter's doing.
  await expect(listed(page, 'frontend')).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'With alerts', exact: true }).check();
  await expect(page).toHaveURL(/[?&]alerts=1(&|$)/);
  await expect(listed(page, 'frontend')).toHaveCount(0);
  await expect(listed(page, 'local-path-provisioner')).toHaveCount(1);
  await expect(listed(page, 'recommender')).toHaveCount(1);
  await expect(workloads(page, 'atlas-b').getByRole('rowheader').filter({ has: page.getByRole('link') })).toHaveCount(2);

  await page.goto('/workloads/atlas-b/shop/Deployment/recommender');
  // The card's term, then its value and its note, the two definitions after it.
  const card = page.getByRole('main').getByRole('term').filter({ hasText: /^Alerts$/ }).locator('xpath=..');
  await expect(card.getByRole('definition')).toHaveText(['1 or more', 'last 24 h']);
});

// recommender and the provisioner are left, and a workload left out reads `0 or more`, so the count says `or more`. The
// checkbox comes back checked from the address, so it is pressed and then waited for.
test('With alerts on the Workloads list: a screen reader hears that 2 or more workloads match', async ({ page }) => {
  await page.goto('/workloads/atlas-b');
  await expect(alertsCell(page, 'frontend')).toHaveText('0 or more', { timeout: POLL });
  const withAlerts = page.getByRole('checkbox', { name: 'With alerts', exact: true });
  await withAlerts.click();
  await expect(page).toHaveURL(/[?&]alerts=1(&|$)/);
  await expect(withAlerts).toBeChecked();
  await expect.poll(() => spokenTexts(statusRegions(page))).toStrictEqual(['2 or more workloads match these filters.']);
});

// frontend is a workload of atlas-b that none of the four alerts names, so its tab's table says what was read since when.
test("a workload's Alerts tab with no alert names the workload's empty read, since netatlas's first read", async ({ page }) => {
  await page.goto('/workloads/atlas-b/shop/Deployment/frontend/alerts');
  await expect(alertsTable(page).getByRole('cell')).toHaveText([EMPTY_WORKLOAD]);
});

test('All clusters lists the alerts with their cluster, and says atlas-a has no Kubescape', async ({ page }) => {
  await page.goto('/alerts');
  await expect.poll(() => columnTexts(alertsTable(page), 'Cluster'), { timeout: POLL }).toStrictEqual(NEWEST_FIRST.map(() => 'atlas-b'));
  await expect(page.getByText('atlas-a: Kubescape is not installed in this cluster.', { exact: true })).toBeVisible();
});

// The provisioner's message holds the path of its service account's token, one long word with no space in it, which the
// cell breaks so the table keeps to its box on a wide screen, as the README's picture takes it.
test("at 1440 by 900 the alerts table fits its box: it does not scroll sideways, and the Node of the alert with a long path is inside the box", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openAlerts(page);
  const box = alertsTable(page);
  const node = cellsOf(alertRow(page, PROVISIONER)).nth(6);
  await expect(node).toHaveText('atlas-b-control-plane');
  await expect
    .poll(async () => {
      const inside = await boxOf(box);
      return {
        table: await box.evaluate((e) => (e.scrollWidth === e.clientWidth ? 'as wide as its box' : `${e.scrollWidth} px in a box of ${e.clientWidth} px`)),
        node: sidesWithin(await boxOf(node), inside.x, inside.x + inside.width),
      };
    })
    .toStrictEqual({ table: 'as wide as its box', node: { left: 'inside', right: 'inside' } });
});

// On a phone the table is wider than the window: its own box scrolls sideways, and the page does not.
test('at 390 by 844 the alerts table scrolls sideways inside its box and the page does not', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openAlerts(page);
  const box = alertsTable(page);
  await expect
    .poll(async () => ({
      table: await box.evaluate((e) => (e.scrollWidth > e.clientWidth ? 'wider than its box' : `${e.scrollWidth} px in a box of ${e.clientWidth} px`)),
      box: await sidesInWindow(box),
      widths: await pageWidths(page),
    }))
    .toStrictEqual({ table: 'wider than its box', box: { left: 'inside', right: 'inside' }, widths: [PHONE.width, PHONE.width] });
  // The box itself scrolls, and the page stays where it was.
  const scrolled = await box.evaluate((e) => {
    e.scrollLeft = 100;
    return e.scrollLeft;
  });
  expect({ scrolled, page: await page.evaluate(() => window.scrollX) }).toStrictEqual({ scrolled: 100, page: 0 });
});

/** The name of the link that has the focus, or what has it instead. */
const focusedLinkName = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLAnchorElement)) return `not a link: ${focused?.tagName.toLowerCase() ?? 'nothing'}`;
    return (focused.getAttribute('aria-label') ?? focused.textContent ?? '').trim();
  });

// A phone draws Menu in place of the views column. Menu opens the list of pages with Enter, and Tab moves from page to
// page; each name the focus reached is kept, so a failure prints the way it went.
test('at 390 by 844 Menu opens from the keyboard, Tab reaches Alerts and Enter opens the Alerts page of the cluster', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/workloads/atlas-b');
  await expect(phoneMenuOpen(page)).not.toHaveAttribute('open');
  await phoneMenu(page).focus();
  await page.keyboard.press('Enter');
  await expect(phoneMenuOpen(page)).toHaveAttribute('open', '');
  const reached: string[] = [];
  for (let presses = 0; presses < 12 && reached.at(-1) !== 'Alerts'; presses += 1) {
    await page.keyboard.press('Tab');
    reached.push(await focusedLinkName(page));
  }
  expect(reached).toContain('Alerts');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/alerts\/atlas-b$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alerts');
});

// The last test of the file: it takes away netatlas's leave to read the node agent's log, which no test after it may
// find gone. The binding is read and kept with its owner, deleted, and put back owned as it was at the end, pass or
// fail, and the file's afterAll puts it back too: atlas-b's access release made it, and a binding owned by another
// field manager would make the release's next upgrade refuse it. Before the test ends it waits until a poll has read
// the log again, so every journey after this one finds the page as it was. The alerts read before stay kept, so the page
// lists them under the refusal's note, and the commands that grant the log again follow the notes, before the filters:
// setting atlas-b up again, and the access release's upgrade, in a block the note names. The note comes with a live
// refresh after the first draw, so the notes' region says it; once the binding is back and the note gone, the region,
// on the same page, holds nothing. Only this test changes anything in atlas-b's Kubescape namespace; the file's other
// tests that open a page change nothing in a cluster.
test('with alerts kept, a log netatlas may no longer read is said in a note, with the commands that grant it again under the notes', async ({ page }) => {
  test.setTimeout(4 * POLL + 90_000);
  await openAlerts(page);
  const kept = readOwned(ATLAS_B, STAND_IN_NAMESPACE, LOGS_BINDING_TARGET);
  keptLogsBinding = kept;
  try {
    kubectl(ATLAS_B, '--namespace', STAND_IN_NAMESPACE, 'delete', 'rolebinding', LOGS_BINDING, '--wait=true');
    await expect(drawnText(page, REFUSED)).toBeVisible({ timeout: POLL });
    await expectWorkloads(page, NEWEST_FIRST);
    await expect(grantBlock(page)).toHaveAccessibleName(REFUSED);
    await expect(drawnText(grantBlock(page), UPGRADE_HINT)).toBeVisible();
    await expect(grantBlock(page).getByText(UPGRADE_COMMAND)).toBeVisible();
    await expect.poll(() => offerPlace(page)).toBe('under the note, above the filters');
    await expect.poll(() => spokenTexts(statusRegions(page))).toStrictEqual([REFUSED, '']);

    // A poll has read the log again once the line counts the node agent as read: under the refusal it reads 0 of 1.
    applyOwned(ATLAS_B, kept);
    await expect(page.getByText(READ_LINE)).toBeVisible({ timeout: POLL });
    await expect(drawnText(page, REFUSED)).toHaveCount(0);
    await expect.poll(() => spokenTexts(statusRegions(page))).toStrictEqual(['', '']);
  } finally {
    applyOwned(ATLAS_B, kept);
    await page.goto('/alerts/atlas-b');
    await expect(page.getByText(READ_LINE)).toBeVisible({ timeout: POLL });
    await expectWorkloads(page, NEWEST_FIRST);
    await expect(drawnText(page, REFUSED)).toHaveCount(0);
  }
  expect(fieldManagers(ATLAS_B, STAND_IN_NAMESPACE, LOGS_BINDING_TARGET)).toStrictEqual([kept.manager]);
});
