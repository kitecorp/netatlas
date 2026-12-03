import { compareText, OUTSIDE, refOf, uniqueRefs, workloadIdOf } from './classes';
import { workloadIndex } from './destinations';
import { cannotReadLine, capitalised, forbidden, joinNames, workloadText } from './format';
import { enforcedPolicies, evaluateAuthorizationPolicies, noAllowPolicyText, refusersPhrase, restrictsCallers, type IstioEdge, type IstioResult } from './istio';
import { GATEWAY_NAME } from './istio-proxies';
import { meshEgressGaps, meshEgressText, type MeshEgressGap } from './mesh-egress';
import { evaluateNetworkPolicies, netpolEvaluator } from './netpol';
// Types only: observed.ts reads this module's HIDDEN, so a value from it would be a circle.
import type { ObservedWorkload } from './observed';
import { suggestionHref, UNTIL, type ObservedLine, type OutsideDestination } from './observed-common';
import { formatPorts } from './ports';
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
   * of every namespace (NetpolResult `allowAll`). Absent otherwise.
   */
  readonly allowAll?: true;
  /** A side that policies restrict for some of its pods is left unrestricted for others (NetpolResult `partlyRestricted`). Absent otherwise. */
  readonly partlyRestricted?: true;
  /** The pods the mesh needs that its egress policies keep it from. */
  readonly meshEgress: readonly MeshEgressGap[];
  /** `sidecar` if any of its pods is, else `ambient` if any is, else `none`. */
  readonly mesh: Mesh;
}

export interface GraphEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: 'networkpolicy' | 'istio';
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
}

export interface DetailLine {
  readonly peer: string;
  readonly label: string;
  /** What draws the line: a policy of either kind, or a call Kubescape saw (observed.ts). */
  readonly kind: 'networkpolicy' | 'istio' | 'observed';
  readonly note?: string;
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
}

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
const ANYTHING = 'Anything, in this cluster or outside it';
/** The note on a panel's peer in a namespace the map does not show, for a policy's line and a call Kubescape saw alike. */
export const HIDDEN = 'hidden on the map';

const sameRefs = (a: readonly PolicyRef[], b: readonly PolicyRef[]) => a.length === b.length && a.every((r, i) => JSON.stringify(r) === JSON.stringify(b[i]));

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
  const netpol = evaluateNetworkPolicies(r), istio = evaluateAuthorizationPolicies(r), meshEgress = meshEgressGaps(r, netpolEvaluator(r));
  // The traffic model reads a workload's mesh through the same index, so the two never disagree.
  const index = workloadIndex(r);
  const unreadable = (['namespaces', 'pods', 'networkpolicies', 'authorizationpolicies'] as const).filter((k) => forbidden(r, k));
  // A side or a workload is open only when netatlas could read every policy that might restrict it.
  const npRead = !forbidden(r, 'networkpolicies'), apRead = !forbidden(r, 'authorizationpolicies'), allRead = npRead && apRead;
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
    const restrictedBy = netpol.covered.get(id) ?? NO_SIDES;
    const applied = istio.applied.get(id) ?? [], enforced = enforcedPolicies(istio, id);
    // The policies its waypoints apply to calls to it count among its policies, so the box counts them.
    const ways = workloadWays(r, id), atWaypoints = ways.waypoints.flatMap((x) => x.policies.map(refOf));
    const mesh = index.mesh(id), ingressOpen = npRead && !restrictedBy.ingress.length;
    // NetworkPolicies add up, so the rules with no peers that together cover every port let any caller in whatever the others say.
    const anyCaller = netpol.anyCaller.get(id) ?? [];
    const allowEvery = istio.allowEvery.get(id);
    // Istio reads DENY policies before ALLOW ones, so one that refuses every request closes the workload whatever the ALLOW policies say.
    const open = npRead && (!restrictedBy.ingress.length || anyCaller.length > 0) && apRead && (!istio.allowSelected.has(id) || !!allowEvery) && !istio.denyEvery.has(id);
    const refusers = allowEvery?.refusers ?? istio.withoutAllow.get(id) ?? [];
    return {
      id,
      ...w,
      policies: uniqueRefs([...restrictedBy.ingress, ...restrictedBy.egress, ...applied, ...atWaypoints]),
      restrictedBy,
      ingressOpen,
      egressOpen: npRead && !restrictedBy.egress.length,
      noPolicy: allRead && !restrictedBy.ingress.length && !restrictedBy.egress.length && !enforced.length && !atWaypoints.length,
      open,
      openRefusers: open ? (mesh === 'ambient' ? refusers.filter((p) => !custom.has(`${p.namespace}/${p.name}`)) : refusers) : [],
      exceptWaypoint: open && ways.waypoints.some((x) => restrictsCallers(x.policies)),
      openedBy: open ? { networkPolicies: anyCaller, allow: allowEvery?.allow ?? [] } : { networkPolicies: [], allow: [] },
      anyCaller,
      istioNotEnforced: istio.notEnforced.has(id),
      istioEnforced: enforced,
      anyPeer: netpol.anyPeer.filter((m) => m.workload === id).map((m) => ({ side: m.side, ports: formatPorts(m.ports) })),
      ...(netpol.allowAll.has(id) ? { allowAll: true as const } : {}),
      ...(netpol.partlyRestricted.has(id) ? { partlyRestricted: true as const } : {}),
      meshEgress: meshEgress.get(id) ?? [],
      mesh,
    };
  });
  const namespaces = [...new Set(nodes.map((n) => n.namespace))].sort(compareText).map((name) => ({
    name,
    workloads: nodes.filter((n) => n.namespace === name).sort(byOrder((n) => n.id)),
  }));
  const edges: GraphEdge[] = [
    ...netpol.edges.map((e): GraphEdge => ({ from: e.from, to: e.to, kind: 'networkpolicy', label: formatPorts(e.ports), via: e.via, ...(e.peer === undefined ? {} : { peer: e.peer }) })),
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

/** What the NetworkPolicies do to the workload; they speak about the network only. */
function networkSentence(node: WorkloadNode, g: ClusterGraph): string {
  // Without the NetworkPolicies nothing can be said about either side, least of all that none selects it.
  if (g.unreadable.includes('networkpolicies')) return cannotReadLine('networkpolicies');
  const { ingress, egress } = node.restrictedBy;
  const inNames = ingress.map((r) => r.name), outNames = egress.map((r) => r.name);
  // A policy that selects it for ingress blocks nothing when rules with no peers let any caller in on every port.
  const anyNames = node.anyCaller.map((r) => r.name);
  if (anyNames.length) {
    const callers = `Anything may call it, because ${covers(anyNames, 'ingress')} and ${anyNames.length > 1 ? 'let' : 'lets'} any caller in on every port.`;
    return outNames.length ? `${callers} It may call nothing else, because ${covers(outNames, 'egress')}.` : `${callers} It may call anything.`;
  }
  if (inNames.length && outNames.length) {
    return sameRefs(ingress, egress)
      ? `Everything else is blocked in both directions, because ${covers(inNames, 'ingress and egress')}.`
      : `Everything else is blocked in both directions: ${covers(inNames, 'ingress')} and ${covers(outNames, 'egress')}.`;
  }
  if (inNames.length) return `Everything else is blocked from calling it, because ${covers(inNames, 'ingress')}. It may call anything.`;
  if (outNames.length) return `It may call nothing else, because ${covers(outNames, 'egress')}. Anything may call it.`;
  return 'No NetworkPolicy selects it, so the network lets everything reach it and it may call anything.';
}

function summary(node: WorkloadNode, g: ClusterGraph): string {
  // An AuthorizationPolicy on a workload outside the mesh decides nothing, so only enforced ones are named.
  const istio = node.istioEnforced.map((r) => r.name).sort(compareText);
  const network = networkSentence(node, g);
  return istio.length ? `${network} Istio also decides which requests reach it: ${istio.join(', ')}.` : network;
}

/** Why nothing restricts who may call the workload, naming the policies that still refuse some callers; null when it is not open. */
export function openText(w: WorkloadNode): string | null {
  if (!w.open) return null;
  const nps = w.openedBy.networkPolicies.map((r) => r.name), allow = w.openedBy.allow.map((r) => r.name);
  const network = nps.length
    ? `its ${nps.length > 1 ? 'NetworkPolicies' : 'NetworkPolicy'} ${joinNames(nps)} ${nps.length > 1 ? 'let' : 'lets'} any caller in on every port`
    : 'no NetworkPolicy restricts who may call it';
  const istio = allow.length
    ? `its ALLOW ${allow.length > 1 ? 'AuthorizationPolicies' : 'AuthorizationPolicy'} ${joinNames(allow)} ${allow.length > 1 ? 'have rules that match' : 'has a rule that matches'} every request`
    : 'no ALLOW AuthorizationPolicy selects it';
  const why = `Open: ${network}, and ${istio}`;
  return w.openRefusers.length ? `${why}, so Istio lets in every request that ${refusersPhrase(w.openRefusers)}.` : `${why}.`;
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
 * The Policy map's lines for the policies it names apart, `<namespace> / <name>: <note>`, one for each target that is
 * enforced nowhere, not evaluated, or whose waypoint netatlas cannot tell, for the namespaces it shows. An evaluated
 * target shows on the panels of the workloads it covers instead.
 */
export function mapPolicyLines(r: ClusterResources, hidden: ReadonlySet<string>): string[] {
  const policies = r.authorizationPolicies === 'not-installed' ? [] : r.authorizationPolicies;
  const lines = clusterGraph(r)
    .notEvaluated.filter((ref) => !hidden.has(ref.namespace))
    .flatMap((ref) => {
      const p = policies.find((x) => x.metadata.namespace === ref.namespace && x.metadata.name === ref.name);
      return p ? targetOutcomes(r, p).flatMap((o) => (o.kind === 'not-applied' ? [`${workloadText(ref.namespace, ref.name)}: ${o.note}`] : [])) : [];
    });
  return [...new Set(lines)];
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
      ...(e.depends ? [e.depends] : []),
      ...(e.plainText ? [e.plainText] : []),
      ...(e.way ? [e.way] : []),
      ...(isHidden(peerId) ? [HIDDEN] : []),
    ];
    const text = peerId === OUTSIDE ? 'Internet' : peer ? workloadText(peer.namespace, peer.name) : peerId;
    return { peer: text, label: e.label, kind: e.kind, ...(notes.length ? { note: notes.join('; ') } : {}) };
  };
  // Visible peers first, then by peer; for one peer, what the NetworkPolicies allow before what Istio allows.
  const lines = (outward: boolean, side: 'ingress' | 'egress') => [
    ...g.edges
      .filter((e) => (outward ? e.from : e.to) === id)
      .map((e) => ({ e, peerId: outward ? e.to : e.from }))
      .sort(byOrder((x) => (isHidden(x.peerId) ? '1' : '0'), (x) => x.peerId, (x) => (x.e.kind === 'networkpolicy' ? '0' : '1'), (x) => x.e.label))
      .map(({ e, peerId }) => lineFor(e, peerId, outward)),
    ...node.anyPeer.filter((m) => m.side === side).map((m): DetailLine => ({ peer: ANYTHING, label: m.ports, kind: 'networkpolicy' })),
  ];
  return {
    selectedBy: node.policies,
    mayCallIt: lines(false, 'ingress'),
    itMayCall: lines(true, 'egress'),
    summary: summary(node, g),
    needs: node.meshEgress.map((gap) => capitalised(meshEgressText(gap))),
    open: openText(node),
    waypoint: g.waypointLines.get(id) ?? null,
    suggestion: observed ? suggestionOf(observed.cluster, node, observed.model.workloads.get(id)) : null,
    observed: observed?.model.workloads.get(id) ?? null,
  };
}
