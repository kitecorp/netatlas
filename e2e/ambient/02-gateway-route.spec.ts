import { expect, test, type Page } from '@playwright/test';
import { applyObject, kubectl } from '../kind/kube';
import { rowCells } from '../kind/tables';

// A Gateway API route through Istio's Gateway, the one cluster of the battery that serves the Gateway API: the cluster
// netatlas-ambient (scripts/e2e/ambient.sh), whose istiod runs the Gateways of class istio. This file makes the Gateway
// edge/public with one HTTP listener for *.example.com that takes routes from every namespace, and two HTTPRoutes on it:
// shop/storefront to recommender in its own namespace, and edge/cross to recommender in shop, which no ReferenceGrant in
// shop admits. Both routes are accepted; the second's backend is not reached. Everything is deleted after this file.

const AMBIENT = 'kind-netatlas-ambient';
const EDGE = 'edge';
const SHOP = 'shop';

// The full names: Istio's own Gateway of networking.istio.io shares the short name with the Gateway API's.
const GATEWAYS = 'gateways.gateway.networking.k8s.io';
const HTTP_ROUTES = 'httproutes.gateway.networking.k8s.io';

const GATEWAY = {
  apiVersion: 'gateway.networking.k8s.io/v1',
  kind: 'Gateway',
  metadata: { name: 'public', namespace: EDGE },
  spec: {
    gatewayClassName: 'istio',
    listeners: [{ name: 'http', protocol: 'HTTP', port: 80, hostname: '*.example.com', allowedRoutes: { namespaces: { from: 'All' } } }],
  },
};

const STOREFRONT = {
  apiVersion: 'gateway.networking.k8s.io/v1',
  kind: 'HTTPRoute',
  metadata: { name: 'storefront', namespace: SHOP },
  spec: {
    parentRefs: [{ name: 'public', namespace: EDGE }],
    hostnames: ['shop.example.com'],
    rules: [{ backendRefs: [{ name: 'recommender', port: 8080 }] }],
  },
};

/** A backend in another namespace with no ReferenceGrant there: the route is accepted, and the Gateway reports the reference refused. */
const CROSS = {
  apiVersion: 'gateway.networking.k8s.io/v1',
  kind: 'HTTPRoute',
  metadata: { name: 'cross', namespace: EDGE },
  spec: {
    parentRefs: [{ name: 'public' }],
    rules: [{ backendRefs: [{ name: 'recommender', namespace: SHOP, port: 8080 }] }],
  },
};

/** How long istiod may take to write a route's status: it reads the route a moment after the apply; the rest is a bound against a hang. */
const STATUS_WAIT = 60_000;
/** How long the Exposure page may take to show the routes: netatlas has read the cluster since the journey before this one. */
const FIRST_READ = 60_000;
/**
 * How long the address cell may take to follow the Gateway's status: the reader's watch hands each event over at once,
 * the store makes its snapshot 250 ms after the first event of a burst (src/server/sources/direct.ts), and the page
 * renders again at most every 2 s (src/components/frame/LiveStatus.tsx); the rest is a bound against a hang.
 */
const PAGE_WAIT = 30_000;

/** The status of the Accepted condition a route's status gives for the parent edge/public, or '' while it gives none. */
const accepted = (namespace: string, name: string): string =>
  kubectl(
    AMBIENT,
    '--namespace',
    namespace,
    'get',
    HTTP_ROUTES,
    name,
    '--output',
    `jsonpath={.status.parents[?(@.parentRef.name=="public")].conditions[?(@.type=="Accepted")].status}`,
  ).trim();

/** The Gateway's own Accepted condition, which istiod writes once it has read the Gateway. */
const gatewayAccepted = (): string =>
  kubectl(AMBIENT, '--namespace', EDGE, 'get', GATEWAYS, 'public', '--output', 'jsonpath={.status.conditions[?(@.type=="Accepted")].status}').trim();

/**
 * The Address cell's lines for the Gateway's status as it is now. Which type istiod writes while the Gateway's load
 * balancer has no address is not written in Istio's documentation, so each type's words are given: an IP address of
 * the kind network is private, and netatlas does not resolve a name.
 */
function addressLines(): string {
  const addresses = kubectl(AMBIENT, '--namespace', EDGE, 'get', GATEWAYS, 'public', '--output', 'jsonpath={range .status.addresses[*]}{.type} {.value}{"\\n"}{end}')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [type, value] = line.split(' ');
      if (type === 'IPAddress') return `${value}, private address`;
      if (type === 'Hostname') return `${value}, a name netatlas does not resolve`;
      throw new Error(`the Gateway edge/public has an address of a type this journey does not know: ${line}`);
    });
  return addresses.length ? addresses.join(' ') : 'no address yet';
}

/** The table of the cluster's ways in. */
const waysTable = (page: Page) => page.getByRole('region', { name: 'Ways in of ambient', exact: true });

const deleteObjects = () => {
  kubectl(AMBIENT, '--namespace', SHOP, 'delete', HTTP_ROUTES, 'storefront', '--ignore-not-found');
  kubectl(AMBIENT, 'delete', 'namespace', EDGE, '--ignore-not-found', '--wait=true', '--timeout=120s');
};

test.describe('a Gateway API route through Istio', () => {
  test.beforeAll(async () => {
    // The objects may first have to go: a run stopped before its afterAll.
    test.setTimeout(150_000 + 3 * STATUS_WAIT);
    deleteObjects();
    applyObject(AMBIENT, { apiVersion: 'v1', kind: 'Namespace', metadata: { name: EDGE } });
    applyObject(AMBIENT, { apiVersion: 'v1', kind: 'List', items: [GATEWAY, STOREFRONT, CROSS] });
    await expect.poll(gatewayAccepted, { message: 'istiod accepts the Gateway edge/public', timeout: STATUS_WAIT, intervals: [1_000] }).toBe('True');
    await expect.poll(() => accepted(SHOP, 'storefront'), { message: 'the Gateway edge/public accepts shop/storefront', timeout: STATUS_WAIT, intervals: [1_000] }).toBe('True');
    await expect.poll(() => accepted(EDGE, 'cross'), { message: 'the Gateway edge/public accepts edge/cross', timeout: STATUS_WAIT, intervals: [1_000] }).toBe('True');
  });

  test.afterAll(() => {
    test.setTimeout(150_000);
    deleteObjects();
  });

  test('a route to a Service of its own namespace leads to its workload, at the address the Gateway reports', async ({ page }) => {
    await page.goto('/exposure/ambient');
    const cells = rowCells(waysTable(page), 'HTTPRoute shop / storefront on Gateway edge / public');
    await expect(cells.nth(5)).toHaveText('shop / recommender', { timeout: FIRST_READ });
    await expect(cells.nth(2)).toHaveText('HTTP 80');
    await expect(cells.nth(3)).toHaveText('shop.example.com/');
    // Read with the status each time, so an address istiod writes after the route's acceptance is awaited, not missed.
    await expect
      .poll(
        async () => {
          const expected = addressLines();
          const shown = (await cells.nth(1).innerText()).replace(/\s+/g, ' ').trim();
          return shown === expected ? 'the same' : `the page shows "${shown}", the Gateway's status gives "${expected}"`;
        },
        { message: "the Address cell gives the Gateway's status address", timeout: PAGE_WAIT },
      )
      .toBe('the same');
  });

  test('a route to a Service of another namespace that no ReferenceGrant admits leads to no workload, and says why', async ({ page }) => {
    await page.goto('/exposure/ambient');
    await expect(rowCells(waysTable(page), 'HTTPRoute edge / cross on Gateway edge / public').nth(5)).toHaveText(
      'Service shop / recommender: not reached: Gateway edge / public reports that no ReferenceGrant in shop admits it.',
      { timeout: FIRST_READ },
    );
  });
});
