import { expect, test, type Locator, type Page } from '@playwright/test';
import { boxOf, dropdownSummary, PHONE } from './frame';
import { pageWidths, WIDE } from './map';
import { deleteStandIn, makeStandIn, makeStandInRules, QUIET_LINES, replaceStandInLines, runningPod, STAND_IN_MS, standInLines } from './node-agent-stand-in';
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

/** A workload's Alerts cell: after its name, Kind, Pods, Policies, Ways in, Vulnerabilities and Failed controls. */
const alertsCell = (page: Page, name: string) => rowCells(workloads(page, 'atlas-b'), name).nth(7);

/** The workload the Workloads table lists by that name, once or not at all. A namespace's group row links nowhere. */
const listed = (page: Page, name: string) =>
  workloads(page, 'atlas-b')
    .getByRole('rowheader')
    .filter({ has: page.getByRole('link') })
    .filter({ hasText: new RegExp(`^${escaped(name)}$`) });

/** A dropdown of the filters: its summary while nothing is chosen, and the group of its choices, named by its legend. */
async function choose(page: Page, legend: string, choice: string): Promise<void> {
  await dropdownSummary(page, new RegExp(`^${legend}: any$`)).click();
  await page.getByRole('group', { name: legend, exact: true }).getByRole('radio', { name: choice, exact: true }).check();
}

/** The page's own search, apart from the search in the header. */
const search = (page: Page) => page.getByRole('main').getByRole('searchbox', { name: 'Search', exact: true });

/** atlas-b's Alerts page once it lists the stand-in's four alerts, newest first: what every test after they are read starts from. */
async function openAlerts(page: Page): Promise<void> {
  await page.goto('/alerts/atlas-b');
  await expectWorkloads(page, NEWEST_FIRST, POLL);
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

// A new stand-in pod writes the recorded alert lines (standInLines). netatlas reads a new pod from its last 1000 lines.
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
  await expect(page.getByText(UNREAD, { exact: true })).toBeVisible();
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

// No policy selects recommender or the provisioner in atlas-b, so both are open; a pod atlas-b does not hold has no
// workload that could be open.
test('Open only keeps the alerts of open workloads and leaves out those of pods atlas-b does not hold', async ({ page }) => {
  await openAlerts(page);
  await page.getByRole('checkbox', { name: 'Open only', exact: true }).check();
  await expect(page).toHaveURL(/[?&]open=1(&|$)/);
  await expectWorkloads(page, [PROVISIONER, RECOMMENDER]);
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
