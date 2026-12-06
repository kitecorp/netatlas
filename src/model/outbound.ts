// The rows of the Outbound page: each destination outside the cluster, the workloads that may call it by the network's
// policies (NetworkPolicies and Cilium's) and by Istio, the workloads that do call it by their own proxies' reports, and
// the workloads Kubescape saw call it; and the short list the map's Internet node shows.
import { unreadViewKinds } from './cannot-read';
import { NOT_ANSWERING, type ConnectionsNote } from './connections-note';
import { compareText, workloadIdOf, type PodClass } from './classes';
import { countSentence, searchedBy } from './filter-count';
import { callerOf, destinationOf, workloadIndex, type Caller, type Destination, type WorkloadIndex } from './destinations';
import { cannotReadDepends, count, formatBytes, formatRequests, joinNames, unreadNetworkPolicyKinds, workloadText } from './format';
import { byOrder } from './graph';
import { cidrText } from './netpol';
import { allowedAfterDenies, networkEvaluator, type NetworkEvaluator } from './network';
import { nameOnOtherPortText, uniqueNames } from './observed';
import { nameKey, nameText, STILL_LEARNING, type OutsideDestination } from './observed-common';
import {
  entriesSeenFrom,
  istioLayer,
  istioVerdict,
  isUnsure,
  netpolVerdictOnPorts,
  serviceEntryTargets,
  targetsPerPort,
  transportOf,
  type IstioLayer,
  type NetpolTarget,
  type PortTargets,
  type Verdict,
} from './outbound-mode';
import { formatPorts, isProtocol, NONE, union, type PortSet } from './ports';
import type { PromSample } from './prometheus-answer';
import { fromSource } from './samples';
import { OUTSIDE_MESH_NODE } from './traffic';
import type { TrafficFigures, TrafficNote, TrafficSnapshot } from './traffic-status';
import type { ClusterResources, ClusterSnapshot, ServiceEntryObject } from './types';

export type OutboundKind = 'named' | 'seen' | 'blocked' | 'unregistered' | 'unattributed' | 'egress-gateway' | 'mesh-cluster' | 'address-range' | 'any' | 'kubescape';

/** A workload that may call the destination, as `<namespace> / <name>`, with its verdict on each layer. */
export interface MayCall {
  readonly workload: string;
  readonly netpol: string;
  readonly istio: string;
}

/**
 * Workloads of one May call cell that share both verdict texts: the view prints the workloads, then
 * `and <more> more` when `more` is above 0, then the two lines once.
 */
export interface MayCallGroup {
  /** At most the cap's number of workloads. */
  readonly workloads: readonly string[];
  /** How many workloads of the group the cap left out, 0 when none. */
  readonly more: number;
  readonly netpol: string;
  readonly istio: string;
}

/**
 * A workload that calls the destination, each figure per second: `requests`, `bytes` (both directions
 * summed), and `rate`, its requests plus its closed connections. `text` is its requests when it has any,
 * else its bytes; the figures stay so that the short list can sum several callers.
 */
export interface DoCall {
  readonly workload: string;
  readonly text: string;
  readonly rate: number;
  readonly requests: number;
  readonly bytes: number;
}

/** A workload Kubescape saw call the destination, the ports it called it on (`TCP 8080`), and whether Kubescape still learns it. */
export interface SeenCall {
  readonly workload: string;
  readonly ports: string;
  readonly learning: boolean;
}

export interface OutboundRow {
  readonly kind: OutboundKind;
  readonly destination: string;
  readonly ports: string;
  readonly mayCall: readonly MayCall[];
  readonly othersMay: number;
  readonly doCall: readonly DoCall[];
  /** The workloads Kubescape saw call the destination, by workload. */
  readonly seen: readonly SeenCall[];
  /** The addresses Kubescape saw at the destination, listed under it; none where the destination is the address. */
  readonly addresses: readonly string[];
  /** The other names Kubescape saw for the destination's addresses, listed under it with them. */
  readonly otherNames?: readonly string[];
  /** Under an address with no name of its own, the name Kubescape saw for it on another port (`nameOnOtherPortText`). */
  readonly nameOnOtherPort?: string;
  readonly note?: string;
}

export interface ShortList {
  /** `kind` tells a host or an address range from a sentence, which the panel sets as the table does. */
  readonly top: readonly { readonly kind: OutboundKind; readonly destination: string; readonly text: string }[];
  readonly named: number;
  /** The destinations only Kubescape saw: rows of kind `kubescape`. */
  readonly onlyKubescape: number;
}

/** The kinds that get one row per caller, in the order the view lists them. */
const PER_CALLER = ['blocked', 'unregistered', 'unattributed', 'egress-gateway'] as const;

type PerCallerKind = (typeof PER_CALLER)[number];

/** The kinds a call out of the cluster lands in. */
type CalledKind = 'named' | 'seen' | PerCallerKind | 'mesh-cluster';

const isPerCaller = (kind: CalledKind): kind is PerCallerKind => (PER_CALLER as readonly CalledKind[]).includes(kind);

/** What each row says that its figures cannot: why netatlas names no host, counts nothing, or lists no calls. */
const NOTES: Readonly<Record<PerCallerKind | 'address-range' | 'any' | 'kubescape', string>> = {
  blocked: 'Istio refused these calls: the host is not registered.',
  unregistered: 'Istio keeps no host, SNI or IP for these calls, so netatlas cannot name the destination.',
  unattributed: 'ztunnel recorded no destination for these calls.',
  'egress-gateway': "Istio splits this link in two: the gateway's own calls are listed under their hosts.",
  'address-range': 'Istio records no address, so calls to this range are not counted here.',
  any: 'What these workloads call is listed in the rows above.',
  kubescape:
    'Istio has no record of calls to this address. Istio names no destination for TCP or TLS to a host it does not know (the Unregistered rows may be these calls), and measures neither DNS over UDP nor callers outside the mesh.',
};

/** A row Kubescape saw no call to: no workload under Kubescape saw, and no address under the destination. */
const NOTHING_SEEN: Pick<OutboundRow, 'seen' | 'addresses'> = { seen: [], addresses: [] };

/** The map's Internet node lists the ten destinations with the most calls: Outbound lists every one. */
const SHORT_LIST_LENGTH = 10;

/** A destination whose address netatlas does not know, on a port it does not know: what a call is when only its kind is known. */
const UNKNOWN_ADDRESS: NetpolTarget = { addresses: null };

/** Istio layers that let a workload reach a host no rule names: no sidecar to stop it, or a mode that lets every host out. */
const OPEN_LAYERS: ReadonlySet<IstioLayer['kind']> = new Set(['any-domain', 'not-in-mesh']);

/** What the rows read about the cluster, worked out once per call. */
interface Context {
  readonly r: ClusterResources;
  readonly e: NetworkEvaluator;
  /**
   * Whether every network policy kind was read: NetworkPolicies, and Cilium's two where the cluster serves them. The
   * reader gives a kind it may not list as an empty list, which reads as no policy, so without them no network line is
   * a verdict and no address is said reachable.
   */
  readonly netpolRead: boolean;
  /** Each workload's network line where netatlas may not read a network policy kind, naming each it may not read. */
  readonly netpolUnread: Verdict;
  /** Each workload's classes, by workload id, in id order: the order the view lists workloads that do not call. */
  readonly classes: ReadonlyMap<string, readonly PodClass[]>;
  /** Each workload's `<namespace> / <name>`, by workload id. */
  readonly names: ReadonlyMap<string, string>;
  readonly layer: (c: PodClass) => IstioLayer;
}

function contextOf(r: ClusterResources): Context {
  // The evaluator's own classes, because it keeps the entries that select each of them and judges any other class afresh.
  const e = networkEvaluator(r);
  const classes = new Map<string, PodClass[]>();
  for (const c of [...e.classes].sort(byOrder((x) => x.workloadId))) classes.set(c.workloadId, [...(classes.get(c.workloadId) ?? []), c]);
  const layers = new Map(e.classes.map((c) => [c.id, istioLayer(c, r)]));
  const unread = unreadNetworkPolicyKinds(r);
  return {
    r,
    e,
    netpolRead: !unread.length,
    netpolUnread: { outcome: 'depends', text: cannotReadDepends(unread) },
    classes,
    names: new Map(r.pods.map((p) => [workloadIdOf(p), workloadText(p.namespace, p.workload.name)])),
    layer: (c) => layers.get(c.id) ?? istioLayer(c, r),
  };
}

/** A class's NetworkPolicy verdict on a destination served on these ports. */
const netpolLine = (ctx: Context, c: PodClass, targets: PortTargets): Verdict => (ctx.netpolRead ? netpolVerdictOnPorts(c, ctx.e, targets) : ctx.netpolUnread);

/** What one caller sent to one destination, each per second; `closed` counts its closed connections. */
interface Sent {
  requests: number;
  bytes: number;
  closed: number;
}

/** A caller as the view names it, and its workload's id when netatlas sees that workload. */
interface CallerRef {
  readonly text: string;
  readonly id: string | undefined;
}

/** The calls to one destination: the kind of row they make, and what each caller sent, by the caller's text. */
interface Called {
  readonly kind: CalledKind;
  readonly destination: string;
  readonly callers: Map<string, { readonly caller: CallerRef; readonly sent: Sent }>;
}

function callerRef(c: Caller, names: Context['names']): CallerRef {
  switch (c.kind) {
    case 'workload':
      return { text: names.get(c.id) ?? c.id, id: c.id };
    case 'unseen':
      return { text: workloadText(c.namespace, c.name), id: undefined };
    // A caller's own report names no workload only when an operator removed the label: Istio cannot name it.
    case 'outside-mesh':
      return { text: OUTSIDE_MESH_NODE.label, id: undefined };
    // Only a callee's report names a caller in another cluster, and the rows read the callers' own reports.
    case 'mesh-cluster':
      return { text: `Another cluster of the mesh (${c.cluster})`, id: undefined };
  }
}

/** A host as the rows match it: host names are compared without regard to case (RFC 4343). */
const hostKey = (host: string) => host.toLowerCase();

/** The row a call lands in; none for a call inside the cluster, which is not outbound. `external` maps each ServiceEntry host's key to the host as its entry writes it. */
function rowOf(d: Destination, external: ReadonlyMap<string, string>, names: Context['names']): Pick<Called, 'kind' | 'destination'> | undefined {
  switch (d.kind) {
    case 'workload':
    case 'unseen':
    case 'service':
      return undefined;
    // A ServiceEntry host, a wildcard one included, is reported as the entry writes it, whatever the case of the call's Host header.
    case 'external': {
      const named = external.get(hostKey(d.host));
      return named === undefined ? { kind: 'seen', destination: d.host } : { kind: 'named', destination: named };
    }
    case 'blackhole':
      return { kind: 'blocked', destination: d.host === undefined ? 'Blocked by REGISTRY_ONLY' : `Blocked by REGISTRY_ONLY: ${d.host}` };
    case 'unregistered':
      return { kind: 'unregistered', destination: 'Unregistered TLS or TCP traffic' };
    case 'unattributed':
      return { kind: 'unattributed', destination: 'Unattributed traffic' };
    case 'egress-gateway':
      return { kind: 'egress-gateway', destination: `Through the egress gateway ${names.get(d.id) ?? d.id}` };
    case 'mesh-cluster':
      return { kind: 'mesh-cluster', destination: `Another cluster of the mesh (${d.cluster})` };
  }
}

/** The callers' own reports, summed per (row, caller). Only the caller's proxy saw where a call left the cluster. */
function calledOf(f: TrafficFigures, ctx: Context, w: WorkloadIndex, clusterDomain: string, external: ReadonlyMap<string, string>): Called[] {
  const byKey = new Map<string, Called>();
  const sentBy = (s: PromSample): Sent | undefined => {
    const row = rowOf(destinationOf(s, w, clusterDomain), external, ctx.names);
    if (!row) return undefined;
    const caller = callerRef(callerOf(s, w), ctx.names);
    const key = JSON.stringify([row.kind, row.destination, isPerCaller(row.kind) ? caller.text : '']);
    const called = byKey.get(key) ?? { ...row, callers: new Map() };
    byKey.set(key, called);
    const known = called.callers.get(caller.text);
    if (known) return known.sent;
    const sent: Sent = { requests: 0, bytes: 0, closed: 0 };
    called.callers.set(caller.text, { caller, sent });
    return sent;
  };
  const add = (samples: readonly PromSample[], part: keyof Sent) => {
    for (const s of fromSource(samples)) {
      const sent = sentBy(s);
      if (sent) sent[part] += s.value;
    }
  };
  add(f.requests, 'requests');
  add(f.requestBytes, 'bytes');
  add(f.responseBytes, 'bytes');
  add(f.closed, 'closed');
  return [...byKey.values()];
}

/** Requests when there are any, else bytes: TCP and TLS carry no requests, only bytes. */
const figureText = (requests: number, bytes: number) => (requests > 0 ? formatRequests(requests) : formatBytes(bytes));

const sumOf = (calls: readonly DoCall[], figure: 'rate' | 'requests' | 'bytes') => calls.reduce((n, c) => n + c[figure], 0);

/** Rows by their callers' summed rate, highest first. */
const byRate = (a: OutboundRow, b: OutboundRow) => sumOf(b.doCall, 'rate') - sumOf(a.doCall, 'rate');

/**
 * Rows by their callers' summed bytes, most first: among rows of equal rate, the short list's tie-break,
 * because a long-lived TCP or TLS connection has no requests and closes no connection, so only its bytes count.
 */
const byBytes = (a: OutboundRow, b: OutboundRow) => sumOf(b.doCall, 'bytes') - sumOf(a.doCall, 'bytes');

/** Whether any caller of the row has a figure: a request, a closed connection (both in `rate`) or a byte. */
const hasFigures = (x: OutboundRow) => sumOf(x.doCall, 'rate') > 0 || sumOf(x.doCall, 'bytes') > 0;

interface Calling {
  readonly id: string | undefined;
  readonly call: DoCall;
}

/** A row's callers by rate, highest first, then by name, which is also the order they lead its may call list in. */
function callingOf(called: Called | undefined): Calling[] {
  return [...(called?.callers.values() ?? [])]
    .map(({ caller, sent }) => ({
      id: caller.id,
      call: { workload: caller.text, text: figureText(sent.requests, sent.bytes), rate: sent.requests + sent.closed, requests: sent.requests, bytes: sent.bytes },
    }))
    .sort((a, b) => b.call.rate - a.call.rate || compareText(a.call.workload, b.call.workload));
}

/** A caller netatlas does not see has no classes, so no verdict: it is listed under do call only. */
const classesOf = (ctx: Context, id: string | undefined) => (id === undefined ? [] : (ctx.classes.get(id) ?? []));

const line = (ctx: Context, c: PodClass, netpol: string, istio: string): MayCall => ({ workload: ctx.names.get(c.workloadId) ?? c.workloadId, netpol, istio });

/** A class's line where no host is known: its NetworkPolicy verdict on an unknown address, and its Istio layer. */
const layerLine = (ctx: Context, c: PodClass) => line(ctx, c, netpolLine(ctx, c, [UNKNOWN_ADDRESS]).text, ctx.layer(c).text);

/** Each line once: the classes of one workload differ only during a rollout, and most read alike even then. */
const distinct = (lines: readonly MayCall[]): MayCall[] => [...new Map(lines.map((l) => [JSON.stringify([l.workload, l.netpol, l.istio]), l])).values()];

/** A class's verdict on one host by each layer. */
type Judge = (c: PodClass) => { readonly netpol: Verdict; readonly istio: Verdict };

/**
 * A destination's May call: the workloads of `callers` first, then, when `listAllowed`, the other workloads a rule
 * of either layer lets call it, by workload id. Every other workload neither layer blocks is counted, not listed:
 * those are the workloads that may call any destination, and listing them would repeat them on every row.
 */
function mayCallOf(ctx: Context, judge: Judge, callers: readonly (string | undefined)[], listAllowed: boolean): Pick<OutboundRow, 'mayCall' | 'othersMay'> {
  const judged = new Map([...ctx.classes].map(([id, classes]) => [id, classes.map((c) => ({ c, ...judge(c) }))]));
  const linesOf = (id: string | undefined) => (id === undefined ? [] : (judged.get(id) ?? []).map((v) => line(ctx, v.c, v.netpol.text, v.istio.text)));
  const callerIds = new Set(callers);
  const others = [...judged].filter(([id]) => !callerIds.has(id));
  const isListed = (verdicts: readonly { netpol: Verdict; istio: Verdict }[]) => listAllowed && verdicts.some((v) => v.netpol.outcome === 'allowed' || v.istio.outcome === 'allowed');
  const listed = others.filter(([, verdicts]) => isListed(verdicts));
  const othersMay = others.filter(([, verdicts]) => !isListed(verdicts) && verdicts.some((v) => v.netpol.outcome !== 'blocked' && v.istio.outcome !== 'blocked')).length;
  return { mayCall: distinct([...callers.flatMap(linesOf), ...listed.flatMap(([id]) => linesOf(id))]), othersMay };
}

/** A host's row: its callers lead its May call, and only a ServiceEntry host lists the other workloads a rule lets call it. */
function hostRow(ctx: Context, kind: 'named' | 'seen', destination: string, ports: string, judge: Judge, called: Called | undefined): OutboundRow {
  const calling = callingOf(called);
  return { kind, destination, ports, ...mayCallOf(ctx, judge, calling.map((x) => x.id), kind === 'named'), doCall: calling.map((x) => x.call), ...NOTHING_SEEN };
}

/**
 * The hosts of the ServiceEntries for destinations outside the mesh, each with its entries by namespace
 * and name; an entry without a location is MESH_EXTERNAL, the proto's zero value. A MESH_INTERNAL entry
 * stands for a service inside the mesh, so its hosts get no row of their own, and a call to one is
 * listed as a seen host, so that no call out of the cluster goes missing from the view.
 */
function externalHosts(r: ClusterResources): Map<string, ServiceEntryObject[]> {
  const entries = r.serviceEntries === 'not-installed' ? [] : r.serviceEntries;
  const byHost = new Map<string, ServiceEntryObject[]>();
  for (const se of [...entries].sort(byOrder((x) => x.metadata.namespace, (x) => x.metadata.name))) {
    if (se.spec.location === 'MESH_INTERNAL') continue;
    for (const host of se.spec.hosts) byHost.set(host, [...(byHost.get(host) ?? []), se]);
  }
  return byHost;
}

/**
 * What a caller connects to when no sidecar redirects its call: the name's own address, which netatlas
 * does not know, on each port the entry serves, not the targetPort or endpoint port a sidecar would
 * connect to, over that port's transport (UDP for a UDP port, pkg/config/protocol/instance.go:48-50).
 */
const dialled = (se: ServiceEntryObject): PortTargets =>
  targetsPerPort(se, (port) => ({ addresses: null, ...(port && { port: { number: port.number, protocol: transportOf(port) } }) }));

function namedRow(ctx: Context, host: string, entries: readonly ServiceEntryObject[], called: Called | undefined): OutboundRow[] {
  const [first] = entries;
  if (!first) return [];
  const ports = [...new Set(entries.flatMap((se) => (se.spec.ports ?? []).map((p) => (p.protocol ? `${p.protocol} ${p.number}` : `${p.number}`))))].join(', ');
  // What leaves the pod: a sidecar connects as the entry its namespace sees says; without a sidecar, or
  // when the namespace sees none of the entries, nothing redirects the call to what the app dialled.
  const targetsFor = (c: PodClass) => {
    const [seen] = entriesSeenFrom(entries, c.namespace, ctx.r);
    return c.mesh === 'sidecar' && seen ? serviceEntryTargets(seen) : dialled(seen ?? first);
  };
  const judge: Judge = (c) => ({ netpol: netpolLine(ctx, c, targetsFor(c)), istio: istioVerdict(ctx.layer(c), host, c.namespace) });
  return [hostRow(ctx, 'named', host, ports, judge, called)];
}

/** A host seen only in plain HTTP's Host header: no entry tells its address or port. */
function seenRow(ctx: Context, called: Called): OutboundRow {
  const judge: Judge = (c) => ({ netpol: netpolLine(ctx, c, [UNKNOWN_ADDRESS]), istio: istioVerdict(ctx.layer(c), called.destination, c.namespace) });
  return hostRow(ctx, 'seen', called.destination, '', judge, called);
}

/** A row with no host to judge: its callers, each with its line where no host is known. */
function callersRow(ctx: Context, called: Called): OutboundRow {
  const calling = callingOf(called);
  return {
    kind: called.kind,
    destination: called.destination,
    ports: '',
    mayCall: distinct(calling.flatMap((x) => classesOf(ctx, x.id).map((c) => layerLine(ctx, c)))),
    othersMay: 0,
    doCall: calling.map((x) => x.call),
    ...NOTHING_SEEN,
    ...(isPerCaller(called.kind) && { note: NOTES[called.kind] }),
  };
}

/** The policies of one class that name an address block, and the ports they open to it. */
interface Naming {
  readonly policies: string[];
  ports: PortSet;
}

/**
 * One row per address block the egress rules that apply name, each with the workloads whose rules name
 * it, each with the ports its own rules open to it, and the ports all of them open. Workloads that
 * reach every address are on the `any` row, so they are not counted here. NetworkPolicies netatlas may
 * not read name no block it knows of. The allows are read after the denies, as the map's line to the
 * Internet is, so that the row and the line say the same.
 */
function rangeRows(ctx: Context): OutboundRow[] {
  if (!ctx.netpolRead) return [];
  const byRange = new Map<string, { readonly naming: Map<PodClass, Naming>; ports: PortSet }>();
  for (const classes of ctx.classes.values()) {
    for (const c of classes) {
      const rules = ctx.e.addresses(c);
      if (rules === 'any') continue;
      for (const rule of allowedAfterDenies(rules)) {
        // A row lists who may call the range for certain: a rule netatlas cannot tell holds, or that a deny may refuse, proves no one may.
        if (!rule.block || rule.cannotTell !== undefined) continue;
        const text = cidrText(rule.block), range = byRange.get(text) ?? { naming: new Map<PodClass, Naming>(), ports: NONE };
        const naming = range.naming.get(c) ?? { policies: [], ports: NONE };
        if (rule.via) naming.policies.push(rule.via.name);
        naming.ports = union(naming.ports, rule.ports);
        range.naming.set(c, naming);
        range.ports = union(range.ports, rule.ports);
        byRange.set(text, range);
      }
    }
  }
  return [...byRange]
    .sort(([a], [b]) => compareText(a, b))
    .map(([text, { naming, ports }]): OutboundRow => ({
      kind: 'address-range',
      destination: text,
      ports: formatPorts(ports),
      // Worded as netpolVerdict words an allowed address, so that the two read alike, with the class's own
      // ports: the row's ports are every class's, and one class's rule opens no port for another.
      mayCall: distinct(
        [...naming].map(([c, own]) => line(ctx, c, `allowed by ${joinNames([...new Set(own.policies)].map((p) => `${p} (${text})`))} on ${formatPorts(own.ports)}`, ctx.layer(c).text)),
      ),
      othersMay: 0,
      doCall: [],
      ...NOTHING_SEEN,
      note: NOTES['address-range'],
    }));
}

/**
 * Whether a class's egress reaches addresses no rule names: no policy restricts it, or an allow with no peers admits
 * every address. A rule with no block that names hosts or that netatlas cannot tell holds is not one of every address.
 */
function reachesAnyAddress(e: NetworkEvaluator, c: PodClass): boolean {
  const rules = e.addresses(c);
  return rules === 'any' || rules.some((rule) => rule.block === null && !rule.deny && !isUnsure(rule));
}

/**
 * One row for every workload that neither layer keeps to named destinations, by workload text, rather
 * than those workloads on every host's row; none when no workload is open. The row states a permission,
 * not a destination, so it counts no calls: each call is on the row of where it went.
 */
function anyRows(ctx: Context): OutboundRow[] {
  // A network policy netatlas may not read could restrict any workload's egress.
  if (!ctx.netpolRead) return [];
  const open = [...ctx.classes.values()].flat().filter((c) => reachesAnyAddress(ctx.e, c) && OPEN_LAYERS.has(ctx.layer(c).kind));
  if (!open.length) return [];
  // The sort is stable, so the lines of one workload during a rollout keep their order.
  const mayCall = distinct(open.map((c) => layerLine(ctx, c))).sort((a, b) => compareText(a.workload, b.workload));
  return [{ kind: 'any', destination: 'Any other address or domain', ports: '', mayCall, othersMay: 0, doCall: [], ...NOTHING_SEEN, note: NOTES.any }];
}

/** Ports as `TCP 8078, TCP 8080`: each once, by protocol, then number. */
const portsText = (ports: readonly Pick<OutsideDestination, 'protocol' | 'port'>[]): string =>
  [...new Set(ports.toSorted((a, b) => compareText(a.protocol, b.protocol) || a.port - b.port).map((p) => `${p.protocol} ${p.port}`))].join(', ');

/** The workloads Kubescape saw call these destinations, each once with every port it called them on, by workload. */
function seenOf(ctx: Context, destinations: readonly OutsideDestination[]): SeenCall[] {
  const calls = destinations.flatMap((d) => d.callers.map((c) => ({ workload: ctx.names.get(c.id) ?? c.id, learning: c.learning, at: d })));
  return [...Map.groupBy(calls, (c) => c.workload)]
    .map(([workload, of]) => ({ workload, ports: portsText(of.map((c) => c.at)), learning: of.some((c) => c.learning) }))
    .sort((a, b) => compareText(a.workload, b.workload));
}

/** Whether one of the destination's names is the host, compared as Kubescape's names are. */
const isAt = (d: OutsideDestination, host: string) => d.names.some((n) => nameKey(n) === nameKey(host));

/** A host's row with what Kubescape saw there: each destination one of whose names is the host, by its callers, its addresses and its other names. */
function withSeen(ctx: Context, row: OutboundRow, outside: readonly OutsideDestination[]): OutboundRow {
  const joined = outside.filter((d) => isAt(d, row.destination));
  if (!joined.length) return row;
  // Compared as recorded, then listed as a person reads them.
  const otherNames = uniqueNames(joined.flatMap((d) => d.names))
    .filter((n) => nameKey(n) !== nameKey(row.destination))
    .map(nameText);
  return { ...row, seen: seenOf(ctx, joined), addresses: [...new Set(joined.map((d) => d.address))], ...(otherNames.length > 0 && { otherNames }) };
}

/**
 * A destination only Kubescape saw: its first name, else its address, with its other names and its address under it,
 * and under an address with no name of its own the name Kubescape saw for it on another port. Its callers lead May
 * call, judged as the map judges a line to an address: by the egress rules for that address and port, and by the
 * caller's Istio layer, which knows no host there.
 */
function kubescapeRow(ctx: Context, d: OutsideDestination, outside: readonly OutsideDestination[]): OutboundRow {
  const [name, ...otherNames] = d.names;
  // A NetworkPolicy's port names TCP, UDP or SCTP only, so a call on another protocol is judged on its address alone.
  const target: NetpolTarget = { addresses: [d.address], ...(isProtocol(d.protocol) && { port: { number: d.port, protocol: d.protocol } }) };
  const judge: Judge = (c) => ({ netpol: netpolLine(ctx, c, [target]), istio: istioVerdict(ctx.layer(c), null, c.namespace) });
  const nameOnOtherPort = nameOnOtherPortText(d, outside);
  return {
    kind: 'kubescape',
    destination: name === undefined ? d.address : nameText(name),
    ports: portsText([d]),
    ...mayCallOf(ctx, judge, d.callers.map((c) => c.id), false),
    doCall: [],
    seen: seenOf(ctx, [d]),
    addresses: name === undefined ? [] : [d.address],
    ...(otherNames.length > 0 && { otherNames: otherNames.map(nameText) }),
    ...(nameOnOtherPort !== null && { nameOnOtherPort }),
    note: NOTES.kubescape,
  };
}

/**
 * The rows of a cluster's destinations outside it. `outside` is what Kubescape saw (`observedModel(...).outside`): a
 * destination one of whose names is a host's joins that host's row, and every other one is a row of its own.
 */
export function outboundRows(r: ClusterResources, t: TrafficSnapshot | undefined, outside: readonly OutsideDestination[] = []): OutboundRow[] {
  const ctx = contextOf(r), hosts = externalHosts(r);
  const called = t?.figures ? calledOf(t.figures, ctx, workloadIndex(r), t.clusterDomain, new Map([...hosts.keys()].map((host) => [hostKey(host), host]))) : [];
  const toHost = new Map(called.flatMap((x) => (x.kind === 'named' ? [[x.destination, x] as const] : [])));
  const named = [...hosts].flatMap(([host, entries]) => namedRow(ctx, host, entries, toHost.get(host)));
  const seen = called.filter((x) => x.kind === 'seen').map((x) => seenRow(ctx, x));
  // Named and seen hosts are one list: the busiest hosts come first, whether a ServiceEntry names them or not.
  const hostRows = [...named, ...seen].sort((a, b) => byRate(a, b) || compareText(a.destination, b.destination)).map((x) => withSeen(ctx, x, outside));
  // A per-caller row has exactly one caller.
  const byCaller = byOrder<OutboundRow>((x) => x.doCall[0]?.workload ?? '', (x) => x.destination);
  const perCaller = PER_CALLER.flatMap((kind) => called.filter((x) => x.kind === kind).map((x) => callersRow(ctx, x)).sort(byCaller));
  const meshClusters = called.filter((x) => x.kind === 'mesh-cluster').map((x) => callersRow(ctx, x)).sort(byOrder((x) => x.destination));
  // An address in a range a NetworkPolicy names keeps a row of its own: the range's row lists who may call it, not who did.
  const onlyKubescape = outside
    .filter((d) => !hostRows.some((x) => isAt(d, x.destination)))
    // Sorted by the names as Kubescape recorded them, not as a row shows them, without the final dot.
    .sort(byOrder((d) => d.names[0] ?? d.address))
    .map((d) => kubescapeRow(ctx, d, outside));
  // What only Kubescape saw comes before the any row, whose note sends the reader to the rows above it for what its workloads call.
  return [...hostRows, ...perCaller, ...meshClusters, ...rangeRows(ctx), ...onlyKubescape, ...anyRows(ctx)];
}

/**
 * The rows of one destination text as one row, with their callers together, where the first of them is.
 * Each caller's unregistered, refused or unattributed traffic is a row of its own, and a list that drops
 * the callers would show the same text twice.
 */
function byDestination(rows: readonly OutboundRow[]): OutboundRow[] {
  const merged = new Map<string, OutboundRow>();
  for (const x of rows) {
    const known = merged.get(x.destination);
    merged.set(x.destination, known ? { ...known, doCall: [...known.doCall, ...x.doCall] } : x);
  }
  return [...merged.values()];
}

export function internetShortList(rows: readonly OutboundRow[]): ShortList {
  // A row that only moves bytes is listed too. Rows are merged before the order and the cap, and the sort
  // is stable, so entries of equal rate and bytes keep the order outboundRows gave them.
  const top = byDestination(rows)
    .filter(hasFigures)
    .sort((a, b) => byRate(a, b) || byBytes(a, b))
    .slice(0, SHORT_LIST_LENGTH)
    .map((x) => ({ kind: x.kind, destination: x.destination, text: figureText(sumOf(x.doCall, 'requests'), sumOf(x.doCall, 'bytes')) }));
  return {
    top,
    named: rows.filter((x) => x.kind === 'named' || x.kind === 'address-range').length,
    onlyKubescape: rows.filter((x) => x.kind === 'kubescape').length,
  };
}

/** The Internet panel's link to the rows only Kubescape saw, `1 destination only Kubescape saw`; none while there are none. */
export const onlyKubescapeText = (list: ShortList): string | undefined =>
  list.onlyKubescape > 0 ? count(list.onlyKubescape, 'destination only Kubescape saw', 'destinations only Kubescape saw') : undefined;

/** The lines of a row's Kubescape saw cell: each workload with its ports, and `still learning` beside one Kubescape still learns. */
export const seenLines = (row: Pick<OutboundRow, 'seen'>): { readonly workload: string; readonly ports: string; readonly learning: string | null }[] =>
  row.seen.map((s) => ({ workload: s.workload, ports: s.ports, learning: s.learning ? STILL_LEARNING : null }));

/**
 * The entries that share both verdict texts, as one group each, in the order of each group's first entry;
 * each group names its first `cap` workloads and counts the rest.
 */
export function mayCallGroups(mayCall: readonly MayCall[], cap = 12): MayCallGroup[] {
  const byVerdicts = new Map<string, { readonly workloads: string[]; readonly netpol: string; readonly istio: string }>();
  for (const m of mayCall) {
    const key = JSON.stringify([m.netpol, m.istio]);
    const group = byVerdicts.get(key) ?? { workloads: [], netpol: m.netpol, istio: m.istio };
    group.workloads.push(m.workload);
    byVerdicts.set(key, group);
  }
  return [...byVerdicts.values()].map((g) => ({ workloads: g.workloads.slice(0, cap), more: Math.max(g.workloads.length - cap, 0), netpol: g.netpol, istio: g.istio }));
}

/**
 * The rows a search keeps, in their order. Like the policy list's search, the query is matched ignoring
 * case and the spaces around it, and an empty query keeps every row. A row is kept whole when the query
 * is part of its destination, of a name or address Kubescape saw there, or of a workload under May call,
 * Do call or Kubescape saw; the `any` row, when its destination does not match, keeps only the workloads
 * that match, and goes when none does. The name Kubescape saw for an address on another port belongs to that
 * port's row, so a search for it does not keep the address's own row.
 */
export function searchOutboundRows(rows: readonly OutboundRow[], query: string): OutboundRow[] {
  // A name as Kubescape recorded it ends in a dot the rows do not show (nameText), so a pasted one still finds its row.
  const q = nameText(query.trim()).toLowerCase();
  if (!q) return [...rows];
  const holds = (text: string) => text.toLowerCase().includes(q);
  return rows.flatMap((x): OutboundRow[] => {
    if ([x.destination, ...x.addresses, ...(x.otherNames ?? [])].some(holds)) return [x];
    // The any row lists every open workload, so a search for some of them keeps only those.
    if (x.kind === 'any') {
      const mayCall = x.mayCall.filter((m) => holds(m.workload));
      return mayCall.length ? [{ ...x, mayCall }] : [];
    }
    return [...x.mayCall, ...x.doCall, ...x.seen].some((c) => holds(c.workload)) ? [x] : [];
  });
}

/**
 * What Outbound says of a cluster for which it makes no row: that nothing leaves it only when netatlas read every
 * kind Outbound rests on; otherwise nothing, since a kind it may not read could hold what leaves the cluster, and the
 * page's Cannot read lines say why.
 */
export function noDestinationText(r: ClusterResources): string | undefined {
  return unreadViewKinds(r).length ? undefined : NO_DESTINATION;
}

const NO_DESTINATION = 'No destination outside the cluster.';

/** What a cluster's part of Outbound says when its destinations exist and the search keeps none of them. */
export const NO_DESTINATION_MATCH = 'No destination matches the search.';

/**
 * What a screen reader hears once the search or the time leaves the destinations of every cluster shown. Each part is
 * one cluster's destinations before the search, after it, and whether its count may be short. A count that may be short
 * says `or more`, and then none left is not "no match"; else the table's own empty sentence, in the plural when several
 * clusters are shown, since none of them has a destination.
 */
export function outboundSentence(parts: readonly { readonly all: number; readonly rows: number; readonly more: boolean }[], query: string): string {
  const more = parts.some((p) => p.more);
  const empty = parts.some((p) => p.all > 0) ? NO_DESTINATION_MATCH : parts.length > 1 ? 'No destination outside the clusters.' : NO_DESTINATION;
  return countSentence(
    parts.reduce((n, p) => n + p.rows, 0),
    { one: 'destination', many: 'destinations', by: searchedBy(query) },
    more,
    more ? null : empty,
  );
}

/**
 * Whether the count of a cluster's destinations may be short: the cluster was not read yet, a kind Outbound rests on was
 * refused (the page's Cannot read lines), or a source of rows has given no answer yet. A row can come from what Kubescape
 * recorded, so its connections count while they were refused, are not read yet, or Kubescape is not answering with no
 * record kept from before; the rows Istio alone measured count while the traffic is being read, or its source is not
 * answering and no figures came before. A source that holds nothing at all (not installed, not served, no Prometheus)
 * hides no row.
 */
export function outboundMayMiss(c: ClusterSnapshot, connections: ConnectionsNote, traffic: TrafficNote): boolean {
  const r = c.resources;
  if (!r || unreadViewKinds(r).length > 0) return true;
  const notRead = (c.connections?.state ?? 'connecting') === 'connecting';
  if (notRead || (connections.kind === 'none' && (connections.grant || connections.text === NOT_ANSWERING))) return true;
  return traffic.kind === 'reading' || (traffic.kind === 'unavailable' && traffic.figuresAt === undefined);
}
