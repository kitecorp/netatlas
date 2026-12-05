// The ways in the Gateway API's routes open, followed as its v1 defines them: a route is attached to a parent Gateway
// only where that Gateway's status entry for it says Accepted, takes requests through the listeners its sectionName,
// port, kinds, namespaces and hostnames admit, and sends them to the Services its rules name. Where the source leaves a
// case open, or the answer rests on an object netatlas does not read, the way says it cannot tell instead of naming a
// workload as certain.
import { addressWords, NO_ADDRESS_YET } from './address-words';
import { compareText } from './classes';
import { hostsBehindOf, hostsLeadingTo, matchDoubtNote, mergeBehind, type Reached, type ReachedAtOf, serviceBehind } from './exposure-behind';
import { hostPath } from './exposure-ingress';
import { MAX_ROUTE_USES, type BehindWorkload, type HostBehind, type WayIn } from './exposure-types';
import { workloadText } from './format';
import { matchesSelector } from './selectors';
import type { ClusterResources, GatewayInfo, GatewayListener, RouteBackendRef, RouteCondition, RouteInfo, RouteKind, RouteMatch, RouteParentRef, RouteRule } from './types';
import { GATEWAY_API_GROUP, gatewaysOf, isWaypointGateway, SERVICE_ENTRY_GROUP } from './waypoints';

type Gateways = ReturnType<typeof gatewaysOf>;
type ReadGateways = Extract<Gateways, { kind: 'read' }>;

const ROUTE_KINDS: readonly RouteKind[] = ['HTTPRoute', 'GRPCRoute', 'TLSRoute', 'TCPRoute', 'UDPRoute'];

/** The kinds whose rules match requests; the others send every connection a listener takes to their backends. */
const MATCHING_KINDS: ReadonlySet<RouteKind> = new Set(['HTTPRoute', 'GRPCRoute']);

/**
 * The kinds a listener that lists none takes, by its protocol. The Gateway API's source does not settle them, so they
 * pick only the ports and hosts shown: whether a route is attached comes from its status alone.
 */
const PROTOCOL_KINDS: Readonly<Record<string, readonly RouteKind[]>> = {
  HTTP: ['HTTPRoute', 'GRPCRoute'],
  HTTPS: ['HTTPRoute', 'GRPCRoute'],
  TLS: ['TLSRoute', 'TCPRoute'],
  TCP: ['TCPRoute'],
  UDP: ['UDPRoute'],
};

/** A rule with no matches takes every request: for an HTTPRoute every path under `/`, for a GRPCRoute every method. */
const EVERY_REQUEST: RouteMatch = { headers: [], queryParams: [] };
const EVERY_PATH = { type: 'PathPrefix', value: '/' } as const;

const ANY_ADDRESS = ['any address'];
const CANNOT_TELL = ['cannot tell'];

const routeText = (route: RouteInfo): string => `${route.kind} ${workloadText(route.namespace, route.name)}`;

/** The ports of these listeners, each once in their order; not known where a listener is not known, or none is. */
const portsOn = (listeners: readonly (GatewayListener | undefined)[]): readonly string[] =>
  listeners.length && listeners.every((l) => l !== undefined) ? [...new Set(listeners.map((l) => `${l.protocol} ${l.port}`))] : CANNOT_TELL;

/** Whether one hostname covers another: equal, or a `*.` wildcard with one label or more before its suffix. */
const covers = (wide: string, host: string): boolean => wide === host || (wide.startsWith('*.') && host.endsWith(wide.slice(1)) && host.length > wide.length - 1);

export function routeHosts(listener: string | undefined, route: readonly string[]): readonly string[] | null {
  if (listener === undefined) return [...new Set(route)];
  if (!route.length) return [listener];
  const taken = route.flatMap((host) => (covers(listener, host) ? [host] : host.startsWith('*.') && covers(host, listener) ? [listener] : []));
  return taken.length ? [...new Set(taken)] : null;
}

/** The status entry is matched on the whole parentRef, so one per listener named stays apart. */
const sameRef = (a: RouteParentRef, b: RouteParentRef): boolean =>
  a.group === b.group && a.kind === b.kind && a.namespace === b.namespace && a.name === b.name && a.sectionName === b.sectionName && a.port === b.port;

const statusOf = (route: RouteInfo, ref: RouteParentRef) => route.parents.find((p) => sameRef(p.parentRef, ref));

const isGatewayRef = (ref: RouteParentRef): boolean => ref.group === GATEWAY_API_GROUP && ref.kind === 'Gateway';

/** The parents of a route for calls inside the mesh: a Service, and the ServiceEntry Istio admits beside it. */
const insideMesh = (ref: RouteParentRef): boolean => (ref.group === '' && ref.kind === 'Service') || (ref.group === SERVICE_ENTRY_GROUP && ref.kind === 'ServiceEntry');

const sameGateway = (a: RouteParentRef, b: RouteParentRef): boolean => a.namespace === b.namespace && a.name === b.name;

// An empty list names no kind of the Gateway API (the reader keeps one where a listener lists only another group's
// kinds), so only a listener that lists none takes its protocol's.
const takesKind = (l: GatewayListener, kind: RouteKind): boolean => (l.kinds ?? PROTOCOL_KINDS[l.protocol] ?? []).includes(kind);

function admits(r: ClusterResources, gw: GatewayInfo, l: GatewayListener, namespace: string): boolean {
  switch (l.from) {
    case 'All':
      return true;
    case 'Same':
      return gw.namespace === namespace;
    case 'Selector':
      return l.selector ? matchesSelector(l.selector, r.namespaces.find((n) => n.name === namespace)?.labels ?? {}) : false;
  }
}

/** The listeners of the Gateway that take the route through these refs, each once. */
function listenersOf(r: ClusterResources, gw: GatewayInfo, route: RouteInfo, refs: readonly RouteParentRef[]): GatewayListener[] {
  const chosen = new Map<string, GatewayListener>();
  for (const ref of refs) {
    for (const l of gw.listeners) {
      if (ref.sectionName !== undefined && l.name !== ref.sectionName) continue;
      if (ref.port !== undefined && l.port !== ref.port) continue;
      if (!takesKind(l, route.kind) || !admits(r, gw, l, route.namespace) || routeHosts(l.hostname, route.hostnames) === null) continue;
      chosen.set(l.name, l);
    }
  }
  return [...chosen.values()];
}

/** The hosts of the route a listener takes; `undefined` stands for any host. An unknown listener takes the route's own. */
function hostsOn(l: GatewayListener | undefined, route: RouteInfo): (string | undefined)[] {
  const hosts = routeHosts(l?.hostname, route.hostnames) ?? [];
  return hosts.length ? [...hosts] : [undefined];
}

/** One match of one rule, on one listener and host. */
interface Use {
  readonly listener: string;
  readonly host: string | undefined;
  readonly rule: number;
  /** Equal for two matches the Gateway API reads as the same: same host, path, method, headers and query parameters. */
  readonly key: string;
  readonly line: string;
  readonly regex: boolean;
}

function someRequests(m: RouteMatch): string {
  const parts = [m.method === undefined ? null : 'method', m.headers.length ? 'headers' : null, m.queryParams.length ? 'query parameters' : null].filter((p) => p !== null);
  return parts.length ? `, only some requests (${parts.join(', ')})` : '';
}

/** A host as a line names it; `undefined` stands for any host. */
const hostText = (host: string | undefined) => host || 'any host';

/** A regular expression's line for a host: gRPC's service and method are matched on the request's path too. */
const regexLine = (host: string | undefined) => `${hostText(host)}, paths matching a regular expression`;

function lineOf(kind: RouteKind, host: string | undefined, m: RouteMatch): Pick<Use, 'line' | 'regex'> {
  if (kind === 'GRPCRoute') {
    if (m.grpc?.type === 'RegularExpression') return { line: `${regexLine(host)}${someRequests(m)}`, regex: true };
    const parts = [m.grpc?.service, m.grpc?.method].filter((p) => p !== undefined);
    const base = parts.length ? `${hostText(host)} gRPC ${parts.join('/')}` : `${hostText(host)} any gRPC method`;
    return { line: `${base}${someRequests(m)}`, regex: false };
  }
  const path = m.path ?? EVERY_PATH;
  if (path.type === 'RegularExpression') return { line: `${regexLine(host)}${someRequests(m)}`, regex: true };
  return { line: `${hostPath(host, path.value)}${path.type === 'Exact' ? ' (exact)' : ''}${someRequests(m)}`, regex: false };
}

function keyOf(kind: RouteKind, host: string | undefined, m: RouteMatch): string {
  const path = kind === 'HTTPRoute' ? (m.path ?? EVERY_PATH) : null;
  return JSON.stringify([host ?? null, path, m.grpc ?? null, m.method ?? null, [...m.headers].sort(compareText), [...m.queryParams].sort(compareText)]);
}

function usesOf(route: RouteInfo, listeners: readonly (GatewayListener | undefined)[]): Use[] {
  if (!MATCHING_KINDS.has(route.kind)) return [];
  return listeners.flatMap((l) =>
    hostsOn(l, route).flatMap((host) =>
      route.rules.flatMap((rule, index) =>
        (rule.matches.length ? rule.matches : [EVERY_REQUEST]).map((m) => ({ listener: l?.name ?? '', host, rule: index, key: keyOf(route.kind, host, m), ...lineOf(route.kind, host, m) })),
      ),
    ),
  );
}

/**
 * How many uses `usesOf` would give, counted without building them: each listener's hosts times every match of every
 * rule. A route of no matching kind has none.
 */
function pairCount(route: RouteInfo, listeners: readonly (GatewayListener | undefined)[]): number {
  if (!MATCHING_KINDS.has(route.kind)) return 0;
  const matches = route.rules.reduce((n, rule) => n + Math.max(1, rule.matches.length), 0);
  return listeners.reduce((n, l) => n + hostsOn(l, route).length, 0) * matches;
}

const tooLarge = (route: RouteInfo, listeners: readonly (GatewayListener | undefined)[]): boolean => pairCount(route, listeners) > MAX_ROUTE_USES;

function hostLines(route: RouteInfo, listeners: readonly (GatewayListener | undefined)[], uses: readonly Use[]): string[] {
  if (route.kind === 'TLSRoute') return [...new Set(listeners.flatMap((l) => hostsOn(l, route).map((host) => `${hostText(host)} (TLS)`)))];
  return [...new Set(uses.map((u) => u.line))];
}

/** The Gateway API gives the older of two routes the same match, then the first by namespace and name. */
const older = (a: RouteInfo, b: RouteInfo): boolean => a.createdAt < b.createdAt || (a.createdAt === b.createdAt && compareText(`${a.namespace}/${a.name}`, `${b.namespace}/${b.name}`) < 0);

const takerKey = (gateway: string, kind: RouteKind, u: Use) => JSON.stringify([gateway, kind, u.listener, u.key]);

const hostKey = (gateway: string, kind: RouteKind, listener: string, host: string | undefined) => JSON.stringify([gateway, kind, listener, host ?? null]);

const gatewayKey = (o: { readonly namespace: string; readonly name: string }) => `${o.namespace}/${o.name}`;

/** Who takes each match first among the accepted routes of a kind on a listener of a Gateway. */
interface Order {
  /** The route each match goes to first, by `takerKey`. */
  readonly takers: ReadonlyMap<string, RouteInfo>;
  /** The accepted routes too large to follow one by one on each host of a listener, by `hostKey`: any may take a match there first. */
  readonly large: ReadonlyMap<string, readonly RouteInfo[]>;
}

const NO_ORDER: Order = { takers: new Map(), large: new Map() };

function orderOf(r: ClusterResources, gateways: ReadGateways, routes: readonly RouteInfo[]): Order {
  const takers = new Map<string, RouteInfo>();
  const large = new Map<string, RouteInfo[]>();
  const byKey = new Map(gateways.gateways.map((g) => [gatewayKey(g), g] as const));
  for (const route of routes) {
    const accepted = route.parentRefs.filter((ref) => isGatewayRef(ref) && statusOf(route, ref)?.accepted?.status === 'True');
    for (const key of new Set(accepted.map(gatewayKey))) {
      const gw = byKey.get(key);
      if (!gw) continue;
      const listeners = listenersOf(r, gw, route, accepted.filter((ref) => gatewayKey(ref) === key));
      if (tooLarge(route, listeners)) {
        for (const l of listeners) {
          for (const host of hostsOn(l, route)) {
            const at = hostKey(key, route.kind, l.name, host);
            large.set(at, [...(large.get(at) ?? []), route]);
          }
        }
        continue;
      }
      for (const u of usesOf(route, listeners)) {
        const held = takers.get(takerKey(key, route.kind, u));
        if (!held || older(route, held)) takers.set(takerKey(key, route.kind, u), route);
      }
    }
  }
  return { takers, large };
}

interface Context {
  readonly r: ClusterResources;
  readonly clusterDomain: string;
  readonly gateways: Gateways;
  readonly order: Order;
}

interface Followed {
  readonly hosts: readonly string[];
  readonly hostsBehind: readonly HostBehind[];
  readonly behind: readonly BehindWorkload[];
  readonly notes: readonly string[];
  readonly anyWorkload: boolean;
}

interface FollowOptions {
  /** False where netatlas cannot tell that the route is attached, so no workload behind it is sure. */
  readonly sure: boolean;
  /** The parent Gateway, what it reports on the route's references, and its key for the older routes on it. */
  readonly gateway?: { readonly text: string; readonly key: string; readonly resolved?: RouteCondition; readonly ordered: boolean };
  /** The way's address, which every listener of a Gateway shares, so every line is at it. */
  readonly address: readonly string[];
}

/**
 * Where each line is reached: the way's address, on the ports of the listeners the line is written on. `on` gives each
 * line with the listener of one use of it; a line is on its listeners in the order the way lists them.
 */
function reachedOn(listeners: readonly (GatewayListener | undefined)[], address: readonly string[], on: readonly (readonly [line: string, listener: string])[]): ReachedAtOf {
  const names = Map.groupBy(on, ([line]) => line);
  return (line) => {
    const used = new Set((names.get(line) ?? []).map(([, listener]) => listener));
    return { address, ports: portsOn(listeners.filter((l) => used.has(l?.name ?? ''))) };
  };
}

/** Each line a listener writes from its hosts, with the listener, for a route whose lines are its hosts alone. */
const hostsOnListeners = (listeners: readonly (GatewayListener | undefined)[], route: RouteInfo, text: (host: string | undefined) => string): (readonly [string, string])[] =>
  listeners.flatMap((l) => hostsOn(l, route).map((host) => [text(host), l?.name ?? ''] as const));

const refText = (b: RouteBackendRef) => `${b.kind} ${workloadText(b.namespace, b.name)}`;

const isService = (b: RouteBackendRef) => b.group === '' && b.kind === 'Service';

/** What a RequestMirror filter's backend gets: a copy of each request, whose answer is ignored, so its workloads are reached too. */
const mirrorsOf = (rule: RouteRule): readonly RouteBackendRef[] => rule.mirrors ?? [];

/** A reference a rule sends requests to, and whether it gets them as a mirror. */
interface Target {
  readonly ref: RouteBackendRef;
  readonly mirror: boolean;
}

/**
 * Where a rule sends its requests: its backends, then its mirrors. A redirect answers the request itself, so its
 * backends get nothing; its mirrors still get a copy, since the Gateway API expects every filter of a rule to work
 * with the others except URLRewrite with RequestRedirect (apis/v1/httproute_types.go).
 */
const targetsOf = (rule: RouteRule): readonly Target[] => [
  ...(rule.redirect ? [] : rule.backendRefs.map((ref) => ({ ref, mirror: false }))),
  ...mirrorsOf(rule).map((ref) => ({ ref, mirror: true })),
];

/**
 * A route too large to follow one by one: its hosts as served with no paths, and the workloads of all its backends and
 * mirrors, none sure, since netatlas did not work out which of its rules are used. The one note says why, in place of a
 * note per backend.
 */
function followWhole(ctx: Context, route: RouteInfo, listeners: readonly (GatewayListener | undefined)[], address: readonly string[]): Followed {
  const lists: (readonly BehindWorkload[])[] = [];
  let anyWorkload = false;
  // A backend of weight 0 gets nothing, whichever rule is used.
  const refs = route.rules.flatMap(targetsOf).flatMap((t) => (t.mirror || t.ref.weight !== 0 ? [t.ref] : []));
  for (const b of refs) {
    if (!isService(b)) {
      anyWorkload = true;
      continue;
    }
    const behind = serviceBehind(ctx.r, b.namespace, b.name, ctx.clusterDomain);
    lists.push(behind.workloads.map((w) => ({ id: w.id, sure: false })));
    anyWorkload ||= behind.anyWorkload;
  }
  const hosts = [...new Set(listeners.flatMap((l) => hostsOn(l, route).map(hostText)))];
  const behind = mergeBehind(lists);
  return {
    hosts,
    hostsBehind: hostsLeadingTo(hosts, behind, reachedOn(listeners, address, hostsOnListeners(listeners, route, hostText))),
    behind,
    notes: [`cannot tell which of its rules are used: it combines ${pairCount(route, listeners)} hosts and matches, more than netatlas follows one by one (${MAX_ROUTE_USES}).`],
    anyWorkload,
  };
}

/** Where the route's rules lead through these listeners, `undefined` for one netatlas cannot name. */
function follow(ctx: Context, route: RouteInfo, listeners: readonly (GatewayListener | undefined)[], opts: FollowOptions): Followed {
  if (tooLarge(route, listeners)) return followWhole(ctx, route, listeners, opts.address);
  const uses = usesOf(route, listeners);
  const usesByRule = Map.groupBy(uses, (u) => u.rule);
  const notes: string[] = [];
  const lists: (readonly BehindWorkload[])[] = [];
  const reached: Reached[] = [];
  // The listener of each use that is used, so a line is reached on the listeners that take it for this route.
  const liveOn: (readonly [string, string])[] = [];
  let anyWorkload = false;
  const gateway = opts.gateway;
  const ordered = gateway?.ordered ? gateway : undefined;
  // The Gateway reports on all of a route's references at once, those of its mirrors and of backends of every kind
  // among them, so a refusal names a backend only where it is the one reference into another namespace.
  const elsewhere = new Set(
    route.rules.flatMap((rule) => [...rule.backendRefs, ...mirrorsOf(rule)].filter((b) => b.namespace !== route.namespace).map((b) => JSON.stringify([b.group, b.kind, b.namespace, b.name]))),
  );
  const earliest = new Map<string, number>();
  for (const u of uses) {
    const key = JSON.stringify([u.listener, u.key]);
    earliest.set(key, Math.min(earliest.get(key) ?? u.rule, u.rule));
  }

  const neverUsed = (u: Use): string | null => {
    const first = ordered ? ctx.order.takers.get(takerKey(ordered.key, route.kind, u)) : undefined;
    if (first && first !== route) return `never used for ${u.line}: ${routeText(first)} takes it first.`;
    if ((earliest.get(JSON.stringify([u.listener, u.key])) ?? u.rule) < u.rule) return `never used for ${u.line}: an earlier rule takes it first.`;
    return null;
  };

  // A route too large to follow one by one may take any request on its hosts first, whatever its age, since its
  // matches were not compared.
  const largeBefore = (u: Use): readonly RouteInfo[] => (ordered ? (ctx.order.large.get(hostKey(ordered.key, route.kind, u.listener, u.host)) ?? []).filter((other) => other !== route) : []);

  route.rules.forEach((rule, index) => {
    // One plain match of a rule makes its workloads sure for the way, but never on a regular expression's own line.
    let regexOnly = false;
    let regexSome = false;
    let unordered = false;
    const live: Use[] = [];
    if (MATCHING_KINDS.has(route.kind)) {
      for (const u of usesByRule.get(index) ?? []) {
        const note = neverUsed(u);
        if (note === null) {
          live.push(u);
          liveOn.push([u.line, u.listener]);
        } else notes.push(note);
      }
      if (!live.length) return;
      if (rule.redirect) notes.push(...live.map((u) => `no workload for ${u.line}: it answers with a redirect.`));
      regexOnly = live.every((u) => u.regex);
      regexSome = live.some((u) => u.regex);
      for (const u of live) {
        for (const other of largeBefore(u)) notes.push(`cannot tell whether ${routeText(other)} takes ${hostText(u.host)} first: it has more hosts and matches than netatlas follows one by one.`);
      }
      unordered = live.every((u) => largeBefore(u).length > 0);
    }
    const own: (readonly BehindWorkload[])[] = [];
    const reach = (b: RouteBackendRef, mirror: boolean) => {
      const text = refText(b);
      if (!isService(b)) {
        notes.push(`cannot tell: a backend is ${text}, which is no Service`);
        anyWorkload = true;
        return;
      }
      // A mirror has no weight: the Gateway API copies every request to it.
      if (!mirror && b.weight === 0) {
        notes.push(`${text} gets no request: its weight is 0.`);
        return;
      }
      let sure = opts.sure && !regexOnly && !unordered;
      if (regexSome) notes.push(matchDoubtNote(text, 'regex'));
      // ResolvedRefs True means the Gateway resolved every reference, so a ReferenceGrant admits one in another namespace.
      const resolved = gateway?.resolved;
      if (b.namespace !== route.namespace && resolved?.status !== 'True') {
        if (gateway && resolved?.status === 'False' && resolved.reason === 'RefNotPermitted') {
          if (elsewhere.size === 1) {
            notes.push(`${text}: not reached: ${gateway.text} reports that no ReferenceGrant in ${b.namespace} admits it.`);
            return;
          }
          notes.push(`cannot tell which backends in other namespaces ${gateway.text} refused: netatlas does not read ReferenceGrants.`);
        } else {
          notes.push(`${text}: allowed only where a ReferenceGrant in ${b.namespace} admits it, which netatlas does not read`);
        }
        sure = false;
      }
      if (mirror) notes.push(`${text}: gets a copy of the requests: the route mirrors them there.`);
      const behind = serviceBehind(ctx.r, b.namespace, b.name, ctx.clusterDomain);
      own.push(behind.workloads.map((w) => ({ id: w.id, sure: sure && w.sure })));
      notes.push(...behind.notes.map((note) => `${text}: ${note}`));
      anyWorkload ||= behind.anyWorkload;
    };
    for (const t of targetsOf(rule)) reach(t.ref, t.mirror);
    lists.push(...own);
    // A use another route or an earlier rule takes first is not live, so its line gets nothing from this rule.
    const workloads = mergeBehind(own);
    // netatlas cannot tell which requests a regular expression takes, so its line names each workload as not sure.
    const unsure = workloads.map((w) => ({ id: w.id, sure: false }));
    for (const u of live) reached.push([u.line, u.regex ? unsure : workloads]);
  });

  const hosts = hostLines(route, listeners, uses);
  const behind = mergeBehind(lists);
  // A line every use of which another route or an earlier rule takes is still written, on the listeners it is on.
  const written = new Set(liveOn.map(([line]) => line));
  const on = [...liveOn, ...uses.filter((u) => !written.has(u.line)).map((u) => [u.line, u.listener] as const)];
  // A TLSRoute has no matches: every connection a listener takes on any of its hostnames goes to every backend.
  const hostsBehind =
    route.kind === 'TLSRoute'
      ? hostsLeadingTo(hosts, behind, reachedOn(listeners, opts.address, hostsOnListeners(listeners, route, (host) => `${hostText(host)} (TLS)`)))
      : hostsBehindOf(hosts, reached, reachedOn(listeners, opts.address, on));
  return { hosts, hostsBehind, behind, notes: [...new Set(notes)], anyWorkload };
}

type Named = Pick<WayIn, 'kind' | 'id' | 'namespace' | 'object'>;

const named = (route: RouteInfo, id: string, object: string): Named => ({ kind: 'gateway-route', id: `gateway-route/${id}`, namespace: route.namespace, object });

/**
 * A way that opens nothing: no address in use, no port, host or workload, and the one note that says why. It names
 * nobody who may connect, since any address beside a way that opens nothing would say more than netatlas knows.
 */
const closed = (name: Named, note: string): WayIn => ({
  ...name,
  address: ['not in use'],
  ports: [],
  hosts: [],
  hostsBehind: [],
  from: [],
  behind: [],
  notes: [note],
  anyWorkload: false,
  opens: false,
});

/** A way through a parent netatlas cannot name or read: its address and ports unknown, its workloads not sure. */
function unsureWay(ctx: Context, route: RouteInfo, name: Named, note: string): WayIn {
  const followed = follow(ctx, route, [undefined], { sure: false, address: CANNOT_TELL });
  return { ...name, address: CANNOT_TELL, ports: CANNOT_TELL, hosts: followed.hosts, hostsBehind: followed.hostsBehind, from: ANY_ADDRESS, behind: followed.behind, notes: [note, ...followed.notes], anyWorkload: followed.anyWorkload, opens: true };
}

function gatewayWay(ctx: Context, route: RouteInfo, refs: readonly RouteParentRef[]): WayIn | null {
  const [{ namespace, name: gwName }] = refs as [RouteParentRef, ...RouteParentRef[]];
  const gwText = `Gateway ${workloadText(namespace, gwName)}`;
  const name = named(route, `${route.namespace}/${route.kind}/${route.name}/${namespace}/${gwName}`, `${routeText(route)} on ${gwText}`);
  const { gateways } = ctx;
  let gw: GatewayInfo | undefined;
  if (gateways.kind === 'none') return closed(name, `${gwText} does not exist.`);
  if (gateways.kind === 'read') {
    gw = gateways.gateways.find((g) => g.namespace === namespace && g.name === gwName);
    if (!gw) return closed(name, `${gwText} does not exist.`);
    // A route on a waypoint routes calls inside the mesh, not requests from outside the cluster.
    if (isWaypointGateway(gateways, gw)) return null;
  }
  const statuses = refs.map((ref) => statusOf(route, ref));
  const live = refs.filter((_, i) => statuses[i]?.accepted?.status !== 'False');
  if (!live.length) return closed(name, `${gwText} did not accept it: ${statuses.find((s) => s?.accepted)?.accepted?.reason}.`);
  const liveStatuses = live.map((ref) => statusOf(route, ref));
  // An entry with no Accepted condition, or one not yet True or False, says no more than a missing entry.
  const unsure = liveStatuses.some((s) => s?.accepted?.status !== 'True');
  const resolved = liveStatuses.find((s) => s?.resolvedRefs)?.resolvedRefs;
  const notes: string[] = [];
  if (gateways.kind === 'not-known') notes.push(`cannot tell: ${gateways.reason}`);
  if (unsure) notes.push(`cannot tell whether ${gwText} accepted it: no controller has written its status.`);
  const gateway = { text: gwText, key: `${namespace}/${gwName}`, resolved, ordered: !unsure && gw !== undefined };

  if (gw === undefined) {
    const followed = follow(ctx, route, [undefined], { sure: false, gateway, address: CANNOT_TELL });
    return { ...name, address: CANNOT_TELL, ports: CANNOT_TELL, hosts: followed.hosts, hostsBehind: followed.hostsBehind, from: ANY_ADDRESS, behind: followed.behind, notes: [...notes, ...followed.notes], anyWorkload: followed.anyWorkload, opens: true };
  }
  const listeners = listenersOf(ctx.r, gw, route, live);
  if (!listeners.length) notes.push(`cannot tell which listener of ${gwText} takes it.`);
  const address = gw.addresses.length ? gw.addresses.map(addressWords) : [NO_ADDRESS_YET];
  const followed = follow(ctx, route, listeners.length ? listeners : [undefined], { sure: !unsure, gateway, address });
  return {
    ...name,
    address,
    ports: portsOn(listeners),
    hosts: followed.hosts,
    hostsBehind: followed.hostsBehind,
    from: ANY_ADDRESS,
    behind: followed.behind,
    notes: [...new Set([...notes, ...followed.notes])],
    anyWorkload: followed.anyWorkload,
    opens: true,
  };
}

function routeWays(ctx: Context, route: RouteInfo): WayIn[] {
  const own = `${route.namespace}/${route.kind}/${route.name}`;
  const ways: WayIn[] = [];
  // useDefaultGateways attaches the route to every default Gateway of its scope, and nothing in the Gateway API makes a
  // parentRef turn that off, so the way is there whatever parents it also names.
  if (route.defaultGateways) ways.push(unsureWay(ctx, route, named(route, own, routeText(route)), 'cannot tell: it asks for the default Gateways, which netatlas does not work out'));
  const seen = new Set<string>();
  for (const ref of route.parentRefs) {
    // A route whose parent is a Service, or Istio's ServiceEntry, steers calls made inside the mesh, which is no way in.
    if (insideMesh(ref)) continue;
    const gatewayRef = isGatewayRef(ref);
    // One way per parent: the refs to several listeners of one Gateway are read together.
    const key = gatewayRef ? gatewayKey(ref) : `${ref.kind}/${ref.namespace}/${ref.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (gatewayRef) {
      const way = gatewayWay(ctx, route, route.parentRefs.filter((other) => isGatewayRef(other) && sameGateway(other, ref)));
      if (way) ways.push(way);
      continue;
    }
    const parent = `${ref.kind} ${workloadText(ref.namespace, ref.name)}`;
    ways.push(unsureWay(ctx, route, named(route, `${own}/${key}`, `${routeText(route)} on ${parent}`), `cannot tell: it attaches to ${parent}, which netatlas does not read`));
  }
  return ways;
}

/**
 * One way in per route and parent, the routes in the order of their kinds and then of the cluster's lists. A route kind
 * the cluster does not serve, or netatlas may not read, gives no way here; the line saying so belongs to the cluster's
 * whole list.
 */
export function gatewayRouteWaysIn(r: ClusterResources, clusterDomain: string): readonly WayIn[] {
  const routes = ROUTE_KINDS.flatMap((kind) => {
    const list = r.routes[kind];
    return typeof list === 'string' ? [] : list;
  });
  const gateways = gatewaysOf(r);
  const ctx: Context = { r, clusterDomain, gateways, order: gateways.kind === 'read' ? orderOf(r, gateways, routes) : NO_ORDER };
  return routes.flatMap((route) => routeWays(ctx, route));
}
