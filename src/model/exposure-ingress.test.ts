import { describe, expect, it } from 'vitest';
import { linesTo, waysIn as waysWorkedOut } from './exposure';
import { ingressWaysIn } from './exposure-ingress';
import {
  behindOf,
  exposureResources,
  hostBehindOf,
  hostLinesOf,
  ingressClassOf,
  ingressOf,
  ingressPath,
  ingressRule,
  ingressService,
  refused,
  wayIn,
  waysIn,
  waysWhoseHostsDiffer,
  workloadPod,
} from './fixtures/exposure';
import { CLUSTER_DOMAIN } from './fixtures/exposure-gateway-cases';
import { pickWay, running, wayById } from './fixtures/exposure-routes';
import type { ClusterResources, IngressInfo, IngressRuleInfo } from './types';

// An Ingress is followed as Kubernetes' Ingress reference (networking.k8s.io/v1) defines it: each rule's host and paths
// to its backend Services, the default backend for every request no rule takes, and a class that picks its controller.
// What a controller does with a path of type ImplementationSpecific, or with a rule that names no path, is up to that
// controller, so netatlas says so instead of naming a workload.

const NGINX = ingressClassOf('nginx', 'k8s.io/ingress-nginx');

const FRONTEND = ingressService('frontend', 80);
const CART = ingressService('cart', 8080);

/** The rule for shop.example.com that sends `/` to frontend and `/cart` to cart, both of type Prefix. */
const STOREFRONT_RULE = ingressRule('shop.example.com', [ingressPath('/', FRONTEND), ingressPath('/cart', CART)]);

/** The Ingress shop/storefront of class nginx at lb-7f3a.example.net with the storefront rule, and `over` over that. */
const storefront = (over: Partial<IngressInfo> = {}): IngressInfo =>
  ingressOf('shop', 'storefront', [STOREFRONT_RULE], { className: 'nginx', addresses: ['lb-7f3a.example.net'], ...over });

/** The storefront with these rules in place of its own. */
const storefrontWith = (rules: readonly IngressRuleInfo[], over: Partial<IngressInfo> = {}): IngressInfo => storefront({ rules, ...over });

/** A cluster with this Ingress, the IngressClass nginx, and the Services frontend and cart of shop with one running pod each. */
const cluster = (ingress: IngressInfo, over: Partial<ClusterResources> = {}): ClusterResources =>
  exposureResources({ ...running('shop', 'frontend', 'cart'), ingressClasses: [NGINX], ingresses: [ingress], ...over });

const storefrontWay = (r: ClusterResources) => wayById(ingressWaysIn(r, CLUSTER_DOMAIN), 'ingress/shop/storefront');

describe('ingressWaysIn', () => {
  it('follows each host and path of an Ingress to the workload behind its Service', () => {
    expect(ingressWaysIn(cluster(storefront()), CLUSTER_DOMAIN)).toStrictEqual([
      wayIn(
        { kind: 'ingress', id: 'ingress/shop/storefront', namespace: 'shop', object: 'Ingress shop / storefront' },
        {
          address: ['lb-7f3a.example.net, a name netatlas does not resolve'],
          ports: ['HTTP 80'],
          hosts: ['shop.example.com/', 'shop.example.com/cart'],
          hostsBehind: [hostBehindOf('shop.example.com/', behindOf('shop/Deployment/frontend')), hostBehindOf('shop.example.com/cart', behindOf('shop/Deployment/cart'))],
          from: ['any address'],
          behind: [behindOf('shop/Deployment/cart'), behindOf('shop/Deployment/frontend')],
          notes: [],
          opens: true,
        },
      ),
    ]);
  });

  it('adds HTTPS 443 for an Ingress with TLS', () => {
    expect(storefrontWay(cluster(storefront({ tlsHosts: ['shop.example.com'] }))).ports).toStrictEqual(['HTTP 80', 'HTTPS 443']);
  });

  it('says an Ingress with no address in its status has no address yet', () => {
    expect(storefrontWay(cluster(storefront({ addresses: [] }))).address).toStrictEqual(['no address yet']);
  });

  it('marks a path of type Exact as exact', () => {
    const ingress = storefrontWith([ingressRule('shop.example.com', [ingressPath('/', FRONTEND), ingressPath('/cart', CART, 'Exact')])]);
    expect(storefrontWay(cluster(ingress)).hosts).toStrictEqual(['shop.example.com/', 'shop.example.com/cart (exact)']);
  });

  // Kubernetes leaves the matching of an ImplementationSpecific path to the IngressClass, so netatlas cannot say what it takes.
  it('says a path of type ImplementationSpecific is read as its controller reads it', () => {
    const ingress = storefrontWith([ingressRule('shop.example.com', [ingressPath('/', FRONTEND), ingressPath('/cart', CART, 'ImplementationSpecific')])]);
    expect(storefrontWay(cluster(ingress)).hosts).toStrictEqual(['shop.example.com/', 'shop.example.com/cart (as its controller reads it)']);
  });

  it('writes a rule without a host as one for any host', () => {
    const ingress = storefrontWith([ingressRule(undefined, [ingressPath('/cart', CART)])]);
    expect(storefrontWay(cluster(ingress)).hosts).toStrictEqual(['any host, /cart']);
  });

  it('follows the default backend of an Ingress with no rule for any host or path', () => {
    const ingress = storefrontWith([], { defaultBackend: FRONTEND });
    expect(pickWay(storefrontWay(cluster(ingress)), 'hosts', 'behind')).toStrictEqual({ hosts: ['any host or path'], behind: [behindOf('shop/Deployment/frontend')] });
  });

  it('cannot tell where a backend that is no Service leads', () => {
    const ingress = storefrontWith([ingressRule('shop.example.com', [ingressPath('/static', { resource: 'StorageBucket static-assets' })])]);
    expect(pickWay(storefrontWay(cluster(ingress)), 'notes', 'anyWorkload')).toStrictEqual({
      notes: ['cannot tell: a backend is StorageBucket static-assets, which is no Service'],
      anyWorkload: true,
    });
  });

  it('notes a class that is no IngressClass of the cluster, and still lists the way in', () => {
    const way = storefrontWay(cluster(storefront({ className: 'missing' })));
    expect(pickWay(way, 'notes', 'opens')).toStrictEqual({
      notes: ['Its class missing is no IngressClass of this cluster, so maybe no controller serves it.'],
      opens: true,
    });
  });

  it('notes an Ingress that names no class where no IngressClass is the default', () => {
    const way = storefrontWay(cluster(storefront({ className: undefined })));
    expect(way.notes).toStrictEqual(['It names no class and no IngressClass is the default, so which controller serves it, if any, is up to the controllers.']);
  });

  it('has no note on an Ingress that names no class where an IngressClass is the default', () => {
    const way = storefrontWay(cluster(storefront({ className: undefined }), { ingressClasses: [ingressClassOf('nginx', 'k8s.io/ingress-nginx', true)] }));
    expect(way.notes).toStrictEqual([]);
  });

  // A rule with no http names no path, and Kubernetes leaves what happens to its host's requests to the controller.
  it('cannot tell where the requests of a rule that names no path go', () => {
    const way = storefrontWay(cluster(storefrontWith([ingressRule('shop.example.com', null)])));
    expect(pickWay(way, 'hosts', 'notes', 'anyWorkload')).toStrictEqual({
      hosts: ['shop.example.com, any path'],
      notes: ['cannot tell: its rule for shop.example.com names no path, so its controller decides where requests go'],
      anyWorkload: true,
    });
  });

  it('writes a rule with neither a host nor a path as any host and any path', () => {
    expect(storefrontWay(cluster(storefrontWith([ingressRule(undefined, null)]))).hosts).toStrictEqual(['any host, any path']);
  });

  it('names the Service whose selector matches no running pod in its note', () => {
    const way = storefrontWay(cluster(storefront(), { pods: [workloadPod('shop', 'frontend')] }));
    expect(way.notes).toStrictEqual(['Service shop / cart: no running pod']);
  });

  // Unread IngressClasses could hold the class it names, so the way says nothing of its class: the cluster's line does.
  it('has no note on its class where netatlas may not read IngressClasses', () => {
    const way = storefrontWay(cluster(storefront(), { ingressClasses: [], readErrors: refused('ingressclasses') }));
    expect(pickWay(way, 'notes', 'anyWorkload')).toStrictEqual({ notes: [], anyWorkload: false });
  });

  it('may lead to a workload netatlas cannot name where the workloads of its Service cannot be followed', () => {
    const way = storefrontWay(cluster(storefront(), { readErrors: refused('pods') }));
    expect(pickWay(way, 'behind', 'notes', 'anyWorkload')).toStrictEqual({
      behind: [],
      notes: ["Service shop / frontend: cannot tell: netatlas's role may not read Pods", "Service shop / cart: cannot tell: netatlas's role may not read Pods"],
      anyWorkload: true,
    });
  });

  it('gives no way in where netatlas may not read Ingresses', () => {
    expect(ingressWaysIn(cluster(storefront(), { ingresses: [], readErrors: refused('ingresses') }), CLUSTER_DOMAIN)).toStrictEqual([]);
  });

  // Each host and path names the workloads its own requests reach, so a workload's ways in can be listed one per host
  // and path, not one per Ingress.
  describe('which workloads each host and path leads to', () => {
    it('names for each path the workload behind its own Service', () => {
      expect(hostLinesOf(storefrontWay(cluster(storefront())))).toStrictEqual([
        { host: 'shop.example.com/', behind: [{ id: 'shop/Deployment/frontend', sure: true }] },
        { host: 'shop.example.com/cart', behind: [{ id: 'shop/Deployment/cart', sure: true }] },
      ]);
    });

    // Where a rule names no path its controller decides where the requests go, so that line names no workload, while
    // the default backend takes every other request.
    it('names no workload for a rule with no path, and the workload of the default backend for any other host or path', () => {
      const ingress = storefrontWith([ingressRule('shop.example.com', null)], { defaultBackend: ingressService('web', 80) });
      expect(hostLinesOf(storefrontWay(cluster(ingress, running('shop', 'web'))))).toStrictEqual([
        hostBehindOf('shop.example.com, any path'),
        hostBehindOf('any other host or path', behindOf('shop/Deployment/web')),
      ]);
    });

    it('names the workload of one Service on each of two paths to it', () => {
      const ingress = storefrontWith([ingressRule('shop.example.com', [ingressPath('/', CART), ingressPath('/cart', CART)])]);
      expect(hostLinesOf(storefrontWay(cluster(ingress)))).toStrictEqual([
        hostBehindOf('shop.example.com/', behindOf('shop/Deployment/cart')),
        hostBehindOf('shop.example.com/cart', behindOf('shop/Deployment/cart')),
      ]);
    });

    it('names no workload for a path whose backend is no Service', () => {
      const ingress = storefrontWith([ingressRule('shop.example.com', [ingressPath('/', FRONTEND), ingressPath('/static', { resource: 'StorageBucket static-assets' })])]);
      expect(hostLinesOf(storefrontWay(cluster(ingress)))).toStrictEqual([
        hostBehindOf('shop.example.com/', behindOf('shop/Deployment/frontend')),
        hostBehindOf('shop.example.com/static'),
      ]);
    });

    // The Ingresses of the rows above in one cluster: every way's entries name its own hosts and paths, in order.
    it('gives every Ingress one entry per host and path, in the order of its hosts and paths', () => {
      const ingresses = [
        storefront(),
        ingressOf('shop', 'exact', [ingressRule('shop.example.com', [ingressPath('/', FRONTEND), ingressPath('/cart', CART, 'Exact')])]),
        ingressOf('shop', 'specific', [ingressRule('shop.example.com', [ingressPath('/cart', CART, 'ImplementationSpecific')])]),
        ingressOf('shop', 'any-host', [ingressRule(undefined, [ingressPath('/cart', CART)]), ingressRule(undefined, null)]),
        ingressOf('shop', 'fallback', [], { defaultBackend: FRONTEND }),
        ingressOf('shop', 'no-path', [ingressRule('shop.example.com', null)], { defaultBackend: CART }),
        ingressOf('shop', 'bucket', [ingressRule('shop.example.com', [ingressPath('/static', { resource: 'StorageBucket static-assets' })])]),
      ];
      const ways = ingressWaysIn(exposureResources({ ...running('shop', 'frontend', 'cart'), ingressClasses: [NGINX], ingresses }), CLUSTER_DOMAIN);
      expect([ways.length, waysWhoseHostsDiffer(ways)]).toStrictEqual([7, []]);
    });
  });

  // An Ingress takes HTTP on port 80 for every host, and HTTPS on port 443 only for the hosts its TLS entries name, so
  // each host and path is reached on the ports of its own host. Its addresses carry both ports, so every line is at all
  // of them. The way itself keeps every port any of its lines is reached on.
  describe('the address and ports of each host and path', () => {
    const WEB = 'shop/Deployment/web';
    const TO_WEB = ingressService('web', 80);

    /** The Ingress shop/web at lb-7f3a.example.net, sending `/` of a.example.com and of b.example.com to web, with these TLS hosts. */
    const twoHosts = (tlsHosts: IngressInfo['tlsHosts']): IngressInfo =>
      ingressOf('shop', 'web', [ingressRule('a.example.com', [ingressPath('/', TO_WEB)]), ingressRule('b.example.com', [ingressPath('/', TO_WEB)])], {
        className: 'nginx',
        addresses: ['lb-7f3a.example.net'],
        tlsHosts,
      });

    /** web's lines through that Ingress as its host, address and ports, and the Ingress's own ports. */
    const webLines = (ingress: IngressInfo) => {
      const ways = ingressWaysIn(cluster(ingress, running('shop', 'web')), CLUSTER_DOMAIN);
      return { lines: linesTo(waysIn(ways), WEB).map((l) => [l.host, l.address, l.ports]), ports: wayById(ways, 'ingress/shop/web').ports };
    };

    const AT_LB = ['lb-7f3a.example.net, a name netatlas does not resolve'];

    it('gives HTTPS 443 only to the host its TLS entry names', () => {
      expect(webLines(twoHosts(['a.example.com']))).toStrictEqual({
        lines: [
          ['a.example.com/', AT_LB, ['HTTP 80', 'HTTPS 443']],
          ['b.example.com/', AT_LB, ['HTTP 80']],
        ],
        ports: ['HTTP 80', 'HTTPS 443'],
      });
    });

    // A TLS entry that names no host covers every host of the Ingress, which the reader keeps as `*`.
    it('gives HTTPS 443 to every host where a TLS entry covers every host', () => {
      expect(webLines(twoHosts(['*']))).toStrictEqual({
        lines: [
          ['a.example.com/', AT_LB, ['HTTP 80', 'HTTPS 443']],
          ['b.example.com/', AT_LB, ['HTTP 80', 'HTTPS 443']],
        ],
        ports: ['HTTP 80', 'HTTPS 443'],
      });
    });

    // A certificate for `*.example.com` serves a host exactly one label below it: a.example.com, not a.b.example.com and
    // not example.com itself.
    it('gives HTTPS 443 to a host one label below a wildcard TLS host, and not to a host deeper or the bare domain', () => {
      const underWildcard = ingressOf(
        'shop',
        'web',
        ['a.example.com', 'a.b.example.com', 'example.com'].map((host) => ingressRule(host, [ingressPath('/', TO_WEB)])),
        { className: 'nginx', addresses: ['lb-7f3a.example.net'], tlsHosts: ['*.example.com'] },
      );
      expect(webLines(underWildcard)).toStrictEqual({
        lines: [
          ['a.b.example.com/', AT_LB, ['HTTP 80']],
          ['a.example.com/', AT_LB, ['HTTP 80', 'HTTPS 443']],
          ['example.com/', AT_LB, ['HTTP 80']],
        ],
        ports: ['HTTP 80', 'HTTPS 443'],
      });
    });

    it('gives every host HTTP 80 alone where the Ingress has no TLS entry', () => {
      expect(webLines(twoHosts(null))).toStrictEqual({
        lines: [
          ['a.example.com/', AT_LB, ['HTTP 80']],
          ['b.example.com/', AT_LB, ['HTTP 80']],
        ],
        ports: ['HTTP 80'],
      });
    });

    /**
     * The storefront with a rule for shop.example.com to frontend, a rule with no host to cart, and its default backend
     * to web, with these TLS hosts.
     */
    const withNoHostLines = (tlsHosts: IngressInfo['tlsHosts']): IngressInfo =>
      storefrontWith([STOREFRONT_RULE, ingressRule(undefined, [ingressPath('/basket', CART)])], { defaultBackend: TO_WEB, tlsHosts });

    const hostsAndPorts = (ingress: IngressInfo) => storefrontWay(cluster(ingress, running('shop', 'web'))).hostsBehind.map((h) => [h.host, h.ports]);

    // TLS does not work on the default rule, so a line for any host, and the default backend's, takes HTTPS only where a
    // TLS entry covers every host.
    it('gives a rule with no host and the default backend HTTP 80 alone where TLS names some hosts', () => {
      expect(hostsAndPorts(withNoHostLines(['shop.example.com']))).toStrictEqual([
        ['shop.example.com/', ['HTTP 80', 'HTTPS 443']],
        ['shop.example.com/cart', ['HTTP 80', 'HTTPS 443']],
        ['any host, /basket', ['HTTP 80']],
        ['any other host or path', ['HTTP 80']],
      ]);
    });

    it('gives a rule with no host and the default backend HTTPS 443 too where a TLS entry covers every host', () => {
      expect(hostsAndPorts(withNoHostLines(['*']))).toStrictEqual([
        ['shop.example.com/', ['HTTP 80', 'HTTPS 443']],
        ['shop.example.com/cart', ['HTTP 80', 'HTTPS 443']],
        ['any host, /basket', ['HTTP 80', 'HTTPS 443']],
        ['any other host or path', ['HTTP 80', 'HTTPS 443']],
      ]);
    });
  });
});

// An Ingress's lines are its rules as they are written: netatlas does not weigh whether anything outside the cluster leads
// to the pods of its controller, so an Ingress of Istio's controller whose gateway pods nothing reaches keeps its line,
// and the workload behind it its line.
describe('ingressWaysIn: an Ingress of Istio whose gateway pods nothing outside the cluster reaches', () => {
  it('keeps the line of the Ingress and gives its backend the line', () => {
    const istio = ingressOf('shop', 'storefront', [ingressRule('shop.example.com', [ingressPath('/', FRONTEND)])], { className: 'ingress-istio', addresses: ['lb-7f3a.example.net'] });
    const r = exposureResources({
      ...running('shop', 'frontend'),
      pods: [...running('shop', 'frontend').pods, workloadPod('exposure', 'ingress-gw', { labels: { istio: 'ingressgateway' }, proxyRole: 'router' })],
      ingressClasses: [ingressClassOf('ingress-istio', 'istio.io/ingress-controller')],
      ingresses: [istio],
    });
    const all = waysWorkedOut(r, CLUSTER_DOMAIN);
    expect({
      lines: wayById(all.ways, 'ingress/shop/storefront').hostsBehind.map((l) => [l.host, l.address, l.ports]),
      frontend: linesTo(all, 'shop/Deployment/frontend').map((l) => [l.way.id, l.host, l.sure]),
    }).toStrictEqual({
      lines: [['shop.example.com/', ['lb-7f3a.example.net, a name netatlas does not resolve'], ['HTTP 80']]],
      frontend: [['ingress/shop/storefront', 'shop.example.com/', true]],
    });
  });
});
