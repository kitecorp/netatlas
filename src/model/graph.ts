import { compareText, OUTSIDE, refOf, uniqueRefs, workloadIdOf } from './classes';
import { workloadIndex } from './destinations';
import { ciliumEnforced, ciliumStates, enforcementOf, networkPoliciesEnforced, nodeNetworkOpen, NO_AGENT_REASON, nodeReachesItsPods, SETTINGS_REASON } from './cilium';
import { cannotReadLine, capitalised, forbidden, joinNames, kindName, mayNotReadText, POLICY_KIND_TEXT, workloadText } from './format';
import { enforcedPolicies, evaluateAuthorizationPolicies, noAllowPolicyText, refusersPhrase, restrictsCallers, type IstioEdge, type IstioResult } from './istio';
import { GATEWAY_NAME } from './istio-proxies';
import { meshEgressGaps, meshEgressText, type MeshEgressGap } from './mesh-egress';
import { ANY_PEER_TEXT, evaluateNetwork, NETWORK_KINDS, networkEvaluator, oncePerReason, tiersOf, type CannotTell, type NetworkEdge, type NetworkResult, type ProtocolRule, type Side } from './network';
// Types only: observed.ts reads this module's HIDDEN, so a value from it would be a circle.
import type { ObservedWorkload } from './observed';
import { suggestionHref, UNTIL, type ObservedLine, type OutsideDestination } from './observed-common';
import { formatPorts, NONE, union, type PortSet } from './ports';
import type { ClusterResources, Mesh, PolicyRef, WatchedKind } from './types';
import { counts, serviceEntriesWithoutWaypoint, servicesWithoutWaypoint, targetOutcomes, waypointIdentities, waypointText, workloadWays } from './waypoints';

export interface WorkloadNode {
  readonly id: string;
  readonly namespace: string;
  readonly kind: string;
  readonly name: string;
  readonly pods: number;
  readonly policies: readonly PolicyRef[];
  readonly restrictedBy: { readonly ingress: readonly PolicyRef[]; readonly egress: readonly PolicyRef[] };
  readonly ingressOpen: boolean;
  readonly egressOpen: boolean;
  readonly noPolicy: boolean;
  /**
   * Nothing restricts who may call it: no NetworkPolicy selects it for ingress or the ones that do let any caller in on
   * every port, no enforced ALLOW AuthorizationPolicy selects it or one that does has a rule that matches every
   * request, and no enforced DENY AuthorizationPolicy refuses every request to it (IstioResult `denyEvery`). False while
   * netatlas may not read either kind, which could hold what restricts it.
   */
  readonly open: boolean;
  /** For an open workload, the CUSTOM and DENY policies that still refuse some of its callers; empty otherwise. */
  readonly openRefusers: readonly PolicyRef[];
  /**
   * Open, while a waypoint that takes some calls to it applies policies that restrict who may call through it: "open
   * except through its waypoint". A waypoint never stops a call straight to the pods, so it changes nothing of `open`.
   */
  readonly exceptWaypoint: boolean;
  /**
   * For an open workload, the NetworkPolicies whose rules with no peers let any caller in on every port (`anyCaller`), and the ALLOW
   * policies with an empty rule; each list empty when no policy of that kind selects it, and both empty when it is not open.
   */
  readonly openedBy: { readonly networkPolicies: readonly PolicyRef[]; readonly allow: readonly PolicyRef[] };
  /**
   * The NetworkPolicies whose rules with no peers let any caller in on every port, open or not: those that do so alone
   * when any does, else those whose rules together do. Empty when such rules do not cover every port.
   */
  readonly anyCaller: readonly PolicyRef[];
  readonly istioNotEnforced: boolean;
  /** The AuthorizationPolicies that apply to it and that its sidecar enforces. */
  readonly istioEnforced: readonly PolicyRef[];
  readonly anyPeer: readonly { readonly side: 'ingress' | 'egress'; readonly ports: string }[];
  /**
   * A NetworkPolicy rule that applies to it names peers that are everything: every address on every port, or every pod
   * of every namespace (NetworkResult `allowAll`). Absent otherwise.
   */
  readonly allowAll?: true;
  /** A side that policies restrict for some of its pods is left unrestricted for others (NetworkResult `partlyRestricted`). Absent otherwise. */
  readonly partlyRestricted?: true;
  /** The pods the mesh needs that its egress policies keep it from. */
  readonly meshEgress: readonly MeshEgressGap[];
  /** `sidecar` if any of its pods is, else `ambient` if any is, else `none`. */
  readonly mesh: Mesh;
  /**
   * What netatlas cannot tell of its calls, by side: the rules it did not evaluate, and Cilium's settings where it could
   * not read them, which could change every side.
   */
  readonly cannotTell: readonly (CannotTell & { readonly side: Side })[];
  /** The Cilium deny policies that refuse some of the calls it makes or takes. */
  readonly refusedBy: readonly PolicyRef[];
  /**
   * Cilium's settings restrict both its sides, whatever its policies say (policy enforcement mode always, and none of its
   * pods on its node's network). Absent otherwise.
   */
  readonly allRestrictedByMode?: true;
  /**
   * It runs on its node's network where Cilium lets each node into the pods on it whatever their allows say
   * (`allow-localhost`), so it reaches the pods on its own node unless a deny names the node. Absent otherwise.
   */
  readonly reachesItsNode?: true;
  /**
   * A policy restricts its calls in for certain where Cilium still lets each node into the pods on it (`allow-localhost`),
   * so its own node may still call it. Absent otherwise.
   */
  readonly nodeCallsIt?: true;
  /** The sides on which a Cilium deny of `refusedBy` refuses some calls. Absent where none does. */
  readonly refusesSome?: readonly Side[];
  /** The Cilium denies of every peer that refuse every call on a side (NetworkResult `refusesEvery`). Absent where none does. */
  readonly refusesEvery?: Readonly<Record<Side, readonly PolicyRef[]>>;
  /** The sides nothing restricts for certain that a policy netatlas cannot tell may restrict (NetworkResult `mayBeRestricted`). Absent where none. */
  readonly mayBeRestricted?: readonly Side[];
}

export interface GraphEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: 'networkpolicy' | 'cilium' | 'istio';
  readonly label: string;
  /** The policies that let the call in: on an Istio edge the ALLOW policies only, none when no ALLOW policy selects the callee. */
  readonly via: readonly PolicyRef[];
  /** On an Istio edge, the CUSTOM and DENY policies that may refuse some of its requests (IstioEdge `mayRefuse`). */
  readonly mayRefuse?: readonly PolicyRef[];
  readonly peer?: string;
  readonly depends?: 'depends on the request';
  readonly plainText?: 'accepted unless mutual TLS is STRICT';
  /** On an Istio edge from a caller that may pass a waypoint, which way in its calls take (IstioEdge `way`). */
  readonly way?: IstioEdge['way'];
  /** Why netatlas cannot tell whether the call passes on these ports: the edge is drawn as unsure. */
  readonly cannotTell?: string;
}

export interface ClusterGraph {
  readonly namespaces: readonly { readonly name: string; readonly workloads: readonly WorkloadNode[] }[];
  /** The policies attached by targetRef or targetRefs that the map names apart, with why (IstioResult `notEvaluated`, `mapPolicyLines`). */
  readonly notEvaluated: readonly PolicyRef[];
  readonly edges: readonly GraphEdge[];
  /**
   * The kinds the map needs that the API server refused to list: without the policies nothing is said
   * about what they would allow, without the namespaces' labels a namespaceSelector selects nothing,
   * and without the pods there is no workload to draw.
   */
  readonly unreadable: readonly WatchedKind[];
  /** The pairs of workloads whose every call Istio refuses (IstioResult `denied`). */
  readonly istioDenied: IstioResult['denied'];
  /** The pairs refused on the way straight to the callee's pods (IstioResult `deniedStraight`). */
  readonly istioDeniedStraight: IstioResult['deniedStraight'];
  /** The workloads no ALLOW policy selects, with the CUSTOM and DENY policies that do (IstioResult `withoutAllow`). */
  readonly istioWithoutAllow: IstioResult['withoutAllow'];
  /** The panel's waypoint line of each workload that has one (`WorkloadDetail.waypoint`). */
  readonly waypointLines: ReadonlyMap<string, string>;
  /** The cluster serves Cilium's kinds: only then do the panel's words name Cilium. */
  readonly ciliumServed: boolean;
  /** Cilium is set not to enforce NetworkPolicies (`enable-k8s-networkpolicy` false), so they do nothing. Absent otherwise. */
  readonly networkPoliciesIgnored?: true;
  /** For each workload, what its rules let through that has no port to draw, such as ICMP types (NetworkResult `protocols`). */
  readonly protocols: ReadonlyMap<string, readonly ProtocolRule[]>;
  /** For each workload, its rules with no peers by side and by the kind of line of the policies that wrote them, as the panel lists them. */
  readonly anything: ReadonlyMap<string, readonly { readonly side: Side; readonly ports: string; readonly kind: 'networkpolicy' | 'cilium' }[]>;
}

export interface DetailLine {
  readonly peer: string;
  readonly label: string;
  /** What draws the line: a policy of one of the kinds, or a call Kubescape saw (observed.ts). */
  readonly kind: 'networkpolicy' | 'cilium' | 'istio' | 'observed';
  readonly note?: string;
  /** A line netatlas cannot tell (GraphEdge `cannotTell`), so the panel draws it apart; absent on a sure line. */
  readonly cannotTell?: true;
}

export interface WorkloadDetail {
  readonly selectedBy: readonly PolicyRef[];
  readonly mayCallIt: readonly DetailLine[];
  readonly itMayCall: readonly DetailLine[];
  readonly summary: string;
  /** One sentence for each pod the mesh needs that its egress policies keep it from. */
  readonly needs: readonly string[];
  /** Why the workload is open (`openText`); null when it is not. */
  readonly open: string | null;
  /**
   * Which waypoints take calls to it and what they apply, which calls skip them, and what netatlas cannot tell about
   * them; null when no waypoint takes any call to it and there is nothing to tell.
   */
  readonly waypoint: string | null;
  /**
   * The NetworkPolicy Kubescape suggests for it, and where its review stands: `ready to review`, or for a record still
   * learning `after Kubescape stops learning, about ` with UNTIL where the view writes the time; null while there is
   * nothing to offer or netatlas has no records of the cluster.
   */
  readonly suggestion: { readonly href: string; readonly state: string } | null;
  /** What Kubescape saw it do; null while netatlas has no records of the cluster. */
  readonly observed: ObservedWorkload | null;
  /**
   * What its rules let in or out that has no port, such as ICMP types, in the order of the rules: the map draws no line
   * for them, so the panel lists them.
   */
  readonly protocols: readonly ProtocolRule[];
}

/** The panel's row for a call with no port: `From shop / frontend: ICMP type 8`, or `To ...` for one on the way out. */
export const protocolLine = (p: ProtocolRule): string => `${p.side === 'ingress' ? 'From' : 'To'} ${p.peer}: ${p.text}`;

/** The note of a panel row netatlas cannot tell, a line's or a call's with no port, so that both say it alike. */
const cannotTellNote = (reason: string): string => `netatlas cannot tell: ${reason}`;

/**
 * The note under a row with no port that a deny, or the peer's own side, may refuse: the row is listed as allowed, so
 * the note says why that may not hold. Undefined on a row Cilium lets through for certain.
 */
export const protocolNote = (p: ProtocolRule): string | undefined => (p.cannotTell === undefined ? undefined : cannotTellNote(p.cannotTell));

/** What Kubescape saw in one cluster, as observedModel gives it, with the cluster's name for the suggestion's address. */
export interface ObservedOfCluster {
  readonly cluster: string;
  readonly model: { readonly lines: readonly ObservedLine[]; readonly workloads: ReadonlyMap<string, ObservedWorkload>; readonly outside: readonly OutsideDestination[] };
}

/** The panel's line after why a workload is open, when Kubescape's suggested NetworkPolicy for it is ready to review. */
export const SUGGESTS_A_POLICY = 'Kubescape suggests a policy: review it';

/**
 * Where the review of Kubescape's suggestion stands: ready once the record ended, from the start or late, and
 * otherwise only for a record still learning, which says when it ends. A record not recorded or missing is offered
 * nothing here.
 */
function suggestionOf(cluster: string, node: WorkloadNode, w: ObservedWorkload | undefined): WorkloadDetail['suggestion'] {
  if (!w) return null;
  const href = suggestionHref(cluster, node);
  if (w.offered) return { href, state: 'ready to review' };
  return w.state.kind === 'still-learning' ? { href, state: `after Kubescape stops learning, about ${UNTIL}` } : null;
}

const NO_SIDES = { ingress: [], egress: [] } as const;
/** The order of a peer's lines on the panel: the network's kinds, then Istio's, as the kinds of line are listed. */
const PANEL_ORDER: Readonly<Record<GraphEdge['kind'], number>> = { networkpolicy: 0, cilium: 1, istio: 2 };
const ANYTHING = ANY_PEER_TEXT;
/** The note on a panel's peer in a namespace the map does not show, for a policy's line and a call Kubescape saw alike. */
export const HIDDEN = 'hidden on the map';

const sameRefs = (a: readonly PolicyRef[], b: readonly PolicyRef[]) => a.length === b.length && a.every((r, i) => JSON.stringify(r) === JSON.stringify(b[i]));


/** The kind of line a policy of the network's layer draws. */
const lineKindOf = (p: PolicyRef): 'networkpolicy' | 'cilium' => (p.kind === 'NetworkPolicy' ? 'networkpolicy' : 'cilium');

const refKey = (p: PolicyRef) => JSON.stringify([p.kind, p.namespace, p.name]);

/**
 * One edge for each kind of policy among those that let the call through, each with the same label: Cilium enforces both
 * kinds in one datapath, so a call each kind takes part in shows a line of each. An unsure edge stands for the policies
 * netatlas cannot tell, or those that restrict a side where only Cilium's settings make it unsure; with none, only
 * Cilium's settings decide it, so it is Cilium's.
 */
function networkGraphEdges(e: NetworkEdge): GraphEdge[] {
  const kinds = [...new Set(e.via.map(lineKindOf))];
  const drawn = e.reason !== undefined && !kinds.length ? (['cilium'] as const) : kinds;
  return drawn.map((kind) => ({
    from: e.from,
    to: e.to,
    kind,
    label: formatPorts(e.ports),
    via: e.via.filter((p) => lineKindOf(p) === kind),
    ...(e.peer === undefined ? {} : { peer: e.peer }),
    ...(e.someRequests ? { depends: 'depends on the request' as const } : {}),
    ...(e.reason === undefined ? {} : { cannotTell: e.reason }),
  }));
}

/**
 * What netatlas cannot tell of a workload's sides. Unread settings, or an agent netatlas does not know, could change every
 * side of every workload, including one no rule names, so each side says so, by `unknown`, even where no call of it was
 * judged.
 */
function cannotTellOf(net: NetworkResult, id: string, unknown: string | undefined): (CannotTell & { readonly side: Side })[] {
  const own = net.cannotTell.get(id) ?? [];
  const missing = unknown === undefined ? [] : (['ingress', 'egress'] as const).filter((side) => !own.some((c) => c.side === side && c.reason === unknown && !c.policy));
  return [...missing.map((side) => ({ reason: unknown ?? '', side })), ...own];
}

const joinedPorts = (marks: readonly { readonly ports: PortSet }[]): PortSet => marks.reduce((all, m) => union(all, m.ports), NONE);

/** Each workload's rules with no peers, one line per side and kind of line, NetworkPolicy's before Cilium's on a side. */
function anythingLines(net: NetworkResult): ClusterGraph['anything'] {
  const lines = new Map<string, Map<string, { side: Side; kind: 'networkpolicy' | 'cilium'; ports: PortSet }>>();
  for (const m of net.anyPeer) {
    // A mark is merged within one kind of policy, so its policies share a kind of line.
    const kind = m.via.every((p) => lineKindOf(p) === 'networkpolicy') ? 'networkpolicy' : 'cilium';
    const own = lines.get(m.workload) ?? new Map(), key = `${m.side}/${PANEL_ORDER[kind]}`, seen = own.get(key);
    own.set(key, { side: m.side, kind, ports: union(seen?.ports ?? NONE, m.ports) });
    lines.set(m.workload, own);
  }
  return new Map(
    [...lines].map(([workload, own]) => [workload, [...own].sort(([a], [b]) => compareText(a, b)).map(([, l]) => ({ side: l.side, ports: formatPorts(l.ports), kind: l.kind }))]),
  );
}

/** A comparator by each key in turn, by code unit. */
export const byOrder = <T>(...keys: ((t: T) => string)[]) => (a: T, b: T) => keys.reduce((d, k) => d || compareText(k(a), k(b)), 0);

/**
 * The graph is worked out once per resources object: the reader hands over a new object on every
 * change and the same one otherwise, so the overview, the map and the policy list share one evaluation.
 */
const graphs = new WeakMap<ClusterResources, ClusterGraph>();

/** The map of one cluster: its workloads by namespace, what restricts each one, and the edges both kinds of policy allow. */
export function clusterGraph(r: ClusterResources): ClusterGraph {
  const cached = graphs.get(r);
  if (cached) return cached;
  const netpol = evaluateNetwork(r), istio = evaluateAuthorizationPolicies(r), meshEgress = meshEgressGaps(r, networkEvaluator(r));
  // The traffic model reads a workload's mesh through the same index, so the two never disagree.
  const index = workloadIndex(r);
  // The policy kinds in the order of the kinds of line, as every list of kinds a person sees.
  const unreadable = (['namespaces', 'pods', ...NETWORK_KINDS, 'authorizationpolicies'] as const).filter((k) => forbidden(r, k));
  // A side or a workload is open only when netatlas could read every policy that might restrict it.
  const npRead = NETWORK_KINDS.every((k) => !forbidden(r, k)), apRead = !forbidden(r, 'authorizationpolicies'), allRead = npRead && apRead;
  // Unread settings, or a Cilium agent netatlas does not know, could change every side of every workload.
  const enforcement = enforcementOf(r), unknownEnforcement = enforcement.mode === 'unknown' ? (enforcement.reason ?? SETTINGS_REASON) : undefined;
  // The map draws no line from a pod on its node's network into each restricted pod it may reach on its node: such pods
  // run in every Cilium cluster, and a line from each would bury the map, so its own panel says it instead.
  const nodeReaches = nodeReachesItsPods(r), onNodeNetwork = new Set(r.pods.filter((p) => p.hostNetwork).map(workloadIdOf));
  // The deny policies with a rule on calls in: an open workload names those among its refusers, not those on its calls
  // out. Worked out only when some workload has a refuser.
  const denies: Partial<Record<Side, ReadonlySet<string>>> = {};
  const deniesOn = (side: Side) =>
    (denies[side] ??= new Set(
      tiersOf(r)
        .flatMap((t) => t.entries)
        .filter((x) => x.side === side && x.action === 'deny')
        .map((x) => refKey(x.policy)),
    ));
  const deniesIn = () => deniesOn('ingress');
  // Istio never sends a CUSTOM policy to ztunnel ("ztunnel does not support the CUSTOM action", convertAuthorizationPolicy),
  // so on an ambient workload it refuses nothing and is not named as a refuser.
  const custom = new Set(
    (r.authorizationPolicies === 'not-installed' ? [] : r.authorizationPolicies).filter((p) => p.spec.action === 'CUSTOM').map((p) => `${p.metadata.namespace}/${p.metadata.name}`),
  );
  const pods = new Map<string, { namespace: string; kind: string; name: string; pods: number }>();
  for (const p of r.pods) {
    const id = workloadIdOf(p), seen = pods.get(id);
    pods.set(id, { namespace: p.namespace, kind: p.workload.kind, name: p.workload.name, pods: (seen?.pods ?? 0) + 1 });
  }
  const nodes: WorkloadNode[] = [...pods].map(([id, w]) => {
    const restrictedBy = netpol.covered.get(id) ?? NO_SIDES, selected = netpol.selectedBy.get(id) ?? [];
    const cannotTell = cannotTellOf(netpol, id, unknownEnforcement), refusedBy = netpol.refusedBy.get(id) ?? [];
    // Cilium's mode always restricts every side, whether or not a policy selects it, and a deny of every peer on every
    // port closes a side whatever its allows say.
    const refusesEvery = netpol.refusesEvery.get(id);
    const closed = (side: Side) => (refusesEvery?.[side].length ?? 0) > 0;
    const byMode = netpol.restrictedByMode.has(id);
    const restricted = (side: Side) => byMode || restrictedBy[side].length > 0 || closed(side);
    // Open is a claim, so a side netatlas cannot tell is not open.
    const unsure = (side: Side) => cannotTell.some((c) => c.side === side);
    const applied = istio.applied.get(id) ?? [], enforced = enforcedPolicies(istio, id);
    // The policies its waypoints apply to calls to it count among its policies, so the box counts them.
    const ways = workloadWays(r, id), atWaypoints = ways.waypoints.flatMap((x) => x.policies.map(refOf));
    const mesh = index.mesh(id), ingressOpen = npRead && !restricted('ingress') && !unsure('ingress');
    // NetworkPolicies add up, so the rules with no peers that together cover every port let any caller in whatever the others say.
    const anyCaller = netpol.anyCaller.get(id) ?? [];
    const allowEvery = istio.allowEvery.get(id);
    // Istio reads DENY policies before ALLOW ones, so one that refuses every request closes the workload whatever the ALLOW policies say.
    const open =
      npRead && (!restricted('ingress') || (anyCaller.length > 0 && !closed('ingress'))) && !unsure('ingress') && apRead && (!istio.allowSelected.has(id) || !!allowEvery) && !istio.denyEvery.has(id);
    const istioRefusers = allowEvery?.refusers ?? istio.withoutAllow.get(id) ?? [];
    // The network's refusers come first, as the network's lines come before Istio's.
    const networkRefusers = refusedBy.length ? [...refusedBy].filter((p) => deniesIn().has(refKey(p))).sort(byOrder((p) => p.name, (p) => p.namespace)) : [];
    return {
      id,
      ...w,
      // Policies Cilium's settings do not enforce still select the workload, and a person needs to find them.
      policies: uniqueRefs([...selected, ...applied, ...atWaypoints]),
      restrictedBy,
      ingressOpen,
      egressOpen: npRead && !restricted('egress') && !unsure('egress'),
      noPolicy: allRead && !selected.length && !enforced.length && !atWaypoints.length,
      open,
      openRefusers: open ? [...networkRefusers, ...(mesh === 'ambient' ? istioRefusers.filter((p) => !custom.has(`${p.namespace}/${p.name}`)) : istioRefusers)] : [],
      exceptWaypoint: open && ways.waypoints.some((x) => restrictsCallers(x.policies)),
      openedBy: open ? { networkPolicies: anyCaller, allow: allowEvery?.allow ?? [] } : { networkPolicies: [], allow: [] },
      anyCaller,
      istioNotEnforced: istio.notEnforced.has(id),
      istioEnforced: enforced,
      // The box marks one side once, whichever kinds of policy wrote its rules with no peers.
      anyPeer: [...Map.groupBy(netpol.anyPeer.filter((m) => m.workload === id), (m) => m.side)].map(([side, marks]) => ({ side, ports: formatPorts(joinedPorts(marks)) })),
      ...(netpol.allowAll.has(id) ? { allowAll: true as const } : {}),
      ...(netpol.partlyRestricted.has(id) ? { partlyRestricted: true as const } : {}),
      meshEgress: meshEgress.get(id) ?? [],
      mesh,
      cannotTell,
      refusedBy,
      ...(byMode ? { allRestrictedByMode: true as const } : {}),
      ...(netpol.mayBeRestricted.has(id) ? { mayBeRestricted: netpol.mayBeRestricted.get(id) } : {}),
      ...(refusesEvery ? { refusesEvery } : {}),
      // allow-localhost only keeps the pods' policies from shutting the node out; where the host firewall or a host
      // policy may restrict the workload's own calls out, it may not reach them, so the panel claims nothing.
      ...(nodeReaches && onNodeNetwork.has(id) && !unsure('egress') ? { reachesItsNode: true as const } : {}),
      // Mode always alone restricts no call from the node either, so only a policy's restriction is worth the sentence.
      ...(nodeReaches && restrictedBy.ingress.length > 0 ? { nodeCallsIt: true as const } : {}),
      ...(refusedBy.length ? { refusesSome: (['ingress', 'egress'] as const).filter((side) => refusedBy.some((p) => deniesOn(side).has(refKey(p)))) } : {}),
    };
  });
  const namespaces = [...new Set(nodes.map((n) => n.namespace))].sort(compareText).map((name) => ({
    name,
    workloads: nodes.filter((n) => n.namespace === name).sort(byOrder((n) => n.id)),
  }));
  // A network policy netatlas may not read may restrict or refuse any call, so every network line is one it cannot tell.
  const unreadNetwork = NETWORK_KINDS.filter((k) => forbidden(r, k));
  const unreadMark = (e: GraphEdge): GraphEdge => (unreadNetwork.length && e.cannotTell === undefined ? { ...e, cannotTell: mayNotReadText(unreadNetwork) } : e);
  const edges: GraphEdge[] = [
    ...netpol.edges.flatMap(networkGraphEdges).map(unreadMark),
    ...istio.edges.map(({ from, to, label, via, ...marks }): GraphEdge => ({ from, to, kind: 'istio', label, via, ...marks })),
  ].sort(byOrder((e) => e.from, (e) => e.to, (e) => e.kind, (e) => e.label, (e) => e.peer ?? ''));
  const waypointLines = new Map(
    nodes.flatMap((n) => {
      const line = waypointLine(r, n, istio);
      return line ? [[n.id, line] as const] : [];
    }),
  );
  const graph = {
    namespaces,
    notEvaluated: istio.notEvaluated,
    edges,
    unreadable,
    istioDenied: istio.denied,
    istioDeniedStraight: istio.deniedStraight,
    istioWithoutAllow: istio.withoutAllow,
    waypointLines,
    ciliumServed: r.ciliumPolicies !== 'not-installed',
    ...(!networkPoliciesEnforced(r) && { networkPoliciesIgnored: true as const }),
    anything: anythingLines(netpol),
    protocols: netpol.protocols,
  };
  graphs.set(r, graph);
  return graph;
}

/** The namespaces the map hides until someone shows them: `kube-*` and the Istio root namespace. */
export function defaultHidden(r: ClusterResources): ReadonlySet<string> {
  const names = [...r.namespaces.map((n) => n.name), ...r.pods.map((p) => p.namespace)];
  return new Set([...names.filter((n) => n.startsWith('kube-')), r.istioSettings.rootNamespace]);
}

const covers = (names: readonly string[], side: string) => `${joinNames(names)} ${names.length > 1 ? 'cover' : 'covers'} ${side}`;

/** The line above the map, and the panel's sentence, for a workload no policy selects while Cilium restricts every side. */
const ALWAYS_LINE = 'Cilium refuses every call that no policy allows, also for workloads no policy selects (policy enforcement mode always).';
/** The line above the map in mode always where pods run on their node's network, which Cilium leaves open while its host firewall is off. */
const ALWAYS_BUT_NODE_LINE =
  "Cilium refuses every call that no policy allows, also for workloads no policy selects but those on the node's network (policy enforcement mode always).";
const NEVER_LINE = 'Cilium enforces no policy in this cluster (policy enforcement mode never), so every call gets through, whatever the lines say.';
const AUDIT_LINE = 'Cilium is in audit mode: it logs the calls the policies would refuse and lets them through.';
const UNREAD_SETTINGS_LINE = "netatlas cannot read Cilium's settings (ConfigMap cilium-config), so it cannot tell what Cilium lets through.";
const NO_AGENT_LINE = 'netatlas found no Cilium agent it knows in this cluster, so it cannot tell what Cilium lets through.';
/** What the map and the policy list say of a Cilium policy Cilium refused, with Cilium's words for why. */
export const ciliumRefusedNote = (why: string): string => `Cilium refused this policy, so it does nothing: ${why}`;
/** What the map and the policy list say of a Cilium policy Cilium refused after an edit, whose version before it may still enforce. */
export const ciliumRefusedEditNote = (why: string): string => `Cilium refused this version of the policy, and may still enforce the version before: ${why}`;
/** What the map and the policy list say of a Cilium policy that selects nodes. */
export const HOST_POLICY_NOTE = 'Host policy: netatlas does not evaluate policies for nodes yet.';

// Cilium's allow of the node is an ordinary allow, which a deny of the node still wins over.
const REACHES_ITS_NODE = 'Cilium lets it reach the pods that run on its own node, unless a policy denies the node.';
/** The other side of the same allow, said after the sentence that everything else is blocked from calling it. */
const NODE_CALLS_IT = 'Cilium still lets its own node call it, unless a policy denies the node.';
const NETWORK_POLICIES_IGNORED = 'Cilium does not enforce NetworkPolicies in this cluster (enable-k8s-networkpolicy is false)';

/** Why the NetworkPolicies that select a workload do nothing, naming them; none where Cilium enforces them or none selects it. */
function ignoredSentence(node: WorkloadNode, g: ClusterGraph): string[] {
  const names = node.policies.filter((p) => p.kind === 'NetworkPolicy').map((p) => p.name);
  return g.networkPoliciesIgnored && names.length ? [`${NETWORK_POLICIES_IGNORED}, so ${joinNames(names)} ${names.length > 1 ? 'do' : 'does'} nothing.`] : [];
}

/** What the network's policies do to the workload; they speak about the network only. */
function networkSentence(node: WorkloadNode, g: ClusterGraph): string {
  // Without any kind of the network's policies nothing can be said about either side, least of all that none selects it.
  const unread = NETWORK_KINDS.filter((k) => g.unreadable.includes(k));
  if (unread.length) return unread.map(cannotReadLine).join(' ');
  const { ingress, egress } = node.restrictedBy;
  const inNames = ingress.map((r) => r.name), outNames = egress.map((r) => r.name);
  // Under Cilium's mode always a side no policy restricts lets nothing through, instead of everything.
  // Where a deny refuses some of its calls on a side, anything may do only what is left after it.
  const refusesSome = (side: Side) => !!node.refusesSome?.includes(side);
  const nodeCallsIt = node.nodeCallsIt ? ` ${NODE_CALLS_IT}` : '';
  const callsAnything = node.allRestrictedByMode ? 'It may call nothing.' : refusesSome('egress') ? 'It may call anything else.' : 'It may call anything.';
  const anythingCalls = node.allRestrictedByMode ? 'Nothing may call it.' : refusesSome('ingress') ? 'Anything else may call it.' : 'Anything may call it.';
  // A deny of every caller, or callee, closes the side, whatever the allows say.
  const refusing = (side: Side) => (node.refusesEvery?.[side] ?? []).map((r) => r.name);
  const closedIn = refusing('ingress'), closedOut = refusing('egress');
  const blockedIn = (names: readonly string[]) => `Everything else is blocked from calling it, because ${covers(names, 'ingress')}.${nodeCallsIt}`;
  // A side a policy netatlas cannot tell may restrict is neither open nor closed, so the sentence says neither. So is a
  // side netatlas cannot tell for a reason no policy gives, as Cilium's unread settings or an unknown agent, which may
  // refuse or let through anything there whatever the policies say.
  const unsure = (side: Side) => !!node.mayBeRestricted?.includes(side) || node.cannotTell.some((c) => c.side === side && !c.policy);
  const unsureIn = unsure('ingress'), unsureOut = unsure('egress');
  if (unsureIn && unsureOut) return 'netatlas cannot tell what may call it or what it may call.';
  const UNSURE_IN = 'netatlas cannot tell what may call it.';
  if (closedIn.length || closedOut.length) {
    const refuses = (names: readonly string[]) => `${joinNames(names)} ${names.length > 1 ? 'refuse' : 'refuses'}`;
    const inPart = unsureIn
      ? UNSURE_IN
      : closedIn.length
        ? `Nothing may call it, because ${refuses(closedIn)} every call in.`
        : inNames.length
          ? blockedIn(inNames)
          : anythingCalls;
    const outPart = unsureOut
      ? 'netatlas cannot tell what it may call.'
      : closedOut.length
        ? `It may call nothing, because ${refuses(closedOut)} every call out.`
        : outNames.length
          ? `It may call nothing else, because ${covers(outNames, 'egress')}.`
          : callsAnything;
    return `${inPart} ${outPart}`;
  }
  if (unsureIn) return `${UNSURE_IN} ${outNames.length ? `It may call nothing else, because ${covers(outNames, 'egress')}.` : callsAnything}`;
  if (unsureOut) return `${inNames.length ? blockedIn(inNames) : anythingCalls} netatlas cannot tell what it may call.`;
  // A policy that selects it for ingress blocks nothing when rules with no peers let any caller in on every port.
  const anyNames = node.anyCaller.map((r) => r.name);
  if (anyNames.length) {
    const callers = `${refusesSome('ingress') ? 'Anything else' : 'Anything'} may call it, because ${covers(anyNames, 'ingress')} and ${anyNames.length > 1 ? 'let' : 'lets'} any caller in on every port.`;
    return outNames.length ? `${callers} It may call nothing else, because ${covers(outNames, 'egress')}.` : `${callers} ${callsAnything}`;
  }
  if (inNames.length && outNames.length) {
    return sameRefs(ingress, egress)
      ? `Everything else is blocked in both directions, because ${covers(inNames, 'ingress and egress')}.${nodeCallsIt}`
      : `Everything else is blocked in both directions: ${covers(inNames, 'ingress')} and ${covers(outNames, 'egress')}.${nodeCallsIt}`;
  }
  if (inNames.length) return `${blockedIn(inNames)} ${callsAnything}`;
  if (outNames.length) return `It may call nothing else, because ${covers(outNames, 'egress')}. ${anythingCalls}`;
  if (node.allRestrictedByMode) return ALWAYS_LINE;
  // A Cilium rule with default deny off, or any policy where Cilium enforces nothing, selects it and restricts neither side.
  if (node.policies.some((p) => p.kind !== 'AuthorizationPolicy')) return `${anythingCalls} ${callsAnything}`;
  return g.ciliumServed
    ? 'No NetworkPolicy or Cilium policy selects it, so the network lets everything reach it and it may call anything.'
    : 'No NetworkPolicy selects it, so the network lets everything reach it and it may call anything.';
}

/**
 * The Cilium denies that refuse some of its calls, then what netatlas cannot tell of a policy on either side, one sentence
 * each. A reason no policy gives is Cilium's settings, which the line above the map names.
 */
function networkNotes(node: WorkloadNode): string[] {
  // A deny that refuses every call on a side is named by the sentence on that side already.
  const closing = new Set([...(node.refusesEvery?.ingress ?? []), ...(node.refusesEvery?.egress ?? [])].map(refKey));
  const deniers = node.refusedBy.filter((p) => !closing.has(refKey(p))).sort(byOrder((p) => p.name, (p) => p.namespace)).map((p) => p.name);
  const denies = deniers.length ? [`${joinNames(deniers)} also ${deniers.length > 1 ? 'refuse' : 'refuses'} some calls, whatever the other policies allow.`] : [];
  // The settings and a missing agent have a line above the map; any other reason with no policy is said here as the
  // model gives it. Such a reason starts with a workload's name, which is written as it is, never capitalised.
  const unsure = oncePerReason(node.cannotTell, (c) => c.reason, (c) => c.policy !== undefined).flatMap((c) =>
    c.policy
      ? [`netatlas cannot tell what ${c.policy.name} allows ${c.side === 'ingress' ? 'in' : 'out'}: ${c.reason}.`]
      : c.reason === SETTINGS_REASON || c.reason === NO_AGENT_REASON
        ? []
        : [`${c.reason}.`],
  );
  return [...denies, ...new Set(unsure)];
}

function summary(node: WorkloadNode, g: ClusterGraph): string {
  // An AuthorizationPolicy on a workload outside the mesh decides nothing, so only enforced ones are named.
  const istio = node.istioEnforced.map((r) => r.name).sort(compareText);
  // The network's sentences stay together, before Istio's, as the panel lists the kinds.
  const network = [networkSentence(node, g), ...ignoredSentence(node, g), ...(node.reachesItsNode ? [REACHES_ITS_NODE] : []), ...networkNotes(node)].join(' ');
  return istio.length ? `${network} Istio also decides which requests reach it: ${istio.join(', ')}.` : network;
}

/** The plural of each kind of the network's policies, as the panel names several of one kind. */
const NETWORK_KIND_PLURAL = {
  NetworkPolicy: kindName('networkpolicies'),
  CiliumNetworkPolicy: kindName('ciliumnetworkpolicies'),
  CiliumClusterwideNetworkPolicy: kindName('ciliumclusterwidenetworkpolicies'),
} as const;

/** `its NetworkPolicy a and its CiliumNetworkPolicy b`: the policies grouped by kind, each kind named by its own word. */
function networkPolicyNames(refs: readonly PolicyRef[]): string {
  const kinds = Object.keys(NETWORK_KIND_PLURAL) as (keyof typeof NETWORK_KIND_PLURAL)[];
  return kinds
    .flatMap((kind) => namesOf(POLICY_KIND_TEXT[kind], NETWORK_KIND_PLURAL[kind], refs.filter((r) => r.kind === kind).map((r) => r.name)))
    .join(' and ');
}

/**
 * Why nothing restricts who may call the workload, naming the policies that still refuse some callers; null when it is
 * not open. `ciliumServed`: the cluster serves Cilium's kinds, so the words name Cilium's policies too.
 */
export function openText(w: WorkloadNode, ciliumServed: boolean): string | null {
  if (!w.open) return null;
  const nps = w.openedBy.networkPolicies, allow = w.openedBy.allow.map((r) => r.name);
  const network = nps.length
    ? `${networkPolicyNames(nps)} ${nps.length > 1 ? 'let' : 'lets'} any caller in on every port`
    : `no ${ciliumServed ? 'NetworkPolicy or Cilium policy' : 'NetworkPolicy'} restricts who may call it`;
  const istio = allow.length
    ? `its ALLOW ${allow.length > 1 ? 'AuthorizationPolicies' : 'AuthorizationPolicy'} ${joinNames(allow)} ${allow.length > 1 ? 'have rules that match' : 'has a rule that matches'} every request`
    : 'no ALLOW AuthorizationPolicy selects it';
  const why = `Open: ${network}, and ${istio}`;
  // Each layer lets in what its own refusers do not refuse, so neither is credited with the other's refusals.
  const atNetwork = w.openRefusers.filter((p) => p.kind !== 'AuthorizationPolicy'), atIstio = w.openRefusers.filter((p) => p.kind === 'AuthorizationPolicy');
  const lets = [
    ...(atNetwork.length ? [`Cilium lets in every call that ${refusersPhrase(atNetwork)}`] : []),
    ...(atIstio.length ? [`Istio lets in every request that ${refusersPhrase(atIstio)}`] : []),
  ];
  return lets.length ? `${why}, so ${lets.join(', and ')}.` : `${why}.`;
}

/** `its Service a` or `its Services a and b`, by the kind's word for one and for several; nothing for no names. */
const namesOf = (one: string, several: string, names: readonly string[]): string[] => (names.length ? [`its ${names.length > 1 ? several : one} ${joinNames(names)}`] : []);

/**
 * The panel's waypoint line: for each waypoint that takes calls to the workload from pods in ambient mode, what it
 * applies, and, where the workload's own policies refuse the waypoint's identity, that they refuse every call through
 * it ("Waypoint proxies do not impersonate the identity of the source workload",
 * https://istio.io/latest/docs/ambient/usage/l4-policy/); for an open workload, which calls skip the waypoint, and,
 * where only the waypoint restricts it, the selector policy Istio advises ("Require traffic to traverse the waypoint",
 * https://istio.io/latest/docs/ambient/usage/waypoint/); what netatlas cannot tell; and, on an ingress gateway, the
 * policies attached to its Gateway, which netatlas does not evaluate. Null when it says nothing.
 */
function waypointLine(r: ClusterResources, node: WorkloadNode, istio: IstioResult): string | null {
  const ways = workloadWays(r, node.id);
  const refused = istio.refusesWaypoint.get(node.id) ?? [];
  const through = ways.waypoints.flatMap((w) => {
    const addressed = [...namesOf('Service', 'Services', w.services), ...namesOf('ServiceEntry', 'ServiceEntries', w.serviceEntries)].join(' and ');
    const calls = addressed && w.pods ? `Calls to ${addressed}, and calls straight to its pods,` : addressed ? `Calls to ${addressed}` : 'Calls straight to its pods';
    const applies = w.policies.length ? policyNames(w.policies.map(refOf)) : 'no AuthorizationPolicy';
    const identities = waypointIdentities(r, w.waypoint);
    return [
      `${calls} from pods in ambient mode pass its waypoint ${waypointText(w.waypoint)}, which applies ${applies}.`,
      ...(refused.includes(w.waypoint) ? [`Its own policies then see the waypoint's identity, ${identities.length ? `${joinNames(identities)}, ` : ''}not the caller's, and refuse every one of those calls.`] : []),
    ];
  });
  // A call to a Service with a cluster IP, or to a ServiceEntry, that uses no waypoint reaches the pods with none
  // between, whatever waypoint the pods use (src/proxy/outbound.rs, ztunnel 1.32.0), so such a Service or entry skips
  // it too.
  const skippers = [
    ...namesOf('Service', 'Services', servicesWithoutWaypoint(r, node.id)).map((x) => `calls to ${x}`),
    ...namesOf('ServiceEntry', 'ServiceEntries', serviceEntriesWithoutWaypoint(r, node.id)).map((x) => `calls to ${x}`),
    ...(ways.waypoints.some((w) => w.pods) ? [] : ['calls straight to its pods']),
  ];
  const others = 'calls from sidecars, gateways and pods outside the mesh';
  const skip = capitalised(skippers.length ? `${skippers.join(', ')}, and ${others}, skip the waypoint.` : `${others} skip the waypoint.`);
  const identities = [...new Set(ways.waypoints.flatMap((w) => waypointIdentities(r, w.waypoint)))];
  const advice = `To make every call pass the waypoint, Istio advises an ALLOW AuthorizationPolicy with a selector that admits only the waypoint's identity${identities.length ? `, ${joinNames(identities)}` : ''}.`;
  const cannotTell = ways.notKnown.map((x) => {
    const about = x.service !== undefined ? `its Service ${x.service}` : x.serviceEntry !== undefined ? `its ServiceEntry ${x.serviceEntry}` : 'it';
    return `netatlas cannot tell whether a waypoint decides calls to ${about}: ${x.reason}.`;
  });
  const sentences = [...through, ...(through.length && node.open ? [skip] : []), ...(node.exceptWaypoint ? [advice] : []), ...cannotTell, ...ingressSentences(r, node)];
  return sentences.length ? sentences.join(' ') : null;
}

/**
 * On an ingress gateway, the policies of its namespace attached to its Gateway, one sentence per Gateway: a Gateway
 * target attaches to the proxies whose pods carry the Gateway's name (policyattachment.go, ShouldAttachPolicy).
 */
function ingressSentences(r: ClusterResources, node: WorkloadNode): string[] {
  const gatewayNames = new Set(r.pods.filter((p) => workloadIdOf(p) === node.id).flatMap((p) => p.labels[GATEWAY_NAME] ?? []));
  const byGateway = new Map<string, PolicyRef[]>();
  for (const p of r.authorizationPolicies === 'not-installed' ? [] : r.authorizationPolicies) {
    if (p.metadata.namespace !== node.namespace || !counts(p)) continue;
    for (const o of targetOutcomes(r, p)) if (o.kind === 'not-applied' && o.ingress !== undefined && gatewayNames.has(o.ingress)) byGateway.set(o.ingress, [...(byGateway.get(o.ingress) ?? []), refOf(p)]);
  }
  return [...byGateway]
    .sort(([a], [b]) => compareText(a, b))
    .map(([gateway, refs]) => {
      const one = uniqueRefs(refs).length === 1;
      return `${policyNames(refs)} ${one ? 'is' : 'are'} attached to its Gateway ${gateway}, which is no waypoint. netatlas does not evaluate policies attached to ingress gateways yet, and ${one ? 'this one' : 'these'} may restrict who may call it.`;
    });
}

/** `a and b`: each policy once, by name. */
const policyNames = (refs: readonly PolicyRef[]) => joinNames(uniqueRefs(refs).map((p) => p.name));

/**
 * The map's line that warns: where Cilium enforces no policy, or only logs what it would refuse, every line on the map
 * overstates what is refused. Null in every other mode. With both never and audit set, never is the stronger statement.
 */
export function mapWarningLine(r: ClusterResources): string | null {
  const enforced = ciliumEnforced(r);
  return enforced === 'never' ? NEVER_LINE : enforced === 'audit' ? AUDIT_LINE : null;
}

/** What Cilium's settings make of every line on the map; undefined where they leave the lines as the policies say. */
function enforcementLine(r: ClusterResources): string | undefined {
  const warning = mapWarningLine(r);
  if (warning !== null) return warning;
  const enforced = ciliumEnforced(r);
  if (enforced === 'unknown') return enforcementOf(r).reason === NO_AGENT_REASON ? NO_AGENT_LINE : UNREAD_SETTINGS_LINE;
  if (enforced !== 'yes' || enforcementOf(r).mode !== 'always') return undefined;
  return nodeNetworkOpen(r) ? ALWAYS_BUT_NODE_LINE : ALWAYS_LINE;
}

/**
 * The map's lines on Cilium: what its settings make of every line, then each policy it refused, then each host policy,
 * for the namespaces the map shows. A cluster-wide policy belongs to no namespace, so it is named alone and always shown.
 * Several are named by the policy's name, so a person finds one where the policy list puts it.
 */
function ciliumLines(r: ClusterResources, hidden: ReadonlySet<string>): string[] {
  const named = (ref: PolicyRef) => (ref.namespace ? workloadText(ref.namespace, ref.name) : ref.name);
  const states = ciliumStates(r)
    .filter((s) => !s.ref.namespace || !hidden.has(s.ref.namespace))
    .toSorted(byOrder((s) => s.ref.name, (s) => s.ref.namespace));
  const line = enforcementLine(r);
  // NetworkPolicies Cilium is set to ignore still select workloads, so the map says why their lines are missing.
  const ignored = !networkPoliciesEnforced(r) && r.networkPolicies.length > 0;
  return [
    ...(line === undefined ? [] : [line]),
    ...(ignored ? [`${NETWORK_POLICIES_IGNORED}, so they do nothing.`] : []),
    ...states.flatMap((s) => (s.refused === undefined ? [] : [`${named(s.ref)}: ${(s.earlierVersion ? ciliumRefusedEditNote : ciliumRefusedNote)(s.refused)}`])),
    ...states.flatMap((s) => (s.host ? [`${named(s.ref)}: ${HOST_POLICY_NOTE}`] : [])),
  ];
}

/**
 * The Policy map's lines above it: Cilium's first, as the network comes before Istio (`ciliumLines`); then for the Istio
 * policies it names apart, `<namespace> / <name>: <note>`, one for each target that is enforced nowhere, not evaluated,
 * or whose waypoint netatlas cannot tell, for the namespaces it shows. An evaluated target shows on the panels of the
 * workloads it covers instead.
 */
export function mapPolicyLines(r: ClusterResources, hidden: ReadonlySet<string>): string[] {
  const policies = r.authorizationPolicies === 'not-installed' ? [] : r.authorizationPolicies;
  const lines = clusterGraph(r)
    .notEvaluated.filter((ref) => !hidden.has(ref.namespace))
    .flatMap((ref) => {
      const p = policies.find((x) => x.metadata.namespace === ref.namespace && x.metadata.name === ref.name);
      return p ? targetOutcomes(r, p).flatMap((o) => (o.kind === 'not-applied' ? [`${workloadText(ref.namespace, ref.name)}: ${o.note}`] : [])) : [];
    });
  return [...new Set([...ciliumLines(r, hidden), ...lines])];
}

/** What the side panel shows for one workload, with what Kubescape saw when `observed` is given; undefined when the graph has no such workload. */
export function workloadDetail(g: ClusterGraph, id: string, hidden: ReadonlySet<string>, observed?: ObservedOfCluster): WorkloadDetail | undefined {
  const all = g.namespaces.flatMap((n) => n.workloads);
  const node = all.find((w) => w.id === id);
  if (!node) return undefined;
  const byId = new Map(all.map((w) => [w.id, w]));
  const isHidden = (peerId: string) => hidden.has(byId.get(peerId)?.namespace ?? '');
  const lineFor = (e: GraphEdge, peerId: string, outward: boolean): DetailLine => {
    const peer = byId.get(peerId);
    const notes = [
      ...(e.peer === undefined ? [] : [e.peer]),
      // A call out passes an Istio policy of the workload it calls, not one of this workload.
      ...(outward && e.kind === 'istio' ? [e.via.length ? `its policy ${joinNames(e.via.map((v) => v.name))}` : noAllowPolicyText('it', e.mayRefuse ?? [])] : []),
      ...(e.cannotTell === undefined ? [] : [cannotTellNote(e.cannotTell)]),
      ...(e.depends ? [e.depends] : []),
      ...(e.plainText ? [e.plainText] : []),
      ...(e.way ? [e.way] : []),
      ...(isHidden(peerId) ? [HIDDEN] : []),
    ];
    const text = peerId === OUTSIDE ? 'Internet' : peer ? workloadText(peer.namespace, peer.name) : peerId;
    return { peer: text, label: e.label, kind: e.kind, ...(notes.length ? { note: notes.join('; ') } : {}), ...(e.cannotTell === undefined ? {} : { cannotTell: true as const }) };
  };
  // Visible peers first, then by peer; for one peer, the kinds in the order of the kinds of line.
  const lines = (outward: boolean, side: 'ingress' | 'egress') => [
    ...g.edges
      .filter((e) => (outward ? e.from : e.to) === id)
      .map((e) => ({ e, peerId: outward ? e.to : e.from }))
      .sort(byOrder((x) => (isHidden(x.peerId) ? '1' : '0'), (x) => x.peerId, (x) => String(PANEL_ORDER[x.e.kind]), (x) => x.e.label))
      .map(({ e, peerId }) => lineFor(e, peerId, outward)),
    ...(g.anything.get(id) ?? []).filter((m) => m.side === side).map((m): DetailLine => ({ peer: ANYTHING, label: m.ports, kind: m.kind })),
  ];
  return {
    selectedBy: node.policies,
    mayCallIt: lines(false, 'ingress'),
    itMayCall: lines(true, 'egress'),
    summary: summary(node, g),
    needs: node.meshEgress.map((gap) => capitalised(meshEgressText(gap))),
    open: openText(node, g.ciliumServed),
    waypoint: g.waypointLines.get(id) ?? null,
    suggestion: observed ? suggestionOf(observed.cluster, node, observed.model.workloads.get(id)) : null,
    observed: observed?.model.workloads.get(id) ?? null,
    protocols: g.protocols.get(id) ?? [],
  };
}
