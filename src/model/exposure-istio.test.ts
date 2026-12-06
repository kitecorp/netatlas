import { describe, expect, it } from 'vitest';
import { linesTo, waysIn, waysInCount, waysInText } from './exposure';
import { istioRouteWaysIn } from './exposure-istio';
import type { WayIn } from './exposure-types';
import {
  behindOf,
  exposureResources,
  gatewayOf,
  hostBehindOf,
  hostLinesOf,
  ingressClassOf,
  ingressOf,
  ingressPath,
  ingressRule,
  ingressService,
  istioGatewayOf,
  istioServer,
  listenerOf,
  refused,
  servicePort,
  serviceOf,
  sliceOf,
  virtualServiceOf,
  vsDestination,
  vsMatch,
  vsRoute,
  wayIn,
  waysIn as waysOf,
  waysWhoseHostsDiffer,
  workloadPod,
} from './fixtures/exposure';
import {
  INGRESS_LB_LINE,
  SHOP_WORKLOADS,
  STOREFRONT_WAY,
  TCP_TO_CART,
  SHOP_HTTP_AND_TCP_SERVERS,
  WAITING_BALANCER_PORTS,
  hostsWithUnserved,
  httpServer,
  ingressGatewayLb,
  ingressGatewayPod,
  istioShop,
  manyRulesVs,
  numberedHosts,
  portTo,
  prefixMatch,
  prefixMatches,
  publicIstioGateway,
  rulesVs,
  shopPodsWith,
  shopServicesWith,
  storefrontAtNodePorts,
  storefrontBesideUncarriedTcp,
  storefrontOnTwoCarriedTcpServers,
  storefrontOnTwoTcpServers,
  storefrontVs,
  storefrontWith,
} from './fixtures/exposure-istio-cases';
import { ISTIO_GATEWAY_CLASS, pickWay, running, together, wayById } from './fixtures/exposure-routes';
import { STOREFRONT_HTTP_AT, STOREFRONT_TCP_AT } from './fixtures/way-in-lines';
import { serviceEntryOf } from './fixtures/shop';
import type { ClusterResources, IngressInfo, IstioGatewayInfo, IstioServer, MeshSettings, PodInfo, ServiceInfo, VirtualServiceInfo, VsMatch, VsRoute } from './types';

// A VirtualService bound to an Istio Gateway is followed as Istio 1.32's Gateway and VirtualService references define
// it: the gateway pods the Gateway selects, the servers whose hosts and ports take the VirtualService's routes, the first
// matching rule, and the Services its destinations name. What reaches those gateway pods from outside the cluster is a
// load balancer, node port, external IP, host port or host network, so the address of such a route is theirs. Where
// Istio leaves a case open (two VirtualServices on one host, a subset, a match on the caller), netatlas says what it
// cannot tell instead of naming a workload as certain.

// No row calling it directly holds an Ingress or a Gateway route to the gateway pods, so the ways already worked out are none.
const ways = (r: ClusterResources): readonly WayIn[] => istioRouteWaysIn(r, 'cluster.local', []);

const prefix = (value: string) => vsMatch({ uri: { kind: 'prefix', value } });

describe('istioRouteWaysIn: the examples of Istio\'s Gateway reference', () => {
  const CONFIG = 'some-config-namespace';

  /** The pod of the reference's gateway controller, a router proxy labelled `app: my-gateway-controller`. */
  const CONTROLLER_POD = workloadPod(CONFIG, 'my-gateway-controller', { proxyRole: 'router' });

  /** The LoadBalancer Service in front of the controller's pods, at 203.0.113.15, on the reference's ports. */
  const MY_GATEWAY_SERVICE = serviceOf(CONFIG, 'my-gateway', { app: 'my-gateway-controller' }, {
    type: 'LoadBalancer',
    ports: [80, 443, 9443, 9080].map((port) => servicePort(port, { targetPort: port })),
    loadBalancerIngress: ['203.0.113.15'],
  });

  const REVIEWS: Pick<ClusterResources, 'services' | 'pods'> = {
    services: [serviceOf('prod', 'reviews', { app: 'reviews' }), serviceOf('qa', 'reviews', { app: 'reviews' })],
    pods: [workloadPod('prod', 'reviews-v1', { labels: { app: 'reviews' } }), workloadPod('qa', 'reviews-v2', { labels: { app: 'reviews' } })],
  };

  /** The reference's Gateway my-gateway, selecting the controller's pods, with these servers. */
  const myGateway = (servers: readonly IstioServer[]): IstioGatewayInfo => istioGatewayOf(CONFIG, 'my-gateway', servers, { selector: { app: 'my-gateway-controller' } });

  const REFERENCE_SERVERS = [
    istioServer(80, 'HTTP', ['uk.bookinfo.com', 'eu.bookinfo.com'], { httpsRedirect: true }),
    istioServer(443, 'HTTPS', ['uk.bookinfo.com', 'eu.bookinfo.com'], { tlsMode: 'SIMPLE' }),
    istioServer(9443, 'HTTPS', ['bookinfo-namespace/*.bookinfo.com'], { tlsMode: 'SIMPLE' }),
    istioServer(9080, 'HTTP', ['*']),
    istioServer(2379, 'MONGO', ['*']),
  ];

  /** The reference's cluster: the controller, its Service, the reviews Services, the Gateway with these servers, and these VirtualServices. */
  const reference = (virtualServices: readonly VirtualServiceInfo[], servers: readonly IstioServer[] = REFERENCE_SERVERS, over: Partial<ClusterResources> = {}): ClusterResources => {
    const apps = together(REVIEWS, { services: [MY_GATEWAY_SERVICE], pods: [CONTROLLER_POD] });
    return exposureResources({ ...apps, istioGateways: [myGateway(servers)], virtualServices, ...over });
  };

  // The hosts uk.bookinfo.com and eu.bookinfo.com are served on 443, 9443 and 9080, and reached on each; the Service's
  // own host only on 9080, whose server takes every host, so its lines name that port alone.
  it('follows bookinfo-rule through the Gateway my-gateway to both reviews workloads', () => {
    const ON_9080 = { address: ['203.0.113.15, public address, through Service some-config-namespace / my-gateway'], ports: ['HTTP 9080'] };
    const bookinfoRule = virtualServiceOf(
      'bookinfo-namespace',
      'bookinfo-rule',
      ['reviews.prod.svc.cluster.local', 'uk.bookinfo.com', 'eu.bookinfo.com'],
      ['some-config-namespace/my-gateway', 'mesh'],
      {
        http: [
          vsRoute([vsDestination('reviews.qa.svc.cluster.local', 7777)], [vsMatch({ others: ['headers'] })]),
          vsRoute([vsDestination('reviews.prod.svc.cluster.local', 9080, { weight: 80 }), vsDestination('reviews.qa.svc.cluster.local', undefined, { weight: 20 })], [prefix('/reviews/')]),
        ],
      },
    );
    expect(ways(reference([bookinfoRule]))).toStrictEqual([
      wayIn(
        {
          kind: 'istio-route',
          id: 'istio-route/bookinfo-namespace/bookinfo-rule/some-config-namespace/my-gateway',
          namespace: 'bookinfo-namespace',
          object: 'VirtualService bookinfo-namespace / bookinfo-rule on Gateway some-config-namespace / my-gateway',
        },
        {
          address: ['203.0.113.15, public address, through Service some-config-namespace / my-gateway'],
          ports: ['HTTPS 443', 'HTTPS 9443', 'HTTP 9080'],
          hosts: [
            'uk.bookinfo.com/, only some requests (headers)',
            'eu.bookinfo.com/, only some requests (headers)',
            'uk.bookinfo.com/reviews/',
            'eu.bookinfo.com/reviews/',
            'reviews.prod.svc.cluster.local/, only some requests (headers)',
            'reviews.prod.svc.cluster.local/reviews/',
          ],
          hostsBehind: [
            hostBehindOf('uk.bookinfo.com/, only some requests (headers)', behindOf('qa/Deployment/reviews-v2')),
            hostBehindOf('eu.bookinfo.com/, only some requests (headers)', behindOf('qa/Deployment/reviews-v2')),
            hostBehindOf('uk.bookinfo.com/reviews/', behindOf('prod/Deployment/reviews-v1'), behindOf('qa/Deployment/reviews-v2')),
            hostBehindOf('eu.bookinfo.com/reviews/', behindOf('prod/Deployment/reviews-v1'), behindOf('qa/Deployment/reviews-v2')),
            { ...hostBehindOf('reviews.prod.svc.cluster.local/, only some requests (headers)', behindOf('qa/Deployment/reviews-v2')), ...ON_9080 },
            { ...hostBehindOf('reviews.prod.svc.cluster.local/reviews/', behindOf('prod/Deployment/reviews-v1'), behindOf('qa/Deployment/reviews-v2')), ...ON_9080 },
          ],
          from: ['any address'],
          behind: [behindOf('prod/Deployment/reviews-v1'), behindOf('qa/Deployment/reviews-v2')],
          notes: ['no workload on port 80: Gateway some-config-namespace / my-gateway redirects every request there to HTTPS.'],
          opens: true,
        },
      ),
    ]);
  });

  it('opens nothing for bookinfo-mongo, whose route takes a port the Gateway does not serve', () => {
    const bookinfoMongo = virtualServiceOf('bookinfo-namespace', 'bookinfo-mongo', ['mongosvr.prod.svc.cluster.local'], ['some-config-namespace/my-gateway'], {
      tcp: [vsRoute([vsDestination('mongo.prod.svc.cluster.local', 5555)], [vsMatch({ port: 27017 })])],
    });
    const way = wayById(ways(reference([bookinfoMongo])), 'istio-route/bookinfo-namespace/bookinfo-mongo/some-config-namespace/my-gateway');
    expect(pickWay(way, 'opens', 'address', 'notes')).toStrictEqual({
      opens: false,
      address: ['not in use'],
      notes: ['None of its routes matches a port of Gateway some-config-namespace / my-gateway.'],
    });
  });

  describe('a server host that names a namespace', () => {
    /** A VirtualService of ns2 for foo.bar.com on my-gateway, sending every request to the Service ns2/foo. */
    const FOO = virtualServiceOf('ns2', 'foo', ['foo.bar.com'], ['some-config-namespace/my-gateway'], { http: [vsRoute([vsDestination('foo')])] });
    const fooWay = (hosts: readonly string[]) => {
      const r = reference([FOO], [istioServer(80, 'HTTP', hosts)]);
      const withFoo = { ...r, ...together(r, running('ns2', 'foo')) };
      return wayById(ways(withFoo), 'istio-route/ns2/foo/some-config-namespace/my-gateway');
    };

    it('takes none of the hosts of a VirtualService of another namespace', () => {
      expect(pickWay(fooWay(['ns1/*']), 'opens', 'address', 'notes')).toStrictEqual({
        opens: false,
        address: ['not in use'],
        notes: ['Gateway some-config-namespace / my-gateway takes none of its hosts.'],
      });
    });

    it('takes the host of a VirtualService of the namespace it names', () => {
      expect(fooWay(['ns2/foo.bar.com']).opens).toBe(true);
    });
  });
});

describe('istioRouteWaysIn', () => {
  /** The ingress gateway's pod in istio-ingress, a router proxy labelled as Istio's ingress gateway chart labels it. */
  const INGRESS_POD = workloadPod('istio-ingress', 'istio-ingressgateway', { labels: { app: 'istio-ingressgateway', istio: 'ingressgateway' }, proxyRole: 'router' });

  /** The LoadBalancer Service of the ingress gateway at 198.51.100.7, port 80 to the pods' port 80, and `over` over that. */
  const ingressGatewayService = (over: Partial<ServiceInfo> = {}): ServiceInfo =>
    serviceOf('istio-ingress', 'istio-ingressgateway', { istio: 'ingressgateway' }, {
      type: 'LoadBalancer',
      ports: [servicePort(80, { targetPort: 80 })],
      loadBalancerIngress: ['198.51.100.7'],
      ...over,
    });

  /** The Istio Gateway istio-ingress/public with these servers, by default HTTP on port 80 for shop.example.com. */
  const publicGateway = (servers: readonly IstioServer[] = [istioServer(80, 'HTTP', ['shop.example.com'])], over: Partial<IstioGatewayInfo> = {}): IstioGatewayInfo =>
    istioGatewayOf('istio-ingress', 'public', servers, over);

  const SHOP = running('shop', 'frontend', 'frontend-v2', 'cart');

  /** A cluster with the ingress gateway, its Service, the Gateway istio-ingress/public, the Services of shop, these VirtualServices, and `over` over that. */
  const shop = (virtualServices: readonly VirtualServiceInfo[], over: Partial<ClusterResources> = {}): ClusterResources =>
    exposureResources({
      services: [ingressGatewayService(), ...SHOP.services],
      pods: [INGRESS_POD, ...SHOP.pods],
      istioGateways: [publicGateway()],
      virtualServices,
      ...over,
    });

  /** The VirtualService shop/storefront for shop.example.com on istio-ingress/public, sending every request to frontend, and `over` over that. */
  const storefront = (over: Partial<VirtualServiceInfo> = {}): VirtualServiceInfo =>
    virtualServiceOf('shop', 'storefront', ['shop.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination('frontend')])], ...over });

  /** The storefront with these http routes. */
  const storefrontRoutes = (...http: readonly VsRoute[]): VirtualServiceInfo => storefront({ http });

  const STOREFRONT_ID = 'istio-route/shop/storefront/istio-ingress/public';
  const storefrontWay = (r: ClusterResources) => wayById(ways(r), STOREFRONT_ID);

  describe('exportTo', () => {
    const NOT_EXPORTED = {
      opens: false,
      address: ['not in use'],
      notes: ['Gateway istio-ingress / public does not use it: it is not exported to istio-ingress.'],
      behind: [],
    };

    it('opens nothing for a VirtualService exported only to its own namespace, away from the gateway pods', () => {
      expect(pickWay(storefrontWay(shop([storefront({ exportTo: ['.'] })])), 'opens', 'address', 'notes', 'behind')).toStrictEqual(NOT_EXPORTED);
    });

    it("opens nothing for a VirtualService the mesh config's default exports only to its own namespace", () => {
      const r = shop([storefront()], { meshConfig: { state: 'found', outbound: 'unset', defaultVirtualServiceExportTo: ['.'] } });
      expect(pickWay(storefrontWay(r), 'opens', 'address', 'notes', 'behind')).toStrictEqual(NOT_EXPORTED);
    });

    // Any address beside a way that opens nothing would say more than netatlas knows.
    it('names nobody under Who may connect for a VirtualService the gateway pods do not use', () => {
      expect(pickWay(storefrontWay(shop([storefront({ exportTo: ['.'] })])), 'opens', 'from')).toStrictEqual({ opens: false, from: [] });
    });

    // Without the mesh config netatlas does not know the defaults, which could hide the VirtualService from the gateway,
    // and the Service frontend, which carries no exportTo annotation, from the gateway pods.
    it.each<[string, Exclude<MeshSettings['state'], 'found' | 'not-installed'>, string]>([
      ['is missing', 'missing', 'the ConfigMap istio is missing'],
      ['may not be read', 'forbidden', "netatlas's role may not read the ConfigMap istio"],
      ['is not valid', 'unparsable', 'the mesh config is not valid'],
    ])('is not sure of a VirtualService with no exportTo of its own where the mesh config %s', (_case, state, reason) => {
      expect(pickWay(storefrontWay(shop([storefront()], { meshConfig: { state } })), 'opens', 'behind', 'notes')).toStrictEqual({
        opens: true,
        behind: [behindOf('shop/Deployment/frontend', false)],
        notes: [`cannot tell whether Gateway istio-ingress / public uses it: ${reason}.`, `Service shop / frontend: cannot tell whether the gateway sends to it: ${reason}.`],
      });
    });

    it('is sure of a VirtualService and a Service that each name their own exportTo where the mesh config may not be read', () => {
      const services = [ingressGatewayService(), serviceOf('shop', 'frontend', { app: 'frontend' }, { exportTo: ['*'] })];
      expect(pickWay(storefrontWay(shop([storefront({ exportTo: ['*'] })], { services, meshConfig: { state: 'forbidden' } })), 'opens', 'behind', 'notes')).toStrictEqual({
        opens: true,
        behind: [behindOf('shop/Deployment/frontend')],
        notes: [],
      });
    });
  });

  // A kind netatlas may not read is never read as none: the way stays listed, and says what could not be read.
  describe('what netatlas may not read', () => {
    /** The notes of a way that say what was not read, or that state as certain what an unread kind could change. */
    const notesOn = (way: WayIn, ...words: readonly string[]) => way.notes.filter((n) => n.startsWith("cannot tell: netatlas's role") || words.some((w) => n.includes(w)));

    it('cannot tell which gateway pods a Gateway selects where netatlas may not read Pods', () => {
      const way = storefrontWay(shop([storefront()], { pods: [], readErrors: refused('pods') }));
      expect({ ...pickWay(way, 'opens', 'address', 'anyWorkload'), notes: notesOn(way, 'selects no gateway pod') }).toStrictEqual({
        opens: true,
        address: ['cannot tell'],
        anyWorkload: true,
        notes: ["cannot tell: netatlas's role may not read Pods"],
      });
    });

    it('cannot tell what leads to the gateway pods where netatlas may not read Services', () => {
      const way = storefrontWay(shop([storefront()], { services: [], readErrors: refused('services') }));
      expect({ ...pickWay(way, 'opens', 'address', 'anyWorkload'), notes: notesOn(way, 'No load balancer') }).toStrictEqual({
        opens: true,
        address: ['cannot tell'],
        anyWorkload: true,
        notes: ["cannot tell: netatlas's role may not read Services"],
      });
    });

    // The name could be a Gateway of the Gateway API that netatlas could not see.
    it('cannot tell what a VirtualService is bound to where no Istio Gateway has the name and netatlas may not read Gateways', () => {
      const way = wayById(ways(shop([storefront({ gateways: ['public'] })], { gateways: [], readErrors: refused('gateways') })), 'istio-route/shop/storefront/shop/public');
      expect({ ...pickWay(way, 'opens', 'address'), notes: notesOn(way, 'does not exist') }).toStrictEqual({
        opens: true,
        address: ['cannot tell'],
        notes: ["cannot tell: netatlas's role may not read Gateways"],
      });
    });
  });

  it('opens nothing for a VirtualService bound to a Gateway that does not exist', () => {
    const way = wayById(ways(shop([storefront({ gateways: ['public'] })])), 'istio-route/shop/storefront/shop/public');
    expect(pickWay(way, 'opens', 'address', 'notes')).toStrictEqual({ opens: false, address: ['not in use'], notes: ['Gateway shop / public does not exist.'] });
  });

  // A VirtualService that names no gateway applies to the sidecars of the mesh only, which is no way in.
  it('gives no way in for a VirtualService that names no gateway', () => {
    expect(ways(shop([storefront({ gateways: [] })]))).toStrictEqual([]);
  });

  it('takes none of the hosts of a VirtualService of another namespace where the server names the Gateway\'s own', () => {
    const r = shop([storefront()], { istioGateways: [publicGateway([istioServer(80, 'HTTP', ['./shop.example.com'])])] });
    expect(pickWay(storefrontWay(r), 'opens', 'address', 'notes')).toStrictEqual({
      opens: false,
      address: ['not in use'],
      notes: ['Gateway istio-ingress / public takes none of its hosts.'],
    });
  });

  describe('destinations', () => {
    it('reads a destination with no dot as a Service of the VirtualService\'s namespace', () => {
      expect(storefrontWay(shop([storefront()])).behind).toStrictEqual([behindOf('shop/Deployment/frontend')]);
    });

    it('says a host that is no Service or ServiceEntry host leads to no workload', () => {
      const way = storefrontWay(shop([storefrontRoutes(vsRoute([vsDestination('frontend.shop')]))]));
      expect(way.notes).toStrictEqual(['no workload for frontend.shop: it is no Service or ServiceEntry host, and Istio drops what it sends there.']);
    });

    it('cannot tell where a host of a ServiceEntry leads', () => {
      const r = shop([storefrontRoutes(vsRoute([vsDestination('api.partner.example')]))], { serviceEntries: [serviceEntryOf('shop', 'partner', { hosts: ['api.partner.example'] })] });
      expect(pickWay(storefrontWay(r), 'notes', 'anyWorkload')).toStrictEqual({
        notes: ['cannot tell: api.partner.example is a host of ServiceEntry shop / partner, which netatlas does not follow to a workload'],
        anyWorkload: true,
      });
    });

    // A subset picks pods by the labels a DestinationRule gives it, and netatlas reads no DestinationRule.
    it('is not sure which pods a destination with a subset reaches', () => {
      const route = vsRoute([vsDestination('reviews.prod.svc.cluster.local', undefined, { subset: 'v1' })]);
      const base = shop([storefrontRoutes(route)]);
      const reviews = { services: [serviceOf('prod', 'reviews', { app: 'reviews' })], pods: [workloadPod('prod', 'reviews-v1', { labels: { app: 'reviews' } })] };
      const r = { ...base, ...together(base, reviews) };
      expect(pickWay(storefrontWay(r), 'behind', 'notes')).toStrictEqual({
        behind: [behindOf('prod/Deployment/reviews-v1', false)],
        notes: ['Service prod / reviews: cannot tell which of its pods: the route names subset v1, which a DestinationRule defines and netatlas does not read.'],
      });
    });

    describe("a Service's exportTo annotation", () => {
      const withFrontendExportedTo = (exportTo: readonly string[]) =>
        shop([storefront()], { services: [ingressGatewayService(), serviceOf('shop', 'frontend', { app: 'frontend' }, { exportTo })] });

      it('is not sure of a Service the annotation does not export to the gateway pods', () => {
        expect(pickWay(storefrontWay(withFrontendExportedTo(['.'])), 'behind', 'notes')).toStrictEqual({
          behind: [behindOf('shop/Deployment/frontend', false)],
          notes: ['Service shop / frontend: cannot tell whether the gateway sends to it: its annotation networking.istio.io/exportTo does not name istio-ingress.'],
        });
      });

      it('is sure of a Service the annotation exports to the gateway pods', () => {
        expect(pickWay(storefrontWay(withFrontendExportedTo(['shop', 'istio-ingress'])), 'behind', 'notes')).toStrictEqual({
          behind: [behindOf('shop/Deployment/frontend')],
          notes: [],
        });
      });
    });
  });

  describe('matches', () => {
    it('cannot tell which requests a uri of a regular expression takes', () => {
      const way = storefrontWay(shop([storefrontRoutes(vsRoute([vsDestination('frontend')], [vsMatch({ uri: { kind: 'regex', value: '^/v[0-9]+/' } })]))]));
      expect(pickWay(way, 'hosts', 'behind', 'notes')).toStrictEqual({
        hosts: ['shop.example.com, paths matching a regular expression'],
        behind: [behindOf('shop/Deployment/frontend', false)],
        notes: ['cannot tell which requests reach Service shop / frontend: netatlas does not evaluate regular expressions.'],
      });
    });

    // Istio uses the first rule of a VirtualService that matches, and a rule with no match takes every request.
    it('says a rule after one with no match is never used', () => {
      const way = storefrontWay(shop([storefrontRoutes(vsRoute([vsDestination('frontend')]), vsRoute([vsDestination('cart')], [prefix('/cart')]))]));
      expect(pickWay(way, 'behind', 'notes')).toStrictEqual({
        behind: [behindOf('shop/Deployment/frontend')],
        notes: ['never used for shop.example.com/cart: an earlier rule of this VirtualService takes it first.'],
      });
    });

    it('cannot tell which requests a match on the caller takes', () => {
      const way = storefrontWay(shop([storefrontRoutes(vsRoute([vsDestination('frontend')], [vsMatch({ unread: ['source labels'] })]))]));
      expect(pickWay(way, 'behind', 'notes')).toStrictEqual({
        behind: [behindOf('shop/Deployment/frontend', false)],
        notes: ['cannot tell which requests reach Service shop / frontend: netatlas does not evaluate a match on the caller.'],
      });
    });
  });

  // Istio does not define the order of two VirtualServices that route one host on one Gateway.
  it('is not sure of either of two VirtualServices that route the same host and path on one Gateway', () => {
    const routeTo = (name: string, service: string) =>
      virtualServiceOf('shop', name, ['shop.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination(service)], [prefix('/')])] });
    const both = ways(shop([routeTo('a', 'frontend'), routeTo('b', 'frontend-v2')]));
    const note = 'cannot tell: VirtualServices shop / a and shop / b both route shop.example.com/ on Gateway istio-ingress / public, and Istio does not define which comes first.';
    expect(pickWay(wayById(both, 'istio-route/shop/a/istio-ingress/public'), 'behind', 'notes')).toStrictEqual({ behind: [behindOf('shop/Deployment/frontend', false)], notes: [note] });
    expect(pickWay(wayById(both, 'istio-route/shop/b/istio-ingress/public'), 'behind', 'notes')).toStrictEqual({ behind: [behindOf('shop/Deployment/frontend-v2', false)], notes: [note] });
  });

  describe('actions', () => {
    const OLD = prefix('/old');

    it('says a redirect leads to no workload', () => {
      const way = storefrontWay(shop([storefrontRoutes(vsRoute([], [OLD], { action: 'redirect' }))]));
      expect(way.notes).toStrictEqual(['no workload for shop.example.com/old: it answers with a redirect.']);
    });

    it('says a direct response leads to no workload', () => {
      const way = storefrontWay(shop([storefrontRoutes(vsRoute([], [OLD], { action: 'direct-response' }))]));
      expect(way.notes).toStrictEqual(['no workload for shop.example.com/old: it answers the request itself.']);
    });

    const DELEGATING = storefrontRoutes(vsRoute([], [prefix('/cart')], { action: 'delegate', delegate: { namespace: 'shop', name: 'cart-routes' } }));

    it('follows a delegate VirtualService one level to its workloads', () => {
      const cartRoutes = virtualServiceOf('shop', 'cart-routes', [], [], { http: [vsRoute([vsDestination('cart')], [prefix('/cart/items')])] });
      expect(pickWay(storefrontWay(shop([DELEGATING, cartRoutes])), 'hosts', 'behind')).toStrictEqual({
        hosts: ['shop.example.com/cart/items'],
        behind: [behindOf('shop/Deployment/cart')],
      });
    });

    it('cannot tell where requests go when the delegate VirtualService does not exist', () => {
      expect(storefrontWay(shop([DELEGATING])).notes).toStrictEqual(['cannot tell where requests go: its delegate VirtualService shop / cart-routes does not exist.']);
    });
  });

  describe('servers', () => {
    it('is not sure of the workloads behind a server bound to one address', () => {
      const r = shop([storefront()], {
        services: [ingressGatewayService({ ports: [servicePort(8080, { targetPort: 8080 })] }), ...SHOP.services],
        istioGateways: [publicGateway([istioServer(8080, 'HTTP', ['shop.example.com'], { bind: '127.0.0.1' })])],
      });
      expect(pickWay(storefrontWay(r), 'behind', 'notes')).toStrictEqual({
        behind: [behindOf('shop/Deployment/frontend', false)],
        notes: ['cannot tell: its server on port 8080 binds to 127.0.0.1, which limits who reaches it.'],
      });
    });

    // A server in AUTO_PASSTHROUGH sends TLS on to the host the client names in SNI, with no VirtualService of its own.
    it('gives a server that passes TLS through a way in of its own', () => {
      const eastWestPod = workloadPod('istio-system', 'istio-eastwestgateway', { labels: { app: 'istio-eastwestgateway', istio: 'eastwestgateway' }, proxyRole: 'router' });
      const eastWestService = serviceOf('istio-system', 'istio-eastwestgateway', { istio: 'eastwestgateway' }, {
        type: 'LoadBalancer',
        ports: [servicePort(15443, { targetPort: 15443 })],
        loadBalancerIngress: ['198.51.100.9'],
      });
      const crossNetwork = istioGatewayOf('istio-system', 'cross-network', [istioServer(15443, 'TLS', ['*.local'], { tlsMode: 'AUTO_PASSTHROUGH' })], { selector: { istio: 'eastwestgateway' } });
      const r = exposureResources({ pods: [eastWestPod], services: [eastWestService], istioGateways: [crossNetwork] });
      expect(pickWay(wayById(ways(r), 'istio-route/istio-system/cross-network/port/15443'), 'object', 'anyWorkload', 'notes')).toStrictEqual({
        object: 'Gateway istio-system / cross-network, port 15443',
        anyWorkload: true,
        notes: ['cannot tell: it passes TLS through to the host the client names, which netatlas does not follow.'],
      });
    });
  });

  describe('the gateway pods', () => {
    it('opens nothing where the Gateway selects no gateway pod', () => {
      const r = shop([storefront()], { istioGateways: [publicGateway(undefined, { selector: { istio: 'nothing' } })] });
      expect(pickWay(storefrontWay(r), 'opens', 'notes')).toStrictEqual({ opens: false, notes: ['Gateway istio-ingress / public selects no gateway pod.'] });
    });

    it('opens nothing where no way from outside leads to the gateway pods', () => {
      const clusterIp = serviceOf('istio-ingress', 'istio-ingressgateway', { istio: 'ingressgateway' }, { ports: [servicePort(80, { targetPort: 80 })] });
      const r = shop([storefront()], { services: [clusterIp, ...SHOP.services] });
      expect(pickWay(storefrontWay(r), 'opens', 'address', 'notes')).toStrictEqual({
        opens: false,
        address: ['no way in'],
        notes: ['No load balancer, node port, external IP, host port or host network leads to the pods of Gateway istio-ingress / public.'],
      });
    });

    describe("istiod's PILOT_SCOPE_GATEWAY_TO_NAMESPACE", () => {
      /** A Gateway of shop whose selector matches only the ingress gateway's pods in istio-ingress, with istiod's setting as written. */
      const scoped = (setting: string) => {
        const istiod: PodInfo = workloadPod('istio-system', 'istiod', { labels: { app: 'istiod' }, scopeGatewayToNamespace: setting });
        const r = shop([storefront({ gateways: ['shop/public'] })], { istioGateways: [istioGatewayOf('shop', 'public', [istioServer(80, 'HTTP', ['shop.example.com'])])] });
        return wayById(ways({ ...r, pods: [...r.pods, istiod] }), 'istio-route/shop/storefront/shop/public');
      };

      it('limits a Gateway to the gateway pods of its own namespace where istiod scopes it', () => {
        expect(pickWay(scoped('true'), 'opens', 'notes')).toStrictEqual({ opens: false, notes: ['Gateway shop / public selects no gateway pod.'] });
      });

      it('is not sure of the workloads where istiod sets it in a way netatlas does not read', () => {
        const way = scoped('maybe');
        expect(way.behind).toStrictEqual([behindOf('shop/Deployment/frontend', false)]);
        expect(way.notes).toContain("cannot tell which gateway pods take it: istiod's PILOT_SCOPE_GATEWAY_TO_NAMESPACE is set in a way netatlas does not read.");
      });
    });
  });

  // Istio's support for a VirtualService bound to a Gateway of the Gateway API is not settled, so netatlas does not follow it.
  it('cannot tell where a VirtualService bound to a Gateway of the Gateway API opens', () => {
    const r = shop([storefront({ gateways: ['shop/public'] })], {
      gateways: [gatewayOf('shop', 'public', [listenerOf('http', 80, 'HTTP')])],
      gatewayClasses: [ISTIO_GATEWAY_CLASS],
    });
    expect(pickWay(wayById(ways(r), 'istio-route/shop/storefront/shop/public'), 'address', 'notes', 'anyWorkload')).toStrictEqual({
      address: ['cannot tell'],
      notes: ['cannot tell: shop / public is a Gateway of the Gateway API, and netatlas does not follow a VirtualService bound to one.'],
      anyWorkload: true,
    });
  });

  // The Service's port names the gateway container's port, so the server's port 8080 is carried by Service port 80 and its node port.
  it('reaches the gateway pods through a Service port that names their container port, and its node port', () => {
    const gatewayPod = workloadPod('exposure', 'public-gw', {
      labels: { app: 'public-gw', istio: 'ingressgateway' },
      proxyRole: 'router',
      ports: [{ name: 'http', port: 8080, protocol: 'TCP' }],
    });
    const gatewayService = serviceOf('exposure', 'public-gw', { app: 'public-gw' }, {
      type: 'LoadBalancer',
      ports: [servicePort(80, { targetPort: 'http', nodePort: 30480 })],
      loadBalancerIngress: ['10.0.0.7'],
    });
    const r = exposureResources({
      services: [gatewayService, ...SHOP.services],
      pods: [gatewayPod, ...SHOP.pods],
      istioGateways: [istioGatewayOf('exposure', 'public', [istioServer(8080, 'HTTP', ['shop.example.com'])])],
      virtualServices: [storefront({ gateways: ['exposure/public'] })],
    });
    expect(pickWay(wayById(ways(r), 'istio-route/shop/storefront/exposure/public'), 'address', 'ports')).toStrictEqual({
      address: ['10.0.0.7, private address, through Service exposure / public-gw', "every node's address, port 30480, through Service exposure / public-gw"],
      ports: ['HTTP 80', 'HTTP 30480'],
    });
  });
});

/** The workload `shop/Deployment/<name>` behind a way, sure unless the row says otherwise. */
const shopWorkload = (name: string, sure = true) => behindOf(`shop/Deployment/${name}`, sure);

/** The Istio way of the storefront in a cluster. */
const storefrontOf = (r: ClusterResources): WayIn => wayById(ways(r), STOREFRONT_WAY);

const NO_WAY_TO_PUBLIC = {
  opens: false,
  address: ['no way in'],
  notes: ['No load balancer, node port, external IP, host port or host network leads to the pods of Gateway istio-ingress / public.'],
};

// istiod (pilot/pkg/model/gateway.go, resolvePorts, at 1.32.0) translates a server port that equals the port of a
// Service in front of the gateway pods to that port's target port, the first match, and binds to the port as written
// where no Service port names it. A Service labelled to turn the translation off is skipped.
describe('istioRouteWaysIn: the port a server listens on', () => {
  const lbWay = { opens: true, address: [INGRESS_LB_LINE], ports: ['HTTP 80'], behind: [shopWorkload('frontend')], notes: [] };

  it("listens on the target port of the Service port that equals its own, so the load balancer's port 80 reaches it", () => {
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(80, 8080)])) });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'ports', 'behind', 'notes')).toStrictEqual(lbWay);
  });

  it('is reached on a server port no Service port names through the Service port that targets it', () => {
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(80, 8080)])), istioGateways: [publicIstioGateway([httpServer(8080)])] });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'ports', 'behind', 'notes')).toStrictEqual(lbWay);
  });

  it('is not reached through a Service that turns the port translation off', () => {
    const labelled = ingressGatewayLb([portTo(80, 8080)], { labels: { 'experimental.istio.io/disable-gateway-port-translation': 'true' } });
    expect(pickWay(storefrontOf(istioShop({ services: shopServicesWith(labelled) })), 'opens', 'address', 'notes')).toStrictEqual(NO_WAY_TO_PUBLIC);
  });

  // Istio's default install pairs the Service's port 80 with a target port named after the gateway container's port.
  it("translates the server port through a named target port to the gateway container's port of that name", () => {
    const pod = ingressGatewayPod({ ports: [{ name: 'http', port: 8080, protocol: 'TCP' }] });
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(80, 'http', { nodePort: 30480 })])), pods: [pod, ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'ports')).toStrictEqual({
      opens: true,
      address: [INGRESS_LB_LINE, "every node's address, port 30480, through Service istio-ingress / istio-ingressgateway"],
      ports: ['HTTP 80', 'HTTP 30480'],
    });
  });

  // istiod picks the first match, and netatlas cannot tell which Service it meets first.
  it('follows both of two Services that name the server port with different target ports, sure of neither', () => {
    const internal = serviceOf('istio-ingress', 'istio-internalgateway', { istio: 'ingressgateway' }, {
      type: 'LoadBalancer',
      ports: [portTo(80, 9080)],
      loadBalancerIngress: ['10.0.0.8'],
    });
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(80, 8080)]), internal) });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'ports', 'behind', 'notes')).toStrictEqual({
      opens: true,
      address: [INGRESS_LB_LINE, '10.0.0.8, private address, through Service istio-ingress / istio-internalgateway'],
      ports: ['HTTP 80'],
      behind: [shopWorkload('frontend', false)],
      notes: [
        'cannot tell which port Gateway istio-ingress / public listens on for its server port 80: Services istio-ingress / istio-ingressgateway and istio-ingress / istio-internalgateway name it with different target ports.',
      ],
    });
  });

  /** Two pods of the ingress gateway whose container port `http` is these numbers, behind one Service port 80 that targets `http`. */
  const namedTargetOnTwoPods = (first: number, second: number) =>
    istioShop({
      services: shopServicesWith(ingressGatewayLb([portTo(80, 'http')])),
      pods: [
        ingressGatewayPod({ name: 'istio-ingressgateway-7c9d8f6b5-k2m4x', ports: [{ name: 'http', port: first, protocol: 'TCP' }] }),
        ingressGatewayPod({ name: 'istio-ingressgateway-7c9d8f6b5-p8q3r', ports: [{ name: 'http', port: second, protocol: 'TCP' }] }),
        ...SHOP_WORKLOADS.pods,
      ],
    });

  // The name stands for whichever number each pod gives it, and istiod picks one port for the server.
  it('is sure of neither port where one Service names the server port with a target port its pods give different numbers', () => {
    expect(pickWay(storefrontOf(namedTargetOnTwoPods(8080, 8081)), 'opens', 'address', 'ports', 'behind', 'notes')).toStrictEqual({
      opens: true,
      address: [INGRESS_LB_LINE],
      ports: ['HTTP 80'],
      behind: [shopWorkload('frontend', false)],
      notes: [
        'cannot tell which port Gateway istio-ingress / public listens on for its server port 80: Service istio-ingress / istio-ingressgateway names it with a target port that its pods give different numbers.',
      ],
    });
  });

  it('is sure of the port where one Service names the server port with a target port every pod gives the same number', () => {
    expect(pickWay(storefrontOf(namedTargetOnTwoPods(8080, 8080)), 'opens', 'address', 'ports', 'behind', 'notes')).toStrictEqual({
      opens: true,
      address: [INGRESS_LB_LINE],
      ports: ['HTTP 80'],
      behind: [shopWorkload('frontend')],
      notes: [],
    });
  });

  it('has no way in where no Service port equals the server port and none targets it', () => {
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(443, 8443)])) });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'notes')).toStrictEqual(NO_WAY_TO_PUBLIC);
  });

  // Where nothing reaches the server port and the pods do not agree on the port they listen on, which pod port a way
  // would have to carry is not known, so the way is not closed.
  it('cannot tell which port the gateway listens on where nothing reaches port 80 and a pod of another namespace has a Service that translates it', () => {
    const real = ingressGatewayPod();
    const decoy = ingressGatewayPod({ namespace: 'tenant', name: 'decoy' });
    const decoyService = serviceOf('tenant', 'decoy', { istio: 'ingressgateway' }, { ports: [portTo(80, 9999)] });
    const r = istioShop({ services: shopServicesWith(decoyService), pods: [real, decoy, ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'ports', 'from', 'notes')).toStrictEqual({
      opens: true,
      address: ['cannot tell'],
      ports: ['cannot tell'],
      from: ['cannot tell'],
      notes: ['cannot tell which port Gateway istio-ingress / public listens on for its server port 80: the Services in front of its pods do not give all of them the same port.'],
    });
  });

  // Each pod listens on what its own Services say, so a pod of another namespace that claims to run as a router, and the
  // Service that selects it, change nothing for the real gateway pods reached on host port 80.
  it('keeps the way where a pod of another namespace that claims to be a router has a Service that translates port 80', () => {
    const real = ingressGatewayPod({ ports: [{ port: 80, hostPort: 80, protocol: 'TCP' }] });
    const decoy = ingressGatewayPod({ namespace: 'tenant', name: 'decoy' });
    const decoyService = serviceOf('tenant', 'decoy', { istio: 'ingressgateway' }, { ports: [portTo(80, 9999)] });
    const r = istioShop({ services: shopServicesWith(decoyService), pods: [real, decoy, ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'ports', 'behind', 'notes')).toStrictEqual({
      opens: true,
      address: ["its node's address, port 80, through Pod istio-ingress / istio-ingressgateway-7c9d8f6b5-k2m4x"],
      ports: ['HTTP 80'],
      behind: [shopWorkload('frontend')],
      notes: [],
    });
  });
});

// The reader keeps a digest of each value a request must match, never the value, so two rules that ask for different
// values differ in the digest. The Hosts and paths cell names the condition alone.
describe('istioRouteWaysIn: rules that differ only in a value a request must match', () => {
  const twoRules = (first: VsMatch, second: VsMatch) => storefrontWith(vsRoute([vsDestination('frontend')], [first]), vsRoute([vsDestination('cart')], [second]));

  it('follows the second of two rules on one path whose header values differ', () => {
    const r = istioShop({ virtualServices: [twoRules(prefixMatch('/api', { others: ['headers sha256:1f0e4d3c2b1a0f9e'] }), prefixMatch('/api', { others: ['headers sha256:7a6b5c4d3e2f1a0b'] }))] });
    expect(pickWay(storefrontOf(r), 'hosts', 'behind', 'notes')).toStrictEqual({
      hosts: ['shop.example.com/api, only some requests (headers)'],
      behind: [shopWorkload('cart'), shopWorkload('frontend')],
      notes: [],
    });
  });

  it('follows the second of two rules with no path whose authorities differ', () => {
    const r = istioShop({ virtualServices: [twoRules(vsMatch({ others: ['authority sha256:0a1b2c3d4e5f6a7b'] }), vsMatch({ others: ['authority sha256:9f8e7d6c5b4a3f2e'] }))] });
    expect(pickWay(storefrontOf(r), 'hosts', 'behind', 'notes')).toStrictEqual({
      hosts: ['shop.example.com/, only some requests (authority)'],
      behind: [shopWorkload('cart'), shopWorkload('frontend')],
      notes: [],
    });
  });

  it('says the second of two rules that ask for the same header value is never used', () => {
    const same = 'headers sha256:1f0e4d3c2b1a0f9e';
    const r = istioShop({ virtualServices: [twoRules(prefixMatch('/api', { others: [same] }), prefixMatch('/api', { others: [same] }))] });
    expect(pickWay(storefrontOf(r), 'behind', 'notes')).toStrictEqual({
      behind: [shopWorkload('frontend')],
      notes: ['never used for shop.example.com/api, only some requests (headers): an earlier rule of this VirtualService takes it first.'],
    });
  });

  it('follows both of two rules whose regular expressions differ, sure of neither', () => {
    const regex = (digest: string) => vsMatch({ uri: { kind: 'regex', value: digest } });
    const r = istioShop({ virtualServices: [twoRules(regex('sha256:3c2b1a0f9e8d7c6b'), regex('sha256:5e4d3c2b1a0f9e8d'))] });
    expect(pickWay(storefrontOf(r), 'hosts', 'behind', 'notes')).toStrictEqual({
      hosts: ['shop.example.com, paths matching a regular expression'],
      behind: [shopWorkload('cart', false), shopWorkload('frontend', false)],
      notes: [
        'cannot tell which requests reach Service shop / frontend: netatlas does not evaluate regular expressions.',
        'cannot tell which requests reach Service shop / cart: netatlas does not evaluate regular expressions.',
      ],
    });
  });
});

// Istio reads a short name by the namespace of the rule that holds it, and a delegate's rule is the delegate's.
describe("istioRouteWaysIn: a delegate's destinations", () => {
  const delegatingTo = (delegate: VirtualServiceInfo) =>
    istioShop({
      ...together(SHOP_WORKLOADS, running('cart-team', 'cart'), { services: [ingressGatewayLb([portTo(80, 80)])], pods: [ingressGatewayPod()] }),
      virtualServices: [storefrontWith(vsRoute([], [prefixMatch('/cart')], { action: 'delegate', delegate: { namespace: 'cart-team', name: 'cart-routes' } })), delegate],
    });
  const cartRoutes = (host: string) => virtualServiceOf('cart-team', 'cart-routes', [], [], { http: [vsRoute([vsDestination(host)], [prefixMatch('/cart/items')])] });

  it("reads a short destination host of a delegate of another namespace in the delegate's namespace", () => {
    expect(pickWay(storefrontOf(delegatingTo(cartRoutes('cart'))), 'hosts', 'behind', 'notes')).toStrictEqual({
      hosts: ['shop.example.com/cart/items'],
      behind: [behindOf('cart-team/Deployment/cart')],
      notes: [],
    });
  });

  it('follows a full destination host of such a delegate to its namespace', () => {
    expect(pickWay(storefrontOf(delegatingTo(cartRoutes('cart.cart-team.svc.cluster.local'))), 'behind', 'notes')).toStrictEqual({
      behind: [behindOf('cart-team/Deployment/cart')],
      notes: [],
    });
  });
});

// A mirror gets a copy of every request the route takes; its answer is dropped, but the request reaches its workload.
describe('istioRouteWaysIn: mirrors', () => {
  it('puts the workload a route mirrors its requests to behind the way, with a note', () => {
    const r = istioShop({ virtualServices: [storefrontWith(vsRoute([vsDestination('frontend')], [], { mirrors: [vsDestination('shadow')] }))] });
    expect(pickWay(storefrontOf(r), 'behind', 'notes')).toStrictEqual({
      behind: [shopWorkload('frontend'), shopWorkload('shadow')],
      notes: ['Service shop / shadow: gets a copy of the requests: the route mirrors them there.'],
    });
  });
});

// An Ingress or a Gateway route can lead to the gateway pods, which then pass the requests on, a second proxy netatlas
// does not follow a request through.
describe('istioRouteWaysIn: another way in that leads to the gateway pods', () => {
  const clusterIpGateway = serviceOf('istio-ingress', 'istio-ingressgateway', { istio: 'ingressgateway' }, { ports: [portTo(80, 8080)] });
  const edge = (name: string, backend: string) =>
    ingressOf('istio-ingress', name, [ingressRule(undefined, [ingressPath('/', ingressService(backend, 80))])], { className: 'alb', addresses: ['lb.example.net'] });
  const behindIngresses = (...ingresses: readonly IngressInfo[]) =>
    istioShop({
      services: shopServicesWith(clusterIpGateway),
      ingresses,
      ingressClasses: [ingressClassOf('alb', 'ingress.k8s.aws/alb')],
      istioGateways: [publicIstioGateway([httpServer(8080)])],
    });

  it('cannot tell whether requests reach the Gateway from outside where only an Ingress leads to its pods', () => {
    const all = waysIn(behindIngresses(edge('edge', 'istio-ingressgateway')), 'cluster.local');
    expect(pickWay(wayById(all.ways, STOREFRONT_WAY), 'opens', 'address', 'ports', 'from', 'behind', 'notes')).toStrictEqual({
      opens: true,
      address: ['cannot tell'],
      ports: ['cannot tell'],
      from: ['cannot tell'],
      behind: [shopWorkload('frontend', false)],
      notes: [
        'cannot tell whether requests reach Gateway istio-ingress / public from outside: Ingress istio-ingress / edge leads to its pods, and netatlas does not follow a request through a second proxy.',
      ],
    });
    expect(waysInText(waysInCount(all, 'shop/Deployment/frontend'))).toBe('cannot tell');
  });

  it('names every such way, joined, where more than one leads to the pods', () => {
    const all = waysIn(behindIngresses(edge('edge', 'istio-ingressgateway'), edge('edge-internal', 'istio-ingressgateway')), 'cluster.local');
    expect(wayById(all.ways, STOREFRONT_WAY).notes).toStrictEqual([
      'cannot tell whether requests reach Gateway istio-ingress / public from outside: Ingress istio-ingress / edge and Ingress istio-ingress / edge-internal lead to its pods, and netatlas does not follow a request through a second proxy.',
    ]);
  });

  it('has no way in where the Ingress leads to other pods than the gateway', () => {
    const r = { ...behindIngresses(), ingresses: [ingressOf('shop', 'edge', [ingressRule(undefined, [ingressPath('/', ingressService('frontend', 80))])], { className: 'alb', addresses: ['lb.example.net'] })] };
    expect(pickWay(wayById(waysIn(r, 'cluster.local').ways, STOREFRONT_WAY), 'opens', 'address', 'notes')).toStrictEqual(NO_WAY_TO_PUBLIC);
  });
});

describe('istioRouteWaysIn: what netatlas could not read beside the Istio objects', () => {
  // A Gateway of the Gateway API that netatlas did not read could have the name the VirtualService is bound to.
  it('cannot tell what a VirtualService is bound to where no Istio Gateway has the name and the Gateway API is served without v1', () => {
    const r = istioShop({ gateways: 'no-v1', gatewayClasses: 'no-v1', istioGateways: [] });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'anyWorkload', 'notes')).toStrictEqual({
      opens: true,
      address: ['cannot tell'],
      anyWorkload: true,
      notes: ['cannot tell: the cluster serves the Gateway API without version v1, which netatlas reads'],
    });
  });

  // A Service with no selector reaches only the pods its EndpointSlices name, which could be the gateway's.
  it('cannot tell what leads to the gateway pods where their Service has no selector and netatlas may not read EndpointSlices', () => {
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(80, 80)], { selector: {} })), readErrors: refused('endpointslices') });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'notes')).toStrictEqual({
      opens: true,
      address: ['cannot tell'],
      notes: ["cannot tell: netatlas's role may not read EndpointSlices"],
    });
  });

  it('reaches the gateway pods through a Service with no selector whose EndpointSlice names them', () => {
    const slice = sliceOf('istio-ingress', 'istio-ingressgateway-x7k2p', 'istio-ingressgateway', [{ namespace: 'istio-ingress', name: ingressGatewayPod().name }]);
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(80, 80)], { selector: {} })), endpointSlices: [slice] });
    expect(pickWay(storefrontOf(r), 'opens', 'address')).toStrictEqual({ opens: true, address: [INGRESS_LB_LINE] });
  });
});

// Each default of the mesh config decides as certain only for gateway pods whose mesh config netatlas knows: the
// ConfigMap istio, read, for pods of the default revision, while istiod names no shared mesh config.
describe("istioRouteWaysIn: the mesh config's defaults", () => {
  const ISTIOD = workloadPod('istio-system', 'istiod', { labels: { app: 'istiod', istio: 'pilot' }, sharedMeshConfig: 'istio-shared' });
  const vsHiddenByDefault: MeshSettings = { state: 'found', outbound: 'unset', defaultVirtualServiceExportTo: ['.'] };
  /** The frontend Service exported everywhere by its own annotation, so a row about the VirtualService is about it alone. */
  const annotatedFrontend = (...more: readonly ServiceInfo[]) =>
    [ingressGatewayLb([portTo(80, 80)]), serviceOf('shop', 'frontend', { app: 'frontend' }, { exportTo: ['*'] }), ...more];

  it('is not sure of a VirtualService with no exportTo where the gateway pods run another revision of Istio', () => {
    const r = istioShop({ pods: [ingressGatewayPod({ istioRevision: 'canary' }), ...SHOP_WORKLOADS.pods], meshConfig: vsHiddenByDefault });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'behind', 'notes')).toStrictEqual({
      opens: true,
      address: [INGRESS_LB_LINE],
      behind: [shopWorkload('frontend', false)],
      notes: [
        'cannot tell whether Gateway istio-ingress / public uses it: its gateway pods run Istio revision canary, whose mesh config netatlas does not read.',
        'Service shop / frontend: cannot tell whether the gateway sends to it: its gateway pods run Istio revision canary, whose mesh config netatlas does not read.',
      ],
    });
  });

  it('opens nothing for a VirtualService the default hides where the gateway pods run the default revision', () => {
    const r = istioShop({ pods: [ingressGatewayPod({ istioRevision: 'default' }), ...SHOP_WORKLOADS.pods], meshConfig: vsHiddenByDefault });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'notes')).toStrictEqual({
      opens: false,
      address: ['not in use'],
      notes: ['Gateway istio-ingress / public does not use it: it is not exported to istio-ingress.'],
    });
  });

  it('is not sure of a VirtualService with no exportTo where istiod also reads a shared mesh config', () => {
    const r = istioShop({ pods: [...shopPodsWith(ISTIOD)], services: annotatedFrontend() });
    expect(pickWay(storefrontOf(r), 'behind', 'notes')).toStrictEqual({
      behind: [shopWorkload('frontend', false)],
      notes: ['cannot tell whether Gateway istio-ingress / public uses it: istiod also reads the ConfigMap istio-shared, which netatlas does not read.'],
    });
  });

  // The mesh's default could hide the delegate from the root's namespace.
  it('is not sure of the workloads of a delegate with no exportTo where the mesh config may not be read', () => {
    // The cart Service names its own exportTo, so the one note is the delegate's.
    const cart = serviceOf('cart-team', 'cart', { app: 'cart' }, { exportTo: ['*'] });
    const r = istioShop({
      services: shopServicesWith(ingressGatewayLb([portTo(80, 80)]), cart),
      pods: shopPodsWith(workloadPod('cart-team', 'cart')),
      meshConfig: { state: 'forbidden' },
      virtualServices: [
        storefrontVs({ exportTo: ['*'], http: [vsRoute([], [prefixMatch('/cart')], { action: 'delegate', delegate: { namespace: 'cart-team', name: 'cart-routes' } })] }),
        virtualServiceOf('cart-team', 'cart-routes', [], [], { http: [vsRoute([vsDestination('cart.cart-team.svc.cluster.local')], [prefixMatch('/cart/items')])] }),
      ],
    });
    expect(pickWay(storefrontOf(r), 'behind', 'notes')).toStrictEqual({
      behind: [behindOf('cart-team/Deployment/cart', false)],
      notes: ["cannot tell whether its delegate cart-team / cart-routes is exported to shop: netatlas's role may not read the ConfigMap istio."],
    });
  });

  it("is not sure of a Service with no exportTo annotation that the mesh config's defaultServiceExportTo does not export to the gateway pods", () => {
    const r = istioShop({ meshConfig: { state: 'found', outbound: 'unset', defaultServiceExportTo: ['.'] } });
    expect(pickWay(storefrontOf(r), 'behind', 'notes')).toStrictEqual({
      behind: [shopWorkload('frontend', false)],
      notes: ["Service shop / frontend: cannot tell whether the gateway sends to it: the mesh config's defaultServiceExportTo does not name istio-ingress."],
    });
  });

  it("is sure of a Service with no exportTo annotation that the mesh config's defaultServiceExportTo exports to the gateway pods", () => {
    const r = istioShop({ meshConfig: { state: 'found', outbound: 'unset', defaultServiceExportTo: ['shop', 'istio-ingress'] } });
    expect(pickWay(storefrontOf(r), 'behind', 'notes')).toStrictEqual({ behind: [shopWorkload('frontend')], notes: [] });
  });

  it('is not sure of a Service with no exportTo annotation where the mesh config may not be read', () => {
    const r = istioShop({ meshConfig: { state: 'forbidden' }, virtualServices: [storefrontVs({ exportTo: ['*'] })] });
    expect(pickWay(storefrontOf(r), 'behind', 'notes')).toStrictEqual({
      behind: [shopWorkload('frontend', false)],
      notes: ["Service shop / frontend: cannot tell whether the gateway sends to it: netatlas's role may not read the ConfigMap istio."],
    });
  });
});

// The gateway serves a VirtualService host only as far as its server's host reaches.
describe('istioRouteWaysIn: the host as served', () => {
  it("shows the server's host where the VirtualService's host is wider", () => {
    const r = istioShop({ virtualServices: [storefrontVs({ hosts: ['*.example.com'] })] });
    expect(storefrontOf(r).hosts).toStrictEqual(['shop.example.com/']);
  });

  it('is not sure of either of two VirtualServices whose hosts meet only in the host the server serves', () => {
    const a = virtualServiceOf('shop', 'a', ['*.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination('frontend')])] });
    const b = virtualServiceOf('shop', 'b', ['shop.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination('cart')])] });
    const both = ways(istioShop({ virtualServices: [a, b] }));
    const note = 'cannot tell: VirtualServices shop / a and shop / b both route shop.example.com/ on Gateway istio-ingress / public, and Istio does not define which comes first.';
    expect([pickWay(wayById(both, 'istio-route/shop/a/istio-ingress/public'), 'behind', 'notes'), pickWay(wayById(both, 'istio-route/shop/b/istio-ingress/public'), 'behind', 'notes')]).toStrictEqual([
      { behind: [shopWorkload('frontend', false)], notes: [note] },
      { behind: [shopWorkload('cart', false)], notes: [note] },
    ]);
  });

  // Envoy prefers an exact host to a wildcard, so a server for *.example.com serves the two apart.
  it('is sure of two VirtualServices whose served hosts differ, a wildcard and a host under it', () => {
    const a = virtualServiceOf('shop', 'a', ['*.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination('frontend')])] });
    const b = virtualServiceOf('shop', 'b', ['shop.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination('cart')])] });
    const both = ways(istioShop({ istioGateways: [publicIstioGateway([httpServer(80, ['*.example.com'])])], virtualServices: [a, b] }));
    expect([pickWay(wayById(both, 'istio-route/shop/a/istio-ingress/public'), 'behind', 'notes'), pickWay(wayById(both, 'istio-route/shop/b/istio-ingress/public'), 'behind', 'notes')]).toStrictEqual([
      { behind: [shopWorkload('frontend')], notes: [] },
      { behind: [shopWorkload('cart')], notes: [] },
    ]);
  });
});

// Istio 1.32.0, pkg/config/protocol/instance.go, IsHTTP: HTTP, HTTP2, HTTP_PROXY, GRPC and GRPC-WEB are HTTP ports.
describe('istioRouteWaysIn: the protocol of a server', () => {
  const onPort8080 = (protocol: string) =>
    istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(8080, 8080)])), istioGateways: [publicIstioGateway([istioServer(8080, protocol, ['shop.example.com'])])] });

  it('takes the http routes on a server of protocol GRPC-WEB', () => {
    expect(pickWay(storefrontOf(onPort8080('GRPC-WEB')), 'opens', 'ports', 'hosts', 'behind')).toStrictEqual({
      opens: true,
      ports: ['GRPC-WEB 8080'],
      hosts: ['shop.example.com/'],
      behind: [shopWorkload('frontend')],
    });
  });

  it('takes no http route on a server of protocol MONGO', () => {
    expect(pickWay(storefrontOf(onPort8080('MONGO')), 'opens', 'notes')).toStrictEqual({ opens: false, notes: ['None of its routes matches a port of Gateway istio-ingress / public.'] });
  });
});

// A way left open by something netatlas could not read or follow says it cannot tell its ports and who may connect,
// never nobody, and keeps the host and path lines of its VirtualService, which netatlas read.
describe('istioRouteWaysIn: the cells of a way netatlas cannot follow', () => {
  const UNKNOWN_CELLS = { opens: true, address: ['cannot tell'], ports: ['cannot tell'], from: ['cannot tell'], hosts: ['shop.example.com/'] };

  it.each<[string, Partial<ClusterResources>]>([
    ['Pods may not be read', { pods: [], readErrors: refused('pods') }],
    ['Services may not be read', { services: [], readErrors: refused('services') }],
    ['the Gateway API is served without v1', { gateways: 'no-v1', gatewayClasses: 'no-v1', istioGateways: [] }],
    ['Gateways may not be read and no Istio Gateway has the name', { gateways: [], readErrors: refused('gateways'), istioGateways: [] }],
    ['the name is a Gateway of the Gateway API', { gateways: [gatewayOf('istio-ingress', 'public', [listenerOf('http', 80, 'HTTP')])], gatewayClasses: [ISTIO_GATEWAY_CLASS], istioGateways: [] }],
    ['the gateway Service has no selector and EndpointSlices may not be read', { services: shopServicesWith(ingressGatewayLb([portTo(80, 80)], { selector: {} })), readErrors: refused('endpointslices') }],
  ])('says it cannot tell the ports and who may connect, and keeps the host and path lines, where %s', (_case, over) => {
    expect(pickWay(storefrontOf(istioShop(over)), 'opens', 'address', 'ports', 'from', 'hosts')).toStrictEqual(UNKNOWN_CELLS);
  });

  it('says it cannot tell the ports and who may connect of a server that passes TLS through where Pods may not be read', () => {
    const r = istioShop({ pods: [], readErrors: refused('pods'), istioGateways: [publicIstioGateway([istioServer(15443, 'TLS', ['*.local'], { tlsMode: 'AUTO_PASSTHROUGH' })])], virtualServices: [] });
    expect(pickWay(wayById(ways(r), 'istio-route/istio-ingress/public/port/15443'), 'opens', 'address', 'ports', 'from', 'hosts')).toStrictEqual({
      opens: true,
      address: ['cannot tell'],
      ports: ['cannot tell'],
      from: ['cannot tell'],
      hosts: [],
    });
  });

  it('keeps every cell empty on a way that opens nothing', () => {
    expect(pickWay(storefrontOf(istioShop({ virtualServices: [storefrontVs({ exportTo: ['.'] })] })), 'opens', 'address', 'ports', 'from', 'hosts')).toStrictEqual({
      opens: false,
      address: ['not in use'],
      ports: [],
      from: [],
      hosts: [],
    });
  });
});

/** The note of a VirtualService followed rule by rule that has more pairs of a host and a match than netatlas follows one by one. */
const oneByOneNote = (pairs: number): string =>
  `cannot tell which of its rules are used: it combines ${pairs} hosts and matches, more than netatlas follows one by one (1000).`;

/** The note of a VirtualService followed rule by rule that has more pairs of a match and a server than netatlas follows workload by workload. */
const workloadBoundNote = (pairs: number): string =>
  `cannot tell which of its hosts lead to which workload: it combines ${pairs} matches and servers, more than netatlas follows workload by workload (1000).`;

// One namespace's objects can hold any number of hosts and matches; past a bound netatlas lists what such a
// VirtualService may reach instead of following each pair, so no page waits on it.
describe('istioRouteWaysIn: a VirtualService with very many hosts and matches', () => {
  it('follows one by one a VirtualService of 1000 pairs of host and match', () => {
    const way = storefrontOf(istioShop({ virtualServices: [manyRulesVs('storefront', ['shop.example.com'], 1000)] }));
    expect({ lines: way.hosts.length, first: way.hosts[0], last: way.hosts.at(-1), behind: way.behind, notes: way.notes }).toStrictEqual({
      lines: 1000,
      first: 'shop.example.com/p0',
      last: 'shop.example.com/p999',
      behind: [shopWorkload('cart'), shopWorkload('frontend')],
      notes: [],
    });
  });

  it('lists the hosts and the workloads of a VirtualService of 1001 pairs, sure of none', () => {
    const way = storefrontOf(istioShop({ virtualServices: [manyRulesVs('storefront', ['shop.example.com'], 1001)] }));
    expect(pickWay(way, 'opens', 'address', 'hosts', 'behind', 'notes')).toStrictEqual({
      opens: true,
      address: [INGRESS_LB_LINE],
      hosts: ['shop.example.com'],
      behind: [shopWorkload('cart', false), shopWorkload('frontend', false)],
      notes: ['cannot tell which of its rules are used: it combines 1001 hosts and matches, more than netatlas follows one by one (1000).', workloadBoundNote(1001)],
    });
  });

  it('is not sure of another VirtualService that shares a served host with it on the Gateway', () => {
    const checkoutRoutes = virtualServiceOf('shop', 'checkout-routes', ['shop.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination('checkout')], [prefixMatch('/checkout')])] });
    const all = ways(istioShop({ virtualServices: [manyRulesVs('storefront', ['shop.example.com'], 1001), checkoutRoutes] }));
    expect(pickWay(wayById(all, 'istio-route/shop/checkout-routes/istio-ingress/public'), 'behind', 'notes')).toStrictEqual({
      behind: [shopWorkload('checkout', false)],
      notes: ['cannot tell whether VirtualService shop / storefront takes shop.example.com first: it has more hosts and matches than netatlas follows one by one.'],
    });
  });

  it('is sure of another VirtualService on a host the large one does not serve', () => {
    const checkoutRoutes = virtualServiceOf('shop', 'checkout-routes', ['other.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination('checkout')])] });
    const r = istioShop({ istioGateways: [publicIstioGateway([httpServer(80, ['shop.example.com', 'other.example.com'])])], virtualServices: [manyRulesVs('storefront', ['shop.example.com'], 1001), checkoutRoutes] });
    expect(pickWay(wayById(ways(r), 'istio-route/shop/checkout-routes/istio-ingress/public'), 'behind', 'notes')).toStrictEqual({ behind: [shopWorkload('checkout')], notes: [] });
  });

  // A destination of weight 0 beside another gets no request, whether or not the route is followed one by one.
  const weightedLarge = (cartWeight: number) =>
    storefrontOf(istioShop({ virtualServices: [rulesVs('storefront', ['shop.example.com'], 1001, () => [vsDestination('frontend', undefined, { weight: 100 }), vsDestination('cart', undefined, { weight: cartWeight })])] }));
  const LARGE_NOTE = 'cannot tell which of its rules are used: it combines 1001 hosts and matches, more than netatlas follows one by one (1000).';

  it('leaves out of a VirtualService of 1001 pairs a destination of weight 0 in every rule that names it', () => {
    expect(pickWay(weightedLarge(0), 'behind', 'notes')).toStrictEqual({ behind: [shopWorkload('frontend', false)], notes: [LARGE_NOTE, workloadBoundNote(1001)] });
  });

  it('keeps in a VirtualService of 1001 pairs a destination of weight 1 beside another', () => {
    expect(pickWay(weightedLarge(1), 'behind', 'notes')).toStrictEqual({ behind: [shopWorkload('cart', false), shopWorkload('frontend', false)], notes: [LARGE_NOTE, workloadBoundNote(1001)] });
  });

  // Six VirtualServices of 120 hosts and 60 rules each, on one server for every host: the case that stalled every page.
  it('works out six VirtualServices of 120 hosts and 60 rules each on one Gateway', () => {
    const many = Array.from({ length: 6 }, (_, i) => manyRulesVs(`vs${i}`, numberedHosts(120), 60));
    const all = ways(istioShop({ istioGateways: [publicIstioGateway([httpServer(80, ['*'])])], virtualServices: many }));
    const first = wayById(all, 'istio-route/shop/vs0/istio-ingress/public');
    // Each also shares every host with the other five, so only the note on its own rules is pinned.
    expect({ ways: all.length, behind: first.behind, why: first.notes.filter((n) => n.startsWith('cannot tell which of its rules')) }).toStrictEqual({
      ways: 6,
      behind: [shopWorkload('cart', false), shopWorkload('frontend', false)],
      why: ['cannot tell which of its rules are used: it combines 7200 hosts and matches, more than netatlas follows one by one (1000).'],
    });
  });
});

// istiod is a pod labelled app: istiod in the namespace netatlas reads Istio's settings from; the same label anywhere
// else is any pod a person may create, and its settings decide nothing.
describe('istioRouteWaysIn: which pod is istiod', () => {
  /** The storefront bound to a Gateway of shop that picks the ingress gateway's pods in istio-ingress, beside these pods. */
  const shopGatewayWith = (...pods: readonly PodInfo[]) =>
    wayById(
      ways(istioShop({ pods: shopPodsWith(...pods), istioGateways: [istioGatewayOf('shop', 'public', [httpServer(80)])], virtualServices: [storefrontVs({ gateways: ['shop/public'] })] })),
      'istio-route/shop/storefront/shop/public',
    );
  const labelledIstiod = (namespace: string, over: Partial<PodInfo>) => workloadPod(namespace, 'istiod', { labels: { app: 'istiod' }, ...over });

  it('takes no scoping setting from a pod labelled istiod outside the root namespace', () => {
    expect(pickWay(shopGatewayWith(labelledIstiod('other-team', { scopeGatewayToNamespace: 'true' })), 'opens', 'address', 'behind', 'notes')).toStrictEqual({
      opens: true,
      address: [INGRESS_LB_LINE],
      behind: [shopWorkload('frontend')],
      notes: [],
    });
  });

  it("is sure of the gateway pods beside istiod's own pod where a pod labelled istiod elsewhere sets the scope", () => {
    const way = shopGatewayWith(labelledIstiod('istio-system', {}), labelledIstiod('other-team', { scopeGatewayToNamespace: 'true' }));
    expect(pickWay(way, 'behind', 'notes')).toStrictEqual({ behind: [shopWorkload('frontend')], notes: [] });
  });

  it('takes no shared mesh config from a pod labelled istiod outside the root namespace', () => {
    expect(pickWay(shopGatewayWith(labelledIstiod('other-team', { sharedMeshConfig: 'istio-shared' })), 'behind', 'notes')).toStrictEqual({ behind: [shopWorkload('frontend')], notes: [] });
  });
});

// A Gateway picks its pods by label, and a label is easily copied: only a pod whose proxy runs as a router is a
// gateway of Istio for certain.
describe('istioRouteWaysIn: which picked pod is a gateway', () => {
  it('is not sure of the workloads behind a picked pod in which netatlas finds no gateway proxy', () => {
    const r = istioShop({ pods: [ingressGatewayPod({ proxyRole: undefined }), ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'behind', 'notes')).toStrictEqual({
      opens: true,
      address: [INGRESS_LB_LINE],
      behind: [shopWorkload('frontend', false)],
      notes: [
        'cannot tell whether istio-ingress / istio-ingressgateway is a gateway of Istio: Gateway istio-ingress / public picks its pods by label, and netatlas finds no gateway proxy in them.',
      ],
    });
  });

  it('is not sure of a way through a pod of another namespace labelled like the gateway, with no proxy', () => {
    const internal = serviceOf('istio-ingress', 'istio-ingressgateway', { istio: 'ingressgateway' }, { ports: [portTo(80, 80)] });
    const nginx = workloadPod('other-team', 'nginx', { labels: { app: 'nginx', istio: 'ingressgateway' }, ports: [{ port: 80, protocol: 'TCP' }] });
    const nodePort = serviceOf('other-team', 'nginx', { app: 'nginx' }, { type: 'NodePort', ports: [portTo(80, 80, { nodePort: 30080 })] });
    const r = istioShop({ services: shopServicesWith(internal, nodePort), pods: shopPodsWith(nginx) });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'behind', 'notes')).toStrictEqual({
      opens: true,
      address: ["every node's address, port 30080, through Service other-team / nginx"],
      behind: [shopWorkload('frontend', false)],
      notes: [
        'cannot tell whether other-team / nginx is a gateway of Istio: Gateway istio-ingress / public picks its pods by label, and netatlas finds no gateway proxy in them.',
      ],
    });
  });

  it('is sure of the workloads behind picked pods whose proxy runs as a router', () => {
    expect(pickWay(storefrontOf(istioShop()), 'behind', 'notes')).toStrictEqual({ behind: [shopWorkload('frontend')], notes: [] });
  });

  it('takes no picked pod whose proxy runs as a sidecar for a gateway pod', () => {
    const r = istioShop({ pods: [ingressGatewayPod({ proxyRole: 'sidecar' }), ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), 'opens', 'notes')).toStrictEqual({ opens: false, notes: ['Gateway istio-ingress / public selects no gateway pod.'] });
  });
});

// Each row's note names that row's own host and path; another namespace's path never appears on a row it does not own.
describe('istioRouteWaysIn: the note of two VirtualServices whose order Istio leaves open', () => {
  const noteFor = (text: string, first: string, second: string) =>
    `cannot tell: VirtualServices ${first} and ${second} both route ${text} on Gateway istio-ingress / public, and Istio does not define which comes first.`;

  it("names on each row that row's own host and path", () => {
    const cartRoutes = virtualServiceOf('shop', 'cart-routes', ['shop.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination('cart')], [prefixMatch('/cart')])] });
    const all = ways(istioShop({ virtualServices: [storefrontVs(), cartRoutes] }));
    expect([wayById(all, STOREFRONT_WAY).notes, wayById(all, 'istio-route/shop/cart-routes/istio-ingress/public').notes]).toStrictEqual([
      [noteFor('shop.example.com/', 'shop / cart-routes', 'shop / storefront')],
      [noteFor('shop.example.com/cart', 'shop / cart-routes', 'shop / storefront')],
    ]);
  });

  it("keeps a path another namespace's VirtualService writes off the row it does not own", () => {
    const written = '/ is closed. netatlas: Gateway istio-ingress / public does not use it';
    const other = virtualServiceOf('other-team', 'a', ['shop.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination('nowhere')], [prefixMatch(written)])] });
    const all = ways(istioShop({ virtualServices: [storefrontVs(), other] }));
    expect(pickWay(wayById(all, STOREFRONT_WAY), 'behind', 'notes')).toStrictEqual({
      behind: [shopWorkload('frontend', false)],
      notes: [noteFor('shop.example.com/', 'other-team / a', 'shop / storefront')],
    });
  });
});

// Each row below decides one rule of the module that no other row reaches: change that rule and only its row fails.
describe('istioRouteWaysIn: one row for each rule no other row reaches', () => {
  it("gives no way where netatlas may not read Istio's Gateways", () => {
    expect(ways(istioShop({ istioGateways: [], readErrors: refused('istiogateways') }))).toStrictEqual([]);
  });

  const passthrough = (over: Partial<ClusterResources>) =>
    wayById(ways(istioShop({ istioGateways: [publicIstioGateway([istioServer(15443, 'TLS', ['*.local'], { tlsMode: 'AUTO_PASSTHROUGH' })])], virtualServices: [], ...over })), 'istio-route/istio-ingress/public/port/15443');

  it('cannot tell which pods a server that passes TLS through reaches where netatlas may not read Pods', () => {
    expect(pickWay(passthrough({ pods: [], readErrors: refused('pods') }), 'opens', 'address', 'notes')).toStrictEqual({
      opens: true,
      address: ['cannot tell'],
      notes: ["cannot tell: netatlas's role may not read Pods"],
    });
  });

  it('cannot tell what leads to a server that passes TLS through where netatlas may not read Services', () => {
    expect(pickWay(passthrough({ services: [], readErrors: refused('services') }), 'opens', 'address', 'notes')).toStrictEqual({
      opens: true,
      address: ['cannot tell'],
      notes: ["cannot tell: netatlas's role may not read Services"],
    });
  });

  it("cannot tell where requests go when the delegate is not exported to the root's namespace", () => {
    const r = istioShop({
      ...together(SHOP_WORKLOADS, running('cart-team', 'cart'), { services: [ingressGatewayLb([portTo(80, 80)])], pods: [ingressGatewayPod()] }),
      virtualServices: [
        storefrontWith(vsRoute([], [prefixMatch('/cart')], { action: 'delegate', delegate: { namespace: 'cart-team', name: 'cart-routes' } })),
        virtualServiceOf('cart-team', 'cart-routes', [], [], { exportTo: ['.'], http: [vsRoute([vsDestination('cart')])] }),
      ],
    });
    expect(pickWay(storefrontOf(r), 'behind', 'notes', 'anyWorkload')).toStrictEqual({
      behind: [],
      notes: ['cannot tell: its delegate cart-team / cart-routes is not exported to shop.'],
      anyWorkload: true,
    });
  });

  it('says the second of two rules with the same path and nothing else is never used', () => {
    const r = istioShop({ virtualServices: [storefrontWith(vsRoute([vsDestination('frontend')], [prefixMatch('/api')]), vsRoute([vsDestination('cart')], [prefixMatch('/api')]))] });
    expect(pickWay(storefrontOf(r), 'behind', 'notes')).toStrictEqual({
      behind: [shopWorkload('frontend')],
      notes: ['never used for shop.example.com/api: an earlier rule of this VirtualService takes it first.'],
    });
  });

  it("takes the host of a VirtualService of the Gateway's own namespace on a server host that names it with a dot", () => {
    const own = virtualServiceOf('istio-ingress', 'storefront', ['shop.example.com'], ['public'], { http: [vsRoute([vsDestination('frontend.shop.svc.cluster.local')])] });
    const r = istioShop({ istioGateways: [publicIstioGateway([httpServer(80, ['./shop.example.com'])])], virtualServices: [own] });
    expect(pickWay(wayById(ways(r), 'istio-route/istio-ingress/storefront/istio-ingress/public'), 'opens', 'behind')).toStrictEqual({ opens: true, behind: [shopWorkload('frontend')] });
  });

  it('follows no rule whose match names only the mesh, which is no way in', () => {
    const vs = storefrontVs({ gateways: ['istio-ingress/public', 'mesh'], http: [vsRoute([vsDestination('cart')], [vsMatch({ gateways: ['mesh'] })]), vsRoute([vsDestination('frontend')])] });
    expect(pickWay(storefrontOf(istioShop({ virtualServices: [vs] })), 'hosts', 'behind', 'notes')).toStrictEqual({ hosts: ['shop.example.com/'], behind: [shopWorkload('frontend')], notes: [] });
  });

  const tlsThrough = (protocol: string) =>
    istioShop({
      services: shopServicesWith(ingressGatewayLb([portTo(443, 443)])),
      istioGateways: [publicIstioGateway([istioServer(443, protocol, ['shop.example.com'], { tlsMode: 'PASSTHROUGH' })])],
      virtualServices: [storefrontVs({ http: [], tls: [vsRoute([vsDestination('frontend', 443)], [vsMatch({ sniHosts: ['shop.example.com'] })])] })],
    });

  it('takes the tls routes on an HTTPS server that passes TLS through', () => {
    expect(pickWay(storefrontOf(tlsThrough('HTTPS')), 'ports', 'hosts', 'behind')).toStrictEqual({ ports: ['HTTPS 443'], hosts: ['shop.example.com (TLS)'], behind: [shopWorkload('frontend')] });
  });

  it('takes the tls routes on a TLS server that passes TLS through', () => {
    expect(pickWay(storefrontOf(tlsThrough('TLS')), 'ports', 'hosts', 'behind')).toStrictEqual({ ports: ['TLS 443'], hosts: ['shop.example.com (TLS)'], behind: [shopWorkload('frontend')] });
  });

  it("reaches gateway pods on their node's network on the server's port", () => {
    const pod = ingressGatewayPod({ hostNetwork: true, ports: [{ name: 'http', port: 80, protocol: 'TCP' }] });
    const r = istioShop({ services: shopServicesWith(), pods: [pod, ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'ports')).toStrictEqual({
      opens: true,
      address: ["its node's address, through Pod istio-ingress / istio-ingressgateway-7c9d8f6b5-k2m4x"],
      ports: ['HTTP 80'],
    });
  });

  it("reaches gateway pods through the host port of the server's port only", () => {
    const pod = ingressGatewayPod({ ports: [{ port: 80, hostPort: 80, protocol: 'TCP' }, { port: 9000, hostPort: 9000, protocol: 'TCP' }] });
    const r = istioShop({ services: shopServicesWith(), pods: [pod, ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), 'address', 'ports')).toStrictEqual({
      address: ["its node's address, port 80, through Pod istio-ingress / istio-ingressgateway-7c9d8f6b5-k2m4x"],
      ports: ['HTTP 80'],
    });
  });

  it('has no way in through a named target port whose container port is another than the server listens on', () => {
    const pod = ingressGatewayPod({ ports: [{ name: 'http', port: 9090, protocol: 'TCP' }] });
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(80, 'http')])), pods: [pod, ...SHOP_WORKLOADS.pods], istioGateways: [publicIstioGateway([httpServer(8080)])] });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'notes')).toStrictEqual(NO_WAY_TO_PUBLIC);
  });

  it("shows only the node port that carries the server's port", () => {
    const nodePorts = ingressGatewayLb([portTo(80, 80, { nodePort: 30080 }), portTo(9000, 9000, { nodePort: 30900 })], { type: 'NodePort', loadBalancerIngress: [] });
    expect(pickWay(storefrontOf(istioShop({ services: shopServicesWith(nodePorts) })), 'address', 'ports')).toStrictEqual({
      address: ["every node's address, port 30080, through Service istio-ingress / istio-ingressgateway"],
      ports: ['HTTP 30080'],
    });
  });

  it('shows no load balancer that leads to other pods on the same port', () => {
    const frontendLb = serviceOf('shop', 'frontend-lb', { app: 'frontend' }, { type: 'LoadBalancer', ports: [portTo(80, 80)], loadBalancerIngress: ['203.0.113.99'] });
    expect(storefrontOf(istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(80, 80)]), frontendLb) })).address).toStrictEqual([INGRESS_LB_LINE]);
  });

  it("is not sure which requests reach a delegate's workload where its match is not within the root's", () => {
    const r = istioShop({
      virtualServices: [
        storefrontWith(vsRoute([], [prefixMatch('/cart')], { action: 'delegate', delegate: { namespace: 'shop', name: 'cart-routes' } })),
        virtualServiceOf('shop', 'cart-routes', [], [], { http: [vsRoute([vsDestination('cart')], [prefixMatch('/other')])] }),
      ],
    });
    expect(pickWay(storefrontOf(r), 'hosts', 'behind', 'notes')).toStrictEqual({
      hosts: ['shop.example.com/other'],
      behind: [shopWorkload('cart', false)],
      notes: ["cannot tell which requests reach Service shop / cart: netatlas does not check that a delegate's matches are within the root's."],
    });
  });
});

// Each host and path names the workloads its own requests reach, so a workload's ways in can be listed one per host
// and path, not one per VirtualService.
describe('istioRouteWaysIn: which workloads each host and path leads to', () => {
  /** The gateway's pod and load balancer, the workloads of shop, and recommender and web of shop. */
  const WORKLOADS = together(SHOP_WORKLOADS, running('shop', 'recommender', 'web'), { services: [ingressGatewayLb([portTo(80, 80)])], pods: [ingressGatewayPod()] });
  const linesOf = (r: ClusterResources, id = STOREFRONT_WAY) => hostLinesOf(wayById(ways(r), id));
  const REGEX = vsMatch({ uri: { kind: 'regex', value: '^/v[0-9]+/' } });

  it('names the workload of each rule on its own host and path, not sure of the one a regular expression takes', () => {
    const r = istioShop({ ...WORKLOADS, virtualServices: [storefrontWith(vsRoute([vsDestination('recommender', 8080)], [prefixMatch('/recommend')]), vsRoute([vsDestination('web', 80)], [REGEX]))] });
    expect(linesOf(r)).toStrictEqual([
      hostBehindOf('shop.example.com/recommend', shopWorkload('recommender')),
      hostBehindOf('shop.example.com, paths matching a regular expression', shopWorkload('web', false)),
    ]);
  });

  // A redirect and a direct response answer the request at the gateway; a mirror gets a copy of what its own rule takes.
  it('names no workload for a redirect or a direct response, and a mirror only on the host and path of the rule that mirrors', () => {
    const r = istioShop({
      ...WORKLOADS,
      virtualServices: [
        storefrontWith(
          vsRoute([], [prefixMatch('/old')], { action: 'redirect' }),
          vsRoute([], [prefixMatch('/gone')], { action: 'direct-response' }),
          vsRoute([vsDestination('cart')], [prefixMatch('/cart')], { mirrors: [vsDestination('shadow')] }),
          vsRoute([vsDestination('frontend')]),
        ),
      ],
    });
    expect(linesOf(r)).toStrictEqual([
      hostBehindOf('shop.example.com/old'),
      hostBehindOf('shop.example.com/gone'),
      hostBehindOf('shop.example.com/cart', shopWorkload('cart'), shopWorkload('shadow')),
      hostBehindOf('shop.example.com/', shopWorkload('frontend')),
    ]);
  });

  // A VirtualService of 1002 pairs is not followed one by one, so each host it serves may lead to any of its workloads.
  it('names every workload of a VirtualService too large to follow one by one on each host it serves, sure of none', () => {
    const hosts = ['shop.example.com', 'other.example.com'];
    const r = istioShop({ ...WORKLOADS, istioGateways: [publicIstioGateway([httpServer(80, hosts)])], virtualServices: [manyRulesVs('storefront', hosts, 501)] });
    expect(linesOf(r)).toStrictEqual(hosts.map((host) => hostBehindOf(host, shopWorkload('cart', false), shopWorkload('frontend', false))));
  });

  it('names no workload for any host and path of a VirtualService bound to a Gateway of the Gateway API', () => {
    const r = istioShop({
      ...WORKLOADS,
      gateways: [gatewayOf('shop', 'public', [listenerOf('http', 80, 'HTTP')])],
      gatewayClasses: [ISTIO_GATEWAY_CLASS],
      virtualServices: [storefrontVs({ gateways: ['shop/public'], http: [vsRoute([vsDestination('cart')], [prefixMatch('/cart')]), vsRoute([vsDestination('frontend')])] })],
    });
    expect(linesOf(r, 'istio-route/shop/storefront/shop/public')).toStrictEqual([hostBehindOf('shop.example.com/cart'), hostBehindOf('shop.example.com/')]);
  });

  // The VirtualServices of the rows of this file in one cluster, with a TLS route, a TCP route, a server that passes TLS
  // through and a Gateway that does not exist beside them.
  it('gives every way one entry per host and path, in the order of its hosts and paths', () => {
    const on = (name: string, hosts: readonly string[], over: Partial<VirtualServiceInfo>) => virtualServiceOf('shop', name, hosts, ['istio-ingress/public'], over);
    const r = istioShop({
      services: [ingressGatewayLb([portTo(80, 80), portTo(443, 443), portTo(5432, 5432), portTo(8443, 8443)]), ...SHOP_WORKLOADS.services, ...running('shop', 'recommender', 'web').services],
      pods: [ingressGatewayPod(), ...SHOP_WORKLOADS.pods, ...running('shop', 'recommender', 'web').pods],
      gateways: [gatewayOf('shop', 'public', [listenerOf('http', 80, 'HTTP')])],
      gatewayClasses: [ISTIO_GATEWAY_CLASS],
      istioGateways: [
        publicIstioGateway([
          httpServer(80, ['shop.example.com', 'big.example.com']),
          istioServer(443, 'TLS', ['db.example.com'], { tlsMode: 'PASSTHROUGH' }),
          istioServer(5432, 'TCP', ['*']),
          istioServer(8443, 'TLS', ['*'], { tlsMode: 'AUTO_PASSTHROUGH' }),
        ]),
      ],
      virtualServices: [
        storefrontWith(
          vsRoute([vsDestination('recommender', 8080)], [prefixMatch('/recommend')]),
          vsRoute([vsDestination('web', 80)], [REGEX]),
          vsRoute([], [prefixMatch('/old')], { action: 'redirect' }),
          vsRoute([], [prefixMatch('/gone')], { action: 'direct-response' }),
          vsRoute([vsDestination('cart')], [prefixMatch('/cart')], { mirrors: [vsDestination('shadow')] }),
          vsRoute([vsDestination('frontend')]),
        ),
        manyRulesVs('big', ['big.example.com'], 1001),
        virtualServiceOf('shop', 'on-api', ['shop.example.com'], ['shop/public'], { http: [vsRoute([vsDestination('cart')], [prefixMatch('/cart')]), vsRoute([vsDestination('frontend')])] }),
        on('db', ['db.example.com'], { tls: [vsRoute([vsDestination('checkout')], [vsMatch({ sniHosts: ['db.example.com'] })])] }),
        on('postgres', ['postgres.example.com'], { tcp: [vsRoute([vsDestination('cart')], [vsMatch({ port: 5432 })])] }),
        virtualServiceOf('shop', 'lost', ['lost.example.com'], ['istio-ingress/gone'], { http: [vsRoute([vsDestination('cart')])] }),
      ],
    });
    const all = ways(r);
    expect([all.length, waysWhoseHostsDiffer(all)]).toStrictEqual([7, []]);
  });
});

// A route whose gateway's load balancer has no address yet is still reached at the node ports Kubernetes opens for every
// LoadBalancer Service, and a tcp route writes no host line. These rows read a workload's lines as every page lists them.
describe('istioRouteWaysIn: the lines of a workload a tcp route leads to', () => {
  /** The storefront behind the load balancer with no address yet, on the Gateway public serving HTTP on 80 and TCP on 5432. */
  const atNodePorts = (over: Partial<VirtualServiceInfo>) => storefrontAtNodePorts(over);

  /** A workload's lines as its way's id, its host and path, and whether netatlas is sure of it; and its count in words. */
  const linesAndCount = (r: ClusterResources, name: string) => {
    const w = waysOf(ways(r));
    const id = `shop/Deployment/${name}`;
    return [linesTo(w, id).map((l) => [l.way.id, l.host, l.sure]), waysInText(waysInCount(w, id))];
  };

  it("writes the load balancer with no address yet first, then the node ports that carry the servers' ports", () => {
    expect(storefrontOf(atNodePorts({ http: [vsRoute([vsDestination('frontend')])], tcp: [TCP_TO_CART] })).address).toStrictEqual([
      'no address yet, through Service istio-ingress / istio-ingressgateway',
      "every node's address, port 30080, through Service istio-ingress / istio-ingressgateway",
      "every node's address, port 30432, through Service istio-ingress / istio-ingressgateway",
    ]);
  });

  // The regular expression's host line names cart, not sure; the tcp route surely leads to cart and writes no host line,
  // so cart keeps a sure line with no host beside it, and counts one or more, as the tcp route alone would give one.
  it('gives cart the regular expression\'s line it is not sure of and a sure line with no host for the tcp route', () => {
    const r = atNodePorts({ http: [vsRoute([vsDestination('cart')], [vsMatch({ uri: { kind: 'regex', value: '^/v[0-9]+/' } })])], tcp: [TCP_TO_CART] });
    expect(linesAndCount(r, 'cart')).toStrictEqual([
      [
        [STOREFRONT_WAY, 'shop.example.com, paths matching a regular expression', false],
        [STOREFRONT_WAY, null, true],
      ],
      '1 or more',
    ]);
  });

  // The http route and the tcp route are two ways into cart through one VirtualService: the host and path, and the
  // gateway's address on port 5432.
  it('gives cart a host line for its http route and a line with no host for its tcp route', () => {
    const r = atNodePorts({ http: [vsRoute([vsDestination('cart')])], tcp: [TCP_TO_CART] });
    expect(linesAndCount(r, 'cart')).toStrictEqual([
      [
        [STOREFRONT_WAY, 'shop.example.com/', true],
        [STOREFRONT_WAY, null, true],
      ],
      '2',
    ]);
  });

  // Only the tcp route's workload is reached by the way's address alone; frontend, which the http route names on its
  // host and path, gets no line with no host.
  it('gives the http route\'s workload its host line only, and the tcp route\'s workload a line with no host', () => {
    const r = atNodePorts({ http: [vsRoute([vsDestination('frontend')])], tcp: [TCP_TO_CART] });
    expect([linesAndCount(r, 'frontend'), linesAndCount(r, 'cart')]).toStrictEqual([
      [[[STOREFRONT_WAY, 'shop.example.com/', true]], '1'],
      [[[STOREFRONT_WAY, null, true]], '1'],
    ]);
  });

  /** A workload's lines as its host and path, its address lines and its ports. */
  const linesAt = (r: ClusterResources, name: string) => linesTo(waysOf(ways(r)), `shop/Deployment/${name}`).map((l) => [l.host, l.address, l.ports]);

  const WAITING = 'no address yet, through Service istio-ingress / istio-ingressgateway';
  const nodePortLine = (port: number) => `every node's address, port ${port}, through Service istio-ingress / istio-ingressgateway`;

  // The host line is on the HTTP server alone, so the node port 30432, which carries the TCP server's port, is no
  // address of it; the tcp route's line with no host is on the TCP server alone. The way keeps the ports of both.
  it("gives each line the ports and node port lines of its own server, and the way every one of them", () => {
    const r = atNodePorts({ http: [vsRoute([vsDestination('frontend')])], tcp: [TCP_TO_CART] });
    expect({ frontend: linesAt(r, 'frontend'), cart: linesAt(r, 'cart'), way: storefrontOf(r).ports }).toStrictEqual({
      frontend: [['shop.example.com/', [WAITING, nodePortLine(30080)], ['HTTP 80', 'HTTP 30080']]],
      cart: [[null, [WAITING, nodePortLine(30432)], ['TCP 5432', 'TCP 30432']]],
      way: ['HTTP 80', 'TCP 5432', 'HTTP 30080', 'TCP 30432'],
    });
  });

  // One host and path served on the HTTP and the HTTPS server is one line, reached on the ports of both.
  it('gives a line served on two servers the ports and node port lines of both', () => {
    const https = istioServer(443, 'HTTPS', ['shop.example.com'], { tlsMode: 'SIMPLE' });
    const ports = [portTo(80, 80, { nodePort: 30080 }), portTo(443, 443, { nodePort: 30443 }), ...WAITING_BALANCER_PORTS.slice(1)];
    const r = storefrontAtNodePorts({ http: [vsRoute([vsDestination('frontend')])], tcp: [TCP_TO_CART] }, [httpServer(80), https, istioServer(5432, 'TCP', ['*'])], ports);
    expect(linesAt(r, 'frontend')).toStrictEqual([
      ['shop.example.com/', [WAITING, nodePortLine(30080), nodePortLine(30443)], ['HTTP 80', 'HTTPS 443', 'HTTP 30080', 'HTTPS 30443']],
    ]);
  });

  /** A workload's lines and the way's address lines and ports, in a cluster whose two TCP servers are both carried. */
  const onTwoCarriedTcpServers = (r: ClusterResources) => ({
    cart: linesAt(r, 'cart'),
    checkout: linesAt(r, 'checkout'),
    way: pickWay(storefrontOf(r), 'address', 'ports'),
  });

  // The two tcp routes write no host line, and each is on a server of its own: cart is reached on 5432 and its node
  // port alone, checkout on 6379 and its node port alone. The way's row keeps the ports of both.
  it('gives the workload of each of two carried tcp servers the ports and node port line of its own server alone', () => {
    expect(onTwoCarriedTcpServers(storefrontOnTwoCarriedTcpServers())).toStrictEqual({
      cart: [[null, [WAITING, nodePortLine(30432)], ['TCP 5432', 'TCP 30432']]],
      checkout: [[null, [WAITING, nodePortLine(30379)], ['TCP 6379', 'TCP 30379']]],
      way: { address: [WAITING, nodePortLine(30432), nodePortLine(30379)], ports: ['TCP 5432', 'TCP 6379', 'TCP 30432', 'TCP 30379'] },
    });
  });

  // Beside a host line the line with no host of each tcp route is still on its own server alone.
  it('gives the workload of each of two carried tcp servers its own server alone beside an http route', () => {
    expect(onTwoCarriedTcpServers(storefrontOnTwoCarriedTcpServers([vsRoute([vsDestination('frontend')])]))).toStrictEqual({
      cart: [[null, [WAITING, nodePortLine(30432)], ['TCP 5432', 'TCP 30432']]],
      checkout: [[null, [WAITING, nodePortLine(30379)], ['TCP 6379', 'TCP 30379']]],
      way: {
        address: [WAITING, nodePortLine(30080), nodePortLine(30432), nodePortLine(30379)],
        ports: ['HTTP 80', 'TCP 5432', 'TCP 6379', 'HTTP 30080', 'TCP 30432', 'TCP 30379'],
      },
    });
  });

  // One field says where a line with no host is reached, by the workload: beside host lines the tcp route's workload
  // is named in it as well, where its server is not the host lines' own.
  it('records under cart where the line with no host of a tcp route beside an http route is reached', () => {
    const way = storefrontOf(atNodePorts({ http: [vsRoute([vsDestination('frontend')])], tcp: [TCP_TO_CART] }));
    expect({ cart: way.byAddressOf?.['shop/Deployment/cart'], hasTheOldField: 'byAddress' in way }).toStrictEqual({
      cart: { address: [WAITING, nodePortLine(30432)], ports: ['TCP 5432', 'TCP 30432'] },
      hasTheOldField: false,
    });
  });

  it('records under each workload where the line with no host of each of two carried tcp servers is reached', () => {
    expect(pickWay(storefrontOf(storefrontOnTwoCarriedTcpServers()), 'byAddressOf')).toStrictEqual({
      byAddressOf: {
        'shop/Deployment/cart': { address: [WAITING, nodePortLine(30432)], ports: ['TCP 5432', 'TCP 30432'] },
        'shop/Deployment/checkout': { address: [WAITING, nodePortLine(30379)], ports: ['TCP 6379', 'TCP 30379'] },
      },
    });
  });
});

/** A workload's lines as its way's id, its host and path, whether netatlas is sure of it, its address lines and ports; and its count in words. */
const linesAtAndCount = (r: ClusterResources, name: string) => {
  const w = waysOf(ways(r));
  const id = `shop/Deployment/${name}`;
  return [linesTo(w, id).map((l) => [l.way.id, l.host, l.sure, l.address, l.ports]), waysInText(waysInCount(w, id))];
};

// A load balancer that carries port 80 alone reaches the HTTP server of the Gateway public and not its TCP server on
// 5432. The tcp route on 5432 is then no way in, as the routes of a Gateway nothing leads to are: its workload gets no
// line from this way, the hosts and paths the way serves stay on its row, and its row says which port nothing leads to.
describe('istioRouteWaysIn: a server that nothing outside the cluster carries', () => {
  const CARRIED_80 = { address: [INGRESS_LB_LINE], ports: ['HTTP 80'] };

  /** The lines of the storefront's way to each workload of shop, as the workload's name, the line's host and path, its address lines and ports. */
  const storefrontLines = (r: ClusterResources) => {
    const w = waysOf(ways(r));
    return ['frontend', 'cart', 'checkout', 'shadow'].flatMap((name) =>
      linesTo(w, `shop/Deployment/${name}`)
        .filter((l) => l.way.id === STOREFRONT_WAY)
        .map((l) => [name, l.host, l.address, l.ports]),
    );
  };

  it("leads only to the http route's workload, on the port the load balancer carries", () => {
    expect(storefrontLines(storefrontBesideUncarriedTcp())).toStrictEqual([['frontend', 'shop.example.com/', CARRIED_80.address, CARRIED_80.ports]]);
  });

  it("gives the tcp route's workload no line and counts it 0", () => {
    expect(linesAtAndCount(storefrontBesideUncarriedTcp(), 'cart')).toStrictEqual([[], '0']);
  });

  it('says on its row that nothing outside leads to port 5432 of the Gateway, so its routes there are no way in', () => {
    expect(storefrontOf(storefrontBesideUncarriedTcp()).notes).toStrictEqual([
      'No load balancer, node port, external IP, host port or host network leads to port 5432 of Gateway istio-ingress / public, so its routes on that port are no way in.',
    ]);
  });

  it('keeps on its row the hosts and paths it serves, each leading where it did', () => {
    expect(pickWay(storefrontOf(storefrontBesideUncarriedTcp()), 'hosts', 'hostsBehind')).toStrictEqual({
      hosts: ['shop.example.com/'],
      hostsBehind: [{ host: 'shop.example.com/', behind: [shopWorkload('frontend')], ...CARRIED_80 }],
    });
  });

  // A workload reached only on a port nothing outside carries is not behind the way, as a closed way leads to none.
  it("puts the http route's workload alone behind the way", () => {
    expect(pickWay(storefrontOf(storefrontBesideUncarriedTcp()), 'behind')).toStrictEqual({ behind: [shopWorkload('frontend')] });
  });

  // cart is reached by the http route on port 80, which the load balancer carries, and would be by the tcp route on
  // 5432, which nothing carries: it keeps the host line, and the tcp route adds no line beside it.
  it('keeps exactly the host line of a workload that the tcp route on the port nothing carries would also reach', () => {
    expect(linesAtAndCount(storefrontBesideUncarriedTcp([vsRoute([vsDestination('cart')])]), 'cart')).toStrictEqual([
      [[STOREFRONT_WAY, 'shop.example.com/', true, CARRIED_80.address, CARRIED_80.ports]],
      '1',
    ]);
  });
});

// A way of tcp routes alone writes no host line. The load balancer carries port 5432 and not 6379, so the tcp route on
// 6379 is no way in: checkout gets no line from the way, and the line with no host is at the server on 5432 alone.
describe('istioRouteWaysIn: tcp routes alone, on a server that nothing outside the cluster carries', () => {
  it('gives the workload of the carried port one line with no host, at the load balancer on that port', () => {
    expect(linesAtAndCount(storefrontOnTwoTcpServers(), 'cart')).toStrictEqual([[[STOREFRONT_WAY, null, true, [INGRESS_LB_LINE], ['TCP 5432']]], '1']);
  });

  it('gives the workload of the port nothing carries no line and counts it 0', () => {
    expect(linesAtAndCount(storefrontOnTwoTcpServers(), 'checkout')).toStrictEqual([[], '0']);
  });

  it('says on its row that nothing outside leads to port 6379 of the Gateway, so its routes there are no way in', () => {
    expect(storefrontOf(storefrontOnTwoTcpServers()).notes).toStrictEqual([
      'No load balancer, node port, external IP, host port or host network leads to port 6379 of Gateway istio-ingress / public, so its routes on that port are no way in.',
    ]);
  });

  it('puts the workload of the carried port alone behind the way', () => {
    expect(pickWay(storefrontOf(storefrontOnTwoTcpServers()), 'behind')).toStrictEqual({ behind: [shopWorkload('cart')] });
  });
});

// Above 1000 pairs of host and match a VirtualService is not followed host by host and path by path. Up to 1000 pairs
// of a match and a server it is followed rule by rule and server by server instead: each workload is behind the hosts of
// the servers its rules fit, with no path, and a tcp rule's workload is behind no host, only the server's address.
// Past that bound too, every workload is on every host and the way says so.
describe('istioRouteWaysIn: a VirtualService followed workload by workload', () => {
  const FRONTEND_AT_HTTP = [[STOREFRONT_WAY, 'shop.example.com', false, STOREFRONT_HTTP_AT.address, STOREFRONT_HTTP_AT.ports]];
  const CART_AT_TCP = [[STOREFRONT_WAY, null, false, STOREFRONT_TCP_AT.address, STOREFRONT_TCP_AT.ports]];

  /**
   * The storefront at the load balancer with no address yet and node ports 30080 and 30432, for these hosts, an http
   * rule of `httpMatches` prefix matches to frontend, and a tcp rule on 5432 to cart. Its pairs of host and match are
   * hosts times `httpMatches + 1`; its pairs of a match and a server are `httpMatches + 1`.
   */
  const atNodePorts = (hosts: number, httpMatches: number, http: Partial<VsRoute> = {}): ClusterResources =>
    storefrontAtNodePorts(
      { hosts: hostsWithUnserved(hosts), http: [vsRoute([vsDestination('frontend')], prefixMatches(httpMatches), http)], tcp: [TCP_TO_CART] },
      SHOP_HTTP_AND_TCP_SERVERS,
    );

  /** A workload's lines as its way's id, its host and path, whether netatlas is sure of it, its address lines and its ports. */
  const linesOfWorkload = (r: ClusterResources, name: string) => linesTo(waysOf(ways(r)), `shop/Deployment/${name}`).map((l) => [l.way.id, l.host, l.sure, l.address, l.ports]);

  const bothWorkloads = (r: ClusterResources) => ({ frontend: linesOfWorkload(r, 'frontend'), cart: linesOfWorkload(r, 'cart') });

  it('puts the http route\'s workload on the host at the http server and the tcp route\'s on no host at the tcp server, for 1001 pairs of host and match', () => {
    const r = atNodePorts(11, 90);
    expect({ pairsOfHostAndMatch: 11 * (90 + 1), ...bothWorkloads(r) }).toStrictEqual({ pairsOfHostAndMatch: 1001, frontend: FRONTEND_AT_HTTP, cart: CART_AT_TCP });
  });

  it('keeps only the note of the pairs of host and match while the pairs of a match and a server are within the bound', () => {
    expect(pickWay(storefrontOf(atNodePorts(11, 90)), 'hosts', 'behind', 'notes')).toStrictEqual({
      hosts: ['shop.example.com'],
      behind: [shopWorkload('cart', false), shopWorkload('frontend', false)],
      notes: ['cannot tell which of its rules are used: it combines 1001 hosts and matches, more than netatlas follows one by one (1000).'],
    });
  });

  it('records under cart where its line with no host is reached', () => {
    expect(storefrontOf(atNodePorts(11, 90)).byAddressOf?.['shop/Deployment/cart']).toStrictEqual({ address: STOREFRONT_TCP_AT.address, ports: STOREFRONT_TCP_AT.ports });
  });

  it('still follows workload by workload at exactly 1000 pairs of a match and a server', () => {
    const r = atNodePorts(2, 999);
    expect({ pairsOfMatchAndServer: 999 + 1, ...bothWorkloads(r), notes: storefrontOf(r).notes }).toStrictEqual({
      pairsOfMatchAndServer: 1000,
      frontend: FRONTEND_AT_HTTP,
      cart: CART_AT_TCP,
      notes: ['cannot tell which of its rules are used: it combines 2000 hosts and matches, more than netatlas follows one by one (1000).'],
    });
  });

  it('puts every workload on every host past 1000 pairs of a match and a server, and says it follows no further', () => {
    const r = atNodePorts(2, 1000);
    expect({
      pairsOfMatchAndServer: 1000 + 1,
      frontend: linesOfWorkload(r, 'frontend').map((l) => l.slice(0, 3)),
      cart: linesOfWorkload(r, 'cart').map((l) => l.slice(0, 3)),
      notes: storefrontOf(r).notes,
    }).toStrictEqual({
      pairsOfMatchAndServer: 1001,
      frontend: [[STOREFRONT_WAY, 'shop.example.com', false]],
      cart: [[STOREFRONT_WAY, 'shop.example.com', false]],
      notes: ['cannot tell which of its rules are used: it combines 2002 hosts and matches, more than netatlas follows one by one (1000).', workloadBoundNote(1001)],
    });
  });

  // A mirror gets a copy of what its rule takes, so its workload is behind the same host as the rule's own.
  it('puts the workload a route mirrors its requests to on the host of the rule that mirrors', () => {
    const r = atNodePorts(11, 90, { mirrors: [vsDestination('shadow')] });
    expect(linesOfWorkload(r, 'shadow')).toStrictEqual(FRONTEND_AT_HTTP);
  });

  // The server on 5432 is not carried by the load balancer, which carries port 80 alone: the tcp rule is no way in.
  it('gives the workload of a tcp rule on a server nothing outside carries no line, and the http route\'s workload its line at the carried port', () => {
    const r = istioShop({
      istioGateways: [publicIstioGateway(SHOP_HTTP_AND_TCP_SERVERS)],
      virtualServices: [storefrontVs({ hosts: hostsWithUnserved(11), http: [vsRoute([vsDestination('frontend')], prefixMatches(90))], tcp: [TCP_TO_CART] })],
    });
    expect(bothWorkloads(r)).toStrictEqual({
      frontend: [[STOREFRONT_WAY, 'shop.example.com', false, [INGRESS_LB_LINE], ['HTTP 80']]],
      cart: [],
    });
  });
});

// The Gateway public serves shop.example.com on port 80, which the load balancer carries, and other.example.com on port
// 8080, which nothing outside the cluster carries. A host only the second server serves is no way in: it leads to no
// workload, at any size of VirtualService, and the way says which port nothing leads to.
describe('istioRouteWaysIn: a host only a server nothing outside carries serves, in a large VirtualService', () => {
  const NOT_CARRIED_8080 =
    'No load balancer, node port, external IP, host port or host network leads to port 8080 of Gateway istio-ingress / public, so its routes on that port are no way in.';

  /** The carried server on 80 for shop.example.com and the server on 8080, which nothing carries, for other.example.com. */
  const SERVERS = [httpServer(80), httpServer(8080, ['other.example.com'])];
  const HOSTS_OF_TWO = ['shop.example.com', 'other.example.com'];

  /** The way of a VirtualService for these hosts of `rules` rules, each rule one prefix, on those two servers. */
  const wayOf = (hosts: readonly string[], rules: number) =>
    storefrontOf(istioShop({ istioGateways: [publicIstioGateway(SERVERS)], virtualServices: [manyRulesVs('storefront', hosts, rules)] }));

  const lineOf = (way: WayIn) => way.hostsBehind.map((l) => ({ host: l.host, behind: l.behind, address: l.address, ports: l.ports }));

  // 2 hosts and 501 rules are 1002 pairs of host and match, and 501 matches on each of two servers are 1002 pairs of a match and a server.
  it('gives the host of the carried server every workload and the host of the other server none, past both bounds', () => {
    const way = wayOf(HOSTS_OF_TWO, 501);
    expect({ hosts: way.hosts, lines: lineOf(way), behind: way.behind }).toStrictEqual({
      hosts: ['shop.example.com', 'other.example.com'],
      lines: [
        { host: 'shop.example.com', behind: [shopWorkload('cart', false), shopWorkload('frontend', false)], address: [INGRESS_LB_LINE], ports: ['HTTP 80'] },
        { host: 'other.example.com', behind: [], address: ['no way in'], ports: [] },
      ],
      behind: [shopWorkload('cart', false), shopWorkload('frontend', false)],
    });
  });

  it('says on the way, past both bounds, that nothing leads to port 8080, beside the notes of its size', () => {
    expect(wayOf(HOSTS_OF_TWO, 501).notes).toStrictEqual([NOT_CARRIED_8080, oneByOneNote(1002), workloadBoundNote(1002)]);
  });

  // 11 hosts and 100 rules are 1100 pairs of host and match; 100 matches on each of two servers are 200 pairs of a match and a server.
  it('gives the host of the carried server its workloads and the host of the other server none, followed workload by workload', () => {
    const hosts = [...HOSTS_OF_TWO, ...numberedHosts(9)];
    const way = wayOf(hosts, 100);
    expect({ lines: lineOf(way), behind: way.behind, notes: way.notes }).toStrictEqual({
      lines: [
        { host: 'shop.example.com', behind: [shopWorkload('cart', false), shopWorkload('frontend', false)], address: [INGRESS_LB_LINE], ports: ['HTTP 80'] },
        { host: 'other.example.com', behind: [], address: ['no way in'], ports: [] },
      ],
      behind: [shopWorkload('cart', false), shopWorkload('frontend', false)],
      notes: [NOT_CARRIED_8080, oneByOneNote(1100)],
    });
  });
});

// A host list and a rule list that the cluster sizes, past the bound of following each pair, on one server: what is
// reached is built once per server, so the work does not grow with hosts times rules and no list of the cluster's size
// is spread into a call.
describe('istioRouteWaysIn: a VirtualService with very many hosts, followed workload by workload', () => {
  /** The distinct lists of workloads behind the lines of a way, each as it is: a line each is too many to compare one by one. */
  const distinctBehind = (way: WayIn) => [...new Map(way.hostsBehind.map((l) => [JSON.stringify(l.behind), l.behind])).values()];
  const countedOf = (way: WayIn) => ({
    lines: way.hostsBehind.length,
    first: way.hostsBehind[0]?.host,
    last: way.hostsBehind.at(-1)?.host,
    addresses: [...new Set(way.hostsBehind.flatMap((l) => l.address))],
    behind: distinctBehind(way),
    notes: way.notes,
  });

  // 2,000 hosts and 1,000 rules are 2,000,000 pairs of host and match; 1,000 matches on one server are 1,000 pairs of a
  // match and a server, so the rules are followed workload by workload and every host leads to every workload.
  it('gives each of 2,000 hosts the workloads of 1,000 rules on one server', () => {
    const hosts = numberedHosts(2000);
    const way = storefrontOf(istioShop({ istioGateways: [publicIstioGateway([httpServer(80, hosts)])], virtualServices: [manyRulesVs('storefront', hosts, 1000)] }));
    expect(countedOf(way)).toStrictEqual({
      lines: 2000,
      first: 'h0.example.com',
      last: 'h1999.example.com',
      addresses: [INGRESS_LB_LINE],
      behind: [[shopWorkload('cart', false), shopWorkload('frontend', false)]],
      notes: [oneByOneNote(2_000_000)],
    });
  });

  // One rule is one match on one server, so the rules are followed workload by workload however many hosts the
  // VirtualService names. The server takes every host, so what is counted is the VirtualService's list alone.
  it('gives each of 130,000 hosts of the VirtualService the workload of one rule on one server', () => {
    const hosts = numberedHosts(130_000);
    const way = storefrontOf(istioShop({ istioGateways: [publicIstioGateway([httpServer(80, ['*'])])], virtualServices: [manyRulesVs('storefront', hosts, 1)] }));
    expect(countedOf(way)).toStrictEqual({
      lines: 130_000,
      first: 'h0.example.com',
      last: 'h129999.example.com',
      addresses: [INGRESS_LB_LINE],
      behind: [[shopWorkload('cart', false)]],
      notes: [oneByOneNote(130_000)],
    });
  });
});

// A delegating rule of a VirtualService past the bounds hands its requests to its delegate's workloads, or to workloads
// netatlas cannot name where it cannot follow the delegate.
describe('istioRouteWaysIn: a large VirtualService with a delegating rule', () => {
  const CART_ROUTES = { namespace: 'cart-team', name: 'cart-routes' };
  const DELEGATE = virtualServiceOf('cart-team', 'cart-routes', [], [], { http: [vsRoute([vsDestination('cart')], [prefixMatch('/cart/items')])] });
  const DELEGATE_OF_ANOTHER_DELEGATE = virtualServiceOf('cart-team', 'cart-routes', [], [], {
    http: [vsRoute([], [prefixMatch('/cart/items')], { action: 'delegate', delegate: { namespace: 'cart-team', name: 'deeper' } })],
  });

  /** The storefront, with 1,001 hosts of which one is served, whose delegating rule takes these matches, and these other VirtualServices of the cluster. */
  const delegating = (matches: readonly VsMatch[], ...others: readonly VirtualServiceInfo[]) =>
    storefrontOf(
      istioShop({
        ...together(SHOP_WORKLOADS, running('cart-team', 'cart'), { services: [ingressGatewayLb([portTo(80, 80)])], pods: [ingressGatewayPod()] }),
        virtualServices: [storefrontVs({ hosts: hostsWithUnserved(1001), http: [vsRoute([], matches, { action: 'delegate', delegate: CART_ROUTES })] }), ...others],
      }),
    );
  const CART_TEAM_CART = behindOf('cart-team/Deployment/cart', false);

  // 1,001 hosts and one match are 1,001 pairs of host and match; one match on one server is one pair of a match and a server.
  it("puts the delegate's workload behind the served host where the rules are followed workload by workload", () => {
    expect(pickWay(delegating([prefixMatch('/cart')], DELEGATE), 'hosts', 'behind', 'anyWorkload')).toStrictEqual({
      hosts: ['shop.example.com'],
      behind: [CART_TEAM_CART],
      anyWorkload: false,
    });
  });

  it('cannot name the workloads where the delegate VirtualService of a rule followed workload by workload does not exist', () => {
    expect(pickWay(delegating([prefixMatch('/cart')]), 'behind', 'anyWorkload')).toStrictEqual({ behind: [], anyWorkload: true });
  });

  it('cannot name the workloads where the delegate of a rule followed workload by workload delegates again', () => {
    expect(pickWay(delegating([prefixMatch('/cart')], DELEGATE_OF_ANOTHER_DELEGATE), 'behind', 'anyWorkload')).toStrictEqual({ behind: [], anyWorkload: true });
  });

  // 1,001 matches on one server are 1,001 pairs of a match and a server, past the second bound as well.
  it("puts the delegate's workload behind the served host where the VirtualService is taken as a whole", () => {
    expect(pickWay(delegating(prefixMatches(1001), DELEGATE), 'hosts', 'behind', 'anyWorkload')).toStrictEqual({
      hosts: ['shop.example.com'],
      behind: [CART_TEAM_CART],
      anyWorkload: false,
    });
  });

  it('cannot name the workloads where the delegate VirtualService of a rule taken as a whole does not exist', () => {
    expect(pickWay(delegating(prefixMatches(1001)), 'behind', 'anyWorkload')).toStrictEqual({ behind: [], anyWorkload: true });
  });

  it('cannot name the workloads where the delegate of a rule taken as a whole delegates again', () => {
    expect(pickWay(delegating(prefixMatches(1001), DELEGATE_OF_ANOTHER_DELEGATE), 'behind', 'anyWorkload')).toStrictEqual({ behind: [], anyWorkload: true });
  });
});

// Istio gives a gateway pod the port a Service in front of it translates a server port to, and a Service is in front of
// a pod only where it is a Service of the pod's own namespace that selects the pod by label (pilot/pkg/model/gateway.go,
// resolvePorts, at 1.32.0). An alias, a Service of another namespace and a Service with no selector are never in front,
// so none of them can change the port the gateway pods are taken to listen on.
describe('istioRouteWaysIn: the Services in front of a gateway pod', () => {
  const GATEWAY_FQDN = 'istio-ingressgateway.istio-ingress.svc.cluster.local';

  /** An ExternalName Service of `namespace` aimed at the gateway's Service, with port 80 to target 9999 that a translation would follow. */
  const aliasIn = (namespace: string) => serviceOf(namespace, 'alias', {}, { type: 'ExternalName', externalName: true, externalNameHost: GATEWAY_FQDN, ports: [portTo(80, 9999)] });

  const lbWay = { opens: true, address: [INGRESS_LB_LINE], ports: ['HTTP 80'], behind: [shopWorkload('frontend')], notes: [] };
  const columns = ['opens', 'address', 'ports', 'behind', 'notes'] as const;

  it('keeps the way where an ExternalName Service of another namespace aims at the gateway Service and names the server port with another target', () => {
    const pod = ingressGatewayPod({ ports: [{ name: 'http2', port: 80, protocol: 'TCP' }] });
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(8080, 80)]), aliasIn('tenant')), pods: [pod, ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), ...columns)).toStrictEqual({ ...lbWay, ports: ['HTTP 8080'] });
  });

  it('keeps the way of the usual install where an ExternalName Service of another namespace aims at its load balancer', () => {
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(80, 80)]), aliasIn('tenant')) });
    expect(pickWay(storefrontOf(r), ...columns)).toStrictEqual(lbWay);
  });

  // A Service of the gateway's own namespace that selects no pod is no more in front of one than an alias is.
  it('keeps the way where a Service with no selector of the gateway namespace has EndpointSlices that name the gateway pod and another target for the server port', () => {
    const pod = ingressGatewayPod();
    const noSelector = serviceOf('istio-ingress', 'by-slice', {}, { ports: [portTo(80, 9090)] });
    const slice = sliceOf('istio-ingress', 'by-slice-1', 'by-slice', [{ namespace: pod.namespace, name: pod.name }]);
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(80, 80)]), noSelector), pods: [pod, ...SHOP_WORKLOADS.pods], endpointSlices: [slice] });
    expect(pickWay(storefrontOf(r), ...columns)).toStrictEqual(lbWay);
  });

  it('keeps the way where a Service with no selector of another namespace has EndpointSlices that name the gateway pod and another target for the server port', () => {
    const pod = ingressGatewayPod();
    const noSelector = serviceOf('tenant', 'by-slice', {}, { ports: [portTo(80, 9090)] });
    const slice = sliceOf('tenant', 'by-slice-1', 'by-slice', [{ namespace: pod.namespace, name: pod.name }]);
    const r = istioShop({ services: shopServicesWith(ingressGatewayLb([portTo(80, 80)]), noSelector), pods: [pod, ...SHOP_WORKLOADS.pods], endpointSlices: [slice] });
    expect(pickWay(storefrontOf(r), ...columns)).toStrictEqual(lbWay);
  });

  // The Services in front of each pod are worked out pod by pod, so what one pod of a workload is given never changes
  // what another pod of the same workload listens on.

  /** A pod of the ingress gateway's workload, or of the workload `workload`, with Istio's label `istio: ingressgateway` beside `labels`. */
  const gatewayPodOf = (name: string, labels: Record<string, string>, over: Partial<PodInfo> = {}): PodInfo =>
    ingressGatewayPod({ name, labels: { istio: 'ingressgateway', ...labels }, ...over });

  // Pod gw-b has no Service in front and comes first; gw-a is behind a load balancer that sends port 80 to 8080. Both are
  // one workload, and the load balancer reaches gw-a, which listens on 8080.
  it('is reached through the load balancer in front of one pod of a workload, whichever pod comes first', () => {
    const lb = ingressGatewayLb([portTo(80, 8080)], { name: 'lb-a', selector: { istio: 'ingressgateway', slot: 'a' } });
    const r = istioShop({ services: shopServicesWith(lb), pods: [gatewayPodOf('gw-b', { slot: 'b' }), gatewayPodOf('gw-a', { slot: 'a' }), ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), ...columns)).toStrictEqual({ ...lbWay, address: ['203.0.113.15, public address, through Service istio-ingress / lb-a'] });
  });

  // gw-a is behind a ClusterIP Service that sends port 80 to 9090, which says nothing of gw-b, an unselected pod of the
  // same workload that listens on 80 as written, and is reached through its host port 80.
  it('listens on port 80 as written on a pod of a workload that a Service which selects only another of its pods does not select', () => {
    const cip = serviceOf('istio-ingress', 'cip-a', { istio: 'ingressgateway', slot: 'a' }, { ports: [portTo(80, 9090)] });
    const gwB = gatewayPodOf('gw-b', { slot: 'b' }, { ports: [{ name: 'web', port: 80, hostPort: 80, protocol: 'TCP' }] });
    const r = istioShop({ services: shopServicesWith(cip), pods: [gatewayPodOf('gw-a', { slot: 'a' }), gwB, ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), ...columns)).toStrictEqual({ ...lbWay, address: ["its node's address, port 80, through Pod istio-ingress / gw-b"] });
  });

  // One Service names port 80 with the target `http2`, which workload gw-1 declares as 8080 and gw-2 does not declare at
  // all: gw-2 listens on 80 as written, and is reached through its host port 80.
  it('resolves a named target port on the pods of each group, so a workload that lacks the name listens on port 80 as written', () => {
    const named = serviceOf('istio-ingress', 'named', { istio: 'ingressgateway' }, { ports: [portTo(80, 'http2')] });
    const gw1 = gatewayPodOf('gw-1-7c9d8f6b5-k2m4x', {}, { workload: { kind: 'Deployment', name: 'gw-1' }, ports: [{ name: 'http2', port: 8080, protocol: 'TCP' }] });
    const gw2 = gatewayPodOf('gw-2-7c9d8f6b5-k2m4x', {}, { workload: { kind: 'Deployment', name: 'gw-2' }, ports: [{ name: 'web', port: 80, hostPort: 80, protocol: 'TCP' }] });
    const r = istioShop({ services: shopServicesWith(named), pods: [gw1, gw2, ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), ...columns)).toStrictEqual({ ...lbWay, address: ["its node's address, port 80, through Pod istio-ingress / gw-2-7c9d8f6b5-k2m4x"] });
  });

  // A load balancer that selects only pods without the container port its target names has no endpoint, so it carries
  // nothing: gw-a declares `http2` and is not selected, and gw-b is selected and declares no port at all.
  it('has no way in where the only load balancer selects pods that lack the container port its target names', () => {
    const lb = ingressGatewayLb([portTo(80, 'http2')], { name: 'lb-b', selector: { app: 'gw-b' }, loadBalancerIngress: ['203.0.113.30'] });
    const gwA = gatewayPodOf('gw-a-7c9d8f6b5-k2m4x', { app: 'gw-a' }, { workload: { kind: 'Deployment', name: 'gw-a' }, ports: [{ name: 'http2', port: 8080, protocol: 'TCP' }] });
    const gwB = gatewayPodOf('gw-b-7c9d8f6b5-k2m4x', { app: 'gw-b' }, { workload: { kind: 'Deployment', name: 'gw-b' } });
    const r = istioShop({ services: shopServicesWith(lb), pods: [gwA, gwB, ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'notes')).toStrictEqual(NO_WAY_TO_PUBLIC);
  });

  // The same, where a ClusterIP Service gives both pods the target 8080 for port 80, so that both are taken to listen on
  // 8080, the port the name `http2` stands for on gw-a. The load balancer still has no endpoint on gw-b, which has no `http2`.
  it('has no way in where the only load balancer names a container port that only a pod it does not select declares, and every pod listens on the number it stands for', () => {
    const lb = ingressGatewayLb([portTo(80, 'http2')], { name: 'lb-b', selector: { app: 'gw-b' }, loadBalancerIngress: ['203.0.113.30'] });
    const everyPod = serviceOf('istio-ingress', 'every-pod', { istio: 'ingressgateway' }, { ports: [portTo(80, 8080)] });
    const gwA = gatewayPodOf('gw-a-7c9d8f6b5-k2m4x', { app: 'gw-a' }, { workload: { kind: 'Deployment', name: 'gw-a' }, ports: [{ name: 'http2', port: 8080, protocol: 'TCP' }] });
    const gwB = gatewayPodOf('gw-b-7c9d8f6b5-k2m4x', { app: 'gw-b' }, { workload: { kind: 'Deployment', name: 'gw-b' } });
    const r = istioShop({ services: shopServicesWith(lb, everyPod), pods: [gwA, gwB, ...SHOP_WORKLOADS.pods] });
    expect(pickWay(storefrontOf(r), 'opens', 'address', 'notes')).toStrictEqual(NO_WAY_TO_PUBLIC);
  });

  // The gateway pod holds 10.1.2.3, which the Service's slice names without naming the pod; the Service selects nothing.
  it('is reached through a load balancer with no selector whose EndpointSlices name the address of a gateway pod', () => {
    const pod = ingressGatewayPod({ ips: ['10.1.2.3'] });
    const lb = serviceOf('istio-ingress', 'by-address', {}, { type: 'LoadBalancer', ports: [portTo(8080, 80)], loadBalancerIngress: ['203.0.113.40'] });
    const slice = sliceOf('istio-ingress', 'by-address-1', 'by-address', [], { addresses: ['10.1.2.3'] });
    const r = istioShop({ services: shopServicesWith(lb), pods: [pod, ...SHOP_WORKLOADS.pods], endpointSlices: [slice] });
    expect(pickWay(storefrontOf(r), ...columns)).toStrictEqual({
      ...lbWay,
      address: ['203.0.113.40, public address, through Service istio-ingress / by-address'],
      ports: ['HTTP 8080'],
    });
  });
});

// Two pods of the gateway's workload that are given different ports for a server, with nothing outside reaching it:
// which pod port a way would have to carry is not known, so a route there is not closed.
describe('istioRouteWaysIn: gateway pods that disagree on the port of a server', () => {
  /** Pod gw-a is behind a ClusterIP Service that sends `port` to another target; pod gw-b is behind none, so it listens on `port`. */
  const disagreeingOn = (port: number) => {
    const cip = serviceOf('istio-ingress', 'cip-a', { istio: 'ingressgateway', slot: 'a' }, { ports: [portTo(port, port + 1000)] });
    const pods = [
      ingressGatewayPod({ name: 'gw-a', labels: { istio: 'ingressgateway', slot: 'a' } }),
      ingressGatewayPod({ name: 'gw-b', labels: { istio: 'ingressgateway', slot: 'b' } }),
      ...SHOP_WORKLOADS.pods,
    ];
    return { services: shopServicesWith(ingressGatewayLb([portTo(80, 80)]), cip), pods };
  };

  const notePortOf = (port: number) => `cannot tell which port Gateway istio-ingress / public listens on for its server port ${port}: the Services in front of its pods do not give all of them the same port.`;

  it('cannot tell where a server that passes TLS through is carried, where the pods do not agree on its port', () => {
    const gateway = publicIstioGateway([istioServer(15443, 'TLS', ['*.local'], { tlsMode: 'AUTO_PASSTHROUGH' })]);
    const r = istioShop({ ...disagreeingOn(15443), istioGateways: [gateway], virtualServices: [] });
    expect(pickWay(wayById(ways(r), 'istio-route/istio-ingress/public/port/15443'), 'opens', 'address', 'ports', 'notes')).toStrictEqual({
      opens: true,
      address: ['cannot tell'],
      ports: ['cannot tell'],
      notes: [notePortOf(15443), 'cannot tell: it passes TLS through to the host the client names, which netatlas does not follow.'],
    });
  });

  // The server on 80 is carried and opens the way. The host only the server on 8081 serves is on a port whose pods
  // disagree, so its line says it cannot tell, and the host of the carried server keeps its line.
  it('cannot tell the line of a host that only a server whose pods disagree on its port serves, beside a carried server', () => {
    const gateway = publicIstioGateway([httpServer(80, ['shop.example.com']), httpServer(8081, ['other.example.com'])]);
    const vs = virtualServiceOf('shop', 'storefront', ['shop.example.com', 'other.example.com'], ['istio-ingress/public'], { http: [vsRoute([vsDestination('frontend')])] });
    const r = istioShop({ ...disagreeingOn(8081), istioGateways: [gateway], virtualServices: [vs] });
    expect(pickWay(storefrontOf(r), 'opens', 'hostsBehind', 'notes')).toStrictEqual({
      opens: true,
      hostsBehind: [
        { host: 'shop.example.com/', behind: [shopWorkload('frontend', false)], address: [INGRESS_LB_LINE], ports: ['HTTP 80'] },
        { host: 'other.example.com/', behind: [shopWorkload('frontend', false)], address: ['cannot tell'], ports: ['cannot tell'] },
      ],
      notes: [notePortOf(8081)],
    });
  });
});
