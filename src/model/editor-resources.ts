// The resources the policy editor gets in the browser. The editor is a client component, so whatever it is handed is
// written into the page for every signed-in person who opens it. The kinds the ways in rest on (Ingresses, their
// classes, the Gateway API's routes, Istio's Gateways and VirtualServices) carry hosts, paths and what a request must
// match, which no rule of the editor reads and the page never shows, so they stay on the server.
import type { ClusterResources } from './types';

const NO_ROUTES: ClusterResources['routes'] = { HTTPRoute: [], GRPCRoute: [], TLSRoute: [], TCPRoute: [], UDPRoute: [] };

/** The same resources with the lists of the ways in's kinds left empty; the object it is given is not changed. */
export const resourcesForEditor = (r: ClusterResources): ClusterResources => ({
  ...r,
  ingresses: [],
  ingressClasses: [],
  routes: NO_ROUTES,
  istioGateways: [],
  virtualServices: [],
});
