import { describe, expect, it } from 'vitest';
import { NO_ADDRESS_YET } from './address-words';
import type { WayIn, WaysIn } from './exposure-types';
import { behindOf, hostBehindOf, reachedAt, wayIn, waysIn } from './fixtures/exposure';
import { COUNTED_WAYS, INGRESSES_REFUSED_LINE, INVOICES_ROUTE, NO_WAYS, NO_WAYS_INGRESSES_REFUSED, STOREFRONT_INGRESS } from './fixtures/exposure-pages';
import { STOREFRONT_AT_NODE_PORTS, STOREFRONT_ROUTE, STOREFRONT_WAITING, WEB_EXTERNAL } from './fixtures/way-in-lines';
import { allWaysInText, panelWaysIn, type PanelWayInLine } from './panel-ways-in';

// The cluster the page fixtures name.
const CLUSTER = 'c';

/** A Deployment as the map's panel names it: its address for the link, and its id for the ways that lead to it. */
const deployment = (namespace: string, name: string) => ({ namespace, kind: 'Deployment', name, id: `${namespace}/Deployment/${name}` });

const CART = deployment('shop', 'cart');
const INVOICER = deployment('billing', 'invoicer');

/** The storefront Ingress to frontend and cart, and the invoices route to invoicer that netatlas is not sure of. */
const STOREFRONT_WAYS = waysIn([STOREFRONT_INGRESS, INVOICES_ROUTE]);

describe("the Ways in section of a workload's panel", () => {
  it('lists a host and path to the workload with the way it goes through, its address and its port, and links to the Ways in tab', () => {
    expect(panelWaysIn(STOREFRONT_WAYS, CLUSTER, CART)).toStrictEqual({
      count: '1',
      notes: [],
      lines: [
        {
          key: 'ingress/shop/storefront shop.example.com/cart',
          text: 'shop.example.com/cart',
          host: true,
          note: 'through Ingress shop / storefront, at lb-7f3a.example.net, a name netatlas does not resolve',
          rule: 'HTTP 80',
          sure: true,
        },
      ],
      empty: null,
      href: '/workloads/c/shop/Deployment/cart/ways-in',
    });
  });

  // A way with no host and path of its own for the workload: its address is the line's text, so the note names only
  // the way, and a line netatlas is not sure of says cannot tell where the ports would be. Its only line is one
  // netatlas is not sure of, so the heading says cannot tell, as the Workloads list and the Summary card do.
  it('lists a way it is not sure of by its address, as cannot tell, counts cannot tell and links it', () => {
    expect(panelWaysIn(STOREFRONT_WAYS, CLUSTER, INVOICER)).toStrictEqual({
      count: 'cannot tell',
      notes: [],
      lines: [
        {
          key: 'gateway-route/edge/HTTPRoute/invoices/edge/public',
          text: '198.51.100.24, public address',
          host: false,
          note: 'through HTTPRoute edge / invoices on Gateway edge / public',
          rule: 'cannot tell',
          sure: false,
        },
      ],
      empty: null,
      href: '/workloads/c/billing/Deployment/invoicer/ways-in',
    });
  });

  it('says a host line has no address yet where its way has none, and joins the ports', () => {
    const noAddressYet: WayIn = reachedAt(STOREFRONT_INGRESS, { address: [NO_ADDRESS_YET], ports: ['HTTP 80', 'HTTPS 443'] });
    expect(panelWaysIn(waysIn([noAddressYet]), CLUSTER, CART).lines).toStrictEqual<PanelWayInLine[]>([
      {
        key: 'ingress/shop/storefront shop.example.com/cart',
        text: 'shop.example.com/cart',
        host: true,
        note: 'through Ingress shop / storefront; no address yet',
        rule: 'HTTP 80, HTTPS 443',
        sure: true,
      },
    ]);
  });

  // An Istio route names the Service its gateway is reached through after each address line, so the line that says it
  // has no address yet is longer than the words alone and still means the same.
  it('says a host line of an Istio route has no address yet where its gateway has none', () => {
    const route = wayIn(
      { kind: 'istio-route', id: 'istio-route/shop/storefront/istio-system/public', namespace: 'shop', object: 'VirtualService shop / storefront on Gateway istio-system / public' },
      {
        address: ['no address yet, through Service istio-system / ingressgateway'],
        ports: ['HTTP 80'],
        hosts: ['shop.example.com/cart'],
        hostsBehind: [hostBehindOf('shop.example.com/cart', behindOf(CART.id))],
        from: ['any address'],
        behind: [behindOf(CART.id)],
      },
    );
    expect(panelWaysIn(waysIn([route]), CLUSTER, CART).lines).toStrictEqual<PanelWayInLine[]>([
      {
        key: 'istio-route/shop/storefront/istio-system/public shop.example.com/cart',
        text: 'shop.example.com/cart',
        host: true,
        note: 'through VirtualService shop / storefront on Gateway istio-system / public; no address yet',
        rule: 'HTTP 80',
        sure: true,
      },
    ]);
  });

  // The gateway's load balancer has no address yet, but its node ports take requests today, and the map draws the
  // line: the note names the first address line that is there, never "no address yet".
  it("names the first address that is there under a host line whose way's first address line is not there yet", () => {
    const frontend = deployment('shop', 'frontend');
    expect(panelWaysIn(waysIn([STOREFRONT_AT_NODE_PORTS]), CLUSTER, frontend).lines.map((l: PanelWayInLine) => [l.text, l.note])).toStrictEqual([
      [
        'shop.example.com/',
        "through VirtualService shop / storefront on Gateway istio-ingress / public, at every node's address, port 30080, through Service istio-ingress / istio-ingressgateway",
      ],
    ]);
  });

  // The storefront's tcp route to cart is on its TCP server alone: cart's line is reached at the node port that carries
  // port 5432 and names that server's ports, not the HTTP server's, which the way also lists.
  it("names a line with no host at its own server's address and ports, not those of its way's other server", () => {
    expect(panelWaysIn(waysIn([STOREFRONT_AT_NODE_PORTS]), CLUSTER, CART).lines).toStrictEqual<PanelWayInLine[]>([
      {
        key: 'istio-route/shop/storefront/istio-ingress/public',
        text: "every node's address, port 30432, through Service istio-ingress / istio-ingressgateway",
        host: false,
        note: 'through VirtualService shop / storefront on Gateway istio-ingress / public',
        rule: 'TCP 5432, TCP 30432',
        sure: true,
      },
    ]);
  });

  // The host line is on a server that only the load balancer with no address yet carries, while a node port carries
  // another server of the same way: the note and the ports follow the line, not the way.
  it("says a host line has no address yet where its own server has none, though its way is reached elsewhere", () => {
    const waiting = 'no address yet, through Service istio-ingress / istio-ingressgateway';
    const route = wayIn(
      { kind: 'istio-route', id: 'istio-route/shop/storefront/istio-ingress/public', namespace: 'shop', object: 'VirtualService shop / storefront on Gateway istio-ingress / public' },
      {
        address: [waiting, "every node's address, port 30432, through Service istio-ingress / istio-ingressgateway"],
        ports: ['HTTP 80', 'TCP 5432', 'TCP 30432'],
        hosts: ['shop.example.com/cart'],
        hostsBehind: [{ ...hostBehindOf('shop.example.com/cart', behindOf(CART.id)), address: [waiting], ports: ['HTTP 80'] }],
        from: ['any address'],
        behind: [behindOf(CART.id)],
      },
    );
    expect(panelWaysIn(waysIn([route]), CLUSTER, CART).lines).toStrictEqual<PanelWayInLine[]>([
      {
        key: 'istio-route/shop/storefront/istio-ingress/public shop.example.com/cart',
        text: 'shop.example.com/cart',
        host: true,
        note: 'through VirtualService shop / storefront on Gateway istio-ingress / public; no address yet',
        rule: 'HTTP 80',
        sure: true,
      },
    ]);
  });

  // The line's text already says it has no address yet, so the note does not say it a second time.
  it('names a line with no host and no address yet by those words, and its note names only the way', () => {
    const balancer = wayIn(
      { kind: 'load-balancer', id: 'load-balancer/shop/cart', namespace: 'shop', object: 'Service shop / cart' },
      { address: [NO_ADDRESS_YET], ports: ['TCP 443'], from: ['any address'], behind: [behindOf(CART.id)] },
    );
    expect(panelWaysIn(waysIn([balancer]), CLUSTER, CART).lines).toStrictEqual<PanelWayInLine[]>([
      { key: 'load-balancer/shop/cart', text: 'no address yet', host: false, note: 'through Service shop / cart', rule: 'TCP 443', sure: true },
    ]);
  });

  // An Ingress whose status gives an address and a name: the note is one line, so it gives the first only.
  it("gives a host line's first address only", () => {
    const twoAddresses: WayIn = reachedAt(STOREFRONT_INGRESS, { address: ['203.0.113.10, public address', 'lb-7f3a.example.net, a name netatlas does not resolve'] });
    expect(panelWaysIn(waysIn([twoAddresses]), CLUSTER, CART).lines.map((l: PanelWayInLine) => l.note)).toStrictEqual(['through Ingress shop / storefront, at 203.0.113.10, public address']);
  });

  // A way whose status gives no address at all: there is no address to name after the way.
  it('names only the way under a host line whose way has no address', () => {
    const noAddress: WayIn = reachedAt(STOREFRONT_INGRESS, { address: [] });
    expect(panelWaysIn(waysIn([noAddress]), CLUSTER, CART).lines.map((l: PanelWayInLine) => l.note)).toStrictEqual(['through Ingress shop / storefront']);
  });

  // With no host and no address, the line's text is the way itself, so a note naming the way would say it twice.
  it('names a line with no host and no address by its way, with no note under it', () => {
    const hostPort = wayIn({ kind: 'host-port', id: 'host-port/shop/Deployment/cart', namespace: 'shop', object: 'Pod shop / cart-7c9d8f6b5-k2m4x' }, { ports: ['TCP 8443'], behind: [behindOf(CART.id)] });
    expect(panelWaysIn(waysIn([hostPort]), CLUSTER, CART).lines).toStrictEqual<PanelWayInLine[]>([
      { key: 'host-port/shop/Deployment/cart', text: 'Pod shop / cart-7c9d8f6b5-k2m4x', host: false, note: '', rule: 'TCP 8443', sure: true },
    ]);
  });

  it('gives no ports for a sure line whose way names none', () => {
    const noPorts: WayIn = reachedAt(STOREFRONT_INGRESS, { ports: [] });
    expect(panelWaysIn(waysIn([noPorts]), CLUSTER, CART).lines.map((l: PanelWayInLine) => [l.rule, l.sure])).toStrictEqual([['', true]]);
  });

  // A TCP route of Istio has no host and path, so the workload gets a line by the way's address, which an Istio way
  // writes with the Service of its gateway; the note still names the VirtualService.
  it("names a line with no host on an Istio route by the route's address, with its gateway's Service", () => {
    const tcpRoute = wayIn(
      { kind: 'istio-route', id: 'istio-route/shop/db/shop/public', namespace: 'shop', object: 'VirtualService shop / db on Gateway shop / public' },
      {
        address: ['10.0.0.7, private address, through Service shop / public-gw', "every node's address, port 30480, through Service shop / public-gw"],
        ports: ['TCP 5432'],
        from: ['any address'],
        behind: [behindOf(CART.id)],
      },
    );
    expect(panelWaysIn(waysIn([tcpRoute]), CLUSTER, CART).lines).toStrictEqual<PanelWayInLine[]>([
      {
        key: 'istio-route/shop/db/shop/public',
        text: '10.0.0.7, private address, through Service shop / public-gw',
        host: false,
        note: 'through VirtualService shop / db on Gateway shop / public',
        rule: 'TCP 5432',
        sure: true,
      },
    ]);
  });

  // The heading gives the count the Workloads list and the Summary card give: the two sure lines, and more may lead
  // there through the line netatlas is not sure of. The lines come in the order of the Ways in tab: host lines first,
  // then the ways that lead to it by their address only, in the Exposure page's order of kinds.
  it("gives the list's count in words, two or more, and lists the host lines first", () => {
    expect(panelWaysIn(COUNTED_WAYS, CLUSTER, CART)).toStrictEqual({
      count: '2 or more',
      notes: [],
      lines: [
        {
          key: 'gateway-route/shop/HTTPRoute/storefront/edge/public shop.example.com/',
          text: 'shop.example.com/',
          host: true,
          note: 'through HTTPRoute shop / storefront on Gateway edge / public, at 198.51.100.24, public address',
          rule: 'cannot tell',
          sure: false,
        },
        { key: 'load-balancer/shop/web', text: '10.0.0.7, private address', host: false, note: 'through Service shop / web', rule: 'TCP 443', sure: true },
        { key: 'node-port/shop/web', text: "every node's address, port 31443", host: false, note: 'through Service shop / web', rule: 'TCP 31443', sure: true },
      ],
      empty: null,
      href: '/workloads/c/shop/Deployment/cart/ways-in',
    });
  });

  // web of the exposure journey's objects: two sure lines (the Ingress that has no address yet and the external IP) and
  // the Istio route's regular expression, which netatlas is not sure of. The panel lists three lines and counts as the
  // Workloads list does.
  it('counts two or more for web, which two sure lines and one netatlas is not sure of lead to', () => {
    expect(panelWaysIn(waysIn([STOREFRONT_ROUTE, STOREFRONT_WAITING, WEB_EXTERNAL]), CLUSTER, deployment('exposure', 'web')).count).toBe('2 or more');
  });

  // Every kind was read, but another way may lead to a workload netatlas cannot name, so cart's one sure line may not
  // be all: the heading says one or more, as the Workloads list does.
  it('counts one or more for one sure line where a way may lead to a workload netatlas cannot name', () => {
    const loose = wayIn(
      { kind: 'ingress', id: 'ingress/shop/loose', namespace: 'shop', object: 'Ingress shop / loose' },
      { address: ['198.51.100.9, public address'], hosts: ['any host, any path'], anyWorkload: true },
    );
    const balancer = wayIn(
      { kind: 'load-balancer', id: 'load-balancer/shop/cart', namespace: 'shop', object: 'Service shop / cart' },
      { address: ['10.0.0.8, private address'], ports: ['TCP 443'], from: ['any address'], behind: [behindOf(CART.id)] },
    );
    expect(panelWaysIn(waysIn([balancer, loose], { unsure: true }), CLUSTER, CART).count).toBe('1 or more');
  });

  // Where a kind was not read, the lines found are still listed, with the kind not read above them, and the one sure
  // line counts as one or more, since the kind not read may hold more.
  it('keeps the notes of what was not read above the lines it found, and counts one or more', () => {
    const refusedIngresses: WaysIn = { ...STOREFRONT_WAYS, unread: [INGRESSES_REFUSED_LINE], grant: true, unsure: true };
    expect(panelWaysIn(refusedIngresses, CLUSTER, CART)).toStrictEqual({
      count: '1 or more',
      notes: [INGRESSES_REFUSED_LINE],
      lines: [
        {
          key: 'ingress/shop/storefront shop.example.com/cart',
          text: 'shop.example.com/cart',
          host: true,
          note: 'through Ingress shop / storefront, at lb-7f3a.example.net, a name netatlas does not resolve',
          rule: 'HTTP 80',
          sure: true,
        },
      ],
      empty: null,
      href: '/workloads/c/shop/Deployment/cart/ways-in',
    });
  });
});

// The heading says 0 only where netatlas is sure nothing leads to the workload; elsewhere it says cannot tell, and the
// sentence under it, the Ways in tab's, says why.
describe("the Ways in section of a workload's panel with no line", () => {
  it('counts 0 and says nothing opens the workload when netatlas read every kind', () => {
    expect(panelWaysIn(NO_WAYS, CLUSTER, CART)).toStrictEqual({
      count: '0',
      notes: [],
      lines: [],
      empty: 'Nothing opens cart to outside the cluster: no load balancer, node port, external IP, Ingress, Gateway route, Istio route, host port or host networking leads to it.',
      href: null,
    });
  });

  it('says cannot tell and gives the note of what was not read when Ingresses were refused', () => {
    expect(panelWaysIn(NO_WAYS_INGRESSES_REFUSED, CLUSTER, CART)).toStrictEqual({
      count: 'cannot tell',
      notes: [INGRESSES_REFUSED_LINE],
      lines: [],
      empty: 'netatlas found no way in to cart in what it could read.',
      href: null,
    });
  });

  // Every kind was read, but a route may lead to a workload netatlas cannot name: cart may be behind it, so its 0 is
  // not known although nothing is listed as not read.
  it('says cannot tell when a way may lead to a workload netatlas cannot name, with nothing unread', () => {
    const anyWorkload = wayIn(
      { kind: 'istio-route', id: 'istio-route/shop/storefront/shop/public', namespace: 'shop', object: 'VirtualService shop / storefront on Gateway shop / public' },
      { address: ['203.0.113.10, public address'], ports: ['HTTP 80'], from: ['any address'], anyWorkload: true },
    );
    expect(panelWaysIn(waysIn([anyWorkload], { unsure: true }), CLUSTER, CART)).toStrictEqual({
      count: 'cannot tell',
      notes: [],
      lines: [],
      empty: 'netatlas found no way in to cart in what it could read.',
      href: null,
    });
  });
});

it('names the link to every way in of the workload', () => {
  expect(allWaysInText('web')).toBe('All ways in of web');
});
