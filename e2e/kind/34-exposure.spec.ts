import { expect, test, type Locator, type Page } from '@playwright/test';
import { deleteExposureObjects, EXPOSURE_OBJECTS_MS, makeExposureObjects } from './exposure-objects';
import { boxOf, dropdownSummary, near, SMALL_PHONE } from './frame';
import { drawnContentBox } from './lines';
import { lineCheckbox, linesSummary, openLines, openSettled, pageWidths, WIDE } from './map';
import { cellsOf, escaped, rowCells } from './tables';
import { sidesInWindow, sidesWithin } from './views-menu';

// The ways into atlas-b and atlas-a from outside them. The example objects of exposure-objects.ts give atlas-b one way in
// of each kind it can hold: a load balancer with its node port, an external IP, an Ingress, an Istio route through the
// example gateway, and a host port. The Service prometheus-nodeport, which netatlas in atlas-a reaches atlas-b's
// Prometheus through, is a node port of its own, and kind's own pods on their node's network (kube-proxy, kindnet and the
// control plane) are each a host network way. A NetworkPolicy lets only pods of the namespace exposure call host-port,
// so host-port is the one example workload that is not open. The objects are made before this file and deleted after it, so the
// journeys before it count atlas-b as it was.

/**
 * How long a page waits for the first row it reads: the objects are in place before the first test, the reader's watch
 * hands each event over at once, the store makes its snapshot 250 ms after the first event of a burst
 * (src/server/sources/direct.ts) and the page renders again at most every 2 s (src/components/frame/LiveStatus.tsx).
 * The marks cells also need netatlas's first read of Kubescape, which journey 31 waits up to 90 s for after an install.
 */
const FIRST_READ = 90_000;

// The longest wait, with the time a test of this file takes besides it.
test.describe.configure({ timeout: FIRST_READ + 60_000 });

/** The Istio route of the example objects, as its Way in cell names it. */
const ISTIO_ROUTE = 'VirtualService exposure / storefront on Gateway exposure / public';

/** The note on the Istio route's path by a regular expression, to web. */
const REGEX_NOTE = 'cannot tell which requests reach Service exposure / web: netatlas does not evaluate regular expressions.';

/** The line that says a cluster has no Gateway API, which atlas-a and atlas-b both lack. */
const NO_GATEWAY_API = 'This cluster serves no Gateway API, so it has no routes.';

/**
 * A cell of several lines, the lines in their order with nothing else around them. Lines drawn one under the other may
 * come with white space between them or none, so only white space is let in between.
 */
const linesOf = (...lines: readonly string[]) => new RegExp(`^\\s*${lines.map(escaped).join('\\s*')}\\s*$`);

/** The table of one cluster's ways in. */
const waysTable = (page: Page, cluster: string) => page.getByRole('region', { name: `Ways in of ${cluster}`, exact: true });

/** The accessible name of a kind's group header: the kind's label, then how many rows the group holds. */
const headerName = (label: string) => new RegExp(`^${label}\\s*\\d+$`);

/** The header of a kind's group in one cluster's table. */
const groupHeader = (page: Page, cluster: string, label: string) => waysTable(page, cluster).getByRole('rowheader', { name: headerName(label) });

/** A kind's group of rows: the part of the table its header opens. A filter's inner locator is read inside each part, so it starts at the page. */
const group = (page: Page, cluster: string, label: string): Locator =>
  waysTable(page, cluster)
    .getByRole('rowgroup')
    .filter({ has: page.getByRole('rowheader', { name: headerName(label) }) });

/** The Kind of way in dropdown's summary while no kind is chosen, and its list of kinds. */
const kindsSummary = (page: Page) => dropdownSummary(page, /^Kind of way in: all$/);
const kindsPicker = (page: Page) => kindsSummary(page).locator('xpath=ancestor::details[1]');

/** The page's own search, apart from any search in the header. */
const search = (page: Page) => page.getByRole('main').getByRole('searchbox', { name: 'Search', exact: true });

/**
 * The rows of atlas-b's Istio route group: the group's header, then one row for each workload behind the route, web of
 * exposure before recommender of shop, as the workloads come sorted by their ids (namespace, kind, name), then a row of
 * the route's notes. The route's own cells sit in its first row and span the other two. The notes' row holds one cell
 * under Behind it and Marks, so a note about one workload never reads as said of the workload on its line.
 */
const istioRows = (page: Page) => group(page, 'atlas-b', 'Istio route').getByRole('row');

/** The Istio route's rows on atlas-b, once its notes' row is in: the rows every test of the page reads first. */
async function openAtlasB(page: Page): Promise<void> {
  await page.goto('/exposure/atlas-b');
  await expect(cellsOf(istioRows(page).nth(3))).toHaveText([REGEX_NOTE], { timeout: FIRST_READ });
}

/** The table of one cluster's workloads, as journey 31 reads it. */
const workloads = (page: Page, cluster: string) => page.getByRole('region', { name: `Workloads of ${cluster}`, exact: true });

/** The workload the Workloads table lists by that name, once or not at all. A namespace's group row links nowhere. */
const listed = (page: Page, cluster: string, name: string) =>
  workloads(page, cluster)
    .getByRole('rowheader')
    .filter({ has: page.getByRole('link') })
    .filter({ hasText: new RegExp(`^${escaped(name)}$`) });

/** The table of a workload's Ways in tab. */
const waysInTo = (page: Page, name: string) => page.getByRole('region', { name: `Ways in to ${name}`, exact: true });

/**
 * The lines into web, as its Ways in tab heads its rows: the host lines in name order, so the comma of the path by a
 * regular expression sorts before the slash of the Ingress's root path, an unsure one with `, maybe` after it; then the
 * external IP, which leads to web through no host and path of its own.
 */
const WEB_LINES = ['shop.example.com, paths matching a regular expression, maybe', 'shop.example.com/', 'by its address only'] as const;

/** The spoken label of every line the Policy map draws from the Internet to a workload a way in reaches. */
const WAY_IN_LINES = /^From Internet to .+, ways in from outside: /;

test('Exposure asks for a cluster', async ({ page }) => {
  await page.goto('/exposure');
  await expect(page.getByText('Choose a cluster to see its ways in.', { exact: true })).toBeVisible();
});

test.describe("atlas-b's ways in, with the example objects", () => {
  test.beforeAll(async () => {
    // The objects may first have to go: a run stopped before its afterAll.
    test.setTimeout(EXPOSURE_OBJECTS_MS + 30_000);
    deleteExposureObjects();
    await makeExposureObjects();
  });

  test.afterAll(() => {
    test.setTimeout(210_000);
    deleteExposureObjects();
  });

  test('the page names what it cannot see, and lists each way in under its kind', async ({ page }) => {
    await openAtlasB(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Exposure');
    // Above the filters, the lead and then one line: atlas-b has no Gateway API. netatlas read every kind a way in rests
    // on, so no kind is named as not read, and Kubescape answers, so no line says how old its findings are.
    await expect(search(page).locator('xpath=ancestor::form[1]/preceding-sibling::*')).toHaveText([
      'The ways into atlas-b from outside it, and the workloads behind each. Whether an address can be reached from the Internet depends on the network around the cluster, which netatlas does not see.',
      NO_GATEWAY_API,
    ]);

    // Each group's header holds its label, then its count after a space.
    for (const [label, count] of [
      ['Load balancer', '1'],
      ['Node port', '2'],
      ['External IP', '1'],
      ['Ingress', '1'],
      ['Istio route', '1'],
      ['Host port', '1'],
    ] as const) {
      await expect(groupHeader(page, 'atlas-b', label)).toHaveText(new RegExp(`^\\s*${label}\\s*${count}\\s*$`));
    }

    // Kubescape scanned none of the example workloads, and nothing restricts who may call them but host-port, which a
    // NetworkPolicy restricts: each but host-port is open, and none is scanned. The address 10.0.0.7 is the one the journey wrote into the load balancer's status.
    await expect(rowCells(group(page, 'atlas-b', 'Load balancer'), 'Service exposure / public-gw')).toHaveText([
      'Service exposure / public-gw',
      '10.0.0.7, private address',
      'TCP 80',
      '',
      'any address',
      'exposure / public-gw',
      linesOf('open', 'not scanned'),
    ]);

    const nodePorts = group(page, 'atlas-b', 'Node port');
    const gatewayNodePort = rowCells(nodePorts, 'Service exposure / public-gw');
    await expect(gatewayNodePort.nth(1)).toHaveText("every node's address, port 30480");
    await expect(gatewayNodePort.nth(2)).toHaveText('TCP 30480');
    const prometheus = rowCells(nodePorts, 'Service istio-system / prometheus-nodeport');
    await expect(prometheus.nth(1)).toHaveText("every node's address, port 30090");
    await expect(prometheus.nth(2)).toHaveText('TCP 30090');
    await expect(prometheus.nth(5)).toHaveText('istio-system / prometheus');

    await expect(rowCells(group(page, 'atlas-b', 'External IP'), 'Service exposure / web-external')).toHaveText([
      'Service exposure / web-external',
      '203.0.113.10, public address',
      'TCP 8080',
      '',
      'any address',
      'exposure / web',
      linesOf('open', 'not scanned'),
    ]);

    // The Ingress's class names a controller that does not run, so nothing ever writes its address.
    await expect(rowCells(group(page, 'atlas-b', 'Ingress'), 'Ingress exposure / storefront')).toHaveText([
      'Ingress exposure / storefront',
      'no address yet',
      'HTTP 80',
      'shop.example.com/',
      'any address',
      'exposure / web',
      linesOf('open', 'not scanned'),
    ]);

    // The Istio route is reached through the ways into its gateway's pod, so its addresses are those of the gateway's
    // load balancer and node port. Its server port 80 is the Service's port 80, whose target port the pod listens on, so
    // the Ports cell names the load balancer's port 80 and the node port 30480, each with the server's protocol. Its path
    // by a regular expression may or may not take a request to web. Each workload behind it has a row of its own with
    // its marks beside it: web is open and not scanned; recommender is open, with 0 critical and 9 high vulnerabilities
    // (journey 31). The note on the regular expression is in the route's last row, apart from both workloads.
    await expect(istioRows(page)).toHaveCount(4);
    await expect(cellsOf(istioRows(page).nth(1))).toHaveText([
      ISTIO_ROUTE,
      linesOf('10.0.0.7, private address, through Service exposure / public-gw', "every node's address, port 30480, through Service exposure / public-gw"),
      linesOf('HTTP 80', 'HTTP 30480'),
      linesOf('shop.example.com/recommend', 'shop.example.com, paths matching a regular expression'),
      'any address',
      'exposure / web, maybe',
      linesOf('open', 'not scanned'),
    ]);
    await expect(cellsOf(istioRows(page).nth(2))).toHaveText(['shop / recommender', linesOf('open', '0 · 9')]);
    await expect(cellsOf(istioRows(page).nth(3))).toHaveText([REGEX_NOTE]);
    // The route's name heads all three of its rows: its cell ends where the notes' row ends, a pixel either way for rounding.
    const nameEndsWithNotesRow = async () => {
      const name = await boxOf(cellsOf(istioRows(page).nth(1)).nth(0));
      const notes = await boxOf(istioRows(page).nth(3));
      return near(name.y + name.height, notes.y + notes.height, 1) === notes.y + notes.height ? "with the notes' row" : `${name.y + name.height}, the notes' row at ${notes.y + notes.height}`;
    };
    await expect.poll(nameEndsWithNotesRow).toBe("with the notes' row");

    // The pod's name ends with the letters its ReplicaSet gives it. A policy restricts host-port, so its marks carry no
    // open, only its vulnerabilities.
    const hostPort = rowCells(group(page, 'atlas-b', 'Host port'), /^Pod exposure \/ host-port-[a-z0-9]/);
    await expect(hostPort.nth(0)).toHaveText(/^Pod exposure \/ host-port-/);
    await expect(hostPort.nth(1)).toHaveText("its node's address, port 30443");
    await expect(hostPort.nth(2)).toHaveText('TCP 30443');
    await expect(hostPort.nth(5)).toHaveText('exposure / host-port');
    await expect(hostPort.nth(6)).toHaveText(linesOf('not scanned'));

    // atlas-b is one node, so kube-proxy runs one pod, which its row names.
    await expect(rowCells(group(page, 'atlas-b', 'Host network'), /^Pod kube-system \/ kube-proxy-[a-z0-9]/).nth(5)).toHaveText('kube-system / kube-proxy');
  });

  test('Kind of way in leaves the chosen kind', async ({ page }) => {
    await openAtlasB(page);
    await kindsSummary(page).click();
    await kindsPicker(page).getByRole('checkbox', { name: 'Ingress', exact: true }).check();
    await expect(page).toHaveURL(/[?&]kind=ingress(&|$)/);
    // One group with one row: the group's header, then the row's.
    await expect(waysTable(page, 'atlas-b').getByRole('rowheader')).toHaveText([linesOf('Ingress', '1'), 'Ingress exposure / storefront']);
  });

  test('the search finds a host in the Hosts and paths of an Ingress and of an Istio route', async ({ page }) => {
    await openAtlasB(page);
    await search(page).fill('shop.example.com');
    await search(page).press('Enter');
    await expect(page).toHaveURL(/[?&]q=shop\.example\.com(&|$)/);
    await expect(waysTable(page, 'atlas-b').getByRole('rowheader')).toHaveText([linesOf('Ingress', '1'), 'Ingress exposure / storefront', linesOf('Istio route', '1'), ISTIO_ROUTE]);
  });

  test('Open only keeps the Istio route, which leads to the open recommender, and leaves out the host port to host-port, which a policy restricts', async ({ page }) => {
    await openAtlasB(page);
    // Seen before the filter, so its absence after it is the filter's doing.
    await expect(groupHeader(page, 'atlas-b', 'Host port')).toHaveCount(1);
    await page.getByRole('checkbox', { name: 'Open only', exact: true }).check();
    await expect(page).toHaveURL(/[?&]open=1(&|$)/);
    await expect(rowCells(group(page, 'atlas-b', 'Istio route'), ISTIO_ROUTE).nth(0)).toHaveText(ISTIO_ROUTE);
    await expect(groupHeader(page, 'atlas-b', 'Host port')).toHaveCount(0);
  });

  test('a search that matches no way in says so', async ({ page }) => {
    await openAtlasB(page);
    await search(page).fill('no-such-host');
    await search(page).press('Enter');
    await expect(page).toHaveURL(/[?&]q=no-such-host(&|$)/);
    await expect(page.getByText('No way in matches these filters.', { exact: true })).toBeVisible();
  });

  test('Workloads counts the ways in of each workload, and Exposed only keeps those with one', async ({ page }) => {
    await page.goto('/workloads/atlas-b');
    // Ways in is the cell after Policies: the count, then where a way in first reaches the workload for sure with how
    // many more do, then how many lines netatlas cannot tell about. web: the Ingress's shop.example.com/ and its external
    // IP for sure, the external IP first since the Ingress has no address yet, and the Ingress counted among the more;
    // the Istio route's path by a regular expression maybe. public-gw:
    // its load balancer and its node port, neither with a host, the load balancer first as the Exposure page orders the
    // kinds. host-port: its host port. recommender: the Istio route's /recommend. cart: none, so nothing under its 0.
    await expect(rowCells(workloads(page, 'atlas-b'), 'web').nth(4)).toHaveText(linesOf('2 or more', '203.0.113.10, public address and 1 more', '1 cannot tell'), {
      timeout: FIRST_READ,
    });
    for (const [name, ways] of [
      ['public-gw', linesOf('2', '10.0.0.7, private address and 1 more')],
      ['host-port', linesOf('1', "its node's address, port 30443")],
      ['recommender', linesOf('1', 'shop.example.com/recommend')],
      ['cart', '0'],
    ] as const) {
      await expect(rowCells(workloads(page, 'atlas-b'), name).nth(4)).toHaveText(ways);
    }

    await page.getByRole('checkbox', { name: 'Exposed only', exact: true }).check();
    await expect(page).toHaveURL(/[?&]exposed=1(&|$)/);
    // prometheus is behind the node port netatlas reaches it through.
    for (const name of ['web', 'public-gw', 'host-port', 'recommender', 'prometheus']) await expect(listed(page, 'atlas-b', name)).toHaveCount(1);
    await expect(listed(page, 'atlas-b', 'cart')).toHaveCount(0);
  });

  test("a workload's Ways in tab has one row per host and path, with what each goes through", async ({ page }) => {
    await page.goto('/workloads/atlas-b/exposure/Deployment/web/ways-in');
    await expect(waysInTo(page, 'web').getByRole('rowheader')).toHaveText(WEB_LINES, { timeout: FIRST_READ });
    await expect(
      page.getByText(
        'The ways into web from outside atlas-b. Whether an address can be reached from the Internet depends on the network around the cluster, which netatlas does not see.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(waysInTo(page, 'web').getByRole('columnheader')).toHaveText(['Host and path', 'Address', 'Ports', 'Through', 'Who may connect']);

    // The Istio route's path by a regular expression: the route's addresses, ports and who may connect, as its Exposure
    // row reads them, and under the route's name the note that says why netatlas is not sure of this line.
    await expect(rowCells(waysInTo(page, 'web'), WEB_LINES[0])).toHaveText([
      WEB_LINES[0],
      linesOf('10.0.0.7, private address, through Service exposure / public-gw', "every node's address, port 30480, through Service exposure / public-gw"),
      linesOf('HTTP 80', 'HTTP 30480'),
      linesOf(ISTIO_ROUTE, REGEX_NOTE),
      'any address',
    ]);
    // The Ingress's one path, sure, with no address while no controller writes one.
    await expect(rowCells(waysInTo(page, 'web'), WEB_LINES[1])).toHaveText([WEB_LINES[1], 'no address yet', 'HTTP 80', 'Ingress exposure / storefront', 'any address']);
    // The external IP leads to web with no host and path of its own.
    await expect(rowCells(waysInTo(page, 'web'), WEB_LINES[2])).toHaveText([WEB_LINES[2], '203.0.113.10, public address', 'TCP 8080', 'Service exposure / web-external', 'any address']);
  });

  test('the Ways in tab of a workload nothing leads to says so', async ({ page }) => {
    await page.goto('/workloads/atlas-b/shop/Deployment/cart/ways-in');
    await expect(
      page.getByText(
        'Nothing opens cart to outside the cluster: no load balancer, node port, external IP, Ingress, Gateway route, Istio route, host port or host networking leads to it.',
        { exact: true },
      ),
    ).toBeVisible({ timeout: FIRST_READ });
  });

  // The panel lists web's lines in the tab's order. Each line's words are followed by what it goes through, at the way's
  // first address, then its ports, or `cannot tell` for the path by a regular expression. The Ingress has no address
  // yet, which its note says.
  test("web's panel starts with its three ways in, each with what it goes through, and links to its Ways in tab", async ({ page }) => {
    await openSettled(page, '/map/atlas-b?w=exposure/Deployment/web', WIDE);
    const panel = page.getByRole('complementary', { name: 'web', exact: true });
    const waysIn = panel.getByRole('region', { name: 'Ways in', exact: true });
    await expect(waysIn.getByRole('listitem')).toHaveText(
      [
        linesOf(
          'shop.example.com, paths matching a regular expression',
          `through ${ISTIO_ROUTE}, at 10.0.0.7, private address, through Service exposure / public-gw`,
          'cannot tell',
        ),
        linesOf('shop.example.com/', 'through Ingress exposure / storefront; no address yet', 'HTTP 80'),
        linesOf('203.0.113.10, public address', 'through Service exposure / web-external', 'TCP 8080'),
      ],
      { timeout: FIRST_READ },
    );
    // The group is the panel's first, open, and counts the ways in as the Workloads list does: two sure, and the Istio
    // route's line, which netatlas cannot tell about, may make more.
    const firstGroup = panel.locator('button[aria-expanded]').first();
    await expect(firstGroup).toHaveAccessibleName('Ways in 2 or more');
    await expect(firstGroup).toHaveAttribute('aria-expanded', 'true');
    // Beside each line its short drawn line, named for a screen reader: the grey one where netatlas cannot tell.
    const drawn = waysIn.getByRole('img');
    await expect(drawn).toHaveCount(3);
    for (const [i, name] of ['Way in, cannot tell', 'Way in', 'Way in'].entries()) await expect(drawn.nth(i)).toHaveAccessibleName(name);
    await expect(panel.getByRole('link', { name: 'All ways in of web', exact: true })).toHaveAttribute('href', '/workloads/atlas-b/exposure/Deployment/web/ways-in');
  });

  test("cart's panel says nothing opens it, with the count 0 and no link", async ({ page }) => {
    await openSettled(page, '/map/atlas-b?w=shop/Deployment/cart', WIDE);
    const panel = page.getByRole('complementary', { name: 'cart', exact: true });
    await expect(
      panel
        .getByRole('region', { name: 'Ways in', exact: true })
        .getByText(
          'Nothing opens cart to outside the cluster: no load balancer, node port, external IP, Ingress, Gateway route, Istio route, host port or host networking leads to it.',
          { exact: true },
        ),
    ).toBeVisible({ timeout: FIRST_READ });
    await expect(panel.locator('button[aria-expanded]').first()).toHaveAccessibleName('Ways in 0');
    // Read once the sentence is drawn, so the missing link is the panel's doing, not a page still loading.
    await expect(panel.getByRole('link', { name: 'All ways in of cart', exact: true })).toHaveCount(0);
  });

  // One line from the Internet to each workload a way in reaches, labelled with its first host and path, else its first
  // address, and how many more sure lines it has. web's Ingress has no address yet, so it adds nothing to web's line:
  // web is labelled by its external IP, and its spoken label adds the Istio route's path it cannot tell about.
  // public-gw's two lines have no host, the load balancer's address first. kube-system and istio-system, which hold the
  // node's own pods and Prometheus's node port, are hidden, so these four are the map's only lines from the Internet.
  test('the Internet draws a line to each workload a way in reaches, labelled with its first host or address', async ({ page }) => {
    await openSettled(page, '/map/atlas-b', WIDE);
    const map = page.getByRole('application', { name: 'Policy map of atlas-b', exact: true });
    for (const label of [
      '203.0.113.10, public address',
      '10.0.0.7, private address and 1 more',
      "its node's address, port 30443",
      'shop.example.com/recommend',
    ]) {
      await expect(map.getByText(label, { exact: true })).toBeVisible({ timeout: FIRST_READ });
    }
    await expect(map.getByLabel(WAY_IN_LINES)).toHaveCount(4);
    for (const spoken of [
      'From Internet to web, ways in from outside: 203.0.113.10, public address; cannot tell: shop.example.com, paths matching a regular expression',
      "From Internet to public-gw, ways in from outside: 10.0.0.7, private address; every node's address, port 30480",
      "From Internet to host-port, ways in from outside: its node's address, port 30443",
      'From Internet to recommender, ways in from outside: shop.example.com/recommend',
    ]) {
      await expect(map.getByLabel(spoken, { exact: true })).toHaveCount(1);
    }
    await expect(
      page.getByText(
        'a way in from outside the cluster leads to it, labelled with where it is first reached (its host and path, or its address) and how many more. Whether the Internet reaches that address depends on the network around the cluster, which netatlas does not see',
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("unchecking Ways in in Lines takes the Internet's way-in lines off", async ({ page }) => {
    await openSettled(page, '/map/atlas-b', WIDE);
    const map = page.getByRole('application', { name: 'Policy map of atlas-b', exact: true });
    // Seen before the press, so their absence after it is the press's doing.
    await expect(map.getByLabel(WAY_IN_LINES)).toHaveCount(4, { timeout: FIRST_READ });
    await expect(linesSummary(page)).toHaveText('Lines: 3 of 4');
    await openLines(page);
    const waysIn = lineCheckbox(page, 'Ways in');
    await expect(waysIn).toBeChecked();

    await waysIn.click();

    await expect(waysIn).not.toBeChecked();
    await expect.poll(() => new URL(page.url()).searchParams.get('show')).toBe('networkpolicy,istio');
    await expect(linesSummary(page)).toHaveText('Lines: 2 of 4');
    await expect(map.getByLabel(WAY_IN_LINES)).toHaveCount(0);
  });

  // On the narrowest phone each page scrolls only its table's own box sideways, never the page.
  test('at 360 px wide, with three kinds chosen, the Exposure page does not scroll sideways, and the long Kind of way in summary is whole in its title', async ({ page }) => {
    await page.setViewportSize(SMALL_PHONE);
    await page.goto('/exposure/atlas-b?kind=load-balancer&kind=istio-route&kind=host-network');
    await expect(cellsOf(istioRows(page).nth(1)).nth(0)).toHaveText(ISTIO_ROUTE, { timeout: FIRST_READ });
    // The summary names the kinds in the order the address gives them; the words drawn may be cut, the title keeps them all.
    const summary = dropdownSummary(page, /^Kind of way in: /);
    await expect(summary).toHaveText('Kind of way in: Load balancer, Istio route, Host network');
    await expect(summary).toHaveAttribute('title', 'Kind of way in: Load balancer, Istio route, Host network');
    // A side outside the window prints where it is.
    await expect.poll(() => sidesInWindow(summary)).toStrictEqual({ left: 'inside', right: 'inside' });
    await expect.poll(() => pageWidths(page)).toStrictEqual([SMALL_PHONE.width, SMALL_PHONE.width]);
  });

  test('at 360 px wide, the Workloads list with Exposed only does not scroll sideways', async ({ page }) => {
    await page.setViewportSize(SMALL_PHONE);
    await page.goto('/workloads/atlas-b?exposed=1');
    // web's cell holds the longest lines under its count.
    await expect(rowCells(workloads(page, 'atlas-b'), 'web').nth(4)).toHaveText(linesOf('2 or more', '203.0.113.10, public address and 1 more', '1 cannot tell'), {
      timeout: FIRST_READ,
    });
    // Read once the list is drawn: the filter is in force, so cart, which nothing leads to, is not listed.
    await expect(listed(page, 'atlas-b', 'cart')).toHaveCount(0);
    await expect.poll(() => pageWidths(page)).toStrictEqual([SMALL_PHONE.width, SMALL_PHONE.width]);
  });

  // The drawer takes the phone's width. A host, path or address too long for a line breaks inside it, so the page does
  // not scroll sideways and no word of a line or of the link runs past the drawer.
  test("at 360 px wide, web's panel does not scroll sideways, and its ways in and their link lie inside the drawer", async ({ page }) => {
    await openSettled(page, '/map/atlas-b?w=exposure/Deployment/web', SMALL_PHONE);
    const panel = page.getByRole('complementary', { name: 'web', exact: true });
    const lines = panel.getByRole('region', { name: 'Ways in', exact: true }).getByRole('listitem');
    await expect(lines).toHaveCount(3, { timeout: FIRST_READ });
    const link = panel.getByRole('link', { name: 'All ways in of web', exact: true });
    const inside = { left: 'inside', right: 'inside' } as const;
    await expect
      .poll(async () => {
        const drawer = await boxOf(panel);
        const within = async (target: Locator) => sidesWithin(await drawnContentBox(target), drawer.x, drawer.x + drawer.width);
        return { widths: await pageWidths(page), lines: await Promise.all((await lines.all()).map(within)), link: await within(link) };
      })
      .toStrictEqual({ widths: [SMALL_PHONE.width, SMALL_PHONE.width], lines: [inside, inside, inside], link: inside });
  });

  test("at 360 px wide, a workload's Ways in tab does not scroll sideways", async ({ page }) => {
    await page.setViewportSize(SMALL_PHONE);
    await page.goto('/workloads/atlas-b/exposure/Deployment/web/ways-in');
    await expect(waysInTo(page, 'web').getByRole('rowheader')).toHaveText(WEB_LINES, { timeout: FIRST_READ });
    await expect.poll(() => pageWidths(page)).toStrictEqual([SMALL_PHONE.width, SMALL_PHONE.width]);
  });
});

test("atlas-a has no Gateway API and no Istio, and its node's own pods open its node's network", async ({ page }) => {
  await page.goto('/exposure/atlas-a');
  await expect(page.getByText(NO_GATEWAY_API, { exact: true })).toBeVisible({ timeout: FIRST_READ });
  // The table is drawn with its rows before a group is said to be missing from it.
  await expect(groupHeader(page, 'atlas-a', 'Host network')).toHaveCount(1);
  await expect(groupHeader(page, 'atlas-a', 'Istio route')).toHaveCount(0);
});
