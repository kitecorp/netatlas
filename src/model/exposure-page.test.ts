import { describe, expect, it } from 'vitest';
import {
  BY_ADDRESS_ONLY,
  EXPOSURE_CHOOSE,
  EXPOSURE_RULES_LINE,
  exposureFilter,
  exposureLead,
  exposureTableLabel,
  exposureView,
  grantHintsOnce,
  kindsSummary,
  waysInTab,
  waysInTabLabel,
  waysInTabLead,
  type BehindCell,
  type ExposureFilter,
  type ExposureView,
} from './exposure-page';
import type { WayIn, WaysIn } from './exposure-types';
import { NOW } from './fixtures/clusters';
import { behindOf, wayIn, wayInLine, waysIn } from './fixtures/exposure';
import { INGRESSES_REFUSED_LINE, INVOICES_ROUTE, NO_WAYS, NO_WAYS_INGRESSES_REFUSED, snapshotOf, STOREFRONT_INGRESS, STOREFRONT_RESOURCES } from './fixtures/exposure-pages';
import { DATA } from './fixtures/findings';
import { SHOP } from './fixtures/shop';
import type { ClusterSnapshot } from './types';

const STOREFRONT = snapshotOf(STOREFRONT_RESOURCES);
const NO_FILTER: ExposureFilter = { namespaces: null, kinds: null, open: false, query: '' };

const view = (s: ClusterSnapshot, ways: WaysIn, params: Readonly<Record<string, string | string[]>> = {}): ExposureView => exposureView(s, ways, exposureFilter(params));
/** The ids of the rows shown, groups flattened in their order. */
const shownIds = (v: ExposureView) => v.groups.flatMap((g) => g.rows.map((row) => row.way.id));

describe("the Exposure page's filters", () => {
  // A kind the page does not know is dropped, so a hand-written address never filters on it.
  it("the filter's parameters", () => {
    expect([exposureFilter({ ns: ['shop', 'exposure'], kind: ['ingress', 'bogus'], open: '1', q: ' cart ' }), exposureFilter({})]).toStrictEqual<ExposureFilter[]>([
      { namespaces: ['shop', 'exposure'], kinds: ['ingress'], open: true, query: 'cart' },
      NO_FILTER,
    ]);
  });

  it('the summary of the Kind of way in filter', () => {
    expect([kindsSummary(null), kindsSummary(['ingress', 'node-port'])]).toStrictEqual(['Kind of way in: all', 'Kind of way in: Ingress, Node port']);
  });

  const BOTH = waysIn([STOREFRONT_INGRESS, INVOICES_ROUTE]);

  // Search reads the way in, its address, its hosts and paths and the workloads behind it, in any case.
  it.each<[string, Record<string, string | string[]>, string[]]>([
    ['no filter', {}, ['ingress/shop/storefront', 'gateway-route/edge/HTTPRoute/invoices/edge/public']],
    ['Namespaces, by the namespace of the way in', { ns: 'edge' }, ['gateway-route/edge/HTTPRoute/invoices/edge/public']],
    ['Kind of way in', { kind: 'ingress' }, ['ingress/shop/storefront']],
    ['Search, a part of the address in another case', { q: 'LB-7F3A' }, ['ingress/shop/storefront']],
    ['Search, a host and path', { q: 'example.com/cart' }, ['ingress/shop/storefront']],
    ['Search, the words of a workload behind it', { q: 'billing / invoicer' }, ['gateway-route/edge/HTTPRoute/invoices/edge/public']],
    ['Search, the way in itself', { q: 'HTTPRoute edge' }, ['gateway-route/edge/HTTPRoute/invoices/edge/public']],
  ])('%s', (_filter, params, expected) => {
    expect(shownIds(view(STOREFRONT, BOTH, params))).toStrictEqual(expected);
  });

  // The Namespaces filter offers each namespace of the ways in once, by name, as the other pickers do.
  it('the namespaces the Namespaces filter offers', () => {
    const inShop = wayIn({ kind: 'load-balancer', id: 'load-balancer/shop/web', namespace: 'shop', object: 'Service shop / web' });
    const inBilling = wayIn({ kind: 'load-balancer', id: 'load-balancer/billing/invoicer', namespace: 'billing', object: 'Service billing / invoicer' });
    expect(view(STOREFRONT, waysIn([STOREFRONT_INGRESS, INVOICES_ROUTE, inShop, inBilling])).namespaces).toStrictEqual(['billing', 'edge', 'shop']);
  });

  it('filters that leave no way in', () => {
    const v = view(STOREFRONT, waysIn([STOREFRONT_INGRESS]), { q: 'nothing-here' });
    expect([v.groups, v.empty]).toStrictEqual([[], 'No way in matches these filters.']);
  });
});

describe('the ways in, grouped by kind', () => {
  it('an Ingress to two workloads', () => {
    const v = view(STOREFRONT, waysIn([STOREFRONT_INGRESS]));
    expect([
      v.groups.map((g) => ({ kind: g.kind, label: g.label, count: g.count })),
      v.groups.flatMap((g) => g.rows.flatMap((row) => row.behind.map((b) => [b.text, b.href]))),
      v.empty,
    ]).toStrictEqual([
      [{ kind: 'ingress', label: 'Ingress', count: '1' }],
      [
        ['shop / cart', '/workloads/c/shop/Deployment/cart/ways-in'],
        ['shop / frontend', '/workloads/c/shop/Deployment/frontend/ways-in'],
      ],
      null,
    ]);
  });

  // The groups follow the order of the kinds, and a kind with no row has no group.
  it('one group per kind with a row, in the order of the kinds', () => {
    const v = view(STOREFRONT, waysIn([STOREFRONT_INGRESS, INVOICES_ROUTE]));
    expect(v.groups.map((g) => [g.kind, g.label, g.count])).toStrictEqual([
      ['ingress', 'Ingress', '1'],
      ['gateway-route', 'Gateway route', '1'],
    ]);
  });

  // A workload netatlas is not sure the way leads to says so beside its name.
  it('a workload behind a route netatlas is not sure of', () => {
    const v = view(STOREFRONT, waysIn([INVOICES_ROUTE]));
    expect(v.groups.flatMap((g) => g.rows.flatMap((row) => row.behind.map((b) => b.text)))).toStrictEqual(['billing / invoicer, maybe']);
  });

  /** SHOP with Kubescape's findings read: recommender is open with 0 critical and 9 high vulnerabilities; cart is restricted both ways and its image was not scanned. */
  const SHOP_READ = snapshotOf(SHOP, { findings: { state: 'read', at: NOW, data: DATA } });
  const name = (kind: WayIn['kind'], id: string): Pick<WayIn, 'kind' | 'id' | 'namespace' | 'object'> => ({ kind, id, namespace: 'shop', object: id });
  const TO_RECOMMENDER = wayIn(name('load-balancer', 'load-balancer/shop/recommender'), { behind: [behindOf('shop/Deployment/recommender')] });
  const TO_CART = wayIn(name('ingress', 'ingress/shop/cart'), { behind: [behindOf('shop/Deployment/cart', false)] });

  // Behind it, each workload carries what the Workloads list shows of it: whether it is open, and its vulnerabilities.
  it('the marks of each workload behind a way in', () => {
    const v = view(SHOP_READ, waysIn([TO_RECOMMENDER, TO_CART]));
    expect(v.groups.flatMap((g) => g.rows.flatMap((row) => row.behind))).toStrictEqual<BehindCell[]>([
      { text: 'shop / recommender', href: '/workloads/c/shop/Deployment/recommender/ways-in', open: true, vulnerabilities: '0 · 9' },
      { text: 'shop / cart, maybe', href: '/workloads/c/shop/Deployment/cart/ways-in', open: false, vulnerabilities: 'not scanned' },
    ]);
  });

  // Open only keeps a way in with an open workload behind it.
  it('Open only', () => {
    expect(shownIds(view(SHOP_READ, waysIn([TO_RECOMMENDER, TO_CART]), { open: '1' }))).toStrictEqual(['load-balancer/shop/recommender']);
  });
});

describe('a cluster with no way in', () => {
  // None found is certain only when netatlas read every kind; else the page says it found none in what it could read.
  it('nothing unread', () => {
    const v = view(STOREFRONT, NO_WAYS);
    expect([v.groups, v.empty, v.notes, v.grant]).toStrictEqual([
      [],
      'Nothing in c is opened to outside by a load balancer, a node port, an external IP, an Ingress, a Gateway route, an Istio route, a host port or host networking.',
      [],
      false,
    ]);
  });

  it('Ingresses refused', () => {
    const v = view(STOREFRONT, NO_WAYS_INGRESSES_REFUSED);
    expect([v.groups, v.empty, v.notes, v.grant]).toStrictEqual([[], 'netatlas found no way into c in what it could read.', [INGRESSES_REFUSED_LINE], true]);
  });

  // What was not read comes first, then why the cluster has no route at all.
  it('a cluster without the Gateway API', () => {
    expect(view(STOREFRONT, waysIn([], { unread: [INGRESSES_REFUSED_LINE], grant: true, unsure: true, gatewayApiAbsent: true })).notes).toStrictEqual([
      INGRESSES_REFUSED_LINE,
      'This cluster serves no Gateway API, so it has no routes.',
    ]);
  });
});

// The count of rows a filter leaves may be short while a kind of way in was not read, and only then.
describe('whether the ways in listed may be more', () => {
  const ONE_WAY_UNREAD = waysIn([STOREFRONT_INGRESS], { unread: [INGRESSES_REFUSED_LINE], grant: true, unsure: true });

  it.each<[string, WaysIn, boolean]>([
    ['every kind read, no way in', NO_WAYS, false],
    ['every kind read, one way in', waysIn([STOREFRONT_INGRESS]), false],
    ['Ingresses refused, no way in found', NO_WAYS_INGRESSES_REFUSED, true],
    ['Ingresses refused, one way in found', ONE_WAY_UNREAD, true],
    // The note that the cluster serves no Gateway API is a fact netatlas read, so it leaves the count as it is.
    ['no Gateway API served, every kind read', waysIn([STOREFRONT_INGRESS], { gatewayApiAbsent: true }), false],
  ])('%s', (_case, ways, expected) => {
    expect(view(STOREFRONT, ways).more).toBe(expected);
  });

  // The filters take rows out of the table, never what netatlas could not read.
  it('stays so while a filter leaves no way in', () => {
    expect(view(STOREFRONT, ONE_WAY_UNREAD, { q: 'nothing-here' }).more).toBe(true);
  });
});

describe("the Exposure page's words", () => {
  it('the lead, the table, the choice of cluster and the rules a role needs', () => {
    expect([exposureLead('atlas-b'), exposureTableLabel('atlas-b'), EXPOSURE_CHOOSE, EXPOSURE_RULES_LINE]).toStrictEqual([
      'The ways into atlas-b from outside it, and the workloads behind each. Whether an address can be reached from the Internet depends on the network around the cluster, which netatlas does not see.',
      'Ways in of atlas-b',
      'Choose a cluster to see its ways in.',
      "netatlas 0.11.0 reads Ingresses, IngressClasses, HTTPRoutes, GRPCRoutes, TLSRoutes, TCPRoutes, UDPRoutes, Istio's Gateways and VirtualServices. A role set up by an earlier release does not grant them:",
    ]);
  });
});

describe("a workload's Ways in tab", () => {
  const CART = 'shop/Deployment/cart';

  it('the label of its table', () => {
    expect(waysInTabLabel('cart')).toBe('Ways in to cart');
  });

  // Whether an address can be reached from the Internet is not known here, so the lead says so, as the Exposure page's does.
  it('the lead above its table, and the words of a line with no host', () => {
    expect([waysInTabLead('web', 'atlas-b'), BY_ADDRESS_ONLY]).toStrictEqual([
      'The ways into web from outside atlas-b. Whether an address can be reached from the Internet depends on the network around the cluster, which netatlas does not see.',
      'by its address only',
    ]);
  });

  // Nothing leads to the workload: certain only when netatlas read every kind. Each host and path that leads to it is a
  // line of its own.
  it.each<[string, WaysIn, ReturnType<typeof waysInTab>]>([
    [
      'no way in, nothing unread',
      NO_WAYS,
      {
        lines: [],
        empty: 'Nothing opens cart to outside the cluster: no load balancer, node port, external IP, Ingress, Gateway route, Istio route, host port or host networking leads to it.',
        notes: [],
      },
    ],
    ['no way in found, Ingresses refused', NO_WAYS_INGRESSES_REFUSED, { lines: [], empty: 'netatlas found no way in to cart in what it could read.', notes: [INGRESSES_REFUSED_LINE] }],
    ['an Ingress to it', waysIn([STOREFRONT_INGRESS, INVOICES_ROUTE]), { lines: [wayInLine('shop.example.com/cart', STOREFRONT_INGRESS, true)], empty: null, notes: [] }],
  ])('%s', (_case, ways, expected) => {
    expect(waysInTab(ways, CART, 'cart')).toStrictEqual(expected);
  });

  // The invoices route names no host, so its line to invoicer is the way's address alone, and netatlas is not sure of it.
  it('a route with no host to it, not sure', () => {
    expect(waysInTab(waysIn([STOREFRONT_INGRESS, INVOICES_ROUTE]), 'billing/Deployment/invoicer', 'invoicer')).toStrictEqual<ReturnType<typeof waysInTab>>({
      lines: [wayInLine(null, INVOICES_ROUTE, false)],
      empty: null,
      notes: [],
    });
  });
});

describe("where the grant commands go on a page with both the ways' lines and Kubescape's", () => {
  // The commands are the same for both, since one upgrade of the chart grants every rule, so a page shows them once.
  const HINTS = [
    {
      login: 'inCluster',
      text: 'If netatlas runs in c, upgrade its chart to give its role the new read rules:',
      command: 'helm upgrade netatlas oci://ghcr.io/kitecorp/charts/netatlas --kube-context <cluster-to-read> --namespace netatlas --reset-then-reuse-values',
    },
  ] as const;

  it("the role refused a kind the ways in rest on: with the ways' lines", () => {
    expect(grantHintsOnce(true, HINTS)).toStrictEqual({ ways: HINTS, kubescape: [] });
  });

  // Kubescape's lines show the commands only where its results or records were refused.
  it("no kind the ways in rest on was refused: with Kubescape's lines", () => {
    expect(grantHintsOnce(false, HINTS)).toStrictEqual({ ways: [], kubescape: HINTS });
  });
});
