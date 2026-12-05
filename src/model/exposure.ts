// Every way into one cluster from outside it, what netatlas could not read about them, and how many lead to each
// workload. A kind netatlas could not read may hold more ways in, so a count is certain only when every kind was read.
import { firstAddressThere, waitingForAddress } from './address-words';
import { compareText } from './classes';
import { gatewayRouteWaysIn } from './exposure-gateway-api';
import { ingressWaysIn } from './exposure-ingress';
import { istioRouteWaysIn, neededServiceEntries } from './exposure-istio';
import { podWaysIn } from './exposure-pods';
import { serviceWaysIn } from './exposure-services';
import { WAY_IN_KINDS, type WayIn, type WayInLine, type WaysIn } from './exposure-types';
import { cannotReadLine, forbidden, kindName } from './format';
import type { ClusterResources, NotServed, RouteKind, WatchedKind } from './types';

/** The line for a kind the cluster serves, but only at versions other than v1, the one netatlas reads. */
export const notV1Line = (kind: WatchedKind): string => `Cannot read ${kindName(kind)}: the cluster serves them without version v1, which netatlas reads.`;

/** What the cluster serves of a kind: a list, a reason it serves none, or `unused` where no rule needed the kind. */
type Served = 'listed' | NotServed | 'unused';

const listOrReason = (list: readonly unknown[] | NotServed): Served => (typeof list === 'string' ? list : 'listed');

const route = (kind: RouteKind) => (r: ClusterResources) => listOrReason(r.routes[kind]);

/**
 * Each kind a way in rests on, in the order the page lists what was not read. ServiceEntries matter only where a route
 * of Istio sent to a host that is no Service, and Namespaces only where a listener admits routes by the labels of their
 * namespace: elsewhere a refusal hides no way in, and saying so would make every count uncertain for nothing.
 */
const SOURCES: readonly (readonly [WatchedKind, (r: ClusterResources, ways: readonly WayIn[]) => Served])[] = [
  ['pods', () => 'listed'],
  ['services', () => 'listed'],
  ['endpointslices', () => 'listed'],
  ['ingresses', () => 'listed'],
  ['ingressclasses', () => 'listed'],
  ['gateways', (r) => listOrReason(r.gateways)],
  ['gatewayclasses', (r) => listOrReason(r.gatewayClasses)],
  ['httproutes', route('HTTPRoute')],
  ['grpcroutes', route('GRPCRoute')],
  ['tlsroutes', route('TLSRoute')],
  ['tcproutes', route('TCPRoute')],
  ['udproutes', route('UDPRoute')],
  ['istiogateways', (r) => listOrReason(r.istioGateways)],
  ['virtualservices', (r) => listOrReason(r.virtualServices)],
  [
    'serviceentries',
    (r, ways) => (r.serviceEntries === 'not-installed' ? 'not-installed' : ways.some(neededServiceEntries) ? 'listed' : 'unused'),
  ],
  [
    'namespaces',
    (r) => (typeof r.gateways !== 'string' && r.gateways.some((gw) => gw.listeners.some((l) => l.from === 'Selector')) ? 'listed' : 'unused'),
  ],
];

/** The line for one kind netatlas could not read, and whether it is a refusal; null for a kind it read or did not need. */
function unreadLine(r: ClusterResources, ways: readonly WayIn[], kind: WatchedKind, served: (r: ClusterResources, ways: readonly WayIn[]) => Served): { readonly line: string; readonly refused: boolean } | null {
  const state = served(r, ways);
  // A group the cluster does not serve holds no object of the kind, which is not a kind netatlas could not read.
  if (state === 'not-installed' || state === 'unused') return null;
  if (forbidden(r, kind)) return { line: cannotReadLine(kind), refused: true };
  return state === 'no-v1' ? { line: notV1Line(kind), refused: false } : null;
}

const kindOrder = (w: WayIn): number => WAY_IN_KINDS.findIndex((k) => k.kind === w.kind);

const worked = new WeakMap<ClusterResources, Map<string, WaysIn>>();

/**
 * Every way into the cluster, by kind in the page's order, then by namespace and object; with what was not read. One
 * read of the cluster is one resources object, which every page and tab renders from until the next read replaces it,
 * and one namespace's objects can make this work long, so it is worked out once per object and cluster domain.
 */
export function waysIn(r: ClusterResources, clusterDomain: string): WaysIn {
  let byDomain = worked.get(r);
  if (!byDomain) {
    byDomain = new Map();
    worked.set(r, byDomain);
  }
  const cached = byDomain.get(clusterDomain);
  if (cached) return cached;
  const w = waysInOf(r, clusterDomain);
  byDomain.set(clusterDomain, w);
  return w;
}

function waysInOf(r: ClusterResources, clusterDomain: string): WaysIn {
  const ingress = ingressWaysIn(r, clusterDomain);
  const routes = gatewayRouteWaysIn(r, clusterDomain);
  // An Ingress or a Gateway API route may lead to the pods of an Istio gateway, so Istio's ways need them.
  const istio = istioRouteWaysIn(r, clusterDomain, [...ingress, ...routes]);
  const ways = [...serviceWaysIn(r, clusterDomain), ...ingress, ...routes, ...istio, ...podWaysIn(r)].sort(
    (a, b) => kindOrder(a) - kindOrder(b) || compareText(a.namespace, b.namespace) || compareText(a.object, b.object),
  );
  const lines = SOURCES.flatMap(([kind, served]) => unreadLine(r, ways, kind, served) ?? []);
  const unread = lines.map((l) => l.line);
  return {
    ways,
    unread,
    grant: lines.some((l) => l.refused),
    unsure: unread.length > 0 || ways.some((w) => w.opens && w.anyWorkload),
    gatewayApiAbsent: r.gateways === 'not-installed' && Object.values(r.routes).every((list) => list === 'not-installed'),
  };
}

/** How many lines lead to a workload surely, and whether more may: a line not sure of it, or something not read. */
export interface WaysInCount {
  readonly sure: number;
  readonly maybe: boolean;
}

/** The ways that open something; a way that opens nothing is listed on the page and never counted. */
const opened = (w: WaysIn): readonly WayIn[] => w.ways.filter((x) => x.opens);

export function waysInCount(w: WaysIn, workloadId: string): WaysInCount {
  const lines = linesTo(w, workloadId);
  return { sure: lines.filter((l) => l.sure).length, maybe: w.unsure || lines.some((l) => !l.sure) };
}

/** The count in words: a count that may be higher never reads as exact, and none found never reads as 0 then. */
export function waysInText(c: WaysInCount): string {
  if (!c.maybe) return String(c.sure);
  return c.sure > 0 ? `${c.sure} or more` : 'cannot tell';
}

/**
 * Each workload's lines, the host lines in name order (ties by the way's id, so the order never rests on the cluster's
 * lists), then the lines with no host in the page's order of ways. A way's host lines say which workloads each leads
 * to; its parts that write no host line reach `behindWithoutHost` where it says so, and otherwise a workload behind
 * the way that no host line names is reached through the way's address alone. A host line is at its own address and
 * ports; a line with no host at those of the parts that write none and lead to its workload, where the way gives
 * them, else at the way's.
 */
function lineIndexOf(w: WaysIn): ReadonlyMap<string, readonly WayInLine[]> {
  const hosted = new Map<string, WayInLine[]>();
  const bare = new Map<string, WayInLine[]>();
  const add = (into: Map<string, WayInLine[]>, id: string, line: WayInLine) => {
    const lines = into.get(id);
    if (lines) lines.push(line);
    else into.set(id, [line]);
  };
  for (const way of opened(w)) {
    const named = new Set<string>();
    for (const { host, behind, address, ports } of way.hostsBehind) {
      for (const b of behind) {
        add(hosted, b.id, { host, way, sure: b.sure, address, ports });
        named.add(b.id);
      }
    }
    for (const b of way.behindWithoutHost ?? way.behind.filter((x) => !named.has(x.id))) {
      const { address, ports } = way.byAddressOf?.[b.id] ?? way.byAddress ?? way;
      add(bare, b.id, { host: null, way, sure: b.sure, address, ports });
    }
  }
  const index = new Map<string, readonly WayInLine[]>();
  for (const id of new Set([...hosted.keys(), ...bare.keys()])) {
    const sorted = (hosted.get(id) ?? []).sort((a, b) => compareText(a.host ?? '', b.host ?? '') || compareText(a.way.id, b.way.id));
    index.set(id, [...sorted, ...(bare.get(id) ?? [])]);
  }
  return index;
}

const lineIndexes = new WeakMap<WaysIn, ReadonlyMap<string, readonly WayInLine[]>>();

/**
 * A workload's lines: one per opened way and host and path that leads to it, then one per opened way that leads to it
 * through no host line of its own. Every page lists a workload's lines from here, so the tab, the list, the panel and
 * the map never disagree; the index is built once per ways object, as `waysIn` is worked out once per read.
 */
export function linesTo(w: WaysIn, workloadId: string): readonly WayInLine[] {
  let index = lineIndexes.get(w);
  if (!index) {
    index = lineIndexOf(w);
    lineIndexes.set(w, index);
  }
  return index.get(workloadId) ?? [];
}

/**
 * A line's words: its host and path; with no host, its first address line that is there, else its first address line,
 * or the way itself where it has none. Several address lines can carry the line, and the first one there stands for
 * them.
 */
export const lineText = (line: WayInLine): string => line.host ?? firstAddressThere(line.address) ?? line.address[0] ?? line.way.object;

/**
 * The first line a workload is reached by, and how many other sure lines it was given: a host and path not waiting for
 * its address, then a line with no host not waiting, then the first sure line; none where netatlas is sure of no line.
 */
export function firstReachText(lines: readonly WayInLine[]): string | null {
  const sure = lines.filter((l) => l.sure);
  const reachable = (l: WayInLine): boolean => !waitingForAddress(l.address);
  const first = sure.find((l) => l.host !== null && reachable(l)) ?? sure.find((l) => l.host === null && reachable(l)) ?? sure[0];
  if (!first) return null;
  return sure.length > 1 ? `${lineText(first)} and ${sure.length - 1} more` : lineText(first);
}
