// The ways in that Istio's Gateways open: a VirtualService bound to a Gateway, followed as Istio 1.32's Gateway and
// VirtualService references define it, from the gateway pods the Gateway selects to the Services its routes name. What
// reaches those gateway pods from outside the cluster is a load balancer, node port, external IP, host port or host
// network, so the address of such a route is theirs. Where Istio leaves an outcome open, the way says it cannot tell.
import { compareText, workloadIdOf } from './classes';
import { hostsBehindOf, hostsLeadingTo, type MatchDoubt, matchDoubtNote, mergeBehind, type Reached, serviceBehind } from './exposure-behind';
import { hostPath } from './exposure-ingress';
import { podWaysIn } from './exposure-pods';
import { serviceWaysIn } from './exposure-services';
import { MAX_ROUTE_USES, type BehindWorkload, type ReachedAt, type WayIn } from './exposure-types';
import { forbidden, joinNames, mayNotReadText, workloadText } from './format';
import { exportedTo, hostSubsetOf, hostsMatch } from './istio-hosts';
import { isWaypoint, servesIstiod } from './istio-proxies';
import { meshSettingsOf, type FoundMesh } from './mesh-config';
import { matchesSelector } from './selectors';
import type { ClusterResources, IstioGatewayInfo, IstioServer, PodInfo, ServiceInfo, ServicePortInfo, VirtualServiceInfo, VsDestination, VsMatch, VsRoute, WatchedKind } from './types';
import { gatewaysOf } from './waypoints';

const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];

/** A value worked out once per key for one computation, however many ways ask for it. */
function cached<K, V>(work: (key: K) => V): (key: K) => V {
  const done = new Map<K, V>();
  return (key) => {
    if (!done.has(key)) done.set(key, work(key));
    return done.get(key) as V;
  };
}

interface Ref {
  readonly namespace: string;
  readonly name: string;
}

/** A gateway as a VirtualService names it: `<ns>/<name>`, or a bare name in the VirtualService's own namespace. */
function refOf(entry: string, own: string): Ref {
  const slash = entry.indexOf('/');
  return slash < 0 ? { namespace: own, name: entry } : { namespace: entry.slice(0, slash), name: entry.slice(slash + 1) };
}

const refText = (ref: Ref): string => workloadText(ref.namespace, ref.name);

const refKey = (ref: Ref): string => `${ref.namespace}/${ref.name}`;

const sameRef = (a: Ref, b: Ref): boolean => a.namespace === b.namespace && a.name === b.name;

/** The mesh config istiod applies to some gateway pods, or why netatlas does not know it. */
type Mesh = FoundMesh | string;

/** The gateway pods a Gateway configures; `unsure` where istiod's scoping setting could choose other pods. */
interface GatewayPods {
  readonly pods: readonly PodInfo[];
  readonly unsure: boolean;
  /** The pods the Gateway's selector picks in which netatlas sees no proxy, which may or may not be gateways. */
  readonly doubtful: ReadonlySet<PodInfo>;
}

/** What the whole cluster gives every Istio route: its objects, the mesh's defaults and the ways in to any pod. */
interface Context {
  readonly r: ClusterResources;
  readonly clusterDomain: string;
  readonly istioGateways: ReadonlyMap<string, IstioGatewayInfo>;
  readonly virtualServices: ReadonlyMap<string, VirtualServiceInfo>;
  /** The load balancers, node ports, external IPs, host ports and host networks of the cluster. */
  readonly outside: readonly WayIn[];
  /** The Service of each load balancer, node port and external IP way, by the way's id. */
  readonly serviceOfWay: ReadonlyMap<string, ServiceInfo>;
  /** The Ingress and Gateway route ways, which may lead to the gateway pods through a proxy of their own. */
  readonly others: readonly WayIn[];
  /** Whether a Service with no selector opens a way from outside while EndpointSlices, which name its pods, may not be read. */
  readonly slicesHide: boolean;
  readonly mesh: (revision: string | undefined) => Mesh;
  readonly gatewayPods: (gw: IstioGatewayInfo) => GatewayPods;
  readonly pairs: (vs: VirtualServiceInfo) => number;
}

type Scope = 'scoped' | 'unscoped' | 'unknown';

// Istio's default is not to scope; only the literal words netatlas reads decide, anything else it cannot tell.
const scopeOf = (value: string | undefined): Scope => (value === 'true' ? 'scoped' : value === undefined || value === 'false' ? 'unscoped' : 'unknown');

function gatewayPods(r: ClusterResources, gw: IstioGatewayInfo, scopes: ReadonlySet<Scope>): GatewayPods {
  // Only a proxy that runs as a router takes a Gateway's servers, and a Gateway with no selector applies to every one. A
  // selector reads labels alone, so a pod it picks with no proxy netatlas sees may run one or not; a sidecar or a
  // waypoint never takes a Gateway's servers.
  const picked = r.pods.filter((p) =>
    gw.selector === undefined
      ? p.proxyRole === 'router'
      : (p.proxyRole === 'router' || (p.proxyRole === undefined && !isWaypoint(p))) && matchesSelector({ matchLabels: gw.selector }, p.labels),
  );
  const doubtful = new Set(picked.filter((p) => p.proxyRole !== 'router'));
  const own = picked.filter((p) => p.namespace === gw.namespace);
  if (scopes.size === 1 && scopes.has('scoped')) return { pods: own, unsure: false, doubtful };
  if (scopes.size === 0 || (scopes.size === 1 && scopes.has('unscoped'))) return { pods: picked, unsure: false, doubtful };
  // istiod's pods disagree, or one is set in a way netatlas does not read: the wider choice, unsure where they differ.
  return { pods: picked, unsure: own.length !== picked.length, doubtful };
}

type RouteClass = 'http' | 'tls' | 'tcp' | 'auto';

// Istio 1.32.0, pkg/config/protocol/instance.go, IsHTTP: HTTP, HTTP2, HTTP_PROXY, GRPC and GRPC-Web are HTTP ports,
// and a protocol is read whatever its case.
const HTTP_PROTOCOLS: ReadonlySet<string> = new Set(['HTTP', 'HTTP2', 'HTTP_PROXY', 'GRPC', 'GRPC-WEB']);

/** Which of a VirtualService's route lists a server takes, by its protocol and TLS mode. */
function classOf(s: IstioServer): RouteClass {
  if (s.tlsMode === 'AUTO_PASSTHROUGH') return 'auto';
  const protocol = s.protocol.toUpperCase();
  const passthrough = s.tlsMode === 'PASSTHROUGH';
  if (HTTP_PROTOCOLS.has(protocol)) return 'http';
  if (protocol === 'HTTPS') return passthrough ? 'tls' : 'http';
  if (protocol === 'TLS' && passthrough) return 'tls';
  return 'tcp';
}

/**
 * The hosts a server serves of the VirtualService host `host`: `./h` admits the Gateway's own namespace, `ns/h` that
 * namespace, `*` or no namespace part every namespace; where the two hosts match either way round, istiod gives the pair
 * the narrower of them, which is the host the gateway serves.
 */
function servedHosts(server: IstioServer, gwNamespace: string, vsNamespace: string, host: string): string[] {
  return server.hosts.flatMap((written) => {
    const slash = written.indexOf('/');
    const part = slash < 0 ? '*' : written.slice(0, slash);
    const scope = part === '.' ? gwNamespace : part;
    const serverHost = written.slice(slash + 1);
    if ((scope !== '*' && scope !== vsNamespace) || !hostsMatch(serverHost, host)) return [];
    return [hostSubsetOf(host, serverHost) ? host : serverHost];
  });
}

/** Where requests stop with no destination netatlas follows, and whether they may still reach a workload. */
interface Stop {
  readonly note: string;
  readonly anyWorkload: boolean;
}

/** A rule as the gateway applies it, a delegate's rules already taken into its root's. */
interface Rule {
  /** Each match, `undefined` for a rule with none, which takes every request. */
  readonly matches: readonly (VsMatch | undefined)[];
  readonly route: VsRoute;
  /** Istio reads a short destination host in the namespace of the rule that holds it, which a delegate's rules make its own. */
  readonly namespace: string;
  /** Matches of a delegate that netatlas could not check lie within the root's. */
  readonly outside: ReadonlySet<VsMatch | undefined>;
  readonly stop?: Stop;
  /** Why netatlas cannot tell the gateway applies the rule at all, so none of its workloads is sure. */
  readonly doubt?: string;
}

/** A match that takes every request on a server whose port and Gateway it already fits. */
const catchAll = (m: VsMatch | undefined): boolean =>
  m === undefined || ((m.uri === undefined || (m.uri.kind === 'prefix' && m.uri.value === '/')) && !m.others.length && !m.unread.length && !m.sniHosts.length);

// The digests the reader keeps of what a condition asks are part of the key, so two rules that differ in a value differ.
const keyOf = (m: VsMatch | undefined): string => (m === undefined || catchAll(m) ? '*' : JSON.stringify([m.uri ?? null, m.sniHosts, m.others, m.unread]));

/** A delegate's uri lies within its root's: under the root's prefix, or equal to its exact path. */
function within(root: VsMatch['uri'], own: VsMatch['uri']): boolean {
  if (root === undefined || own === undefined) return true;
  if (root.kind === 'prefix') return own.kind !== 'regex' && own.value.startsWith(root.value);
  return root.kind === 'exact' && own.kind === 'exact' && own.value === root.value;
}

/** A delegate's match taken into the root's: the root's port and gateways, its own path where it names one. */
function combined(root: VsMatch | undefined, own: VsMatch | undefined): VsMatch | undefined {
  if (root === undefined) return own;
  if (own === undefined) return root;
  const uri = own.uri ?? root.uri;
  return {
    ...(uri === undefined ? {} : { uri }),
    ...(root.port === undefined ? {} : { port: root.port }),
    gateways: root.gateways,
    sniHosts: [],
    others: [...root.others, ...own.others],
    unread: [...root.unread, ...own.unread],
  };
}

const noMatches = new Set<VsMatch | undefined>();

const matchesOf = (route: VsRoute): readonly (VsMatch | undefined)[] => (route.matches.length ? route.matches : [undefined]);

/** Where a delegating rule hands its requests: the delegate, or why netatlas follows them no further. */
type Delegation = { readonly stop: Stop } | { readonly delegate: VirtualServiceInfo; readonly doubt?: string };

function delegation(ctx: Context, vs: VirtualServiceInfo, ref: Ref, mesh: Mesh): Delegation {
  const delegate = ctx.virtualServices.get(refKey(ref));
  if (!delegate) return { stop: { note: `cannot tell where requests go: its delegate VirtualService ${refText(ref)} does not exist.`, anyWorkload: true } };
  const meshDefault = typeof mesh === 'string' ? undefined : mesh.defaultVirtualServiceExportTo;
  if (!exportedTo(delegate.exportTo, delegate.namespace, vs.namespace, meshDefault)) {
    return { stop: { note: `cannot tell: its delegate ${refText(ref)} is not exported to ${vs.namespace}.`, anyWorkload: true } };
  }
  // With no exportTo of its own the delegate takes the mesh's default, which netatlas does not know here and which could hide it.
  if (typeof mesh === 'string' && !delegate.exportTo?.length) return { delegate, doubt: `cannot tell whether its delegate ${refText(ref)} is exported to ${vs.namespace}: ${mesh}.` };
  return { delegate };
}

const DELEGATES_AGAIN: Stop = { note: 'cannot tell: its delegate delegates again, which Istio does not support.', anyWorkload: true };

/** The http rules of a VirtualService, each delegating rule replaced by its delegate's rules, one level deep. */
function httpRules(ctx: Context, vs: VirtualServiceInfo, mesh: Mesh): Rule[] {
  return vs.http.flatMap((route): Rule[] => {
    const rootMatches = matchesOf(route);
    const plain: Rule = { matches: rootMatches, route, namespace: vs.namespace, outside: noMatches };
    if (route.action !== 'delegate' || route.delegate === undefined) return [plain];
    const d = delegation(ctx, vs, route.delegate, mesh);
    if ('stop' in d) return [{ ...plain, stop: d.stop }];
    return d.delegate.http.map((own): Rule => {
      const pairs = rootMatches.flatMap((root) => matchesOf(own).map((m) => ({ root, m, match: combined(root, m) })));
      return {
        matches: pairs.map((p) => p.match),
        route: own,
        namespace: d.delegate.namespace,
        outside: new Set(pairs.filter((p) => !within(p.root?.uri, p.m?.uri)).map((p) => p.match)),
        ...(d.doubt === undefined ? {} : { doubt: d.doubt }),
        ...(own.action === 'delegate' ? { stop: DELEGATES_AGAIN } : {}),
      };
    });
  });
}

const sum = (counts: readonly number[]): number => counts.reduce((a, b) => a + b, 0);

const matchCount = (route: VsRoute): number => matchesOf(route).length;

/** How many pairs of host and match a VirtualService gives, a delegate's rules counted into the rule that hands to it, without building them. */
function pairsOf(ctx: Context, vs: VirtualServiceInfo): number {
  const http = sum(
    vs.http.map((route) => {
      const delegate = route.action === 'delegate' && route.delegate !== undefined ? ctx.virtualServices.get(refKey(route.delegate)) : undefined;
      return matchCount(route) * (delegate ? Math.max(1, sum(delegate.http.map(matchCount))) : 1);
    }),
  );
  return vs.hosts.length * (http + sum(vs.tls.map(matchCount)) + sum(vs.tcp.map(matchCount)));
}

/** One host and path a VirtualService routes on one server of a Gateway, and where its rule sends those requests. */
interface Use {
  readonly server: IstioServer;
  /** The host as the server serves it. */
  readonly host: string;
  /** The host and path as the Hosts and paths cell shows it; `null` for a tcp route, which has none. */
  readonly text: string | null;
  readonly key: string;
  readonly catchAll: boolean;
  readonly rule: Rule;
  readonly doubts: readonly MatchDoubt[];
}

type Item = { readonly note: string } | { readonly use: Use };

/** The lines of the Hosts and paths cell for one match of a route on one host. */
function textsOf(cls: RouteClass, host: string, m: VsMatch | undefined): (string | null)[] {
  if (cls === 'tls') return (m?.sniHosts.length ? m.sniHosts : [host]).map((h) => `${h} (TLS)`);
  if (cls !== 'http') return [null];
  const uri = m?.uri;
  const path =
    uri === undefined ? hostPath(host, '/') : uri.kind === 'regex' ? `${host}, paths matching a regular expression` : `${hostPath(host, uri.value)}${uri.kind === 'exact' ? ' (exact)' : ''}`;
  // A condition is kept as its name and the digest of what it asks; a page names the condition, never the digest.
  const conditions = unique((m?.others ?? []).map((other) => other.split(' ', 1)[0]));
  return [conditions.length ? `${path}, only some requests (${conditions.join(', ')})` : path];
}

function doubtsOf(rule: Rule, m: VsMatch | undefined): MatchDoubt[] {
  return [
    ...(m?.uri?.kind === 'regex' ? (['regex'] as const) : []),
    ...(m?.unread.length ? (['caller'] as const) : []),
    ...(rule.outside.has(m) ? (['delegate-scope'] as const) : []),
  ];
}

/** A VirtualService with more pairs of host and match than netatlas follows one by one, and the hosts it serves on each server. */
interface Large {
  readonly pairs: number;
  readonly hosts: ReadonlyMap<IstioServer, readonly string[]>;
}

/** What a VirtualService routes on one Gateway's servers, before the gateway pods and the other VirtualServices are weighed. */
interface Routes {
  readonly items: readonly Item[];
  readonly serving: readonly IstioServer[];
  readonly redirecting: readonly IstioServer[];
  readonly large?: Large;
}

/** The way's cells from what reaches the gateway pods from outside the cluster. */
type Reach = Pick<WayIn, 'address' | 'ports' | 'from'>;

/** What a VirtualService does on one Gateway, before the other VirtualServices on it are weighed. */
interface Bound extends Routes {
  readonly vs: VirtualServiceInfo;
  readonly gw: IstioGatewayInfo;
  readonly way: Pick<WayIn, 'kind' | 'id' | 'namespace' | 'object'>;
  /** The gateway pods the VirtualService is exported to, which are the ones that use it. */
  readonly used: readonly PodInfo[];
  /** The mesh config of those gateway pods, which decides what a Service with no exportTo of its own is exported to. */
  readonly mesh: Mesh;
  /** Whether netatlas cannot tell which gateway pods take it, or whether any do, so no workload behind it is sure. */
  readonly unsure: boolean;
  /** The notes on the whole way, before those of its rules. */
  readonly notes: readonly string[];
  readonly reach: Reach;
  /**
   * Where a part of the way on these of its servers alone is reached; null where nothing outside the cluster carries the
   * port of any of them, so a route there is no way in, though the way is reached on its other servers.
   */
  readonly reachOn: (servers: readonly IstioServer[]) => ReachedAt | null;
}

type Closed = Pick<WayIn, 'address' | 'notes'> & Partial<Pick<WayIn, 'anyWorkload' | 'opens' | 'ports' | 'from' | 'hosts'>>;

const notInUse = (note: string): Closed => ({ address: ['not in use'], notes: [note] });

const CANNOT_TELL = ['cannot tell'];

/**
 * A way netatlas cannot follow: it may open, to any workload, so it is listed as open with the reason. Its ports and who
 * may connect are not known, which an empty cell would read as none; the hosts and paths it read stay.
 */
const cannotTell = (note: string, hosts: readonly string[] = []): Closed => ({
  address: CANNOT_TELL,
  ports: CANNOT_TELL,
  from: CANNOT_TELL,
  hosts,
  notes: [note],
  anyWorkload: true,
  opens: true,
});

// A kind netatlas may not read comes as an empty list, which must never read as none: no gateway pod, no way in.
const unread = (kind: WatchedKind, hosts: readonly string[] = []): Closed => cannotTell(`cannot tell: ${mayNotReadText([kind])}`, hosts);

const redirectNote = (s: IstioServer, gw: Ref): string => `no workload on port ${s.port}: Gateway ${refText(gw)} redirects every request there to HTTPS.`;

const bindNote = (s: IstioServer): string => `cannot tell: its server on port ${s.port} binds to ${s.bind}, which limits who reaches it.`;

/** The rules of a VirtualService on one Gateway, server by server, or why it opens nothing there. */
function routesOn(ctx: Context, vs: VirtualServiceInfo, gw: IstioGatewayInfo, mesh: Mesh): Closed | Routes {
  const gwText = refText(gw);
  const servers = gw.servers.flatMap((s) => {
    const cls = classOf(s);
    return cls === 'auto' ? [] : [{ s, cls, hosts: unique(vs.hosts.flatMap((h) => servedHosts(s, gw.namespace, vs.namespace, h))) }];
  });
  if (!servers.some((x) => x.hosts.length)) return notInUse(`Gateway ${gwText} takes none of its hosts.`);
  const items: Item[] = [];
  const serving: IstioServer[] = [], redirecting: IstioServer[] = [];
  const noRoute = notInUse(`None of its routes matches a port of Gateway ${gwText}.`);
  const pairs = ctx.pairs(vs);
  if (pairs > MAX_ROUTE_USES) {
    const lists: Readonly<Record<Exclude<RouteClass, 'auto'>, readonly VsRoute[]>> = { http: vs.http, tls: vs.tls, tcp: vs.tcp };
    const hosts = new Map<IstioServer, readonly string[]>();
    for (const { s, cls, hosts: served } of servers) {
      if (!served.length || !lists[cls].length) continue;
      if (cls === 'http' && s.httpsRedirect) {
        redirecting.push(s);
        items.push({ note: redirectNote(s, gw) });
        continue;
      }
      serving.push(s);
      hosts.set(s, served);
      if (s.bind !== undefined) items.push({ note: bindNote(s) });
    }
    return serving.length || redirecting.length ? { items, serving, redirecting, large: { pairs, hosts } } : noRoute;
  }
  const plain = (routes: readonly VsRoute[]): Rule[] => routes.map((route) => ({ matches: matchesOf(route), route, namespace: vs.namespace, outside: noMatches }));
  const rulesOf: Readonly<Record<Exclude<RouteClass, 'auto'>, Rule[]>> = { http: httpRules(ctx, vs, mesh), tls: plain(vs.tls), tcp: plain(vs.tcp) };
  const fits = (s: IstioServer) => (m: VsMatch | undefined) =>
    m === undefined || ((m.port === undefined || m.port === s.port) && (!m.gateways.length || m.gateways.some((g) => sameRef(refOf(g, vs.namespace), gw))));
  for (const { s, cls, hosts } of servers) {
    if (!hosts.length) continue;
    const applying = rulesOf[cls].map((rule) => ({ rule, matches: rule.matches.filter(fits(s)) })).filter((x) => x.matches.length);
    if (!applying.length) continue;
    if (cls === 'http' && s.httpsRedirect) {
      redirecting.push(s);
      items.push({ note: redirectNote(s, gw) });
      continue;
    }
    serving.push(s);
    if (s.bind !== undefined) items.push({ note: bindNote(s) });
    // Istio uses the first rule of a VirtualService that matches, so a match an earlier rule already takes is never used.
    const seen = new Set<string>();
    for (const { rule, matches } of applying) {
      const keys = matches.map(keyOf);
      matches.forEach((m, i) => {
        const key = keys[i] as string;
        const shadowed = seen.has('*') || seen.has(key);
        for (const host of hosts) {
          for (const text of textsOf(cls, host, m)) {
            if (shadowed) {
              if (text !== null) items.push({ note: `never used for ${text}: an earlier rule of this VirtualService takes it first.` });
            } else items.push({ use: { server: s, host, text, key, catchAll: catchAll(m), rule, doubts: doubtsOf(rule, m) } });
          }
        }
      });
      for (const key of keys) seen.add(key);
    }
  }
  return serving.length || redirecting.length ? { items, serving, redirecting } : noRoute;
}

/** The Hosts and paths cell of a VirtualService on a Gateway: its hosts and paths as served, or only its hosts where it is too large to follow. */
function hostsOf(routes: Routes): string[] {
  if (routes.large) return unique([...routes.large.hosts.values()].flat());
  return unique(routes.items.flatMap((i) => ('use' in i && i.use.text !== null ? [i.use.text] : [])));
}

/** The hosts and paths a VirtualService writes for a Gateway netatlas could not read, so not as any server serves them. */
function writtenHosts(ctx: Context, vs: VirtualServiceInfo, gw: Ref): string[] {
  if (ctx.pairs(vs) > MAX_ROUTE_USES) return unique(vs.hosts);
  const forGateway = (m: VsMatch | undefined) => m === undefined || !m.gateways.length || m.gateways.some((g) => sameRef(refOf(g, vs.namespace), gw));
  const lines = (cls: RouteClass, matches: readonly (VsMatch | undefined)[]) => matches.filter(forGateway).flatMap((m) => vs.hosts.flatMap((h) => textsOf(cls, h, m)));
  const http = httpRules(ctx, vs, ctx.mesh(undefined)).flatMap((rule) => lines('http', rule.matches));
  const tls = vs.tls.flatMap((route) => lines('tls', matchesOf(route)));
  return unique([...http, ...tls].filter((line): line is string => line !== null));
}

// A Service labelled so tells istiod not to translate a server port through it (pilot/pkg/model/gateway.go, resolvePorts).
const TRANSLATION_OFF = 'experimental.istio.io/disable-gateway-port-translation';

/** The ports a Service port sends to on these pods: its target port, by number or through a container port's name. */
function targetsOf(p: ServicePortInfo, pods: readonly PodInfo[]): number[] {
  const target = p.targetPort ?? p.port;
  return typeof target === 'number' ? [target] : unique(pods.flatMap((pod) => pod.ports.flatMap((cp) => (cp.name === target ? [cp.port] : []))));
}

/** The ports the gateway pods listen on, each with the server port it serves, and what netatlas cannot tell of them. */
interface Listening {
  readonly ports: ReadonlyMap<number, number>;
  readonly notes: readonly string[];
}

/**
 * The port the gateway pods listen on for each server port, as istiod resolves it for a Gateway that picks its pods by
 * label (pilot/pkg/model/gateway.go, resolvePorts, at 1.32.0): a server port that equals the port of a Service in front
 * of the pods is translated to that port's target port, the first match; with no such Service port it binds as written.
 * Where two Services name the server port with different target ports, which comes first is not known, so each is taken.
 */
function listening(ctx: Context, gw: Ref, pods: readonly PodInfo[], serverPorts: readonly number[]): Listening {
  const workloads = new Set(pods.map(workloadIdOf));
  const inFront = ctx.r.services.filter(
    (s) => !Object.hasOwn(s.labels, TRANSLATION_OFF) && serviceBehind(ctx.r, s.namespace, s.name, ctx.clusterDomain).workloads.some((w) => workloads.has(w.id)),
  );
  const ports = new Map<number, number>();
  const notes: string[] = [];
  for (const server of serverPorts) {
    const named = inFront.flatMap((s) => s.ports.filter((p) => p.port === server).flatMap((p) => targetsOf(p, pods).map((target) => ({ s, target }))));
    const targets = unique(named.map((n) => n.target));
    for (const port of targets.length ? targets : [server]) if (!ports.has(port)) ports.set(port, server);
    if (targets.length > 1) {
      const services = unique(named.map((n) => refText(n.s))).sort(compareText);
      // One Service alone gives several numbers where its target port is a name its pods give different ports.
      const why = services.length === 1 ? `Service ${services[0]} names it with a target port that its pods give different numbers` : `Services ${joinNames(services)} name it with different target ports`;
      notes.push(`cannot tell which port Gateway ${refText(gw)} listens on for its server port ${server}: ${why}.`);
    }
  }
  return { ports, notes };
}

/**
 * The Service ports or host ports of `way` that carry a listening port of the gateway pods, each with the port it opens
 * outside and the server port it reaches. A Service port carries the port its target names, by number or by name.
 */
function carried(ctx: Context, way: WayIn, pods: readonly PodInfo[], ports: ReadonlyMap<number, number>): { outside: number; server: number }[] {
  if (way.kind === 'host-network') return [...ports].map(([port, server]) => ({ outside: port, server }));
  if (way.kind === 'host-port') {
    const own = pods.filter((p) => !p.hostNetwork && `host-port/${workloadIdOf(p)}` === way.id);
    return own.flatMap((p) =>
      p.ports.flatMap((cp) => {
        const server = ports.get(cp.port);
        return cp.hostPort !== undefined && server !== undefined ? [{ outside: cp.hostPort, server }] : [];
      }),
    );
  }
  const service = ctx.serviceOfWay.get(way.id);
  if (!service) return [];
  return service.ports.flatMap((p) => {
    const outside = way.kind === 'node-port' ? p.nodePort : p.port;
    if (outside === undefined) return [];
    return targetsOf(p, pods).flatMap((target) => {
      const server = ports.get(target);
      return server === undefined ? [] : [{ outside, server }];
    });
  });
}

/** What reaches the gateway pods from outside on the servers' ports, or null where nothing does; with the notes on their ports. */
function reachOf(ctx: Context, gw: Ref, pods: readonly PodInfo[], servers: readonly IstioServer[]): { readonly reach: Reach | null; readonly notes: readonly string[] } {
  const { ports, notes } = listening(ctx, gw, pods, unique(servers.map((s) => s.port)));
  const protocol = (port: number) => servers.find((s) => s.port === port)?.protocol ?? '';
  const workloads = new Set(pods.map(workloadIdOf));
  const address: string[] = [], shown: string[] = [], from: string[] = [];
  for (const way of ctx.outside) {
    if (!way.behind.some((b) => workloads.has(b.id))) continue;
    const carrying = carried(ctx, way, pods, ports);
    if (!carrying.length) continue;
    // A node port's and a host port's lines each end with the port they open, so only the carrying ones are kept.
    const lines = way.kind === 'node-port' || way.kind === 'host-port' ? way.address.filter((line) => carrying.some((c) => line.endsWith(`, port ${c.outside}`))) : way.address;
    address.push(...lines.map((line) => `${line}, through ${way.object}`));
    shown.push(...carrying.map((c) => `${protocol(c.server)} ${c.outside}`));
    from.push(...way.from);
  }
  return { reach: address.length ? { address: unique(address), ports: unique(shown), from: unique(from) } : null, notes };
}

const NO_WAY_IN = ['no way in'];

const noWayIn = (gw: Ref): Closed => ({
  address: NO_WAY_IN,
  notes: [`No load balancer, node port, external IP, host port or host network leads to the pods of Gateway ${refText(gw)}.`],
});

/**
 * Why nothing netatlas follows from outside reaches the gateway pods: a closed way, or the note of an Ingress or Gateway
 * route that leads to them, behind which the gateway is a second proxy netatlas does not follow a request through.
 */
function unreached(ctx: Context, gw: Ref, pods: readonly PodInfo[], hosts: readonly string[]): Closed | { readonly secondProxy: string } {
  if (forbidden(ctx.r, 'services')) return unread('services', hosts);
  const workloads = new Set(pods.map(workloadIdOf));
  const via = unique(ctx.others.filter((w) => w.opens && w.behind.some((b) => workloads.has(b.id))).map((w) => w.object));
  if (via.length) {
    return {
      secondProxy: `cannot tell whether requests reach Gateway ${refText(gw)} from outside: ${joinNames(via)} ${via.length > 1 ? 'lead' : 'leads'} to its pods, and netatlas does not follow a request through a second proxy.`,
    };
  }
  // A Service with no selector reaches only the pods its EndpointSlices name, which could be the gateway's.
  if (ctx.slicesHide) return unread('endpointslices', hosts);
  return noWayIn(gw);
}

const SCOPE_NOTE = "cannot tell which gateway pods take it: istiod's PILOT_SCOPE_GATEWAY_TO_NAMESPACE is set in a way netatlas does not read.";

const UNKNOWN_REACH: Reach = { address: CANNOT_TELL, ports: CANNOT_TELL, from: CANNOT_TELL };

/** The notes on the gateway pods themselves, and whether they leave every workload behind the way unsure. */
function podNotes(ctx: Context, gw: IstioGatewayInfo, pods: GatewayPods, used: readonly PodInfo[], servers: readonly IstioServer[]): { readonly notes: string[]; readonly unsure: boolean } {
  const doubtful = used.filter((p) => pods.doubtful.has(p));
  const notes = [
    ...(pods.unsure ? [SCOPE_NOTE] : []),
    ...unique(doubtful.map((p) => workloadText(p.namespace, p.workload.name))).map(
      (text) => `cannot tell whether ${text} is a gateway of Istio: Gateway ${refText(gw)} picks its pods by label, and netatlas finds no gateway proxy in them.`,
    ),
  ];
  // A way that reaches a pod whose proxy runs as a router leads on for certain, whatever the doubtful pods are.
  const certain = doubtful.length === 0 || reachOf(ctx, gw, used.filter((p) => !pods.doubtful.has(p)), servers).reach !== null;
  return { notes, unsure: pods.unsure || !certain };
}

/**
 * What reaches the gateway pods on some of the Gateway's servers alone: its address lines and ports only, so a node
 * port line names only a node port that carries one of those servers' ports; null where nothing carries them. Many
 * lines share a few sets of servers, so each set is worked out once.
 */
function cachedReach(ctx: Context, gw: IstioGatewayInfo, used: readonly PodInfo[]): (servers: readonly IstioServer[]) => ReachedAt | null {
  const done = new Map<string, ReachedAt | null>();
  return (servers) => {
    const key = servers.map((s) => gw.servers.indexOf(s)).join(' ');
    if (!done.has(key)) {
      const { reach } = reachOf(ctx, gw, used, servers);
      done.set(key, reach ? { address: reach.address, ports: reach.ports } : null);
    }
    return done.get(key) ?? null;
  };
}

/** A VirtualService on one Gateway: its routes and what reaches them, or why it opens nothing there. */
function bind(ctx: Context, vs: VirtualServiceInfo, gw: IstioGatewayInfo, pods: GatewayPods): Closed | Omit<Bound, 'vs' | 'gw' | 'way'> {
  const gwText = refText(gw);
  const meshOf = (p: PodInfo) => ctx.mesh(p.istioRevision);
  const used = pods.pods.filter((p) => {
    const mesh = meshOf(p);
    return exportedTo(vs.exportTo, vs.namespace, p.namespace, typeof mesh === 'string' ? undefined : mesh.defaultVirtualServiceExportTo);
  });
  if (!used.length) return notInUse(`Gateway ${gwText} does not use it: it is not exported to ${joinNames(unique(pods.pods.map((p) => p.namespace)).sort(compareText))}.`);
  const meshes = used.map(meshOf);
  const mesh = meshes.find((m): m is string => typeof m === 'string') ?? (meshes[0] as Mesh);
  const routes = routesOn(ctx, vs, gw, mesh);
  if (!('serving' in routes)) return routes;
  const servers = routes.serving.length ? routes.serving : routes.redirecting;
  // With no exportTo of its own it takes the mesh's default, which netatlas does not know for these pods and could hide it.
  const meshDoubt = typeof mesh === 'string' && !vs.exportTo?.length ? [`cannot tell whether Gateway ${gwText} uses it: ${mesh}.`] : [];
  const { reach, notes: portNotes } = reachOf(ctx, gw, used, servers);
  const own = podNotes(ctx, gw, pods, used, servers);
  const notes = [...own.notes, ...portNotes, ...meshDoubt];
  const unsure = own.unsure || portNotes.length > 0 || meshDoubt.length > 0;
  // A Gateway that only redirects still answers on its ports, so they are where the way is reached.
  if (reach) return { ...routes, used, mesh, unsure, notes, reach, reachOn: cachedReach(ctx, gw, used) };
  const why = unreached(ctx, gw, used, hostsOf(routes));
  if ('secondProxy' in why) return { ...routes, used, mesh, unsure: true, notes: [...notes, why.secondProxy], reach: UNKNOWN_REACH, reachOn: () => UNKNOWN_REACH };
  return why;
}

/** The end of the note on a host that only a ServiceEntry netatlas may not read could name. */
const NO_SERVICE_ENTRIES = `, and ${mayNotReadText(['serviceentries'])}`;

/**
 * Whether a way of Istio's needed the ServiceEntries netatlas may not read. The cluster's list says so only then, and
 * learns it here, where the note is written, so a change to the note's words cannot silently drop the line.
 */
export const neededServiceEntries = (way: WayIn): boolean => way.notes.some((n) => n.endsWith(NO_SERVICE_ENTRIES));

/** Where one destination of a route leads, with its notes; `service` is its Service's text where it is one. */
interface Followed {
  readonly workloads: readonly BehindWorkload[];
  readonly notes: readonly string[];
  readonly anyWorkload: boolean;
  readonly service?: string;
  readonly unsure: boolean;
}

/** The gateway pods' namespaces and their mesh config, which decide whether a Service is exported to them. */
interface Audience {
  readonly namespaces: readonly string[];
  readonly mesh: Mesh;
}

/** Why the gateway may not send to a Service by its exportTo, or undefined where it does. */
function hiddenNote(s: ServiceInfo, audience: Audience): string | undefined {
  if (s.exportTo !== undefined) {
    const hidden = audience.namespaces.filter((ns) => !exportedTo(s.exportTo, s.namespace, ns, undefined));
    return hidden.length ? `its annotation networking.istio.io/exportTo does not name ${joinNames(hidden)}` : undefined;
  }
  // With no annotation the mesh's defaultServiceExportTo decides, where netatlas knows it for these gateway pods.
  const { mesh } = audience;
  if (typeof mesh === 'string') return mesh;
  const hidden = audience.namespaces.filter((ns) => !exportedTo(undefined, s.namespace, ns, mesh.defaultServiceExportTo));
  return hidden.length ? `the mesh config's defaultServiceExportTo does not name ${joinNames(hidden)}` : undefined;
}

function follow(ctx: Context, namespace: string, d: VsDestination, several: boolean, audience: Audience): Followed {
  const host = d.host.includes('.') ? d.host : `${d.host}.${namespace}.svc.${ctx.clusterDomain}`;
  const suffix = `.svc.${ctx.clusterDomain}`;
  const parts = host.endsWith(suffix) ? host.slice(0, -suffix.length).split('.') : [];
  if (parts.length === 2) {
    const [name, ns] = parts as [string, string];
    const service = `Service ${workloadText(ns, name)}`;
    if (several && d.weight === 0) return { workloads: [], notes: [`${service} gets no request: its weight is 0.`], anyWorkload: false, unsure: false };
    const behind = serviceBehind(ctx.r, ns, name, ctx.clusterDomain);
    const notes = behind.notes.map((n) => `${service}: ${n}`);
    let unsure = false;
    if (d.subset !== undefined && behind.workloads.length) {
      unsure = true;
      notes.push(`${service}: cannot tell which of its pods: the route names subset ${d.subset}, which a DestinationRule defines and netatlas does not read.`);
    }
    const s = ctx.r.services.find((x) => x.namespace === ns && x.name === name);
    const hidden = s && behind.workloads.length ? hiddenNote(s, audience) : undefined;
    if (hidden !== undefined) {
      unsure = true;
      notes.push(`${service}: cannot tell whether the gateway sends to it: ${hidden}.`);
    }
    return { workloads: behind.workloads, notes, anyWorkload: behind.anyWorkload, service, unsure };
  }
  if (several && d.weight === 0) return { workloads: [], notes: [], anyWorkload: false, unsure: false };
  const entries = ctx.r.serviceEntries === 'not-installed' ? [] : ctx.r.serviceEntries;
  const entry = entries.find((se) => se.spec.hosts.some((h) => hostsMatch(h, host)));
  if (entry) {
    const note = `cannot tell: ${host} is a host of ServiceEntry ${workloadText(entry.metadata.namespace, entry.metadata.name)}, which netatlas does not follow to a workload`;
    return { workloads: [], notes: [note], anyWorkload: true, unsure: false };
  }
  if (forbidden(ctx.r, 'serviceentries')) {
    return { workloads: [], notes: [`cannot tell: ${host} is no Service${NO_SERVICE_ENTRIES}`], anyWorkload: true, unsure: false };
  }
  return { workloads: [], notes: [`no workload for ${host}: it is no Service or ServiceEntry host, and Istio drops what it sends there.`], anyWorkload: false, unsure: false };
}

/** What a route sends its requests to, each with whether it is one of several destinations, where weight 0 means no request. */
interface Target {
  readonly d: VsDestination;
  readonly several: boolean;
  readonly mirror: boolean;
}

/**
 * A route's destinations, then its mirrors. A mirror gets a copy of each request the route takes whatever its weight, so
 * its workloads are reached as the destinations' are; only the destinations share the requests by weight.
 */
function targetsOfRoute(route: VsRoute): Target[] {
  const several = route.destinations.length > 1;
  return [...route.destinations.map((d) => ({ d, several, mirror: false })), ...(route.mirrors ?? []).map((d) => ({ d, several: false, mirror: true }))];
}

const mirrorNote = (service: string): string => `${service}: gets a copy of the requests: the route mirrors them there.`;

/**
 * The notes on the uses that share a served host with another VirtualService on one server of one Gateway, where Istio
 * does not define which comes first. Uses are grouped by server and host, and compared by key inside a group, so the
 * work grows with the uses and not with their pairs.
 */
function conflicts(bounds: readonly Bound[]): Map<Use, string[]> {
  interface Group {
    readonly uses: { readonly use: Use; readonly owner: Bound }[];
    readonly large: Bound[];
  }
  const groups = new Map<IstioServer, Map<string, Group>>();
  const groupOf = (server: IstioServer, host: string): Group => {
    const byHost = groups.get(server) ?? new Map<string, Group>();
    groups.set(server, byHost);
    const group = byHost.get(host) ?? { uses: [], large: [] };
    byHost.set(host, group);
    return group;
  };
  for (const b of bounds) {
    if (b.large) for (const [server, hosts] of b.large.hosts) for (const host of hosts) groupOf(server, host).large.push(b);
    for (const item of b.items) if ('use' in item && item.use.text !== null) groupOf(item.use.server, item.use.host).uses.push({ use: item.use, owner: b });
  }
  const order = new Map(bounds.map((b, i) => [b, i]));
  const found = new Map<Use, string[]>();
  for (const byHost of groups.values()) {
    for (const group of byHost.values()) {
      const owners = unique(group.uses.map((u) => u.owner));
      if (owners.length + group.large.length < 2) continue;
      const byKey = Map.groupBy(group.uses, (u) => u.use.key);
      const catchAlls = new Set(group.uses.filter((u) => u.use.catchAll).map((u) => u.owner));
      for (const { use, owner } of group.uses) {
        const against = new Set<Bound>([...(byKey.get(use.key) ?? []).map((u) => u.owner), ...catchAlls, ...(use.catchAll ? owners : [])]);
        against.delete(owner);
        const named = [...against].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
        const notes = named.map((other) => {
          const [first, second] = [refText(owner.vs), refText(other.vs)].sort(compareText) as [string, string];
          return `cannot tell: VirtualServices ${first} and ${second} both route ${use.text} on Gateway ${refText(owner.gw)}, and Istio does not define which comes first.`;
        });
        const larger = group.large.filter((l) => l !== owner);
        notes.push(...larger.map((l) => `cannot tell whether VirtualService ${refText(l.vs)} takes ${use.host} first: it has more hosts and matches than netatlas follows one by one.`));
        if (notes.length) found.set(use, unique(notes));
      }
    }
  }
  return found;
}

const audienceOf = (b: Bound): Audience => ({ namespaces: unique(b.used.map((p) => p.namespace)).sort(compareText), mesh: b.mesh });

/**
 * Where each line is reached, by its key (a host line, `null` for the line with no host, or a workload's line with no
 * host): on every server a use of it is on, together, so its ports keep the way's order (the servers' ports, then the
 * ports outside that carry them). A line on servers nothing outside carries is at none, as a closed way's hosts are; it
 * leads to no workload, so no page lists it as a line.
 */
function reachedOnServers<K>(b: Bound, on: readonly (readonly [key: K, server: IstioServer])[]): (key: K) => ReachedAt {
  const servers = Map.groupBy(on, ([key]) => key);
  return (key) => b.reachOn(b.gw.servers.filter((s) => (servers.get(key) ?? []).some(([, server]) => server === s))) ?? NOT_CARRIED;
}

const sameReach = (a: ReachedAt, b: ReachedAt): boolean =>
  a.address.length === b.address.length && a.ports.length === b.ports.length && a.address.every((x, i) => x === b.address[i]) && a.ports.every((x, i) => x === b.ports[i]);

const NOT_CARRIED: ReachedAt = { address: NO_WAY_IN, ports: [] };

const notCarriedNote = (s: IstioServer, gw: Ref): string =>
  `No load balancer, node port, external IP, host port or host network leads to port ${s.port} of Gateway ${refText(gw)}, so its routes on that port are no way in.`;

/** The way's cells from its items: the workloads behind each route, sure only where nothing leaves it open. */
function settle(ctx: Context, b: Bound, conflicting: Map<Use, string[]>): WayIn {
  if (b.large) return settleLarge(ctx, b, b.large);
  const behind: BehindWorkload[] = [];
  const reached: Reached[] = [];
  // What the uses that write no host line reach, apart from the host lines, which say nothing of how sure these are.
  const withoutHost: BehindWorkload[] = [];
  // Each workload a use that writes no host line reaches, with that use's server: its line is on those servers alone.
  const withoutHostOn: (readonly [id: string, server: IstioServer])[] = [];
  const notes: string[] = [...b.notes];
  const carriedUses: Use[] = [];
  let anyWorkload = false;
  const audience = audienceOf(b);
  for (const item of b.items) {
    if ('note' in item) {
      notes.push(item.note);
      continue;
    }
    const { use } = item;
    // A request from outside never reaches a server whose port nothing carries, so its routes lead nowhere from outside:
    // its workloads are left out here, and every page reads the way's lines and workloads from what this gives.
    if (b.reachOn([use.server]) === null) {
      notes.push(notCarriedNote(use.server, b.gw));
      continue;
    }
    carriedUses.push(use);
    const { rule } = use;
    const against = conflicting.get(use) ?? [];
    const unsure = b.unsure || use.server.bind !== undefined || against.length > 0 || use.doubts.length > 0 || rule.doubt !== undefined;
    if (rule.doubt !== undefined) notes.push(rule.doubt);
    if (rule.stop) {
      notes.push(rule.stop.note);
      anyWorkload ||= rule.stop.anyWorkload;
    } else if (rule.route.action === 'redirect') notes.push(`no workload for ${use.text}: it answers with a redirect.`);
    else if (rule.route.action === 'direct-response') notes.push(`no workload for ${use.text}: it answers the request itself.`);
    else {
      const own: BehindWorkload[] = [];
      for (const { d, several, mirror } of targetsOfRoute(rule.route)) {
        const f = follow(ctx, rule.namespace, d, several, audience);
        const service = f.service;
        if (mirror && service !== undefined) notes.push(mirrorNote(service));
        notes.push(...f.notes);
        anyWorkload ||= f.anyWorkload;
        if (service !== undefined && f.workloads.length) notes.push(...use.doubts.map((doubt) => matchDoubtNote(service, doubt)));
        own.push(...f.workloads.map((w) => ({ id: w.id, sure: w.sure && !unsure && !f.unsure })));
      }
      behind.push(...own);
      // A tcp route writes no host line, so its workloads are reached by the way's address only.
      if (use.text !== null) reached.push([use.text, own]);
      else {
        withoutHost.push(...own);
        withoutHostOn.push(...own.map((w) => [w.id, use.server] as const));
      }
    }
    notes.push(...against);
  }
  const hosts = hostsOf(b);
  const at = reachedOnServers(b, carriedUses.map((u) => [u.text, u.server] as const));
  // Only beside host lines can one name a workload and hide how surely a tcp route reaches it; alone, `behind` says it.
  // There too its servers differ from the host lines', so the line with no host is reached on its own.
  const hostless = hosts.length && carriedUses.some((u) => u.text === null) ? { behindWithoutHost: mergeBehind([withoutHost]), byAddress: at(null) } : {};
  // Two tcp routes on two servers each lead to a workload of their own, which is reached on its route's server alone.
  const shared = hostless.byAddress ?? b.reach;
  const ofWorkload = reachedOnServers(b, withoutHostOn);
  const apart = unique(withoutHostOn.map(([id]) => id)).flatMap((id) => (sameReach(ofWorkload(id), shared) ? [] : [[id, ofWorkload(id)] as const]));
  const byWorkload = apart.length ? { byAddressOf: Object.fromEntries(apart) } : {};
  return {
    ...b.way,
    ...b.reach,
    hosts,
    hostsBehind: hostsBehindOf(hosts, reached, at),
    behind: mergeBehind([behind]),
    ...hostless,
    ...byWorkload,
    notes: unique(notes),
    anyWorkload,
    opens: true,
  };
}

/**
 * A VirtualService too large to follow one by one: every workload its destinations and mirrors lead to is behind it,
 * none sure, with the one note on why. What its routes give where netatlas cannot follow them still makes the way lead
 * to workloads it cannot name.
 */
function settleLarge(ctx: Context, b: Bound, large: Large): WayIn {
  const audience = audienceOf(b);
  const targets: { readonly namespace: string; readonly target: Target }[] = [];
  let anyWorkload = false;
  const take = (namespace: string, route: VsRoute) => {
    if (route.action === 'route') targets.push(...targetsOfRoute(route).map((target) => ({ namespace, target })));
  };
  for (const route of b.vs.http) {
    if (route.action !== 'delegate' || route.delegate === undefined) {
      take(b.vs.namespace, route);
      continue;
    }
    const d = delegation(ctx, b.vs, route.delegate, b.mesh);
    if ('stop' in d) {
      anyWorkload ||= d.stop.anyWorkload;
      continue;
    }
    for (const own of d.delegate.http) {
      if (own.action === 'delegate') anyWorkload ||= DELEGATES_AGAIN.anyWorkload;
      else take(d.delegate.namespace, own);
    }
  }
  for (const route of [...b.vs.tls, ...b.vs.tcp]) take(b.vs.namespace, route);
  const workloads: BehindWorkload[] = [];
  for (const { namespace, target } of targets) {
    // A destination of weight 0 gets no request however large the route, so it is left out here as one by one.
    const f = follow(ctx, namespace, target.d, target.several, audience);
    anyWorkload ||= f.anyWorkload;
    workloads.push(...f.workloads.map((w) => ({ id: w.id, sure: false })));
  }
  const note = `cannot tell which of its rules are used: it combines ${large.pairs} hosts and matches, more than netatlas follows one by one (${MAX_ROUTE_USES}).`;
  const notes = unique([...b.notes, ...b.items.flatMap((i) => ('note' in i ? [i.note] : [])), note]);
  const hosts = hostsOf(b);
  const behind = mergeBehind([workloads]);
  const at = reachedOnServers(b, [...large.hosts].flatMap(([server, served]) => served.map((host) => [host, server] as const)));
  // Which rule a host's requests take was not worked out, so every host it serves may lead to any of its workloads.
  return { ...b.way, ...b.reach, hosts, hostsBehind: hostsLeadingTo(hosts, behind, at), behind, notes, anyWorkload, opens: true };
}

/** A way netatlas follows to no workload; the hosts and paths it read stay, each leading to none netatlas can name. */
const closedWay = (way: Bound['way'], closed: Closed): WayIn => ({
  ...way,
  ports: [],
  from: [],
  behind: [],
  anyWorkload: false,
  opens: false,
  ...closed,
  hosts: closed.hosts ?? [],
  hostsBehind: hostsLeadingTo(closed.hosts ?? [], [], () => ({ address: closed.address, ports: closed.ports ?? [] })),
});

/** A server that passes TLS through to the host the client names opens a way of its own, with no VirtualService. */
function passthroughWays(ctx: Context): WayIn[] {
  return [...ctx.istioGateways.values()].flatMap((gw) =>
    gw.servers.flatMap((s) => {
      if (classOf(s) !== 'auto') return [];
      const way = {
        kind: 'istio-route' as const,
        id: `istio-route/${gw.namespace}/${gw.name}/port/${s.port}`,
        namespace: gw.namespace,
        object: `Gateway ${refText(gw)}, port ${s.port}`,
      };
      if (forbidden(ctx.r, 'pods')) return [closedWay(way, unread('pods'))];
      const pods = ctx.gatewayPods(gw);
      if (!pods.pods.length) return [closedWay(way, notInUse(`Gateway ${refText(gw)} selects no gateway pod.`))];
      const { reach, notes: portNotes } = reachOf(ctx, gw, pods.pods, [s]);
      const note = 'cannot tell: it passes TLS through to the host the client names, which netatlas does not follow.';
      const notes = [...podNotes(ctx, gw, pods, pods.pods, [s]).notes, ...portNotes];
      if (reach) return [{ ...way, ...reach, hosts: [], hostsBehind: [], behind: [], notes: [...notes, note], anyWorkload: true, opens: true }];
      const why = unreached(ctx, gw, pods.pods, []);
      if ('secondProxy' in why) return [{ ...way, ...UNKNOWN_REACH, hosts: [], hostsBehind: [], behind: [], notes: [...notes, why.secondProxy, note], anyWorkload: true, opens: true }];
      return [closedWay(way, why)];
    }),
  );
}

/**
 * One way per VirtualService and each Istio Gateway it binds, then one per server that passes TLS through. Where
 * Istio's Gateways or VirtualServices are refused or not served at v1 there is no way here; the cluster's list says so.
 * `others` holds the Ingress and Gateway route ways of the same read, which may lead to the gateway pods.
 */
export function istioRouteWaysIn(r: ClusterResources, clusterDomain: string, others: readonly WayIn[]): readonly WayIn[] {
  const { istioGateways, virtualServices } = r;
  if (typeof istioGateways === 'string' || typeof virtualServices === 'string' || forbidden(r, 'istiogateways') || forbidden(r, 'virtualservices')) return [];
  const outside = [...serviceWaysIn(r, clusterDomain), ...podWaysIn(r)];
  const serviceOfWay = new Map<string, ServiceInfo>(r.services.flatMap((s) => ['load-balancer', 'node-port', 'external-ip'].map((kind) => [`${kind}/${s.namespace}/${s.name}`, s] as const)));
  const scopes = new Set(r.pods.filter((p) => servesIstiod(p, r)).map((p) => scopeOf(p.scopeGatewayToNamespace)));
  const ctx: Context = {
    r,
    clusterDomain,
    istioGateways: new Map(istioGateways.map((g) => [refKey(g), g])),
    virtualServices: new Map(virtualServices.map((v) => [refKey(v), v])),
    outside,
    serviceOfWay,
    others,
    slicesHide:
      forbidden(r, 'endpointslices') &&
      outside.some((w) => {
        const s = serviceOfWay.get(w.id);
        return s !== undefined && s.type !== 'ExternalName' && !Object.keys(s.selector).length;
      }),
    mesh: cached((revision: string | undefined) => meshSettingsOf(r, revision, 'its gateway pods run')),
    gatewayPods: cached((gw: IstioGatewayInfo) => gatewayPods(r, gw, scopes)),
    pairs: cached((vs: VirtualServiceInfo) => pairsOf(ctx, vs)),
  };
  const api = gatewaysOf(r);
  const apiGateways = typeof r.gateways === 'string' ? [] : r.gateways;
  // A Gateway of the Gateway API netatlas could not read could have the name a VirtualService is bound to.
  const apiUnknown = api.kind === 'not-known' && (typeof r.gateways === 'string' || forbidden(r, 'gateways')) ? api.reason : undefined;
  // In the cluster's order of VirtualServices; a bound one is settled once every VirtualService on its Gateway is known.
  const slots: (WayIn | Bound)[] = [];
  for (const vs of virtualServices) {
    // `mesh` names the sidecars, which are no way in.
    const named = vs.gateways.filter((g) => g !== 'mesh').map((g) => refOf(g, vs.namespace));
    // A Gateway named twice, once bare and once with its namespace, is one binding.
    const refs = named.filter((ref, i) => named.findIndex((other) => sameRef(other, ref)) === i);
    for (const ref of refs) {
      const text = refText(ref);
      const way = {
        kind: 'istio-route' as const,
        id: `istio-route/${vs.namespace}/${vs.name}/${ref.namespace}/${ref.name}`,
        namespace: vs.namespace,
        object: `VirtualService ${refText(vs)} on Gateway ${text}`,
      };
      const gw = ctx.istioGateways.get(refKey(ref));
      if (!gw) {
        // Istio's support for a VirtualService bound to a Gateway of the Gateway API is not settled.
        const closed = apiGateways.some((g) => sameRef(g, ref))
          ? cannotTell(`cannot tell: ${text} is a Gateway of the Gateway API, and netatlas does not follow a VirtualService bound to one.`, writtenHosts(ctx, vs, ref))
          : apiUnknown !== undefined
            ? cannotTell(`cannot tell: ${apiUnknown}`, writtenHosts(ctx, vs, ref))
            : notInUse(`Gateway ${text} does not exist.`);
        slots.push(closedWay(way, closed));
        continue;
      }
      if (forbidden(r, 'pods')) {
        const routes = routesOn(ctx, vs, gw, ctx.mesh(undefined));
        slots.push(closedWay(way, 'serving' in routes ? unread('pods', hostsOf(routes)) : routes));
        continue;
      }
      const pods = ctx.gatewayPods(gw);
      const result = pods.pods.length ? bind(ctx, vs, gw, pods) : notInUse(`Gateway ${text} selects no gateway pod.`);
      slots.push('items' in result ? { vs, gw, way, ...result } : closedWay(way, result));
    }
  }
  const conflicting = conflicts(slots.filter((x): x is Bound => 'items' in x));
  return [...slots.map((x) => ('items' in x ? settle(ctx, x, conflicting) : x)), ...passthroughWays(ctx)];
}
