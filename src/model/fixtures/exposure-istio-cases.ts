// The objects several rows of Istio's ways in share, beside the builders of exposure.ts: the ingress gateway's pod and
// Service, the Gateway istio-ingress/public, the VirtualService shop/storefront and the workloads of shop, put together
// into one cluster that each row changes only where it is about something else. Production modules give this file types
// only, so it loads before the rules it feeds exist.
import type { ClusterResources, IstioGatewayInfo, IstioServer, PodInfo, ServiceInfo, ServicePortInfo, VirtualServiceInfo, VsDestination, VsMatch, VsRoute } from '../types';
import { exposureResources, istioGatewayOf, istioServer, servicePort, serviceOf, virtualServiceOf, vsDestination, vsMatch, vsRoute, workloadPod } from './exposure';
import { running, together } from './exposure-routes';

/** The ingress gateway's pod in istio-ingress, labelled as Istio's ingress gateway chart labels it, its proxy a router; `over` over that. */
export const ingressGatewayPod = (over: Partial<PodInfo> = {}): PodInfo =>
  workloadPod('istio-ingress', 'istio-ingressgateway', { labels: { app: 'istio-ingressgateway', istio: 'ingressgateway' }, proxyRole: 'router', ...over });

/** The LoadBalancer Service of the ingress gateway at 203.0.113.15 with these ports, selecting its pods by `istio: ingressgateway`; `over` over that. */
export const ingressGatewayLb = (ports: readonly ServicePortInfo[], over: Partial<ServiceInfo> = {}): ServiceInfo =>
  serviceOf('istio-ingress', 'istio-ingressgateway', { istio: 'ingressgateway' }, { type: 'LoadBalancer', ports, loadBalancerIngress: ['203.0.113.15'], ...over });

/** The address line of that load balancer as an Istio way through it shows it. */
export const INGRESS_LB_LINE = '203.0.113.15, public address, through Service istio-ingress / istio-ingressgateway';

/** A Service port that sends `port` on to the gateway pods' port `target`, a number or a container port's name. */
export const portTo = (port: number, target: number | string, over: Partial<ServicePortInfo> = {}): ServicePortInfo => servicePort(port, { targetPort: target, ...over });

/** A server of HTTP on this port, for shop.example.com unless the row names other hosts. */
export const httpServer = (port: number, hosts: readonly string[] = ['shop.example.com'], over: Partial<IstioServer> = {}): IstioServer => istioServer(port, 'HTTP', hosts, over);

/** The Istio Gateway istio-ingress/public, selecting the ingress gateway's pods, with these servers; `over` over that. */
export const publicIstioGateway = (servers: readonly IstioServer[], over: Partial<IstioGatewayInfo> = {}): IstioGatewayInfo => istioGatewayOf('istio-ingress', 'public', servers, over);

/** A prefix match of a VirtualService route. */
export const prefixMatch = (value: string, over: Partial<VsMatch> = {}): VsMatch => vsMatch({ uri: { kind: 'prefix', value }, ...over });

/** The VirtualService shop/storefront for shop.example.com on istio-ingress/public, sending every request to frontend; `over` over that. */
export const storefrontVs = (over: Partial<VirtualServiceInfo> = {}): VirtualServiceInfo =>
  virtualServiceOf('shop', 'storefront', ['shop.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination('frontend')])], ...over });

/** The storefront with these http routes. */
export const storefrontWith = (...http: readonly VsRoute[]): VirtualServiceInfo => storefrontVs({ http });

export const STOREFRONT_WAY = 'istio-route/shop/storefront/istio-ingress/public';

/** The workloads of shop: a Service and one running pod each, the Service selecting by `app: <name>`. */
export const SHOP_WORKLOADS = running('shop', 'frontend', 'cart', 'checkout', 'shadow');

/**
 * A cluster with the ingress gateway's pod behind its load balancer, port 80 to the pods' port 80; the Gateway
 * istio-ingress/public with an HTTP server on port 80 for shop.example.com; the workloads of shop; the storefront; and
 * `over` over that. A row that names `services` or `pods` names the gateway's too, so what reaches the gateway is
 * always written in the row.
 */
export const istioShop = (over: Partial<ClusterResources> = {}): ClusterResources =>
  exposureResources({
    ...together(SHOP_WORKLOADS, { services: [ingressGatewayLb([portTo(80, 80)])], pods: [ingressGatewayPod()] }),
    istioGateways: [publicIstioGateway([httpServer(80)])],
    virtualServices: [storefrontVs()],
    ...over,
  });

/** The gateway's pod, a router, beside the workloads of shop: for a row that writes its own gateway Services. */
export const shopPodsWith = (...pods: readonly PodInfo[]): readonly PodInfo[] => [ingressGatewayPod(), ...SHOP_WORKLOADS.pods, ...pods];

/** These gateway Services beside the Services of shop. */
export const shopServicesWith = (...services: readonly ServiceInfo[]): readonly ServiceInfo[] => [...services, ...SHOP_WORKLOADS.services];

/**
 * A VirtualService of shop for these hosts on istio-ingress/public whose http rules each take one prefix `/p<i>`, `rules`
 * of them, each sending to frontend but the last, which sends to cart. Its pairs of host and match are hosts times rules.
 */
export const manyRulesVs = (name: string, hosts: readonly string[], rules: number): VirtualServiceInfo =>
  rulesVs(name, hosts, rules, (i) => [vsDestination(i === rules - 1 ? 'cart' : 'frontend')]);

/**
 * A VirtualService of shop for these hosts on istio-ingress/public with `rules` http rules, rule `i` taking the prefix
 * `/p<i>` to the destinations `destinations(i)` gives. Its pairs of host and match are hosts times rules.
 */
export const rulesVs = (name: string, hosts: readonly string[], rules: number, destinations: (i: number) => readonly VsDestination[]): VirtualServiceInfo =>
  virtualServiceOf('shop', name, hosts, ['istio-ingress/public'], {
    http: Array.from({ length: rules }, (_, i) => vsRoute(destinations(i), [prefixMatch(`/p${i}`)])),
  });

/** `count` hosts h0.example.com, h1.example.com and so on. */
export const numberedHosts = (count: number): readonly string[] => Array.from({ length: count }, (_, i) => `h${i}.example.com`);

/** A tcp route of a VirtualService that sends what reaches port 5432 to cart. */
export const TCP_TO_CART: VsRoute = vsRoute([vsDestination('cart')], [vsMatch({ port: 5432 })]);

/** A tcp route of a VirtualService that sends what reaches port 6379 to checkout. */
export const TCP_TO_CHECKOUT: VsRoute = vsRoute([vsDestination('checkout')], [vsMatch({ port: 6379 })]);

/** The ingress gateway's load balancer with no address yet, its ports 80 and 5432 given the node ports 30080 and 30432. */
export const WAITING_BALANCER_PORTS: readonly ServicePortInfo[] = [portTo(80, 80, { nodePort: 30080 }), portTo(5432, 5432, { nodePort: 30432 })];

/**
 * The workloads of shop behind the ingress gateway's load balancer with no address yet and these ports, by default 80
 * and 5432 on node ports 30080 and 30432; the Gateway public serving these servers, by default HTTP on 80 and TCP on
 * 5432; and the storefront with these routes, no http route unless `over` names one.
 */
export const storefrontAtNodePorts = (
  over: Partial<VirtualServiceInfo>,
  servers: readonly IstioServer[] = [httpServer(80), istioServer(5432, 'TCP', ['*'])],
  ports: readonly ServicePortInfo[] = WAITING_BALANCER_PORTS,
): ClusterResources =>
  istioShop({
    ...together(SHOP_WORKLOADS, { services: [ingressGatewayLb(ports, { loadBalancerIngress: [] })], pods: [ingressGatewayPod()] }),
    istioGateways: [publicIstioGateway(servers)],
    virtualServices: [storefrontVs({ http: [], ...over })],
  });

/**
 * The workloads of shop behind the ingress gateway's load balancer at 203.0.113.15, which carries port 80 alone; the
 * Gateway public serving HTTP on 80 and TCP on 5432, so nothing outside the cluster leads to its TCP server; and the
 * storefront with these http routes, by default every request to frontend, and its tcp route to cart.
 */
export const storefrontBesideUncarriedTcp = (http: readonly VsRoute[] = [vsRoute([vsDestination('frontend')])]): ClusterResources =>
  istioShop({
    istioGateways: [publicIstioGateway([httpServer(80), istioServer(5432, 'TCP', ['*'])])],
    virtualServices: [storefrontVs({ http, tcp: [TCP_TO_CART] })],
  });

/**
 * The workloads of shop behind the ingress gateway's load balancer at 203.0.113.15, which carries port 5432 alone; the
 * Gateway public serving TCP on 5432 and on 6379, so nothing outside the cluster leads to its server on 6379; and the
 * storefront with no http route, its tcp route on 5432 to cart and its tcp route on 6379 to checkout.
 */
export const storefrontOnTwoTcpServers = (): ClusterResources =>
  istioShop({
    ...together(SHOP_WORKLOADS, { services: [ingressGatewayLb([portTo(5432, 5432)])], pods: [ingressGatewayPod()] }),
    istioGateways: [publicIstioGateway([istioServer(5432, 'TCP', ['*']), istioServer(6379, 'TCP', ['*'])])],
    virtualServices: [storefrontVs({ http: [], tcp: [TCP_TO_CART, TCP_TO_CHECKOUT] })],
  });

/**
 * The workloads of shop behind the ingress gateway's load balancer with no address yet, which carries 5432 on node port
 * 30432 and 6379 on node port 30379, and 80 on node port 30080 where `http` names a route; the Gateway public serving TCP
 * on 5432 and on 6379, and HTTP on 80 where `http` names a route; and the storefront with these http routes, none by
 * default, its tcp route on 5432 to cart and its tcp route on 6379 to checkout.
 */
export const storefrontOnTwoCarriedTcpServers = (http: readonly VsRoute[] = []): ClusterResources => {
  const tcpServers = [istioServer(5432, 'TCP', ['*']), istioServer(6379, 'TCP', ['*'])];
  const tcpPorts = [portTo(5432, 5432, { nodePort: 30432 }), portTo(6379, 6379, { nodePort: 30379 })];
  const withHttp = http.length > 0;
  return storefrontAtNodePorts(
    { http, tcp: [TCP_TO_CART, TCP_TO_CHECKOUT] },
    withHttp ? [httpServer(80), ...tcpServers] : tcpServers,
    withHttp ? [portTo(80, 80, { nodePort: 30080 }), ...tcpPorts] : tcpPorts,
  );
};

/** `count` prefix matches `/p0`, `/p1` and on, in that order. */
export const prefixMatches = (count: number): readonly VsMatch[] => Array.from({ length: count }, (_, i) => prefixMatch(`/p${i}`));

/**
 * The hosts of a VirtualService of `count` hosts: shop.example.com, which both servers below serve, and `count - 1`
 * more that no server serves. Its pairs of host and match grow with `count` while the servers it is followed on stay two.
 */
export const hostsWithUnserved = (count: number): readonly string[] => ['shop.example.com', ...numberedHosts(count - 1)];

/** The Gateway public's two servers for shop.example.com alone: HTTP on 80 and TCP on 5432. */
export const SHOP_HTTP_AND_TCP_SERVERS: readonly IstioServer[] = [httpServer(80), istioServer(5432, 'TCP', ['shop.example.com'])];
