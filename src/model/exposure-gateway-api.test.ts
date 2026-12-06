import { describe, expect, it } from 'vitest';
import { linesTo, waysIn as waysWorkedOut } from './exposure';
import { gatewayRouteWaysIn, routeHosts } from './exposure-gateway-api';
import type { WayIn } from './exposure-types';
import {
  backendRef,
  behindOf,
  condition,
  exposureResources,
  gatewayOf,
  hostBehindOf,
  hostLinesOf,
  httpRoute,
  listenerOf,
  parentRef,
  parentStatus,
  pathMatch,
  refused,
  routeOf,
  routeRule,
  namespaceOf,
  serviceOf,
  servicePort,
  wayIn,
  waysIn,
  waysWhoseHostsDiffer,
  workloadPod,
} from './fixtures/exposure';
import { CLUSTER_DOMAIN, hostnamesOf, manyLines, manyRules, shopBackend } from './fixtures/exposure-gateway-cases';
import { gatewayClassOf, grpcMatch, ISTIO_GATEWAY_CLASS, pickWay, routesOf, running, together, wayById } from './fixtures/exposure-routes';
import { ISTIO_WAYPOINT_CLASS } from './fixtures/shop';
import type { ClusterResources, GatewayInfo, GatewayListener, RouteBackendRef, RouteCondition, RouteInfo, RouteMatch, RouteParentRef, RouteRule } from './types';

// A route is followed as the Gateway API v1 defines it: attached to a parent Gateway only where that Gateway's status
// entry for it says Accepted, through the listeners its sectionName, port, kinds, namespaces and hostnames admit, to the
// Services its rules name. Where the source leaves a case open (the order of two routes, a backend in another
// namespace with no ReferenceGrant read), netatlas says what it cannot tell instead of naming a workload as certain.

/** The listener `http` of edge/public: HTTP on port 80 for any subdomain of example.com, from every namespace. */
const HTTP = listenerOf('http', 80, 'HTTP', { hostname: '*.example.com', from: 'All' });

/** The Gateway edge/public of class istio at 198.51.100.24, with these listeners, and `over` over that. */
const edge = (listeners: readonly GatewayListener[] = [HTTP], over: Partial<GatewayInfo> = {}): GatewayInfo =>
  gatewayOf('edge', 'public', listeners, { addresses: ['198.51.100.24'], ...over });

const EDGE = parentRef('edge', 'public');
const ACCEPTED = condition('True', 'Accepted');
const RESOLVED = condition('True', 'ResolvedRefs');

/** What a route's rule matches: every path under `/`. */
const ROOT = pathMatch('PathPrefix', '/');

/** The Services of shop the routes below lead to, each with one running pod. */
const SHOP = running('shop', 'frontend', 'frontend-v2', 'frontend-canary', 'cart', 'cart-v2', 'db', 'postgres');

/**
 * The HTTPRoute shop/storefront on edge/public for shop.example.com, sending every path to frontend, accepted with its
 * references resolved, and `over` over that.
 */
const storefront = (over: Partial<RouteInfo> = {}): RouteInfo =>
  httpRoute('shop', 'storefront', {
    parentRefs: [EDGE],
    hostnames: ['shop.example.com'],
    rules: [routeRule([backendRef('shop', 'frontend', 80)], [ROOT])],
    parents: [parentStatus(EDGE, ACCEPTED, RESOLVED)],
    ...over,
  });

/** The storefront with one rule sending every path to these backends. */
const storefrontTo = (...backends: readonly RouteBackendRef[]): RouteInfo => storefront({ rules: [routeRule(backends, [ROOT])] });

/** A cluster with the Gateway edge/public, the class istio, the Services of shop, and these routes, with `over` over that. */
const cluster = (routes: readonly RouteInfo[], over: Partial<ClusterResources> = {}): ClusterResources =>
  exposureResources({ ...SHOP, gateways: [edge()], gatewayClasses: [ISTIO_GATEWAY_CLASS], routes: routesOf(routes), ...over });

const STOREFRONT_ID = 'gateway-route/shop/HTTPRoute/storefront/edge/public';

const storefrontWay = (r: ClusterResources) => wayById(gatewayRouteWaysIn(r, CLUSTER_DOMAIN), STOREFRONT_ID);

describe('gatewayRouteWaysIn', () => {
  it('follows an accepted HTTPRoute through its Gateway to the workload behind its Service', () => {
    expect(gatewayRouteWaysIn(cluster([storefront()]), CLUSTER_DOMAIN)).toStrictEqual([
      wayIn(
        { kind: 'gateway-route', id: STOREFRONT_ID, namespace: 'shop', object: 'HTTPRoute shop / storefront on Gateway edge / public' },
        {
          address: ['198.51.100.24, public address'],
          ports: ['HTTP 80'],
          hosts: ['shop.example.com/'],
          hostsBehind: [hostBehindOf('shop.example.com/', behindOf('shop/Deployment/frontend'))],
          from: ['any address'],
          behind: [behindOf('shop/Deployment/frontend')],
          notes: [],
          opens: true,
        },
      ),
    ]);
  });

  describe('a backend in another namespace than the route', () => {
    /** The HTTPRoute edge/invoices on edge/public sending every path to billing/invoicer, with this status for its parent. */
    const invoices = (resolvedRefs?: RouteCondition): RouteInfo =>
      httpRoute('edge', 'invoices', {
        parentRefs: [EDGE],
        hostnames: ['invoices.example.com'],
        rules: [routeRule([backendRef('billing', 'invoicer', 8080)], [ROOT])],
        parents: [parentStatus(EDGE, ACCEPTED, resolvedRefs)],
      });
    const invoicesWay = (route: RouteInfo) =>
      wayById(gatewayRouteWaysIn(cluster([route], together(SHOP, running('billing', 'invoicer'))), CLUSTER_DOMAIN), 'gateway-route/edge/HTTPRoute/invoices/edge/public');

    // netatlas reads no ReferenceGrant, so with no word from the Gateway it cannot tell whether one admits the backend.
    it('is not sure of it where the Gateway reports nothing on the references', () => {
      expect(pickWay(invoicesWay(invoices()), 'behind', 'notes')).toStrictEqual({
        behind: [behindOf('billing/Deployment/invoicer', false)],
        notes: ['Service billing / invoicer: allowed only where a ReferenceGrant in billing admits it, which netatlas does not read'],
      });
    });

    it('is not reached where the Gateway reports that no ReferenceGrant admits it', () => {
      expect(pickWay(invoicesWay(invoices(condition('False', 'RefNotPermitted'))), 'behind', 'notes')).toStrictEqual({
        behind: [],
        notes: ['Service billing / invoicer: not reached: Gateway edge / public reports that no ReferenceGrant in billing admits it.'],
      });
    });

    it('is followed and sure where the Gateway reports its references resolved', () => {
      expect(pickWay(invoicesWay(invoices(RESOLVED)), 'behind', 'notes')).toStrictEqual({ behind: [behindOf('billing/Deployment/invoicer')], notes: [] });
    });
  });

  it('opens nothing where the Gateway did not accept the route', () => {
    const way = storefrontWay(cluster([storefront({ parents: [parentStatus(EDGE, condition('False', 'NotAllowedByListeners'))] })]));
    expect(pickWay(way, 'opens', 'address', 'ports', 'behind', 'notes')).toStrictEqual({
      opens: false,
      address: ['not in use'],
      ports: [],
      behind: [],
      notes: ['Gateway edge / public did not accept it: NotAllowedByListeners.'],
    });
  });

  // Any address beside a way that opens nothing would say more than netatlas knows.
  it('names nobody under Who may connect for a route its Gateway did not accept', () => {
    const way = storefrontWay(cluster([storefront({ parents: [parentStatus(EDGE, condition('False', 'NotAllowedByListeners'))] })]));
    expect(pickWay(way, 'opens', 'from')).toStrictEqual({ opens: false, from: [] });
  });

  it('is not sure of the workloads of a route whose status no controller has written', () => {
    const way = storefrontWay(cluster([storefront({ parents: [] })]));
    expect(pickWay(way, 'behind', 'notes')).toStrictEqual({
      behind: [behindOf('shop/Deployment/frontend', false)],
      notes: ['cannot tell whether Gateway edge / public accepted it: no controller has written its status.'],
    });
  });

  it('shows only the hostnames of the route that the listener takes', () => {
    const way = storefrontWay(cluster([storefront({ hostnames: ['shop.example.com', 'shop.example.net'] })]));
    expect(way.hosts).toStrictEqual(['shop.example.com/']);
  });

  it('does not follow a backend of weight 0', () => {
    const way = storefrontWay(cluster([storefrontTo(backendRef('shop', 'frontend', 80), backendRef('shop', 'frontend-canary', 80, { weight: 0 }))]));
    expect(pickWay(way, 'behind', 'notes')).toStrictEqual({
      behind: [behindOf('shop/Deployment/frontend')],
      notes: ['Service shop / frontend-canary gets no request: its weight is 0.'],
    });
  });

  // A route whose parent is a Service routes calls inside the mesh, not requests from outside the cluster.
  it('gives no way in for a route whose parent is a Service', () => {
    const toService = parentRef('shop', 'frontend', { group: '', kind: 'Service' });
    expect(gatewayRouteWaysIn(cluster([storefront({ parentRefs: [toService], parents: [parentStatus(toService)] })]), CLUSTER_DOMAIN)).toStrictEqual([]);
  });

  // Istio lets a route name a ServiceEntry as its parent to steer the calls made inside the mesh to that host, which is
  // no way in from outside the cluster.
  it('gives no way in for a route whose parent is a ServiceEntry of Istio', () => {
    const toEntry = parentRef('shop', 'partner', { group: 'networking.istio.io', kind: 'ServiceEntry' });
    expect(gatewayRouteWaysIn(cluster([storefront({ parentRefs: [toEntry], parents: [parentStatus(toEntry)] })]), CLUSTER_DOMAIN)).toStrictEqual([]);
  });

  it('gives no way in for a route whose parent Gateway is a waypoint', () => {
    const waypoint = gatewayOf('shop', 'waypoint', [listenerOf('mesh', 15008, 'HBONE')], { className: 'istio-waypoint' });
    const toWaypoint = parentRef('shop', 'waypoint');
    const r = cluster([storefront({ parentRefs: [toWaypoint], parents: [parentStatus(toWaypoint)] })], {
      gateways: [edge(), waypoint],
      gatewayClasses: [ISTIO_GATEWAY_CLASS, ISTIO_WAYPOINT_CLASS],
    });
    expect(gatewayRouteWaysIn(r, CLUSTER_DOMAIN)).toStrictEqual([]);
  });

  it('cannot tell where a route attached to a ListenerSet opens', () => {
    const tenants = parentRef('edge', 'tenants', { kind: 'ListenerSet' });
    const routes = gatewayRouteWaysIn(cluster([storefront({ parentRefs: [tenants], parents: [parentStatus(tenants, ACCEPTED, RESOLVED)] })]), CLUSTER_DOMAIN);
    expect(routes.map((w: WayIn) => pickWay(w, 'object', 'address', 'notes', 'behind'))).toStrictEqual([
      {
        object: 'HTTPRoute shop / storefront on ListenerSet edge / tenants',
        address: ['cannot tell'],
        notes: ['cannot tell: it attaches to ListenerSet edge / tenants, which netatlas does not read'],
        behind: [behindOf('shop/Deployment/frontend', false)],
      },
    ]);
  });

  it('cannot tell which requests a path of a regular expression takes', () => {
    const way = storefrontWay(cluster([storefront({ rules: [routeRule([backendRef('shop', 'frontend', 80)], [pathMatch('RegularExpression', '^/v[0-9]+/')])] })]));
    expect(pickWay(way, 'hosts', 'behind', 'notes')).toStrictEqual({
      hosts: ['shop.example.com, paths matching a regular expression'],
      behind: [behindOf('shop/Deployment/frontend', false)],
      notes: ['cannot tell which requests reach Service shop / frontend: netatlas does not evaluate regular expressions.'],
    });
  });

  // A line is one match: the regular expression's line is never sure, though a plain match of the same rule is.
  it('names the workload as sure on the plain path of a rule that also matches a regular expression, and as not sure on the regular expression', () => {
    const rule = routeRule([backendRef('shop', 'frontend', 80)], [pathMatch('RegularExpression', '^/v[0-9]+/'), pathMatch('PathPrefix', '/a')]);
    const way = storefrontWay(cluster([storefront({ rules: [rule] })]));
    expect({ hostsBehind: hostLinesOf(way), ...pickWay(way, 'behind', 'notes') }).toStrictEqual({
      hostsBehind: [
        hostBehindOf('shop.example.com, paths matching a regular expression', behindOf('shop/Deployment/frontend', false)),
        hostBehindOf('shop.example.com/a', behindOf('shop/Deployment/frontend', true)),
      ],
      behind: [behindOf('shop/Deployment/frontend', true)],
      notes: ['cannot tell which requests reach Service shop / frontend: netatlas does not evaluate regular expressions.'],
    });
  });

  it('names the workload as sure on both paths of a rule with two plain matches, and says nothing about regular expressions', () => {
    const rule = routeRule([backendRef('shop', 'frontend', 80)], [pathMatch('PathPrefix', '/a'), pathMatch('PathPrefix', '/b')]);
    const way = storefrontWay(cluster([storefront({ rules: [rule] })]));
    expect({ hostsBehind: hostLinesOf(way), ...pickWay(way, 'behind', 'notes') }).toStrictEqual({
      hostsBehind: [
        hostBehindOf('shop.example.com/a', behindOf('shop/Deployment/frontend', true)),
        hostBehindOf('shop.example.com/b', behindOf('shop/Deployment/frontend', true)),
      ],
      behind: [behindOf('shop/Deployment/frontend', true)],
      notes: [],
    });
  });

  it('says a match on a method or headers takes only some requests', () => {
    const match = { ...pathMatch('Exact', '/cart'), method: 'GET', headers: ['Exact x-canary always'] };
    const way = storefrontWay(cluster([storefront({ rules: [routeRule([backendRef('shop', 'cart', 8080)], [match])] })]));
    expect(way.hosts).toStrictEqual(['shop.example.com/cart (exact), only some requests (method, headers)']);
  });

  // The Gateway API gives the older of two routes the same match, then the first by namespace and name.
  it('says the newer of two routes with the same match on one listener is never used for it', () => {
    const older = storefront({ createdAt: '2026-12-01T10:00:00Z' });
    const newer = httpRoute('shop', 'storefront-v2', {
      parentRefs: [EDGE],
      hostnames: ['shop.example.com'],
      rules: [routeRule([backendRef('shop', 'frontend-v2', 80)], [ROOT])],
      parents: [parentStatus(EDGE, ACCEPTED, RESOLVED)],
      createdAt: '2026-12-02T10:00:00Z',
    });
    const ways = gatewayRouteWaysIn(cluster([newer, older]), CLUSTER_DOMAIN);
    expect(pickWay(wayById(ways, 'gateway-route/shop/HTTPRoute/storefront-v2/edge/public'), 'behind', 'notes')).toStrictEqual({
      behind: [],
      notes: ['never used for shop.example.com/: HTTPRoute shop / storefront takes it first.'],
    });
    expect(pickWay(wayById(ways, STOREFRONT_ID), 'behind', 'notes')).toStrictEqual({ behind: [behindOf('shop/Deployment/frontend')], notes: [] });
  });

  it('says a later rule of a route with the same match as an earlier one is never used for it', () => {
    const cartPrefix = pathMatch('PathPrefix', '/cart');
    const way = storefrontWay(
      cluster([storefront({ rules: [routeRule([backendRef('shop', 'cart', 8080)], [cartPrefix]), routeRule([backendRef('shop', 'cart-v2', 8080)], [cartPrefix])] })]),
    );
    expect(pickWay(way, 'behind', 'notes')).toStrictEqual({
      behind: [behindOf('shop/Deployment/cart')],
      notes: ['never used for shop.example.com/cart: an earlier rule takes it first.'],
    });
  });

  describe('routes of other kinds', () => {
    /** A route of this kind on the listener `section` of edge/public, accepted, with one rule to this backend. */
    const onListener = (kind: RouteInfo['kind'], name: string, section: string, backend: string, port: number, over: Partial<RouteInfo> = {}): RouteInfo => {
      const ref: RouteParentRef = parentRef('edge', 'public', { sectionName: section });
      return routeOf(kind, 'shop', name, { parentRefs: [ref], rules: [routeRule([backendRef('shop', backend, port)])], parents: [parentStatus(ref, ACCEPTED, RESOLVED)], ...over });
    };
    const GRPC = listenerOf('grpc', 443, 'HTTPS', { hostname: 'api.example.com', from: 'All' });
    const grpcWay = (match: RouteMatch) => {
      const route = onListener('GRPCRoute', 'cart-api', 'grpc', 'cart', 9090, { rules: [routeRule([backendRef('shop', 'cart', 9090)], [match])] });
      return wayById(gatewayRouteWaysIn(cluster([route], { gateways: [edge([HTTP, GRPC])] }), CLUSTER_DOMAIN), 'gateway-route/shop/GRPCRoute/cart-api/edge/public');
    };

    it('writes a GRPCRoute match as its service and method', () => {
      expect(pickWay(grpcWay(grpcMatch('shop.Cart', 'Get')), 'hosts', 'ports')).toStrictEqual({ hosts: ['api.example.com gRPC shop.Cart/Get'], ports: ['HTTPS 443'] });
    });

    it('writes an empty GRPCRoute match as any gRPC method', () => {
      expect(grpcWay(grpcMatch()).hosts).toStrictEqual(['api.example.com any gRPC method']);
    });

    it.each<[string, RouteMatch, string]>([
      ['only a service', grpcMatch('shop.Cart'), 'api.example.com gRPC shop.Cart'],
      ['only a method', grpcMatch(undefined, 'Get'), 'api.example.com gRPC Get'],
    ])('writes a GRPCRoute match with %s as what it names', (_case, match, expected) => {
      expect(grpcWay(match).hosts).toStrictEqual([expected]);
    });

    it('writes the hosts of a TLSRoute as TLS', () => {
      const route = onListener('TLSRoute', 'db', 'tls', 'db', 5432, { hostnames: ['db.example.com'] });
      const r = cluster([route], { gateways: [edge([HTTP, listenerOf('tls', 443, 'TLS', { from: 'All' })])] });
      expect(pickWay(wayById(gatewayRouteWaysIn(r, CLUSTER_DOMAIN), 'gateway-route/shop/TLSRoute/db/edge/public'), 'hosts', 'ports')).toStrictEqual({
        hosts: ['db.example.com (TLS)'],
        ports: ['TLS 443'],
      });
    });

    it('writes a TLSRoute with no host, on a listener with none, as any host', () => {
      const route = onListener('TLSRoute', 'db', 'tls', 'db', 5432);
      const r = cluster([route], { gateways: [edge([HTTP, listenerOf('tls', 443, 'TLS', { from: 'All' })])] });
      expect(wayById(gatewayRouteWaysIn(r, CLUSTER_DOMAIN), 'gateway-route/shop/TLSRoute/db/edge/public').hosts).toStrictEqual(['any host (TLS)']);
    });

    it('gives a TCPRoute its port and no host', () => {
      const route = onListener('TCPRoute', 'postgres', 'postgres', 'postgres', 5432);
      const r = cluster([route], { gateways: [edge([HTTP, listenerOf('postgres', 5432, 'TCP', { from: 'All' })])] });
      expect(pickWay(wayById(gatewayRouteWaysIn(r, CLUSTER_DOMAIN), 'gateway-route/shop/TCPRoute/postgres/edge/public'), 'hosts', 'ports')).toStrictEqual({
        hosts: [],
        ports: ['TCP 5432'],
      });
    });
  });

  it('cannot tell which listener takes an accepted route whose sectionName no listener has', () => {
    const admin = parentRef('edge', 'public', { sectionName: 'admin' });
    const way = storefrontWay(cluster([storefront({ parentRefs: [admin], parents: [parentStatus(admin, ACCEPTED, RESOLVED)] })]));
    expect(pickWay(way, 'ports', 'notes')).toStrictEqual({ ports: ['cannot tell'], notes: ['cannot tell which listener of Gateway edge / public takes it.'] });
  });

  it('says a Gateway with no address in its status has no address yet', () => {
    expect(storefrontWay(cluster([storefront()], { gateways: [edge([HTTP], { addresses: [] })] })).address).toStrictEqual(['no address yet']);
  });

  it('opens nothing for a route whose parent Gateway does not exist', () => {
    const gone = parentRef('edge', 'gone');
    const way = wayById(gatewayRouteWaysIn(cluster([storefront({ parentRefs: [gone], parents: [] })]), CLUSTER_DOMAIN), 'gateway-route/shop/HTTPRoute/storefront/edge/gone');
    expect(pickWay(way, 'opens', 'address', 'notes')).toStrictEqual({ opens: false, address: ['not in use'], notes: ['Gateway edge / gone does not exist.'] });
  });

  it('cannot tell where a route opens where netatlas may not read Gateways', () => {
    const way = storefrontWay(cluster([storefront()], { gateways: [], readErrors: refused('gateways') }));
    expect(pickWay(way, 'address', 'notes', 'behind')).toStrictEqual({
      address: ['cannot tell'],
      notes: ["cannot tell: netatlas's role may not read Gateways"],
      behind: [behindOf('shop/Deployment/frontend', false)],
    });
  });

  // A GatewayClass says which controller runs a Gateway, and so whether the Gateway is a waypoint.
  it('cannot tell where a route opens where netatlas may not read GatewayClasses', () => {
    const way = storefrontWay(cluster([storefront()], { gatewayClasses: [], readErrors: refused('gatewayclasses') }));
    expect(pickWay(way, 'address', 'notes', 'behind')).toStrictEqual({
      address: ['cannot tell'],
      notes: ["cannot tell: netatlas's role may not read GatewayClasses"],
      behind: [behindOf('shop/Deployment/frontend', false)],
    });
  });

  it('cannot tell where a backend that is no Service leads', () => {
    const way = storefrontWay(cluster([storefrontTo(backendRef('shop', 'frontend', 80, { group: 'multicluster.x-k8s.io', kind: 'ServiceImport' }))]));
    expect(pickWay(way, 'notes', 'anyWorkload')).toStrictEqual({ notes: ['cannot tell: a backend is ServiceImport shop / frontend, which is no Service'], anyWorkload: true });
  });

  it('says a rule that answers with a redirect leads to no workload', () => {
    const way = storefrontWay(cluster([storefront({ rules: [routeRule([], [pathMatch('PathPrefix', '/old')], { redirect: true })] })]));
    expect(way.notes).toStrictEqual(['no workload for shop.example.com/old: it answers with a redirect.']);
  });

  // A RequestMirror filter sends a copy of each request to its backend and ignores the answer, so the workload of the
  // mirror gets every request of the way from outside the cluster too.
  describe('a rule that mirrors its requests', () => {
    const MIRRORED = together(SHOP, running('shop', 'shadow'), running('billing', 'invoicer'), running('partners', 'shadow'));
    const mirroring = (backends: readonly RouteBackendRef[], mirrors: readonly RouteBackendRef[], resolvedRefs: RouteCondition = RESOLVED): RouteInfo =>
      storefront({ rules: [routeRule(backends, [ROOT], { mirrors })], parents: [parentStatus(EDGE, ACCEPTED, resolvedRefs)] });

    it('puts the workload that gets a copy of every request behind the way, with a note', () => {
      const way = storefrontWay(cluster([mirroring([backendRef('shop', 'frontend', 80)], [backendRef('shop', 'shadow', 80)])], MIRRORED));
      expect(pickWay(way, 'behind', 'notes', 'anyWorkload')).toStrictEqual({
        behind: [behindOf('shop/Deployment/frontend'), behindOf('shop/Deployment/shadow')],
        notes: ['Service shop / shadow: gets a copy of the requests: the route mirrors them there.'],
        anyWorkload: false,
      });
    });

    // The Gateway API lets every filter of a rule be combined except a redirect with a rewrite, so a rule may answer with
    // a redirect and still copy each request to its mirror.
    describe('a rule that answers with a redirect', () => {
      const redirecting = (mirrors: readonly RouteBackendRef[]): RouteInfo => storefront({ rules: [routeRule([], [pathMatch('PathPrefix', '/old')], { redirect: true, mirrors })] });

      it('puts the workload of its mirror behind the way, with a note', () => {
        const way = storefrontWay(cluster([redirecting([backendRef('shop', 'shadow', 80)])], MIRRORED));
        expect(pickWay(way, 'behind', 'notes', 'opens')).toStrictEqual({
          behind: [behindOf('shop/Deployment/shadow')],
          notes: ['no workload for shop.example.com/old: it answers with a redirect.', 'Service shop / shadow: gets a copy of the requests: the route mirrors them there.'],
          opens: true,
        });
      });

      it('leads to no workload where it mirrors to nothing', () => {
        const way = storefrontWay(cluster([redirecting([])], MIRRORED));
        expect(pickWay(way, 'behind', 'notes', 'opens')).toStrictEqual({ behind: [], notes: ['no workload for shop.example.com/old: it answers with a redirect.'], opens: true });
      });
    });

    it('leads to its backends alone where the rule mirrors to nothing', () => {
      const way = storefrontWay(cluster([mirroring([backendRef('shop', 'frontend', 80)], [])], MIRRORED));
      expect(pickWay(way, 'behind', 'notes', 'anyWorkload')).toStrictEqual({ behind: [behindOf('shop/Deployment/frontend')], notes: [], anyWorkload: false });
    });

    // The Gateway reports on every reference into another namespace at once, a mirror's among them, so with two such
    // references it cannot be told which one no ReferenceGrant admits.
    it('counts a mirror in another namespace as a second reference there under a refusal', () => {
      const route = mirroring([backendRef('billing', 'invoicer', 8080)], [backendRef('partners', 'shadow', 80)], condition('False', 'RefNotPermitted'));
      expect(pickWay(storefrontWay(cluster([route], MIRRORED)), 'behind', 'notes')).toStrictEqual({
        behind: [behindOf('billing/Deployment/invoicer', false), behindOf('partners/Deployment/shadow', false)],
        notes: [
          'cannot tell which backends in other namespaces Gateway edge / public refused: netatlas does not read ReferenceGrants.',
          'Service partners / shadow: gets a copy of the requests: the route mirrors them there.',
        ],
      });
    });

    it('says a mirror that is the one reference into another namespace is not reached under a refusal', () => {
      const route = mirroring([backendRef('shop', 'frontend', 80)], [backendRef('partners', 'shadow', 80)], condition('False', 'RefNotPermitted'));
      expect(pickWay(storefrontWay(cluster([route], MIRRORED)), 'behind', 'notes')).toStrictEqual({
        behind: [behindOf('shop/Deployment/frontend')],
        notes: ['Service partners / shadow: not reached: Gateway edge / public reports that no ReferenceGrant in partners admits it.'],
      });
    });
  });

  // useDefaultGateways attaches the route to any default Gateway of the named scope, and naming a parent does not turn
  // that off, so the way through the default Gateways is there whatever parents the route also names.
  describe('a route that asks for the default Gateways', () => {
    const DEFAULT_ID = 'gateway-route/shop/HTTPRoute/storefront';
    const DEFAULT_WAY = wayIn(
      { kind: 'gateway-route', id: DEFAULT_ID, namespace: 'shop', object: 'HTTPRoute shop / storefront' },
      {
        address: ['cannot tell'],
        ports: ['cannot tell'],
        hosts: ['shop.example.com/'],
        hostsBehind: [hostBehindOf('shop.example.com/', behindOf('shop/Deployment/frontend', false))],
        from: ['any address'],
        behind: [behindOf('shop/Deployment/frontend', false)],
        notes: ['cannot tell: it asks for the default Gateways, which netatlas does not work out'],
      },
    );

    it('cannot tell where it opens where it names no parent', () => {
      expect(gatewayRouteWaysIn(cluster([storefront({ parentRefs: [], parents: [], defaultGateways: true })]), CLUSTER_DOMAIN)).toStrictEqual([DEFAULT_WAY]);
    });

    it('cannot tell where it opens where it also names a Service as its parent', () => {
      const toService = parentRef('shop', 'frontend', { group: '', kind: 'Service' });
      expect(gatewayRouteWaysIn(cluster([storefront({ parentRefs: [toService], parents: [parentStatus(toService)], defaultGateways: true })]), CLUSTER_DOMAIN)).toStrictEqual([DEFAULT_WAY]);
    });

    it('cannot tell where it opens where it also names a Gateway that did not accept it', () => {
      const ways = gatewayRouteWaysIn(cluster([storefront({ parents: [parentStatus(EDGE, condition('False', 'NotAllowedByListeners'))], defaultGateways: true })]), CLUSTER_DOMAIN);
      expect([ways.map((w) => w.id).sort(), wayById(ways, DEFAULT_ID), wayById(ways, STOREFRONT_ID).opens]).toStrictEqual([[DEFAULT_ID, STOREFRONT_ID], DEFAULT_WAY, false]);
    });
  });

  describe('a refusal of the references into other namespaces', () => {
    const OTHERS = together(SHOP, running('billing', 'invoicer'), running('payments', 'ledger'));
    const refusedTo = (...backends: readonly RouteBackendRef[]): RouteInfo => storefront({ rules: [routeRule(backends, [ROOT])], parents: [parentStatus(EDGE, ACCEPTED, condition('False', 'RefNotPermitted'))] });
    const ledgerImport = (namespace: string) => backendRef(namespace, 'ledger', 80, { group: 'multicluster.x-k8s.io', kind: 'ServiceImport' });

    // A ServiceImport of another namespace needs a ReferenceGrant too, so the refusal may be about it alone.
    it('cannot tell which was refused where a backend of another kind also lies in another namespace', () => {
      const way = storefrontWay(cluster([refusedTo(backendRef('billing', 'invoicer', 8080), ledgerImport('partners'))], OTHERS));
      expect(pickWay(way, 'behind', 'notes', 'anyWorkload')).toStrictEqual({
        behind: [behindOf('billing/Deployment/invoicer', false)],
        notes: [
          'cannot tell which backends in other namespaces Gateway edge / public refused: netatlas does not read ReferenceGrants.',
          'cannot tell: a backend is ServiceImport partners / ledger, which is no Service',
        ],
        anyWorkload: true,
      });
    });

    it('says the one Service in another namespace is not reached where the other backends lie in the route namespace', () => {
      const way = storefrontWay(cluster([refusedTo(backendRef('billing', 'invoicer', 8080), ledgerImport('shop'))], OTHERS));
      expect(pickWay(way, 'behind', 'notes')).toStrictEqual({
        behind: [],
        notes: [
          'Service billing / invoicer: not reached: Gateway edge / public reports that no ReferenceGrant in billing admits it.',
          'cannot tell: a backend is ServiceImport shop / ledger, which is no Service',
        ],
      });
    });

    it('cannot tell which was refused where two Services lie in other namespaces, and is sure of neither', () => {
      const way = storefrontWay(cluster([refusedTo(backendRef('billing', 'invoicer', 8080), backendRef('payments', 'ledger', 80))], OTHERS));
      expect(pickWay(way, 'behind', 'notes')).toStrictEqual({
        behind: [behindOf('billing/Deployment/invoicer', false), behindOf('payments/Deployment/ledger', false)],
        notes: ['cannot tell which backends in other namespaces Gateway edge / public refused: netatlas does not read ReferenceGrants.'],
      });
    });
  });

  // The listeners a route goes through, named under Ports: each must take the route by its sectionName, port, kinds,
  // namespaces and hostnames.
  describe('the listeners that take a route', () => {
    const portsOf = (listeners: readonly GatewayListener[], over: Partial<RouteInfo> = {}, clusterOver: Partial<ClusterResources> = {}) =>
      storefrontWay(cluster([storefront(over)], { gateways: [edge(listeners)], ...clusterOver })).ports;

    // An empty list of kinds names no kind of the Gateway API: a listener that lists only another group's kinds keeps
    // one. Only a listener that lists no kinds at all takes its protocol's.
    it('leaves out a listener whose list of kinds is empty', () => {
      const listeners = [
        listenerOf('none', 80, 'HTTP', { from: 'All', kinds: [] }),
        listenerOf('by-protocol', 8080, 'HTTP', { from: 'All' }),
        listenerOf('http-routes', 8081, 'HTTP', { from: 'All', kinds: ['HTTPRoute'] }),
      ];
      expect(portsOf(listeners)).toStrictEqual(['HTTP 8080', 'HTTP 8081']);
    });

    it('leaves out a listener that lists only another kind of route', () => {
      expect(portsOf([HTTP, listenerOf('grpc-only', 8080, 'HTTP', { from: 'All', kinds: ['GRPCRoute'] })])).toStrictEqual(['HTTP 80']);
    });

    it('takes only the listener on the port the parentRef names', () => {
      const onPort = parentRef('edge', 'public', { port: 8080 });
      const listeners = [HTTP, listenerOf('alt', 8080, 'HTTP', { hostname: '*.example.com', from: 'All' })];
      expect(portsOf(listeners, { parentRefs: [onPort], parents: [parentStatus(onPort, ACCEPTED, RESOLVED)] })).toStrictEqual(['HTTP 8080']);
    });

    it.each<[string, Record<string, string>, readonly string[]]>([
      ['leaves out the listeners that do not admit its namespace', {}, ['HTTP 80']],
      ['takes the listener whose selector admits the labels of its namespace', { team: 'edge' }, ['HTTP 80', 'HTTP 8081']],
    ])('%s', (_case, shopLabels, expected) => {
      const listeners = [
        HTTP,
        listenerOf('internal', 8080, 'HTTP', { from: 'Same' }),
        listenerOf('teams', 8081, 'HTTP', { from: 'Selector', selector: { matchLabels: { team: 'edge' } } }),
      ];
      expect(portsOf(listeners, {}, { namespaces: [namespaceOf('edge'), namespaceOf('shop', shopLabels)] })).toStrictEqual(expected);
    });

    it('leaves out a listener that takes none of its hostnames', () => {
      expect(portsOf([HTTP, listenerOf('net', 8443, 'HTTPS', { hostname: '*.example.net', from: 'All' })])).toStrictEqual(['HTTP 80']);
    });
  });

  // Only an accepted route takes a match first: one its Gateway did not accept is attached nowhere.
  it('does not say a route is never used behind an older route its Gateway did not accept', () => {
    const older = storefront({ createdAt: '2026-12-01T10:00:00Z', parents: [parentStatus(EDGE, condition('False', 'NotAllowedByListeners'))] });
    const newer = httpRoute('shop', 'storefront-v2', {
      parentRefs: [EDGE],
      hostnames: ['shop.example.com'],
      rules: [routeRule([backendRef('shop', 'frontend-v2', 80)], [ROOT])],
      parents: [parentStatus(EDGE, ACCEPTED, RESOLVED)],
      createdAt: '2026-12-02T10:00:00Z',
    });
    expect(pickWay(wayById(gatewayRouteWaysIn(cluster([newer, older]), CLUSTER_DOMAIN), 'gateway-route/shop/HTTPRoute/storefront-v2/edge/public'), 'behind', 'notes')).toStrictEqual({
      behind: [behindOf('shop/Deployment/frontend-v2')],
      notes: [],
    });
  });

  // One object a person can create in their own namespace must not stall every page: a route with more pairs of
  // listener, hostname and match than netatlas follows one by one (1000) is followed as a whole, its workloads not sure.
  describe('a route with many hostnames and matches', () => {
    const OPEN = listenerOf('http', 80, 'HTTP', { from: 'All' });
    const MANY = together(SHOP, running('shop', 'shadow'));
    const FRONTEND_AND_CART = [shopBackend('frontend'), shopBackend('cart')];
    const accepted = (ref: RouteParentRef = EDGE) => ({ parentRefs: [ref], parents: [parentStatus(ref, ACCEPTED, RESOLVED)] });
    /** The HTTPRoute shop/big on edge/public with `hosts` hostnames and `rules` rules of `matches` matches. */
    const big = (hosts: number, rules: number, matches: number, over: Partial<RouteInfo> = {}): RouteInfo =>
      httpRoute('shop', 'big', { hostnames: hostnamesOf(hosts), rules: manyRules(rules, matches, FRONTEND_AND_CART), ...accepted(), ...over });
    /** The HTTPRoute shop/other for h0.example.com, sending every path to cart-v2. */
    const other = (ref: RouteParentRef = EDGE): RouteInfo => httpRoute('shop', 'other', { hostnames: ['h0.example.com'], rules: [routeRule([shopBackend('cart-v2')], [ROOT])], ...accepted(ref) });
    const ways = (routes: readonly RouteInfo[], listeners: readonly GatewayListener[] = [OPEN]) => gatewayRouteWaysIn(cluster(routes, { ...MANY, gateways: [edge(listeners)] }), CLUSTER_DOMAIN);
    const BIG_ID = 'gateway-route/shop/HTTPRoute/big/edge/public';
    const OTHER_ID = 'gateway-route/shop/HTTPRoute/other/edge/public';

    it('follows a route of 1000 pairs one by one', () => {
      expect(pickWay(wayById(ways([big(10, 10, 10)]), BIG_ID), 'hosts', 'behind', 'notes')).toStrictEqual({
        hosts: manyLines(hostnamesOf(10), 10, 10),
        behind: [behindOf('shop/Deployment/cart'), behindOf('shop/Deployment/frontend')],
        notes: [],
      });
    });

    it('lists the hostnames of a route of 1001 pairs with no paths, and is sure of none of its workloads', () => {
      expect(pickWay(wayById(ways([big(7, 11, 13)]), BIG_ID), 'hosts', 'behind', 'notes', 'anyWorkload')).toStrictEqual({
        hosts: hostnamesOf(7),
        behind: [behindOf('shop/Deployment/cart', false), behindOf('shop/Deployment/frontend', false)],
        notes: ['cannot tell which of its rules are used: it combines 1001 hosts and matches, more than netatlas follows one by one (1000).'],
        anyWorkload: false,
      });
    });

    // A route not followed one by one writes no note per backend or mirror: the one note says why.
    it('puts the workload of a mirror of such a route behind it, not sure, with the one note', () => {
      const [first, ...rest] = manyRules(11, 13, FRONTEND_AND_CART);
      const route = big(7, 11, 13, { rules: [{ ...(first as RouteRule), mirrors: [shopBackend('shadow')] }, ...rest] });
      expect(pickWay(wayById(ways([route]), BIG_ID), 'behind', 'notes')).toStrictEqual({
        behind: [behindOf('shop/Deployment/cart', false), behindOf('shop/Deployment/frontend', false), behindOf('shop/Deployment/shadow', false)],
        notes: ['cannot tell which of its rules are used: it combines 1001 hosts and matches, more than netatlas follows one by one (1000).'],
      });
    });

    // A backend that is no Service may lead to a workload netatlas cannot name, followed one by one or not.
    it('may lead to a workload netatlas cannot name where such a route has a backend that is no Service', () => {
      const [first, ...rest] = manyRules(11, 13, FRONTEND_AND_CART);
      const ledger = backendRef('shop', 'ledger', 80, { group: 'multicluster.x-k8s.io', kind: 'ServiceImport' });
      const route = big(7, 11, 13, { rules: [{ ...(first as RouteRule), backendRefs: [ledger] }, ...rest] });
      expect(pickWay(wayById(ways([route]), BIG_ID), 'behind', 'notes', 'anyWorkload')).toStrictEqual({
        behind: [behindOf('shop/Deployment/cart', false), behindOf('shop/Deployment/frontend', false)],
        notes: ['cannot tell which of its rules are used: it combines 1001 hosts and matches, more than netatlas follows one by one (1000).'],
        anyWorkload: true,
      });
    });

    it('is not sure of the workloads of another route that shares a hostname with such a route on the same listener', () => {
      expect(pickWay(wayById(ways([big(7, 11, 13), other()]), OTHER_ID), 'behind', 'notes')).toStrictEqual({
        behind: [behindOf('shop/Deployment/cart-v2', false)],
        notes: ['cannot tell whether HTTPRoute shop / big takes h0.example.com first: it has more hosts and matches than netatlas follows one by one.'],
      });
    });

    it('is sure of the workloads of another route with that hostname on another listener', () => {
      const onHttp = parentRef('edge', 'public', { sectionName: 'http' });
      const onAlt = parentRef('edge', 'public', { sectionName: 'alt' });
      const all = ways([big(7, 11, 13, accepted(onHttp)), other(onAlt)], [OPEN, listenerOf('alt', 8080, 'HTTP', { from: 'All' })]);
      expect(pickWay(wayById(all, OTHER_ID), 'behind', 'notes')).toStrictEqual({ behind: [behindOf('shop/Deployment/cart-v2')], notes: [] });
    });

    // The most the Gateway API's types allow is far more: 64 listeners, 16 hostnames and 128 matches in one route.
    it('lists the hostnames of a route of 16 hostnames and 64 matches on a Gateway of 16 listeners', () => {
      const listeners = Array.from({ length: 16 }, (_, i) => listenerOf(`l${i}`, 8000 + i, 'HTTP'));
      const gw = parentRef('tenant', 'gw');
      const route = httpRoute('tenant', 'route', {
        hostnames: hostnamesOf(16),
        rules: manyRules(8, 8, [backendRef('tenant', 'svc', 80)]),
        parentRefs: [gw],
        parents: [parentStatus(gw, ACCEPTED, RESOLVED)],
      });
      const r = exposureResources({ ...running('tenant', 'svc'), gateways: [gatewayOf('tenant', 'gw', listeners)], gatewayClasses: [ISTIO_GATEWAY_CLASS], routes: routesOf([route]) });
      expect(gatewayRouteWaysIn(r, CLUSTER_DOMAIN)).toStrictEqual([
        wayIn(
          { kind: 'gateway-route', id: 'gateway-route/tenant/HTTPRoute/route/tenant/gw', namespace: 'tenant', object: 'HTTPRoute tenant / route on Gateway tenant / gw' },
          {
            address: ['203.0.113.10, public address'],
            ports: Array.from({ length: 16 }, (_, i) => `HTTP ${8000 + i}`),
            hosts: hostnamesOf(16),
            hostsBehind: hostnamesOf(16).map((host) => hostBehindOf(host, behindOf('tenant/Deployment/svc', false))),
            from: ['any address'],
            behind: [behindOf('tenant/Deployment/svc', false)],
            notes: ['cannot tell which of its rules are used: it combines 16384 hosts and matches, more than netatlas follows one by one (1000).'],
          },
        ),
      ]);
    });
  });
});

// Each host and path names the workloads its own requests reach, so a workload's ways in can be listed one per host
// and path, not one per route.
describe('gatewayRouteWaysIn: which workloads each host and path leads to', () => {
  const ROOT_PATH = pathMatch('PathPrefix', '/');
  const accepted = { parentRefs: [EDGE], parents: [parentStatus(EDGE, ACCEPTED, RESOLVED)] };
  const STOREFRONT_ID = 'gateway-route/shop/HTTPRoute/storefront/edge/public';
  /** The accepted HTTPRoute shop/storefront on edge/public for shop.example.com with these rules. */
  const storefrontRules = (...rules: readonly RouteRule[]): RouteInfo => httpRoute('shop', 'storefront', { hostnames: ['shop.example.com'], rules, ...accepted });
  /** The Services of shop, a, b and shadow among them, each with one running pod. */
  const SERVICES = running('shop', 'a', 'b', 'frontend', 'frontend-v2', 'frontend-canary', 'cart', 'cart-v2', 'shadow', 'db', 'postgres');
  const cluster = (routes: readonly RouteInfo[], over: Partial<ClusterResources> = {}): ClusterResources =>
    exposureResources({ ...SERVICES, gateways: [edge()], gatewayClasses: [ISTIO_GATEWAY_CLASS], routes: routesOf(routes), ...over });
  const shopWorkload = (name: string, sure = true) => behindOf(`shop/Deployment/${name}`, sure);
  const linesOf = (route: RouteInfo, id = STOREFRONT_ID, over: Partial<ClusterResources> = {}) => hostLinesOf(wayById(gatewayRouteWaysIn(cluster([route], over), CLUSTER_DOMAIN), id));

  it('names for each path the workload of its own rule', () => {
    const route = storefrontRules(routeRule([backendRef('shop', 'a', 80)], [pathMatch('PathPrefix', '/a')]), routeRule([backendRef('shop', 'b', 80)], [pathMatch('PathPrefix', '/b')]));
    expect(linesOf(route)).toStrictEqual([hostBehindOf('shop.example.com/a', shopWorkload('a')), hostBehindOf('shop.example.com/b', shopWorkload('b'))]);
  });

  it('names no workload for the host and path of a route an older route takes first', () => {
    const older = storefrontRules(routeRule([backendRef('shop', 'frontend', 80)], [ROOT_PATH]));
    const newer = httpRoute('shop', 'storefront-v2', { hostnames: ['shop.example.com'], rules: [routeRule([backendRef('shop', 'frontend-v2', 80)], [ROOT_PATH])], ...accepted, createdAt: '2026-12-02T10:00:00Z' });
    const ways = gatewayRouteWaysIn(cluster([newer, { ...older, createdAt: '2026-12-01T10:00:00Z' }]), CLUSTER_DOMAIN);
    expect(hostLinesOf(wayById(ways, 'gateway-route/shop/HTTPRoute/storefront-v2/edge/public'))).toStrictEqual([hostBehindOf('shop.example.com/')]);
  });

  // The later rule's match that an earlier rule takes adds nothing to that host and path; its other match still leads on.
  it('names on a host and path only the workload of the earlier rule that takes it', () => {
    const route = storefrontRules(
      routeRule([backendRef('shop', 'cart', 8080)], [pathMatch('PathPrefix', '/cart')]),
      routeRule([backendRef('shop', 'cart-v2', 8080)], [pathMatch('PathPrefix', '/cart'), pathMatch('PathPrefix', '/checkout')]),
    );
    expect(linesOf(route)).toStrictEqual([hostBehindOf('shop.example.com/cart', shopWorkload('cart')), hostBehindOf('shop.example.com/checkout', shopWorkload('cart-v2'))]);
  });

  it('names only the workload of its mirror for a rule that answers with a redirect', () => {
    const route = storefrontRules(
      routeRule([backendRef('shop', 'frontend', 80)], [pathMatch('PathPrefix', '/old')], { redirect: true, mirrors: [backendRef('shop', 'shadow', 80)] }),
      routeRule([backendRef('shop', 'cart', 8080)], [pathMatch('PathPrefix', '/cart')]),
    );
    expect(linesOf(route)).toStrictEqual([hostBehindOf('shop.example.com/old', shopWorkload('shadow')), hostBehindOf('shop.example.com/cart', shopWorkload('cart'))]);
  });

  it('names no workload of a backend of weight 0', () => {
    const route = storefrontRules(routeRule([backendRef('shop', 'frontend', 80), backendRef('shop', 'frontend-canary', 80, { weight: 0 })], [ROOT_PATH]));
    expect(linesOf(route)).toStrictEqual([hostBehindOf('shop.example.com/', shopWorkload('frontend'))]);
  });

  it('names the workload of a rule matched only by a regular expression, not sure of it', () => {
    const route = storefrontRules(routeRule([backendRef('shop', 'frontend', 80)], [pathMatch('RegularExpression', '^/v[0-9]+/')]));
    expect(linesOf(route)).toStrictEqual([hostBehindOf('shop.example.com, paths matching a regular expression', shopWorkload('frontend', false))]);
  });

  it('names every backend of a TLSRoute on each of its hostnames', () => {
    const tls = parentRef('edge', 'public', { sectionName: 'tls' });
    const route = routeOf('TLSRoute', 'shop', 'db', {
      parentRefs: [tls],
      hostnames: ['db.example.com', 'replica.example.com'],
      rules: [routeRule([backendRef('shop', 'db', 5432), backendRef('shop', 'postgres', 5432)])],
      parents: [parentStatus(tls, ACCEPTED, RESOLVED)],
    });
    const gateways = [edge([HTTP, listenerOf('tls', 443, 'TLS', { from: 'All' })])];
    expect(linesOf(route, 'gateway-route/shop/TLSRoute/db/edge/public', { gateways })).toStrictEqual([
      hostBehindOf('db.example.com (TLS)', shopWorkload('db'), shopWorkload('postgres')),
      hostBehindOf('replica.example.com (TLS)', shopWorkload('db'), shopWorkload('postgres')),
    ]);
  });

  // A route of 1001 pairs is not followed one by one, so each of its hostnames may lead to any of its workloads.
  it('names every workload of a route too large to follow one by one on each hostname, sure of none', () => {
    const route = httpRoute('shop', 'big', { hostnames: hostnamesOf(7), rules: manyRules(11, 13, [shopBackend('frontend'), shopBackend('cart')]), ...accepted });
    expect(linesOf(route, 'gateway-route/shop/HTTPRoute/big/edge/public', { gateways: [edge([listenerOf('http', 80, 'HTTP', { from: 'All' })])] })).toStrictEqual(
      hostnamesOf(7).map((host) => hostBehindOf(host, shopWorkload('cart', false), shopWorkload('frontend', false))),
    );
  });

  // The routes of the rows of this file in one cluster, on one Gateway with a listener of each protocol.
  it('gives every way one entry per host and path, in the order of its hosts and paths', () => {
    const tls = parentRef('edge', 'public', { sectionName: 'tls' });
    const tcp = parentRef('edge', 'public', { sectionName: 'postgres' });
    const grpc = parentRef('edge', 'public', { sectionName: 'grpc' });
    const tenants = parentRef('edge', 'tenants', { kind: 'ListenerSet' });
    const gone = parentRef('edge', 'gone');
    const toRoot = (name: string) => [routeRule([backendRef('shop', name, 80)], [ROOT_PATH])];
    const routes = [
      storefrontRules(...toRoot('frontend'), routeRule([backendRef('shop', 'cart', 8080)], [pathMatch('Exact', '/cart'), pathMatch('RegularExpression', '^/v[0-9]+/')])),
      httpRoute('shop', 'storefront-v2', { hostnames: ['shop.example.com', 'beta.example.com'], rules: toRoot('frontend-v2'), ...accepted, createdAt: '2026-12-02T10:00:00Z' }),
      httpRoute('shop', 'old', { hostnames: ['old.example.com'], rules: [routeRule([], [pathMatch('PathPrefix', '/old')], { redirect: true, mirrors: [backendRef('shop', 'shadow', 80)] })], ...accepted }),
      httpRoute('shop', 'refused', { hostnames: ['refused.example.com'], rules: toRoot('cart'), parentRefs: [EDGE], parents: [parentStatus(EDGE, condition('False', 'NotAllowedByListeners'))] }),
      httpRoute('shop', 'lost', { hostnames: ['lost.example.com'], rules: toRoot('cart'), parentRefs: [gone], parents: [] }),
      httpRoute('shop', 'tenant', { hostnames: ['tenant.example.com'], rules: toRoot('cart'), parentRefs: [tenants], parents: [parentStatus(tenants, ACCEPTED, RESOLVED)] }),
      httpRoute('shop', 'default', { hostnames: ['default.example.com'], rules: toRoot('cart'), defaultGateways: true }),
      httpRoute('shop', 'big', { hostnames: hostnamesOf(7), rules: manyRules(11, 13, [shopBackend('frontend'), shopBackend('cart')]), ...accepted }),
      routeOf('GRPCRoute', 'shop', 'cart-api', { parentRefs: [grpc], rules: [routeRule([backendRef('shop', 'cart', 9090)], [grpcMatch('shop.Cart', 'Get'), grpcMatch()])], parents: [parentStatus(grpc, ACCEPTED, RESOLVED)] }),
      routeOf('TLSRoute', 'shop', 'db', { parentRefs: [tls], hostnames: ['db.example.com'], rules: [routeRule([backendRef('shop', 'db', 5432)])], parents: [parentStatus(tls, ACCEPTED, RESOLVED)] }),
      routeOf('TCPRoute', 'shop', 'postgres', { parentRefs: [tcp], rules: [routeRule([backendRef('shop', 'postgres', 5432)])], parents: [parentStatus(tcp, ACCEPTED, RESOLVED)] }),
    ];
    const listeners = [
      listenerOf('http', 80, 'HTTP', { from: 'All' }),
      listenerOf('grpc', 443, 'HTTPS', { hostname: 'api.example.com', from: 'All' }),
      listenerOf('tls', 8443, 'TLS', { from: 'All' }),
      listenerOf('postgres', 5432, 'TCP', { from: 'All' }),
    ];
    const ways = gatewayRouteWaysIn(cluster(routes, { gateways: [edge(listeners)] }), CLUSTER_DOMAIN);
    expect([ways.length, waysWhoseHostsDiffer(ways)]).toStrictEqual([11, []]);
  });
});

// A route's line is reached on the listeners its use is on, so a TCP listener of the same Gateway adds nothing to an
// HTTP route's line. The address is the Gateway's, which every listener shares.
describe('gatewayRouteWaysIn: the ports of each line', () => {
  const ROOT_PATH = pathMatch('PathPrefix', '/');
  const onListener = (sectionName: string) => parentRef('edge', 'public', { sectionName });
  const acceptedOn = (...refs: readonly RouteParentRef[]) => ({ parentRefs: refs, parents: refs.map((ref) => parentStatus(ref, ACCEPTED, RESOLVED)) });

  /** A cluster with the Gateway edge/public and these listeners, the Services of shop and these routes. */
  const linesThrough = (listeners: readonly GatewayListener[], routes: readonly RouteInfo[], workload: string) =>
    linesTo(waysIn(gatewayRouteWaysIn(cluster(routes, { gateways: [edge(listeners)] }), CLUSTER_DOMAIN)), `shop/Deployment/${workload}`).map((l) => [l.host, l.address, l.ports]);

  const AT_EDGE = ['198.51.100.24, public address'];

  it("gives an HTTPRoute's line the HTTP listener it is on, and a TCPRoute's line with no host the TCP listener", () => {
    const listeners = [listenerOf('http', 80, 'HTTP', { from: 'All' }), listenerOf('postgres', 5432, 'TCP', { from: 'All' })];
    const web = httpRoute('shop', 'web', { rules: [routeRule([backendRef('shop', 'frontend', 80)], [ROOT_PATH])], ...acceptedOn(onListener('http')) });
    const postgres = routeOf('TCPRoute', 'shop', 'postgres', { rules: [routeRule([backendRef('shop', 'postgres', 5432)])], ...acceptedOn(onListener('postgres')) });
    expect([linesThrough(listeners, [web, postgres], 'frontend'), linesThrough(listeners, [web, postgres], 'postgres')]).toStrictEqual([
      [['any host, /', AT_EDGE, ['HTTP 80']]],
      [[null, AT_EDGE, ['TCP 5432']]],
    ]);
  });

  it('gives a line written on two listeners the ports of both, in the order of the listeners', () => {
    const listeners = [listenerOf('http', 80, 'HTTP', { from: 'All' }), listenerOf('alt', 8080, 'HTTP', { from: 'All' })];
    const route = httpRoute('shop', 'storefront', {
      hostnames: ['shop.example.com'],
      rules: [routeRule([backendRef('shop', 'frontend', 80)], [ROOT_PATH])],
      ...acceptedOn(onListener('http'), onListener('alt')),
    });
    expect(linesThrough(listeners, [route], 'frontend')).toStrictEqual([['shop.example.com/', AT_EDGE, ['HTTP 80', 'HTTP 8080']]]);
  });
});

// A Gateway's lines are the lines of its routes as they are written: netatlas does not weigh whether anything outside the
// cluster carries a listener's port, so a listener that no load balancer, node port or external IP reaches still shows its
// route's line, and the workload behind the route its line.
describe('gatewayRouteWaysIn: a listener whose port nothing outside the cluster carries', () => {
  const WEB = 'shop/Deployment/frontend';
  const AT_CLUSTER_IP = ['10.96.0.50, private address'];
  const AT_BALANCER = ['203.0.113.7, public address'];

  /** The Service of the Gateway's pods: labelled with the Gateway's name, a ClusterIP one naming these ports; the address the lines show is the one the Gateway's status gives. */
  const gatewayService = (...ports: readonly number[]) =>
    serviceOf('edge', 'public-istio', { app: 'public-istio' }, { labels: { 'gateway.networking.k8s.io/gateway-name': 'public' }, ports: ports.map((port) => servicePort(port, { targetPort: port })) });

  /** The lines of frontend through the storefront route on edge/public, as the cluster lists them: host, address and ports. */
  const linesOfFrontend = (listeners: readonly GatewayListener[], over: Partial<ClusterResources>, addresses: readonly string[] = ['10.96.0.50']) => {
    const r = cluster([storefront()], { ...SHOP, gateways: [edge(listeners, { addresses })], pods: [...SHOP.pods, workloadPod('edge', 'public-istio')], ...over });
    return linesTo(waysWorkedOut(r, CLUSTER_DOMAIN), WEB).map((l) => [l.host, l.address, l.ports]);
  };

  const http = listenerOf('http', 80, 'HTTP', { from: 'All' });
  const https = listenerOf('https', 443, 'HTTPS', { from: 'All' });

  it('keeps the line of a Gateway of Istio\'s class whose Service is a ClusterIP one that names the listener port', () => {
    expect(linesOfFrontend([http], { services: [...SHOP.services, gatewayService(80)] })).toStrictEqual([['shop.example.com/', AT_CLUSTER_IP, ['HTTP 80']]]);
  });

  it('keeps the line of a Gateway of another controller the same way', () => {
    const over = { services: [...SHOP.services, gatewayService(80)], gatewayClasses: [gatewayClassOf('example', 'example.com/gateway')] };
    const r = cluster([storefront()], { ...SHOP, ...over, gateways: [edge([http], { className: 'example', addresses: ['10.96.0.50'] })], pods: [...SHOP.pods, workloadPod('edge', 'public-istio')] });
    expect(linesTo(waysWorkedOut(r, CLUSTER_DOMAIN), WEB).map((l) => [l.host, l.address, l.ports])).toStrictEqual([['shop.example.com/', AT_CLUSTER_IP, ['HTTP 80']]]);
  });

  it('keeps the port of each listener in the line where a load balancer carries one of two', () => {
    const balancer = serviceOf('edge', 'public-lb', { app: 'public-istio' }, { type: 'LoadBalancer', ports: [servicePort(443, { targetPort: 443 })], loadBalancerIngress: ['203.0.113.7'] });
    expect(linesOfFrontend([http, https], { services: [...SHOP.services, gatewayService(80, 443), balancer] }, ['203.0.113.7'])).toStrictEqual([['shop.example.com/', AT_BALANCER, ['HTTP 80', 'HTTPS 443']]]);
  });
});

// The examples the Gateway API gives for an HTTPRoute's hostnames, with a listener's hostname beside the route's.
describe('routeHosts', () => {
  it.each<[string | undefined, readonly string[], readonly string[] | null]>([
    ['test.example.com', [], ['test.example.com']],
    ['test.example.com', ['*.example.com'], ['test.example.com']],
    ['*.example.com', [], ['*.example.com']],
    ['*.example.com', ['test.example.com', 'test.example.net'], ['test.example.com']],
    ['*.example.com', ['foo.test.example.com'], ['foo.test.example.com']],
    ['*.example.com', ['example.com'], null],
    ['*.example.com', ['test.example.net'], null],
    [undefined, [], []],
    [undefined, ['a.example.com'], ['a.example.com']],
    ['*.example.com', ['*.test.example.com'], ['*.test.example.com']],
  ])('a listener for %s takes of the route hostnames %j: %j', (listener, route, expected) => {
    expect(routeHosts(listener, route)).toStrictEqual(expected);
  });
});
