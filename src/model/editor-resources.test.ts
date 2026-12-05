import { expect, it } from 'vitest';
import { resourcesForEditor } from './editor-resources';
import {
  exposureResources,
  httpRoute,
  ingressClassOf,
  ingressOf,
  ingressPath,
  ingressRule,
  ingressService,
  istioGatewayOf,
  istioServer,
  namespaceOf,
  routeOf,
  serviceOf,
  servicePort,
  virtualServiceOf,
  workloadPod,
} from './fixtures/exposure';
import type { ClusterResources } from './types';

/**
 * A cluster holding one object of each of the nine kinds the ways in read, beside a namespace, a Service and a pod. The
 * policy editor runs in the browser and reads none of those nine kinds, while a route keeps what a request must match:
 * the page hands the editor the cluster without them.
 */
const withWaysIn = (): ClusterResources =>
  exposureResources({
    namespaces: [namespaceOf('shop')],
    pods: [workloadPod('shop', 'web')],
    services: [serviceOf('shop', 'web', { app: 'web' }, { ports: [servicePort(80)] })],
    ingresses: [ingressOf('shop', 'storefront', [ingressRule('shop.example.com', [ingressPath('/', ingressService('web', 80))])])],
    ingressClasses: [ingressClassOf('nginx', 'k8s.io/ingress-nginx', true)],
    routes: {
      HTTPRoute: [httpRoute('shop', 'storefront')],
      GRPCRoute: [routeOf('GRPCRoute', 'shop', 'orders')],
      TLSRoute: [routeOf('TLSRoute', 'shop', 'secure')],
      TCPRoute: [routeOf('TCPRoute', 'shop', 'postgres')],
      UDPRoute: [routeOf('UDPRoute', 'shop', 'dns')],
    },
    istioGateways: [istioGatewayOf('istio-ingress', 'public', [istioServer(80, 'HTTP', ['shop/*'])])],
    virtualServices: [virtualServiceOf('shop', 'storefront', ['shop.example.com'], ['istio-ingress/public'])],
  });

it('leaves the lists of Ingresses, IngressClasses, the five route kinds, Istio Gateways and VirtualServices empty', () => {
  const { ingresses, ingressClasses, routes, istioGateways, virtualServices } = resourcesForEditor(withWaysIn());

  expect({ ingresses, ingressClasses, routes, istioGateways, virtualServices }).toStrictEqual({
    ingresses: [],
    ingressClasses: [],
    routes: { HTTPRoute: [], GRPCRoute: [], TLSRoute: [], TCPRoute: [], UDPRoute: [] },
    istioGateways: [],
    virtualServices: [],
  });
});

it("keeps the cluster's Services and pods as they are", () => {
  const { services, pods } = resourcesForEditor(withWaysIn());

  expect({ services, pods }).toStrictEqual({
    services: [
      {
        namespace: 'shop',
        name: 'web',
        labels: {},
        selector: { app: 'web' },
        headless: false,
        type: 'ClusterIP',
        ports: [{ protocol: 'TCP', port: 80 }],
        externalIPs: [],
        loadBalancerIngress: [],
        loadBalancerSourceRanges: [],
        externalTrafficPolicy: 'Cluster',
      },
    ],
    pods: [
      {
        name: 'web-7c9d8f6b5-k2m4x',
        namespace: 'shop',
        labels: { app: 'web' },
        serviceAccount: 'web',
        workload: { kind: 'Deployment', name: 'web' },
        phase: 'Running',
        ports: [],
        mesh: 'none',
        containers: ['app'],
        initContainers: [],
        ips: [],
        hostNetwork: false,
      },
    ],
  });
});

it('keeps every field but those nine lists the same', () => {
  const resources = withWaysIn();
  const { ingresses: _i, ingressClasses: _c, routes: _r, istioGateways: _g, virtualServices: _v, ...rest } = resourcesForEditor(resources);
  const { ingresses: _ri, ingressClasses: _rc, routes: _rr, istioGateways: _rg, virtualServices: _rv, ...given } = resources;

  expect(rest).toStrictEqual(given);
});

// The page reads the same cluster object for its own rows after it builds the editor's copy.
it('leaves the cluster it is given unchanged', () => {
  const resources = withWaysIn();
  const before = structuredClone(resources);

  resourcesForEditor(resources);

  expect(resources).toStrictEqual(before);
});
