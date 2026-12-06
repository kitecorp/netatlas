import { describe, expect, it } from 'vitest';
import { firstReachText, lineText, linesTo, notV1Line, waysIn, waysInCount, waysInText, type WaysInCount } from './exposure';
import type { WayIn, WayInLine, WaysIn } from './exposure-types';
import { COUNTED_RESOURCES, COUNTED_WAYS, INGRESSES_REFUSED_LINE, INVOICES_ROUTE, STOREFRONT_INGRESS, STOREFRONT_RESOURCES } from './fixtures/exposure-pages';
import {
  behindOf,
  condition,
  exposureResources,
  gatewayOf,
  hostBehindOf,
  httpRoute,
  ingressClassOf,
  ingressOf,
  ingressPath,
  ingressRule,
  ingressService,
  istioGatewayOf,
  istioServer,
  listenerOf,
  namespaceOf,
  NO_ROUTES,
  parentRef,
  parentStatus,
  pathMatch,
  backendRef,
  refused,
  routeRule,
  ROUTES_NOT_INSTALLED,
  serviceOf,
  servicePort,
  virtualServiceOf,
  vsDestination,
  vsRoute,
  wayIn,
  wayInLine,
  waysIn as waysOf,
  workloadPod,
} from './fixtures/exposure';
import { aliasOf } from './fixtures/exposure-gateway-cases';
import { STOREFRONT_AT_NODE_PORTS, STOREFRONT_HTTP_AT, STOREFRONT_TCP_AT } from './fixtures/way-in-lines';
import { CILIUM } from './fixtures/cilium';
import { DEV, EDGE } from './fixtures/clusters';
import { hostsWithUnserved, istioShop, rulesVs, storefrontAtNodePorts, storefrontBesideUncarriedTcp, storefrontOnTwoCarriedTcpServers, storefrontOnTwoTcpServers, TCP_TO_CART } from './fixtures/exposure-istio-cases';
import { initResources, meshResources, trafficResources } from './fixtures/observed';
import { OUTBOUND } from './fixtures/outbound';
import { AMBIENT_SHOP, POSTGRES_THROUGH_SHOP, SHOP, WAYPOINT_FOR_ALL, WAYPOINT_SHOP, WAYPOINT_UNSEEN, WITH_ISTIOD } from './fixtures/shop';
import type { ClusterResources, ClusterSnapshot, MeshSettings, ServiceInfo } from './types';

const DOMAIN = 'cluster.local';
const WEB = 'shop/Deployment/web';
const CART = 'shop/Deployment/cart';
const FRONTEND = 'shop/Deployment/frontend';

/** The count of a workload's ways in with its words, as the Ways in column shows them. */
const counted = (w: WaysIn, id: string): [WaysInCount, string] => {
  const c = waysInCount(w, id);
  return [c, waysInText(c)];
};

/** A LoadBalancer Service `shop/web` on TCP 443 at the private address 10.0.0.7, given a node port where `nodePort` is set. */
const webLoadBalancer = (nodePort?: number) =>
  serviceOf('shop', 'web', { app: 'web' }, { type: 'LoadBalancer', ports: [servicePort(443, nodePort === undefined ? {} : { nodePort })], loadBalancerIngress: ['10.0.0.7'] });

/** The Ingress `shop/storefront` of class nginx: `shop.example.com/` to frontend, `shop.example.com/cart` to cart. */
const STOREFRONT = ingressOf(
  'shop',
  'storefront',
  [ingressRule('shop.example.com', [ingressPath('/', ingressService('frontend', 80)), ingressPath('/cart', ingressService('cart', 8080))])],
  { className: 'nginx', addresses: ['lb-7f3a.example.net'] },
);

const MESH_FOUND: MeshSettings = { state: 'found', outbound: 'unset' };

/**
 * A VirtualService `shop/storefront` for `shop.example.com`, sending every request to `destination` (frontend unless
 * named), bound to the Istio Gateway `istio-ingress/public` on HTTP 80, whose pods a LoadBalancer Service at
 * 203.0.113.30 reaches.
 */
const istioCluster = (exportTo: readonly string[] | undefined, meshConfig: MeshSettings, destination = 'frontend'): ClusterResources =>
  exposureResources({
    namespaces: [namespaceOf('istio-ingress'), namespaceOf('shop')],
    pods: [
      workloadPod('istio-ingress', 'istio-ingressgateway', { labels: { app: 'istio-ingressgateway', istio: 'ingressgateway' }, mesh: 'sidecar', proxyRole: 'router' }),
      workloadPod('shop', 'frontend'),
    ],
    services: [
      serviceOf('istio-ingress', 'istio-ingressgateway', { istio: 'ingressgateway' }, { type: 'LoadBalancer', ports: [servicePort(80, { name: 'http2' })], loadBalancerIngress: ['203.0.113.30'] }),
      serviceOf('shop', 'frontend', { app: 'frontend' }, { ports: [servicePort(80)] }),
    ],
    istioGateways: [istioGatewayOf('istio-ingress', 'public', [istioServer(80, 'HTTP', ['shop.example.com'])])],
    virtualServices: [
      virtualServiceOf('shop', 'storefront', ['shop.example.com'], ['istio-ingress/public'], {
        ...(exportTo === undefined ? {} : { exportTo }),
        http: [vsRoute([vsDestination(destination, 80)])],
      }),
    ],
    meshConfig,
  });

describe('every way into a cluster', () => {
  // A LoadBalancer Service that allocated a node port gives two ways in, and the kinds come in the order the page
  // lists them: load balancers, node ports, then Ingresses.
  it('a load balancer with a node port and an Ingress, in the order of their kinds', () => {
    const r = exposureResources({
      namespaces: [namespaceOf('shop')],
      pods: [workloadPod('shop', 'web'), workloadPod('shop', 'frontend'), workloadPod('shop', 'cart')],
      services: [webLoadBalancer(31443), serviceOf('shop', 'frontend', { app: 'frontend' }, { ports: [servicePort(80)] }), serviceOf('shop', 'cart', { app: 'cart' }, { ports: [servicePort(8080)] })],
      ingresses: [STOREFRONT],
      ingressClasses: [ingressClassOf('nginx', 'k8s.io/ingress-nginx')],
    });
    const w = waysIn(r, DOMAIN);
    expect([w.ways.map((x) => x.id), w.unread, w.grant, w.unsure, w.gatewayApiAbsent]).toStrictEqual([
      ['load-balancer/shop/web', 'node-port/shop/web', 'ingress/shop/storefront'],
      [],
      false,
      false,
      false,
    ]);
  });
});

describe('what netatlas could not read', () => {
  // A kind the role may not read, or that the cluster serves without v1, is never shown as none: the page says so, and
  // every count may be higher than netatlas can see. A grant hint follows only a refusal.
  it.each<[string, Partial<ClusterResources>, Pick<WaysIn, 'unread' | 'grant' | 'unsure'>]>([
    ['Ingresses refused', { readErrors: [{ kind: 'ingresses', reason: 'forbidden' }] }, { unread: [INGRESSES_REFUSED_LINE], grant: true, unsure: true }],
    [
      'TLSRoutes served without v1',
      { routes: { ...NO_ROUTES, TLSRoute: 'no-v1' } },
      { unread: ['Cannot read TLSRoutes: the cluster serves them without version v1, which netatlas reads.'], grant: false, unsure: true },
    ],
    // The lines follow the order of the kinds whatever order the reader gave them in.
    [
      'several kinds, in the order of the kinds',
      { readErrors: [{ kind: 'virtualservices', reason: 'forbidden' }, { kind: 'ingresses', reason: 'forbidden' }, { kind: 'pods', reason: 'forbidden' }], routes: { ...NO_ROUTES, HTTPRoute: 'no-v1' } },
      {
        unread: [
          "Cannot read Pods: netatlas's role does not allow it.",
          INGRESSES_REFUSED_LINE,
          'Cannot read HTTPRoutes: the cluster serves them without version v1, which netatlas reads.',
          "Cannot read VirtualServices: netatlas's role does not allow it.",
        ],
        grant: true,
        unsure: true,
      },
    ],
    // A cluster without Istio has no Istio route: kinds of a group the cluster does not serve give no line.
    ['no Istio', { istio: 'none', istioGateways: 'not-installed', virtualServices: 'not-installed', serviceEntries: 'not-installed', authorizationPolicies: 'not-installed', sidecars: 'not-installed' }, { unread: [], grant: false, unsure: false }],
  ])('%s', (_case, over, expected) => {
    const w = waysIn(exposureResources(over), DOMAIN);
    expect({ unread: w.unread, grant: w.grant, unsure: w.unsure }).toStrictEqual(expected);
  });

  // ServiceEntries decide where a route of Istio sends a host that is no Service; elsewhere a refusal hides no way in,
  // and a line would make every count uncertain for nothing.
  it.each<[string, string, Pick<WaysIn, 'unread' | 'grant' | 'unsure'>]>([
    [
      'where a route of Istio sends to a host that is no Service',
      'api.partner.example',
      { unread: ["Cannot read ServiceEntries: netatlas's role does not allow it."], grant: true, unsure: true },
    ],
    ['where every route of Istio sends to a Service', 'frontend', { unread: [], grant: false, unsure: false }],
  ])('ServiceEntries refused, %s', (_case, destination, expected) => {
    const r = { ...istioCluster(undefined, MESH_FOUND, destination), serviceEntries: [], readErrors: refused('serviceentries') };
    const w = waysIn(r, DOMAIN);
    expect({ unread: w.unread, grant: w.grant, unsure: w.unsure }).toStrictEqual(expected);
  });

  // A VirtualService past the bound of following each pair is settled in one of two large modes; both send to the same
  // destinations, so a host that is no Service needs the ServiceEntries netatlas may not read in either.
  describe('ServiceEntries refused, a VirtualService too large to follow one by one', () => {
    const WITHOUT_SERVICE_ENTRIES = { unread: ["Cannot read ServiceEntries: netatlas's role does not allow it."], grant: true, unsure: true };
    const NOTHING_UNREAD = { unread: [], grant: false, unsure: false };
    // 1,001 hosts and one rule: 1,001 pairs of host and match, and one match on one server.
    const MANY_HOSTS = { hosts: hostsWithUnserved(1001), rules: 1 };
    // One host and 1,001 rules: 1,001 pairs of host and match, and 1,001 matches on one server.
    const MANY_RULES = { hosts: ['shop.example.com'], rules: 1001 };

    it.each<[string, { hosts: readonly string[]; rules: number }, string, Pick<WaysIn, 'unread' | 'grant' | 'unsure'>]>([
      ['followed workload by workload, to a host that is no Service', MANY_HOSTS, 'api.partner.example', WITHOUT_SERVICE_ENTRIES],
      ['followed workload by workload, to a Service', MANY_HOSTS, 'frontend', NOTHING_UNREAD],
      ['taken as a whole, to a host that is no Service', MANY_RULES, 'api.partner.example', WITHOUT_SERVICE_ENTRIES],
      ['taken as a whole, to a Service', MANY_RULES, 'frontend', NOTHING_UNREAD],
    ])('%s', (_case, { hosts, rules }, destination, expected) => {
      const r = { ...istioShop({ virtualServices: [rulesVs('storefront', hosts, rules, () => [vsDestination(destination)])] }), serviceEntries: [], readErrors: refused('serviceentries') };
      const w = waysIn(r, DOMAIN);
      expect({ unread: w.unread, grant: w.grant, unsure: w.unsure }).toStrictEqual(expected);
    });
  });

  it('the line for a kind the cluster serves without v1', () => {
    expect(notV1Line('virtualservices')).toBe('Cannot read VirtualServices: the cluster serves them without version v1, which netatlas reads.');
  });

  // Without the Gateway API's kinds there is no route to read, which is not a kind netatlas could not read.
  it('a cluster without the Gateway API', () => {
    const w = waysIn(exposureResources({ gateways: 'not-installed', gatewayClasses: 'not-installed', routes: ROUTES_NOT_INSTALLED }), DOMAIN);
    expect([w.gatewayApiAbsent, w.unread]).toStrictEqual([true, []]);
  });

  // An Ingress whose default backend is no Service may send requests to a workload netatlas cannot name, so no count
  // of the cluster is certain.
  it('a way in that may lead to a workload netatlas cannot name', () => {
    const r = exposureResources({ namespaces: [namespaceOf('shop')], ingresses: [ingressOf('shop', 'assets', [], { defaultBackend: { resource: 'StorageBucket static-assets' } })] });
    const w = waysIn(r, DOMAIN);
    expect([w.unread, w.unsure]).toStrictEqual([[], true]);
  });
});

describe('the ways in of a workload, counted', () => {
  // web is behind two ways netatlas is sure of; cart behind the same two and one it is not sure of; frontend behind only
  // a route no controller has written a status for; api behind none, in a cluster netatlas read whole.
  it.each<[string, string, [WaysInCount, string]]>([
    ['behind two ways', WEB, [{ sure: 2, maybe: false }, '2']],
    ['behind two ways and one netatlas is not sure of', CART, [{ sure: 2, maybe: true }, '2 or more']],
    ['behind only a way netatlas is not sure of', FRONTEND, [{ sure: 0, maybe: true }, 'cannot tell']],
    ['behind none, nothing unsure', 'payments/Deployment/api', [{ sure: 0, maybe: false }, '0']],
  ])('%s', (_case, id, expected) => {
    expect(counted(COUNTED_WAYS, id)).toStrictEqual(expected);
  });

  // A way that opens nothing is listed on the page, never counted, even when it names the workload.
  it('a way that opens nothing is not counted', () => {
    const closed = waysOf([wayIn({ kind: 'load-balancer', id: 'load-balancer/shop/web', namespace: 'shop', object: 'Service shop / web' }, { opens: false, behind: [behindOf(WEB)] })]);
    expect(counted(closed, WEB)).toStrictEqual([{ sure: 0, maybe: false }, '0']);
  });

  // Ingresses netatlas may not read could lead to any workload, so no count is certain: one way found reads as one or
  // more, and none found as cannot tell, never 0.
  it.each<[string, string, [WaysInCount, string]]>([
    ['a workload behind one load balancer', WEB, [{ sure: 1, maybe: true }, '1 or more']],
    ['a workload behind none found', CART, [{ sure: 0, maybe: true }, 'cannot tell']],
  ])('Ingresses refused: %s', (_case, id, expected) => {
    const r = exposureResources({
      namespaces: [namespaceOf('shop')],
      pods: [workloadPod('shop', 'web'), workloadPod('shop', 'cart')],
      services: [webLoadBalancer()],
      readErrors: [{ kind: 'ingresses', reason: 'forbidden' }],
    });
    expect(counted(waysIn(r, DOMAIN), id)).toStrictEqual(expected);
  });

  // A VirtualService the gateway's namespace cannot see opens nothing, so frontend's count does not count it. The first
  // case shows that the same cluster, exported, leads to frontend.
  it.each<[string, ClusterResources, [WaysInCount, string]]>([
    ['exported to every namespace', istioCluster(undefined, MESH_FOUND), [{ sure: 1, maybe: false }, '1']],
    ['exported to its own namespace only', istioCluster(['.'], MESH_FOUND), [{ sure: 0, maybe: false }, '0']],
    ["exported by the mesh's default to its own namespace only", istioCluster(undefined, { ...MESH_FOUND, defaultVirtualServiceExportTo: ['.'] }), [{ sure: 0, maybe: false }, '0']],
    // Nothing else leads to frontend, and the mesh's default could hide the VirtualService from the gateway.
    ['with no exportTo of its own, where netatlas may not read the mesh config', istioCluster(undefined, { state: 'forbidden' }), [{ sure: 0, maybe: true }, 'cannot tell']],
  ])("frontend behind a VirtualService %s", (_case, r, expected) => {
    expect(counted(waysIn(r, DOMAIN), FRONTEND)).toStrictEqual(expected);
  });
});

// An Ingress to an ExternalName Service: an alias netatlas follows leads to the Service it names, and a count stays
// certain; an alias it cannot follow may lead to any workload, so no count of the cluster is certain.
/** The Ingress shop/store sending every path to the alias shop/alias of `host`, beside backend/web and shop/cart. */
const aliasCluster = (host: string, ...more: readonly ServiceInfo[]): ClusterResources =>
  exposureResources({
    namespaces: [namespaceOf('shop'), namespaceOf('backend')],
    pods: [workloadPod('backend', 'web'), workloadPod('shop', 'cart')],
    services: [serviceOf('backend', 'web', { app: 'web' }, { ports: [servicePort(80)] }), serviceOf('shop', 'cart', { app: 'cart' }, { ports: [servicePort(8080)] }), aliasOf('shop', 'alias', host), ...more],
    ingressClasses: [ingressClassOf('nginx', 'k8s.io/ingress-nginx', true)],
    ingresses: [ingressOf('shop', 'store', [ingressRule('shop.example.com', [ingressPath('/', ingressService('alias', 80))])])],
  });
const BACKEND_WEB = 'backend/Deployment/web';

describe('the ways in through an alias, counted', () => {
  it.each<[string, ClusterResources, [WaysInCount, string], [WaysInCount, string]]>([
    ['an alias of a Service with the namespace and svc', aliasCluster('web.backend.svc'), [{ sure: 1, maybe: false }, '1'], [{ sure: 0, maybe: false }, '0']],
    ['an alias of a Service with the cluster domain', aliasCluster('web.backend.svc.cluster.local'), [{ sure: 1, maybe: false }, '1'], [{ sure: 0, maybe: false }, '0']],
    ['an alias in upper case with a final dot', aliasCluster('WEB.Backend.SVC.Cluster.Local.'), [{ sure: 1, maybe: false }, '1'], [{ sure: 0, maybe: false }, '0']],
    ['an alias of a Service that does not exist', aliasCluster('gone.backend.svc.cluster.local'), [{ sure: 0, maybe: false }, '0'], [{ sure: 0, maybe: false }, '0']],
    [
      'an alias of an alias',
      aliasCluster('hop.backend.svc.cluster.local', aliasOf('backend', 'hop', 'web.backend.svc.cluster.local')),
      [{ sure: 0, maybe: true }, 'cannot tell'],
      [{ sure: 0, maybe: true }, 'cannot tell'],
    ],
    ['an alias of a host outside the cluster', aliasCluster('db.example.com'), [{ sure: 0, maybe: true }, 'cannot tell'], [{ sure: 0, maybe: true }, 'cannot tell']],
    ['an alias of a single label', aliasCluster('web'), [{ sure: 0, maybe: true }, 'cannot tell'], [{ sure: 0, maybe: true }, 'cannot tell']],
  ])('%s: the workload it names, and an unrelated one', (_case, r, named, unrelated) => {
    const w = waysIn(r, DOMAIN);
    expect([counted(w, BACKEND_WEB), counted(w, CART)]).toStrictEqual([named, unrelated]);
  });
});

// The pages render again on each change of the cluster's resources, so one read of the cluster is worked out once,
// however many pages and tabs ask for its ways in.
describe('the ways in of one read of the cluster', () => {
  const r = exposureResources({ namespaces: [namespaceOf('shop')], pods: [workloadPod('shop', 'web')], services: [webLoadBalancer(31443)] });

  it('are the same object for the same resources', () => {
    expect(waysIn(r, DOMAIN)).toBe(waysIn(r, DOMAIN));
  });

  it('are equal, and not the same object, for other resources of equal content', () => {
    const copy: ClusterResources = { ...r };
    const [first, second] = [waysIn(r, DOMAIN), waysIn(copy, DOMAIN)];
    expect([second, second === first]).toStrictEqual([first, false]);
  });

  // The cluster domain decides where an alias leads, so the same resources under another domain are worked out apart.
  it('are worked out apart for the same resources under another cluster domain', () => {
    const aliased = aliasCluster('web.backend.svc.cluster.local');
    const first = waysIn(aliased, DOMAIN);
    const other = waysIn(aliased, 'corp.internal');
    expect([counted(first, BACKEND_WEB)[1], counted(other, BACKEND_WEB)[1], waysIn(aliased, DOMAIN) === first]).toStrictEqual(['1', 'cannot tell', true]);
  });
});

// The map's legend sends a person to the Ways in tab for why a line cannot tell, and the tab gives a way's notes: every
// way that names a workload as not sure, behind it or on one of its hosts and paths, must say why in a note. The
// clusters are every one the shared fixtures build and those of this file; the first list shows which of their ways
// are not sure of a workload, so the sweep is seen to meet some.
describe('a way not sure of a workload says why', () => {
  /** A snapshot's resources; the fixture snapshots of reachable clusters all hold them. */
  const resourcesOf = (snapshot: ClusterSnapshot): ClusterResources => {
    if (snapshot.resources === undefined) throw new Error(`the snapshot ${snapshot.name} holds no resources`);
    return snapshot.resources;
  };

  it('in at least one note, in every example cluster', () => {
    const clusters: readonly (readonly [string, ClusterResources])[] = [
      ['the shop', SHOP],
      ['the shop with istiod', WITH_ISTIOD],
      ['the Cilium cluster', CILIUM],
      ['the shop behind a waypoint', WAYPOINT_SHOP],
      ['the ambient shop', AMBIENT_SHOP],
      ['the waypoint for all', WAYPOINT_FOR_ALL],
      ['the waypoint with no pod', WAYPOINT_UNSEEN],
      ['postgres through the shop', POSTGRES_THROUGH_SHOP],
      ['the outbound cluster', OUTBOUND],
      ['the traffic cluster', trafficResources()],
      ['the meshed traffic cluster', meshResources()],
      ['the cluster of init containers', initResources('9c6c4c578')],
      ['the dev cluster', resourcesOf(DEV)],
      ['the edge cluster', resourcesOf(EDGE)],
      ["Istio's shop", istioShop()],
      ['the storefront', STOREFRONT_RESOURCES],
      ['the counted ways', COUNTED_RESOURCES],
      ['an Istio route exported to every namespace', istioCluster(undefined, MESH_FOUND)],
      ['an Istio route exported to its own namespace', istioCluster(['.'], MESH_FOUND)],
      ['an Istio route where the mesh config may not be read', istioCluster(undefined, { state: 'forbidden' })],
      ['an Istio route to a host that is no Service', istioCluster(undefined, MESH_FOUND, 'api.partner.example')],
      ['an alias of an alias', aliasCluster('hop.backend.svc.cluster.local', aliasOf('backend', 'hop', 'web.backend.svc.cluster.local'))],
      ['an alias of a host outside the cluster', aliasCluster('db.example.com')],
      ['an alias of a Service', aliasCluster('web.backend.svc')],
      ['an Ingress whose default backend is no Service', exposureResources({ namespaces: [namespaceOf('shop')], ingresses: [ingressOf('shop', 'assets', [], { defaultBackend: { resource: 'StorageBucket static-assets' } })] })],
    ];
    const notSure = (way: WayIn) => way.behind.some((b) => !b.sure) || way.hostsBehind.some((h) => h.behind.some((b) => !b.sure));
    const found = clusters.flatMap(([name, r]) => waysIn(r, DOMAIN).ways.filter(notSure).map((way) => ({ name, way })));
    expect([found.map(({ name, way }) => [name, way.id]), found.filter(({ way }) => way.notes.length === 0).map(({ name, way }) => [name, way.id])]).toStrictEqual([
      [['an Istio route where the mesh config may not be read', 'istio-route/shop/storefront/istio-ingress/public']],
      [],
    ]);
  });
});

describe('the Gateway API and its namespaces', () => {
  // Namespaces decide which routes a listener admits by the labels of their namespace; elsewhere a refusal hides nothing.
  it.each<[string, readonly ReturnType<typeof listenerOf>[], Pick<WaysIn, 'unread' | 'grant' | 'unsure'>]>([
    [
      'Namespaces refused where a listener admits routes by the labels of their namespace',
      [listenerOf('teams', 80, 'HTTP', { from: 'Selector', selector: { matchLabels: { team: 'edge' } } })],
      { unread: ["Cannot read Namespaces: netatlas's role does not allow it."], grant: true, unsure: true },
    ],
    ['Namespaces refused where every listener admits routes of all namespaces', [listenerOf('http', 80, 'HTTP', { from: 'All' })], { unread: [], grant: false, unsure: false }],
  ])('%s', (_case, listeners, expected) => {
    const w = waysIn(exposureResources({ gateways: [gatewayOf('edge', 'public', listeners)], readErrors: refused('namespaces') }), DOMAIN);
    expect({ unread: w.unread, grant: w.grant, unsure: w.unsure }).toStrictEqual(expected);
  });

  // The routes are served while the Gateways are not: that is no cluster without the Gateway API.
  it('is there where the cluster serves its routes and no Gateways', () => {
    expect(waysIn(exposureResources({ gateways: 'not-installed', gatewayClasses: 'not-installed', routes: NO_ROUTES }), DOMAIN).gatewayApiAbsent).toBe(false);
  });
});

describe('the lines of one workload', () => {
  /** Each line as its way's id, its host and path, and whether netatlas is sure of it. */
  const short = (lines: readonly WayInLine[]) => lines.map((l) => [l.way.id, l.host, l.sure]);

  it('one for the host and path that leads to it, and one with no host for a way that leads to it by its address only', () => {
    const w = waysOf([STOREFRONT_INGRESS, INVOICES_ROUTE]);
    expect([linesTo(w, CART), linesTo(w, 'billing/Deployment/invoicer')]).toStrictEqual([
      [wayInLine('shop.example.com/cart', STOREFRONT_INGRESS, true)],
      [wayInLine(null, INVOICES_ROUTE, false)],
    ]);
  });

  // Hosts and paths in name order, whichever way they come from; then the ways that lead to it by their address only.
  it('the hosts and paths in name order, then the lines with no host', () => {
    const x = behindOf(WEB);
    const name = (kind: WayIn['kind'], id: string) => ({ kind, id, namespace: 'shop', object: id });
    const w = waysOf([
      wayIn(name('load-balancer', 'load-balancer/shop/web'), { address: ['10.0.0.7, private address'], behind: [x] }),
      wayIn(name('ingress', 'ingress/shop/b'), { hosts: ['b.example.com/', 'a.example.com/'], hostsBehind: [hostBehindOf('b.example.com/', x), hostBehindOf('a.example.com/', x)], behind: [x] }),
      wayIn(name('ingress', 'ingress/shop/c'), { hosts: ['a.example.com/x'], hostsBehind: [hostBehindOf('a.example.com/x', x)], behind: [x] }),
    ]);
    expect(linesTo(w, WEB).map((l) => l.host)).toStrictEqual(['a.example.com/', 'a.example.com/x', 'b.example.com/', null]);
  });

  // The ways come in the opposite order on purpose: the same host and path from two ways follows the ways' ids.
  it("the same host and path from two ways, in the order of their ways' ids", () => {
    const x = behindOf(WEB);
    const ingress = (id: string) => wayIn({ kind: 'ingress', id, namespace: 'shop', object: id }, { hosts: ['shop.example.com/'], hostsBehind: [hostBehindOf('shop.example.com/', x)], behind: [x] });
    const w = waysOf([ingress('ingress/shop/b'), ingress('ingress/shop/a')]);
    expect(short(linesTo(w, WEB))).toStrictEqual([
      ['ingress/shop/a', 'shop.example.com/', true],
      ['ingress/shop/b', 'shop.example.com/', true],
    ]);
  });

  // Two HTTPRoutes on the Gateway edge/public send to frontend: storefront was accepted, storefront-beta was not.
  it('only the routes that open', () => {
    const edge = parentRef('edge', 'public');
    const toFrontend = [routeRule([backendRef('shop', 'frontend', 80)], [pathMatch('PathPrefix', '/')])];
    const r = exposureResources({
      namespaces: [namespaceOf('edge'), namespaceOf('shop')],
      pods: [workloadPod('shop', 'frontend')],
      services: [serviceOf('shop', 'frontend', { app: 'frontend' }, { ports: [servicePort(80)] })],
      gatewayClasses: [{ name: 'istio', controllerName: 'istio.io/gateway-controller', labels: {} }],
      gateways: [gatewayOf('edge', 'public', [listenerOf('http', 80, 'HTTP', { hostname: '*.example.com', from: 'All' })], { addresses: ['198.51.100.24'] })],
      routes: {
        ...NO_ROUTES,
        HTTPRoute: [
          httpRoute('shop', 'storefront', { parentRefs: [edge], hostnames: ['shop.example.com'], rules: toFrontend, parents: [parentStatus(edge, condition('True', 'Accepted'), condition('True', 'ResolvedRefs'))] }),
          httpRoute('shop', 'storefront-beta', { parentRefs: [edge], hostnames: ['beta.example.com'], rules: toFrontend, parents: [parentStatus(edge, condition('False', 'NotAllowedByListeners'))] }),
        ],
      },
    });
    expect(short(linesTo(waysIn(r, DOMAIN), FRONTEND))).toStrictEqual([['gateway-route/shop/HTTPRoute/storefront/edge/public', 'shop.example.com/', true]]);
  });

  // A way netatlas is not sure leads to the workload still gives it a line; one that opens nothing gives none.
  it('a way it is not sure of gives a line, one that opens nothing does not', () => {
    const name = (id: string) => ({ kind: 'load-balancer' as const, id, namespace: 'shop', object: id });
    const w = waysOf([
      wayIn(name('load-balancer/shop/closed'), { opens: false, behind: [behindOf(FRONTEND)] }),
      wayIn(name('load-balancer/shop/maybe'), { behind: [behindOf(FRONTEND, false)] }),
      wayIn(name('load-balancer/shop/other'), { behind: [behindOf(CART)] }),
    ]);
    expect(short(linesTo(w, FRONTEND))).toStrictEqual([['load-balancer/shop/maybe', null, false]]);
  });

  // Each host and path is a way in of its own, so two paths of one Ingress to cart count two.
  it('two hosts and paths of one way to it count two', () => {
    const cart = behindOf(CART);
    const ingress = wayIn(
      { kind: 'ingress', id: 'ingress/shop/storefront', namespace: 'shop', object: 'Ingress shop / storefront' },
      { hosts: ['shop.example.com/', 'shop.example.com/cart'], hostsBehind: [hostBehindOf('shop.example.com/', cart), hostBehindOf('shop.example.com/cart', cart)], behind: [cart] },
    );
    expect(counted(waysOf([ingress]), CART)).toStrictEqual([{ sure: 2, maybe: false }, '2']);
  });

  it.each<[string, WayInLine, string]>([
    ['a host and path', wayInLine('shop.example.com/cart', STOREFRONT_INGRESS, true), 'shop.example.com/cart'],
    ['no host: the first address of its way', wayInLine(null, INVOICES_ROUTE, false), '198.51.100.24, public address'],
    ['no host and no address: its way', wayInLine(null, wayIn({ kind: 'host-network', id: 'host-network/shop/Deployment/web', namespace: 'shop', object: 'Pod shop / web' }), true), 'Pod shop / web'],
    // The gateway's load balancer has no address yet, but the node port that carries the tcp route's port takes requests
    // today: the line reads that node port, not the waiting line before it, and not the node port of the HTTP server,
    // which its way lists first.
    [
      'no host, whose first address line is not there yet: its own first address line that is there',
      wayInLine(null, STOREFRONT_AT_NODE_PORTS, true, STOREFRONT_TCP_AT),
      "every node's address, port 30432, through Service istio-ingress / istio-ingressgateway",
    ],
    [
      'no host, on a way none of whose address lines is there yet: its first address line',
      wayInLine(
        null,
        wayIn(
          { kind: 'istio-route', id: 'istio-route/shop/tcp/istio-ingress/public', namespace: 'shop', object: 'VirtualService shop / tcp on Gateway istio-ingress / public' },
          { address: ['no address yet, through Service istio-ingress / east', 'no address yet, through Service istio-ingress / west'] },
        ),
        true,
      ),
      'no address yet, through Service istio-ingress / east',
    ],
  ])('the words of a line with %s', (_case, line, expected) => {
    expect(lineText(line)).toBe(expected);
  });

  describe('the first of them, and how many more', () => {
    const name = (kind: WayIn['kind'], id: string) => ({ kind, id, namespace: 'shop', object: id });
    const loadBalancer = wayIn(name('load-balancer', 'load-balancer/shop/web'), { address: ['10.0.0.7, private address'] });
    const nodePort = wayIn(name('node-port', 'node-port/shop/web'), { address: ["every node's address, port 31443"] });
    const waiting = wayIn(name('ingress', 'ingress/shop/storefront'), { address: ['no address yet'] });
    const line = wayInLine;

    it.each<[string, readonly WayInLine[], string | null]>([
      ['a host it is not sure of, then a load balancer', [line('shop.example.com/', STOREFRONT_INGRESS, false), line(null, loadBalancer, true)], '10.0.0.7, private address'],
      ['a host and path, then a load balancer', [line('shop.example.com/', STOREFRONT_INGRESS, true), line(null, loadBalancer, true)], 'shop.example.com/ and 1 more'],
      ['a way with no address yet, then a load balancer and a node port', [line(null, waiting, true), line(null, loadBalancer, true), line(null, nodePort, true)], '10.0.0.7, private address and 2 more'],
      // An Istio route names the Service of its gateway after each address line, the line that says it has none too.
      [
        'an Istio route whose gateway has no address yet, then a load balancer and a node port',
        [line(null, wayIn(name('istio-route', 'istio-route/shop/tcp'), { address: ['no address yet, through Service istio-system / ingressgateway'] }), true), line(null, loadBalancer, true), line(null, nodePort, true)],
        '10.0.0.7, private address and 2 more',
      ],
      ['only lines it is not sure of', [line('shop.example.com/', STOREFRONT_INGRESS, false), line(null, loadBalancer, false)], null],
      ['no line', [], null],
    ])('%s', (_case, lines, expected) => {
      expect(firstReachText(lines)).toBe(expected);
    });

    // Among the sure lines: first a host line whose way is not waiting, then a line with no host whose way is not
    // waiting, then the first sure line. A way is waiting when it has address lines and none of them is there yet.
    it.each<[string, readonly WayInLine[], string | null]>([
      ['a host line of a way with no address yet, then a load balancer: the load balancer', [line('shop.example.com/', waiting, true), line(null, loadBalancer, true)], '10.0.0.7, private address and 1 more'],
      [
        'a host line of a way with no address yet, then a host line of a way that has one: the second host line',
        [line('a.example.com/', waiting, true), line('b.example.com/', STOREFRONT_INGRESS, true)],
        'b.example.com/ and 1 more',
      ],
      // The lines of a workload come with the host lines first, but the rule does not rest on that order.
      ['a load balancer, then a host line of a way that has an address: the host line', [line(null, loadBalancer, true), line('shop.example.com/', STOREFRONT_INGRESS, true)], 'shop.example.com/ and 1 more'],
      ['a way with no address yet, then a host line of another way with no address yet: the first sure line', [line(null, waiting, true), line('shop.example.com/', waiting, true)], 'no address yet and 1 more'],
      // A way that writes no address line at all (a host network) is not waiting.
      [
        'a host line of a way with no address line at all, then a load balancer: the host line',
        [line('shop.example.com/', wayIn(name('ingress', 'ingress/shop/bare')), true), line(null, loadBalancer, true)],
        'shop.example.com/ and 1 more',
      ],
      // The gateway's load balancer has no address yet, its node ports do take requests: the way is not waiting.
      [
        'a host line of a way reached at its node ports while its load balancer has no address yet, then a load balancer: the host line',
        [line('shop.example.com/', STOREFRONT_AT_NODE_PORTS, true, STOREFRONT_HTTP_AT), line(null, loadBalancer, true)],
        'shop.example.com/ and 1 more',
      ],
      [
        'a line with no host of that way alone: its own first address line that is there',
        [line(null, STOREFRONT_AT_NODE_PORTS, true, STOREFRONT_TCP_AT)],
        "every node's address, port 30432, through Service istio-ingress / istio-ingressgateway",
      ],
      // Whether a line waits for its address is read from the line's own address lines: this host line is on a server
      // only the load balancer with no address yet carries, though a node port carries another server of its way.
      [
        'a host line whose own address lines are not there yet, on a way reached at a node port, then a load balancer: the load balancer',
        [
          line('shop.example.com/', STOREFRONT_AT_NODE_PORTS, true, { address: ['no address yet, through Service istio-ingress / istio-ingressgateway'], ports: ['HTTP 80'] }),
          line(null, loadBalancer, true),
        ],
        '10.0.0.7, private address and 1 more',
      ],
    ])('%s', (_case, lines, expected) => {
      expect(firstReachText(lines)).toBe(expected);
    });
  });

  // The storefront's http route and tcp route are on two servers of one gateway, reached at their own node ports while
  // the load balancer has no address yet: cart, reached by the tcp route alone, is first reached at the node port of the
  // TCP server, never the HTTP server's.
  it("names a workload reached by a tcp route alone at the node port of the route's own server", () => {
    const r = storefrontAtNodePorts({ http: [vsRoute([vsDestination('frontend')])], tcp: [TCP_TO_CART] });
    expect(firstReachText(linesTo(waysIn(r, DOMAIN), CART))).toBe("every node's address, port 30432, through Service istio-ingress / istio-ingressgateway");
  });

  // Two tcp routes on two servers that node ports 30432 and 30379 both carry: checkout, behind the tcp route on 6379, is
  // first reached at that server's node port, never at the other's, with an http route beside them or not.
  it.each<[string, ClusterResources]>([
    ['with tcp routes alone', storefrontOnTwoCarriedTcpServers()],
    ['beside an http route', storefrontOnTwoCarriedTcpServers([vsRoute([vsDestination('frontend')])])],
  ])("names the workload of one of two carried tcp servers at the node port of its own server, %s", (_case, r) => {
    expect(firstReachText(linesTo(waysIn(r, DOMAIN), 'shop/Deployment/checkout'))).toBe("every node's address, port 30379, through Service istio-ingress / istio-ingressgateway");
  });

  // The gateway's load balancer carries port 80 alone, so nothing outside reaches the TCP server on 5432 that the tcp
  // route to cart is on: cart is reached by no line, and no first reach names it.
  it('names no first reach for a workload reached only by a tcp route on a port nothing outside carries', () => {
    expect(firstReachText(linesTo(waysIn(storefrontBesideUncarriedTcp(), DOMAIN), CART))).toBe(null);
  });

  // A way of tcp routes alone: the load balancer carries 5432 and not 6379, so checkout, behind the tcp route on 6379,
  // is reached by no line.
  it('names no first reach for the workload of a tcp route on a port nothing outside carries, beside one on a carried port', () => {
    expect(firstReachText(linesTo(waysIn(storefrontOnTwoTcpServers(), DOMAIN), 'shop/Deployment/checkout'))).toBe(null);
  });

  // A Service and a pod name no host or path, so no way of theirs has an entry for one.
  it('no host and path entries for a load balancer and a host port', () => {
    const r = exposureResources({
      namespaces: [namespaceOf('shop')],
      pods: [workloadPod('shop', 'web'), workloadPod('shop', 'agent', { ports: [{ port: 9100, protocol: 'TCP', hostPort: 9100 }] })],
      services: [webLoadBalancer()],
    });
    expect(waysIn(r, DOMAIN).ways.map((w) => [w.id, w.hostsBehind])).toStrictEqual([
      ['load-balancer/shop/web', []],
      ['host-port/shop/Deployment/agent', []],
    ]);
  });
});
