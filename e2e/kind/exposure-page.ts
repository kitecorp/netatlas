import type { Locator, Page } from '@playwright/test';

// What the Exposure page and the Policy map show of journey 34's example objects (exposure-objects.ts), read by that
// journey and by the pictures, so the picture reads the same rows and lines the journey holds.

/** The Istio route of the example objects, as its Way in cell names it. */
export const ISTIO_ROUTE = 'VirtualService exposure / storefront on Gateway exposure / public';

/** The note on the Istio route's path by a regular expression, to web. */
export const REGEX_NOTE = 'cannot tell which requests reach Service exposure / web: netatlas does not evaluate regular expressions.';

/** The table of one cluster's ways in. */
export const waysTable = (page: Page, cluster: string) => page.getByRole('region', { name: `Ways in of ${cluster}`, exact: true });

/** The accessible name of a kind's group header: the kind's label, then how many rows the group holds. */
export const headerName = (label: string) => new RegExp(`^${label}\\s*\\d+$`);

/** A kind's group of rows: the part of the table its header opens. A filter's inner locator is read inside each part, so it starts at the page. */
export const group = (page: Page, cluster: string, label: string): Locator =>
  waysTable(page, cluster)
    .getByRole('rowgroup')
    .filter({ has: page.getByRole('rowheader', { name: headerName(label) }) });

/**
 * The rows of atlas-b's Istio route group: the group's header, then one row for each workload behind the route, db and
 * web of exposure before recommender of shop, as the workloads come sorted by their ids (namespace, kind, name), then a
 * row of the route's notes. The route's own cells sit in its first row and span the other three, so a later row holds
 * no name of its own and is found by its place. The notes' row holds one cell under Behind it and Marks, so a note about
 * one workload never reads as said of the workload on its line.
 */
export const istioRows = (page: Page) => group(page, 'atlas-b', 'Istio route').getByRole('row');

/** The Istio route's notes' row, after its header and its three workloads' rows. */
export const istioNotesRow = (page: Page) => istioRows(page).nth(4);

/** The spoken label of every line the Policy map draws from the Internet to a workload a way in reaches. */
export const WAY_IN_LINES = /^From Internet to .+, ways in from outside: /;

/** The example gateway's load balancer as an address line of the Istio route through it. */
export const GATEWAY_BALANCER = '10.0.0.7, private address, through Service exposure / public-gw';

/**
 * The spoken labels of atlas-b's lines from the Internet with the example objects, one for each workload a way in
 * reaches: web by its external IP, with the Istio route's path it cannot tell about; public-gw by its load balancer and
 * node port; host-port by its node's port; recommender by the Istio route's host and path; db by the Istio route's tcp
 * route through the gateway. kube-system and istio-system are hidden, so these five are the map's only such lines.
 */
export const INTERNET_LINES = [
  'From Internet to web, ways in from outside: 203.0.113.10, public address; cannot tell: shop.example.com, paths matching a regular expression',
  "From Internet to public-gw, ways in from outside: 10.0.0.7, private address; every node's address, port 30480",
  "From Internet to host-port, ways in from outside: its node's address, port 30443",
  'From Internet to recommender, ways in from outside: shop.example.com/recommend',
  `From Internet to db, ways in from outside: ${GATEWAY_BALANCER}`,
] as const;
