// The ways in of the example objects that the exposure journey makes on atlas-b, written out as the rules give them, so
// the map's rows of the Internet's lines read the words a person sees there. web is reached three ways: by the Istio
// route's regular expression, which netatlas is not sure of, by an Ingress that has no address yet, and by an external
// IP. public-gw, the gateway's own Service, is a load balancer and a node port. recommender is reached by the Istio
// route's `/recommend`. Beside them, one Istio route of shop whose gateway is reached at its node ports while its load
// balancer has no address yet.
import { NO_ADDRESS_YET } from '../address-words';
import type { WayIn, WayInLine } from '../exposure-types';
import { behindOf, hostBehindOf, reachedAt, wayIn, wayInLine } from './exposure';

export const WEB = 'exposure/Deployment/web';
export const PUBLIC_GW = 'exposure/Deployment/public-gw';
export const RECOMMENDER = 'shop/Deployment/recommender';

/** The Istio route's host line for web: a regular expression, so netatlas cannot tell which paths lead there. */
export const REGEX_HOST = 'shop.example.com, paths matching a regular expression';

/** The VirtualService storefront on the Istio Gateway public, served by public-gw's pods at its load balancer and node port. */
export const STOREFRONT_ROUTE: WayIn = wayIn(
  { kind: 'istio-route', id: 'istio-route/exposure/storefront/exposure/public', namespace: 'exposure', object: 'VirtualService exposure / storefront on Gateway exposure / public' },
  {
    address: ['10.0.0.7, private address, through Service exposure / public-gw', "every node's address, port 30480, through Service exposure / public-gw"],
    ports: ['HTTP 80', 'HTTP 30480'],
    hosts: ['shop.example.com/recommend', REGEX_HOST],
    hostsBehind: [hostBehindOf('shop.example.com/recommend', behindOf(RECOMMENDER)), hostBehindOf(REGEX_HOST, behindOf(WEB, false))],
    from: ['any address'],
    behind: [behindOf(RECOMMENDER), behindOf(WEB, false)],
  },
);

/**
 * The same route while public-gw's load balancer has no address yet and no node port serves it: the route names the
 * Service after the address words, as it does after every address of its gateway.
 */
export const STOREFRONT_ROUTE_WAITING: WayIn = reachedAt(STOREFRONT_ROUTE, { address: [`${NO_ADDRESS_YET}, through Service exposure / public-gw`], ports: ['HTTP 80'] });

/** The Ingress storefront, sending `shop.example.com/` to web; no controller has given it an address yet. */
export const STOREFRONT_WAITING: WayIn = wayIn(
  { kind: 'ingress', id: 'ingress/exposure/storefront', namespace: 'exposure', object: 'Ingress exposure / storefront' },
  {
    address: [NO_ADDRESS_YET],
    ports: ['HTTP 80'],
    hosts: ['shop.example.com/'],
    hostsBehind: [hostBehindOf('shop.example.com/', behindOf(WEB))],
    from: ['any address'],
    behind: [behindOf(WEB)],
  },
);

/** The Service web-external, which gives web the external IP 203.0.113.10. */
export const WEB_EXTERNAL: WayIn = wayIn(
  { kind: 'external-ip', id: 'external-ip/exposure/web-external', namespace: 'exposure', object: 'Service exposure / web-external' },
  { address: ['203.0.113.10, public address'], ports: ['TCP 8080'], from: ['any address'], behind: [behindOf(WEB)] },
);

/** public-gw's load balancer, whose status names 10.0.0.7. */
export const PUBLIC_GW_BALANCER: WayIn = wayIn(
  { kind: 'load-balancer', id: 'load-balancer/exposure/public-gw', namespace: 'exposure', object: 'Service exposure / public-gw' },
  { address: ['10.0.0.7, private address'], ports: ['HTTP 80'], from: ['any address'], behind: [behindOf(PUBLIC_GW)] },
);

/** public-gw's node port 30480. */
export const PUBLIC_GW_NODE_PORT: WayIn = wayIn(
  { kind: 'node-port', id: 'node-port/exposure/public-gw', namespace: 'exposure', object: 'Service exposure / public-gw' },
  { address: ["every node's address, port 30480"], ports: ['HTTP 30480'], from: ['any address'], behind: [behindOf(PUBLIC_GW)] },
);

export const SHOP_FRONTEND = 'shop/Deployment/frontend';
export const SHOP_CART = 'shop/Deployment/cart';

/**
 * Where the host line `shop.example.com/` of the storefront below is reached: its HTTP server on port 80, at the load
 * balancer with no address yet and the node port 30080 that carries port 80.
 */
export const STOREFRONT_HTTP_AT = {
  address: [`${NO_ADDRESS_YET}, through Service istio-ingress / istio-ingressgateway`, "every node's address, port 30080, through Service istio-ingress / istio-ingressgateway"],
  ports: ['HTTP 80', 'HTTP 30080'],
} as const;

/**
 * Where the storefront's tcp route, which writes no host line, is reached: its TCP server on port 5432, at the load
 * balancer with no address yet and the node port 30432 that carries port 5432.
 */
export const STOREFRONT_TCP_AT = {
  address: [`${NO_ADDRESS_YET}, through Service istio-ingress / istio-ingressgateway`, "every node's address, port 30432, through Service istio-ingress / istio-ingressgateway"],
  ports: ['TCP 5432', 'TCP 30432'],
} as const;

/**
 * The VirtualService shop/storefront on the Istio Gateway istio-ingress/public, whose pods sit behind a LoadBalancer
 * Service the cloud has given no address yet, with node ports 30080 and 30432 open, as Kubernetes opens them for every
 * LoadBalancer Service by default (the usual state on kind and bare metal). It sends `/` to frontend and its tcp route on
 * port 5432 to cart, which no host line names. The address lines are those the Istio rules write for that cluster (a row
 * of exposure-istio.test.ts pins them), so the way is waiting at its first address line only. The way lists every port
 * and address line of both servers; each of its lines only those of the server it is on.
 */
export const STOREFRONT_AT_NODE_PORTS: WayIn = wayIn(
  { kind: 'istio-route', id: 'istio-route/shop/storefront/istio-ingress/public', namespace: 'shop', object: 'VirtualService shop / storefront on Gateway istio-ingress / public' },
  {
    address: [
      `${NO_ADDRESS_YET}, through Service istio-ingress / istio-ingressgateway`,
      "every node's address, port 30080, through Service istio-ingress / istio-ingressgateway",
      "every node's address, port 30432, through Service istio-ingress / istio-ingressgateway",
    ],
    ports: ['HTTP 80', 'TCP 5432', 'HTTP 30080', 'TCP 30432'],
    hosts: ['shop.example.com/'],
    hostsBehind: [{ ...hostBehindOf('shop.example.com/', behindOf(SHOP_FRONTEND)), ...STOREFRONT_HTTP_AT }],
    byAddressOf: { [SHOP_CART]: STOREFRONT_TCP_AT },
    from: ['any address'],
    behind: [behindOf(SHOP_FRONTEND), behindOf(SHOP_CART)],
  },
);

/** web's lines in the order a workload's lines come: the hosts and paths by name, then the way by its address only. */
export const WEB_LINES: readonly WayInLine[] = [
  wayInLine(REGEX_HOST, STOREFRONT_ROUTE, false),
  wayInLine('shop.example.com/', STOREFRONT_WAITING, true),
  wayInLine(null, WEB_EXTERNAL, true),
];
