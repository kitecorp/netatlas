import { expect, test } from '@playwright/test';
import { clusterPicker, clusterSummary, drawnText } from './frame';
import { applyObject, kubectl } from './kube';
import { doCallCell, FIGURES_WAIT } from './traffic';
import { viewsColumn } from './views-menu';

// atlas-b's client calls outside-http.example, the host of the ServiceEntry traffic/outside-http (HTTP
// 8080), and the outside TCP echo by its address, which Istio cannot name. No NetworkPolicy restricts
// client's egress and the mesh config sets no outbound mode, so both layers let it call any address and
// any domain. That ServiceEntry is the one destination the policies name: the shop's only address block
// is an ingress rule. A row lists client only once its calls are counted, so those checks wait for the
// figures. The verdict texts are the ones src/model/outbound-mode.ts prints for client. A row's destination is
// its row header, so its cells are Ports, May call, Do call and Kubescape saw, and Do call is found by its header.

const ATLAS_B = 'kind-atlas-b';

// An egress NetworkPolicy that names an address block, for a workload of a namespace of its own: atlas-b has no
// such rule otherwise. The namespace has no sidecars, so the policy cannot keep a sidecar from istiod, and it is
// deleted again before the other rows of this file run, which count the destinations the shop alone names.
const BLOCK_NAMESPACE = 'outbound-block';
const BLOCK_EGRESS = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name: 'block-egress', namespace: BLOCK_NAMESPACE },
  spec: { podSelector: {}, policyTypes: ['Egress'], egress: [{ to: [{ ipBlock: { cidr: '192.0.2.0/24' } }], ports: [{ protocol: 'TCP', port: 443 }] }] },
};

// A second egress policy of that namespace, applied while the page is open, before its change stream subscribes.
const LATE_BLOCK_EGRESS = {
  apiVersion: 'networking.k8s.io/v1',
  kind: 'NetworkPolicy',
  metadata: { name: 'late-block-egress', namespace: BLOCK_NAMESPACE },
  spec: { podSelector: {}, policyTypes: ['Egress'], egress: [{ to: [{ ipBlock: { cidr: '198.51.100.0/24' } }], ports: [{ protocol: 'TCP', port: 443 }] }] },
};

/**
 * How long a page whose stream opens after a change waits for the one render that change brings: the stream sends it
 * at once, and no 2 s refresh window applies to a page's first refresh (src/components/frame/LiveStatus.tsx). Well
 * under the 15 s between two probes (PROBE_INTERVAL_MS, src/model/status.ts), whose change would otherwise bring it.
 */
const CATCH_UP_WAIT = 3_000;

const deleteBlockNamespace = () => kubectl(ATLAS_B, 'delete', 'namespace', BLOCK_NAMESPACE, '--ignore-not-found', '--wait=true', '--timeout=120s');

test.describe('an address block an egress rule names', () => {
  test.beforeAll(() => {
    // The namespace may first have to go: a run stopped before its afterAll.
    test.setTimeout(330_000);
    deleteBlockNamespace();
    kubectl(ATLAS_B, 'create', 'namespace', BLOCK_NAMESPACE);
    kubectl(ATLAS_B, '--namespace', BLOCK_NAMESPACE, 'create', 'deployment', 'probe', '--image=registry.k8s.io/pause:3.10', '--replicas=1');
    kubectl(ATLAS_B, '--namespace', BLOCK_NAMESPACE, 'rollout', 'status', 'deployment/probe', '--timeout=180s');
    applyObject(ATLAS_B, BLOCK_EGRESS);
  });

  test.afterAll(() => {
    test.setTimeout(150_000);
    deleteBlockNamespace();
  });

  // Istio records no address, so a call to a block is never counted, and its Do call cell says nothing, as the
  // any row's does: `none` would say that nobody called it. The cell is read once the figures are on the page,
  // since before them every Do call cell is empty.
  test("Outbound leaves an address block's Do call cell empty", async ({ page }) => {
    await page.goto('/outbound/atlas-b');

    await expect(await doCallCell(page, /^outside-http\.example/)).toHaveText(/^\s*traffic \/ client\s*\d+(\.\d)? req\/s\s*$/, { timeout: FIGURES_WAIT });
    await expect(await doCallCell(page, /^192\.0\.2\.0\/24/)).toHaveText('');
  });

  // A change that reaches the server after it rendered the page and before the page's change stream subscribes
  // is sent when the stream opens, because the page gives the stream the store's version it was rendered from.
  // The journey holds the stream's request, so the change always falls in that gap.
  test('a page whose change stream opens after a change shows that change at once', async ({ page }) => {
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route((url) => url.pathname === '/api/events', async (route) => {
      await released;
      await route.continue();
    });
    await page.goto('/outbound/atlas-b');

    applyObject(ATLAS_B, LATE_BLOCK_EGRESS);
    // The server has the policy once a page it renders now names the block; this request is not the page's.
    await expect.poll(async () => (await page.request.get('/outbound/atlas-b')).text()).toContain('198.51.100.0/24');
    const row = page.getByRole('row', { name: /^198\.51\.100\.0\/24/ });
    await expect(row).toHaveCount(0);

    release();
    await expect(row).toHaveCount(1, { timeout: CATCH_UP_WAIT });
  });
});

// Outbound is a page of its own: its title names it, it keeps its table and its search, and the views menu marks it as
// the page shown.
test("atlas-b's Outbound page has its title, its destinations, its search and its place in the views menu", async ({ page }) => {
  await page.goto('/outbound/atlas-b');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Outbound');
  await expect(page.getByRole('region', { name: 'Destinations of atlas-b', exact: true })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search', exact: true })).toHaveAttribute('placeholder', 'workload or destination');
  await expect(page.getByRole('navigation', { name: 'Views', exact: true }).getByRole('link', { name: 'Outbound', exact: true })).toHaveAttribute('aria-current', 'page');
});

test("Outbound lists the ServiceEntry host with its caller and the caller's verdicts", async ({ page }) => {
  await page.goto('/outbound/atlas-b');

  const cells = page.getByRole('row', { name: /^outside-http\.example/ }).getByRole('cell');
  await expect(cells.nth(0)).toHaveText('HTTP 8080');
  // Each verdict line follows its workload's line, so the verdicts are read as client's own.
  await expect(cells.nth(1)).toContainText(
    /traffic \/ client\s*NetworkPolicy: any address: no NetworkPolicy restricts its egress\s*Istio: any domain \(ALLOW_ANY, Istio's default\)/,
    { timeout: FIGURES_WAIT },
  );
  // client is the host's only caller. A regex is tested on the raw text, so the anchors allow whitespace.
  await expect(await doCallCell(page, /^outside-http\.example/)).toHaveText(/^\s*traffic \/ client\s*\d+(\.\d)? req\/s\s*$/, { timeout: FIGURES_WAIT });
});

test('Outbound lists the TCP calls as unregistered TLS or TCP traffic', async ({ page }) => {
  await page.goto('/outbound/atlas-b');

  // A TCP call carries no requests, so its figure is its bytes.
  await expect(await doCallCell(page, /^Unregistered TLS or TCP traffic/)).toHaveText(/^\s*traffic \/ client\s*(\d+(\.\d)? (B|kB)\/s|< 1 B\/s)\s*$/, { timeout: FIGURES_WAIT });
});

// The policies alone decide who may call any address, so this check needs no figures. No NetworkPolicy
// restricts server's egress and the mesh config sets no outbound mode, so server is on that one row.
test('Outbound lists every workload that may call any address in one row', async ({ page }) => {
  await page.goto('/outbound/atlas-b');

  // A row's name starts with its destination.
  const anyOther = page.getByRole('row', { name: /^Any other address or domain/ });
  await expect(anyOther).toHaveCount(1);
  await expect(anyOther.getByRole('cell').nth(1)).toContainText('traffic / server');
});

// A screen reader names each cell's row by its destination as it moves across the row.
test('the Outbound table names each row by its destination', async ({ page }) => {
  await page.goto('/outbound/atlas-b');

  await expect(page.getByRole('row', { name: /^outside-http\.example/ }).getByRole('rowheader')).toHaveText(/^\s*outside-http\.example\s*172\.18\.0\.3\s*$/);
});

// The table is wider than a phone, so its box scrolls sideways; a box that takes the focus lets the keyboard scroll it.
test("the Outbound table's scroll box takes the focus and has a name", async ({ page }) => {
  await page.goto('/outbound/atlas-b');
  const box = page.getByRole('region', { name: 'Destinations of atlas-b', exact: true });
  await expect(box).toBeVisible();

  await box.focus();
  await expect(box).toBeFocused();
});

// The search is kept in the address, so the address a person copies after a search, or a reload, opens the same rows.
// Once the search has stayed the same for a second, a screen reader hears how many destinations it keeps. The count
// says `or more` while atlas-b's traffic figures are not read, since a row Istio alone measured may be missing, so the
// row searches only once the figures are on the page. main also holds the Time picker's status, so the search's region
// is the one whose words end with the search.
test('the Outbound search keeps the destinations it matches, and says when none does', async ({ page }) => {
  await page.goto('/outbound/atlas-b');
  const search = page.getByRole('searchbox', { name: 'Search' });
  const table = page.getByRole('table', { name: 'Destinations of atlas-b' });
  const heard = page.getByRole('main').getByRole('status').filter({ hasText: /the search\.$/ });
  await expect(await doCallCell(page, /^outside-http\.example/)).toHaveText(/^\s*traffic \/ client\s*\d+(\.\d)? req\/s\s*$/, { timeout: FIGURES_WAIT });

  await search.fill('outside-http');
  await expect(page).toHaveURL(/\/outbound\/atlas-b\?q=outside-http$/);
  // The header row and the one destination whose name holds the search: no workload's name holds it.
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table.getByRole('row', { name: /^outside-http\.example/ })).toBeVisible();
  await expect(heard).toHaveText('1 destination matches the search.');

  await page.reload();
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table.getByRole('row', { name: /^outside-http\.example/ })).toBeVisible();

  await search.fill('no-such-destination');
  await expect(drawnText(page, 'No destination matches the search.')).toBeVisible();
  await expect(heard).toHaveText('No destination matches the search.');
});

// A search for a destination still makes sense on another cluster, or on all of them, so the cluster dropdown keeps it.
test("with a search on Outbound, the cluster dropdown's links keep the search, All clusters too", async ({ page }) => {
  await page.goto('/outbound/atlas-b?q=outside-http');
  await clusterSummary(page, 'atlas-b').click();
  await expect(clusterPicker(page, 'atlas-b')).toHaveAttribute('open', '');

  const clusters = viewsColumn(page).getByRole('list', { name: 'Clusters' });
  await expect(clusters.getByRole('link', { name: 'All clusters', exact: true })).toHaveAttribute('href', '/outbound?q=outside-http');
  await expect(clusters.getByRole('link', { name: 'atlas-a', exact: true })).toHaveAttribute('href', '/outbound/atlas-a?q=outside-http');
});

test("the map's Internet node opens the short list", async ({ page }) => {
  await page.goto('/map/atlas-b');
  await page.getByRole('link', { name: /^Internet/ }).click();

  // The drawer is the panel's one landmark: the panel inside it names no region of its own, so a screen reader meets the
  // name once.
  const panel = page.getByRole('complementary', { name: 'Outside the cluster', exact: true });
  await expect(panel.or(page.getByRole('region', { name: 'Outside the cluster', exact: true }))).toHaveCount(1);
  const mostCalled = panel.getByRole('region', { name: 'Most called, last 5 minutes', exact: true }).getByRole('listitem');
  await expect(mostCalled.filter({ hasText: /^\s*outside-http\.example/ })).toHaveText(/^\s*outside-http\.example\s*\d+(\.\d)? req\/s\s*$/, { timeout: FIGURES_WAIT });
  await expect(panel).toContainText('1 destination named by the policies');
  await expect(panel.getByRole('link', { name: 'Open Outbound', exact: true })).toHaveAttribute('href', '/outbound/atlas-b');
});
