// The ways in that the page rows of the Exposure page, the Ways in column and the Ways in tab read, written out as the
// rules give them, so a page row depends on the page's own rules and not on how each kind of way in is worked out.
import type { WayIn, WaysIn } from '../exposure-types';
import type { ClusterResources, ClusterSnapshot } from '../types';
import { PROD } from './clusters';
import { behindOf, exposureResources, hostBehindOf, namespaceOf, wayIn, waysIn, workloadPod } from './exposure';

/** A cluster named `c` as the pages read it, holding these resources and reachable. */
export const snapshotOf = (resources: ClusterResources, over: Partial<ClusterSnapshot> = {}): ClusterSnapshot => ({ ...PROD, name: 'c', resources, ...over });

/** The ways in of a cluster that has none and where netatlas read every kind. */
export const NO_WAYS: WaysIn = waysIn([]);

/** The line for Ingresses that netatlas's role may not read. */
export const INGRESSES_REFUSED_LINE = "Cannot read Ingresses: netatlas's role does not allow it.";

/** A cluster with none of its ways in, where netatlas may not read Ingresses. */
export const NO_WAYS_INGRESSES_REFUSED: WaysIn = waysIn([], { unread: [INGRESSES_REFUSED_LINE], grant: true, unsure: true });

/**
 * The Ingress `shop/storefront`, served by nginx at `lb-7f3a.example.net`, sending `shop.example.com/` to frontend and
 * `shop.example.com/cart` to cart, each Service with one running pod.
 */
export const STOREFRONT_INGRESS: WayIn = wayIn(
  { kind: 'ingress', id: 'ingress/shop/storefront', namespace: 'shop', object: 'Ingress shop / storefront' },
  {
    address: ['lb-7f3a.example.net, a name netatlas does not resolve'],
    ports: ['HTTP 80'],
    hosts: ['shop.example.com/', 'shop.example.com/cart'],
    hostsBehind: [hostBehindOf('shop.example.com/', behindOf('shop/Deployment/frontend')), hostBehindOf('shop.example.com/cart', behindOf('shop/Deployment/cart'))],
    from: ['any address'],
    behind: [behindOf('shop/Deployment/cart'), behindOf('shop/Deployment/frontend')],
  },
);

/**
 * The HTTPRoute `edge/invoices` on the Gateway `edge/public`, sending to the Service `billing/invoicer` in another
 * namespace with no ResolvedRefs in its status, so whether a ReferenceGrant admits it is not known.
 */
export const INVOICES_ROUTE: WayIn = wayIn(
  { kind: 'gateway-route', id: 'gateway-route/edge/HTTPRoute/invoices/edge/public', namespace: 'edge', object: 'HTTPRoute edge / invoices on Gateway edge / public' },
  {
    address: ['198.51.100.24, public address'],
    ports: ['HTTP 80'],
    from: ['any address'],
    behind: [behindOf('billing/Deployment/invoicer', false)],
    notes: ['Service billing / invoicer: allowed only where a ReferenceGrant in billing admits it, which netatlas does not read'],
  },
);

/** The workloads the storefront Ingress and the invoices route lead to, one running pod each, with no policy. */
export const STOREFRONT_RESOURCES: ClusterResources = exposureResources({
  namespaces: [namespaceOf('billing'), namespaceOf('edge'), namespaceOf('shop')],
  pods: [workloadPod('billing', 'invoicer'), workloadPod('shop', 'cart'), workloadPod('shop', 'frontend')],
});

/**
 * A cluster whose workloads are each counted differently: web behind two ways netatlas is sure of; cart behind the same
 * two and a third it is not sure of; frontend behind only that third, a route no controller has written a status for;
 * api behind none.
 */
export const COUNTED_RESOURCES: ClusterResources = exposureResources({
  namespaces: [namespaceOf('payments'), namespaceOf('shop')],
  pods: [workloadPod('payments', 'api'), workloadPod('shop', 'cart'), workloadPod('shop', 'frontend'), workloadPod('shop', 'web')],
});

const sureToWebAndCart = { from: ['any address'], behind: [behindOf('shop/Deployment/cart'), behindOf('shop/Deployment/web')] };

/** The ways in of `COUNTED_RESOURCES`. */
export const COUNTED_WAYS: WaysIn = waysIn([
  wayIn({ kind: 'load-balancer', id: 'load-balancer/shop/web', namespace: 'shop', object: 'Service shop / web' }, { address: ['10.0.0.7, private address'], ports: ['TCP 443'], ...sureToWebAndCart }),
  wayIn({ kind: 'node-port', id: 'node-port/shop/web', namespace: 'shop', object: 'Service shop / web' }, { address: ["every node's address, port 31443"], ports: ['TCP 31443'], ...sureToWebAndCart }),
  wayIn(
    { kind: 'gateway-route', id: 'gateway-route/shop/HTTPRoute/storefront/edge/public', namespace: 'shop', object: 'HTTPRoute shop / storefront on Gateway edge / public' },
    {
      address: ['198.51.100.24, public address'],
      ports: ['HTTP 80'],
      hosts: ['shop.example.com/'],
      hostsBehind: [hostBehindOf('shop.example.com/', behindOf('shop/Deployment/cart', false), behindOf('shop/Deployment/frontend', false))],
      from: ['any address'],
      behind: [behindOf('shop/Deployment/cart', false), behindOf('shop/Deployment/frontend', false)],
      notes: ['cannot tell whether Gateway edge / public accepted it: no controller has written its status.'],
    },
  ),
]);
