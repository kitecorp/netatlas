// The further objects the rows of Ingresses, Gateway API routes and Istio's routes read, beside the builders of
// exposure.ts: the Services a route leads to, a GatewayClass, a gRPC match, the route lists of a cluster, and the way in
// a row is about. Production modules give this file types only, so it loads before the rules it feeds exist.
import type { WayIn } from '../exposure-types';
import type { ClusterResources, GatewayClassInfo, Labels, RouteInfo, RouteKind, RouteMatch } from '../types';
import { serviceOf, workloadPod } from './exposure';

/**
 * A Service of `namespace` for each name, each selecting by `app: <name>` the one running pod of the Deployment of that
 * name, so a route to the Service leads to the workload `<namespace>/Deployment/<name>`.
 */
export const running = (namespace: string, ...names: readonly string[]): Pick<ClusterResources, 'services' | 'pods'> => ({
  services: names.map((name) => serviceOf(namespace, name, { app: name })),
  pods: names.map((name) => workloadPod(namespace, name)),
});

/** The Services and pods of several `running` groups in one cluster. */
export const together = (...groups: readonly Pick<ClusterResources, 'services' | 'pods'>[]): Pick<ClusterResources, 'services' | 'pods'> => ({
  services: groups.flatMap((g) => g.services),
  pods: groups.flatMap((g) => g.pods),
});

/** A GatewayClass whose Gateways `controllerName` runs. */
export const gatewayClassOf = (name: string, controllerName: string, labels: Labels = {}): GatewayClassInfo => ({ name, controllerName, labels });

/** The class Istio's gateway controller runs for the Gateways that are no waypoint. */
export const ISTIO_GATEWAY_CLASS = gatewayClassOf('istio', 'istio.io/gateway-controller');

/**
 * A match of a GRPCRoute on this service and method, of type Exact; with neither, the empty match `{}`, which takes
 * every method of every service.
 */
export const grpcMatch = (service?: string, method?: string): RouteMatch => ({
  ...(service === undefined && method === undefined
    ? {}
    : { grpc: { type: 'Exact' as const, ...(service === undefined ? {} : { service }), ...(method === undefined ? {} : { method }) } }),
  headers: [],
  queryParams: [],
});

/** The routes of a cluster that serves every route kind, holding these routes, each under its own kind. */
export const routesOf = (routes: readonly RouteInfo[]): ClusterResources['routes'] => {
  const ofKind = (kind: RouteKind) => routes.filter((r) => r.kind === kind);
  return { HTTPRoute: ofKind('HTTPRoute'), GRPCRoute: ofKind('GRPCRoute'), TLSRoute: ofKind('TLSRoute'), TCPRoute: ofKind('TCPRoute'), UDPRoute: ofKind('UDPRoute') };
};

/** The way in of this id; a row whose way is missing fails here with the ids there are, so its log says what was built. */
export const wayById = (ways: readonly WayIn[], id: string): WayIn => {
  const way = ways.find((w) => w.id === id);
  if (way === undefined) throw new Error(`no way in ${id}; the ways in are ${JSON.stringify(ways.map((w) => w.id))}`);
  return way;
};

/** These fields of a way in alone, for a row that pins only what it is about. */
export const pickWay = <K extends keyof WayIn>(way: WayIn, ...keys: readonly K[]): Pick<WayIn, K> =>
  Object.fromEntries(keys.map((key) => [key, way[key]])) as Pick<WayIn, K>;
