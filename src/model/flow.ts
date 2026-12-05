import { compareText, OUTSIDE, uniqueRefs } from './classes';
import { linesTo } from './exposure';
import type { WaysIn } from './exposure-types';
import { count, joinNames, workloadText } from './format';
import { MARK_DOT_WIDTH, MARK_SHIELD_WIDTH, NODE_INNER_WIDTH, wrappedLines } from './map-text';
import type { ClusterGraph, GraphEdge, WorkloadNode } from './graph';
import { noAllowPolicyText, refusersPhrase } from './istio';
import type { Point } from './label-spots';
import type { LineKind } from './line-kinds';
import { addressText, OBSERVED_WORDS, oneOfWorkloads, type ObservedLine, type ObservedMark, type OutsideDestination } from './observed-common';
import { readableNames } from './readable-names';
import { restrictedState } from './restricted';
import { addressWith, firstValue } from './span';
import type { TrafficMark } from './traffic';
import type { WatchedKind } from './types';
import { wayInEdgeText } from './way-in-edges';

// The address helpers live with the times, since every link they write applies the rule for a time; the pages read them
// from here too.
export { addressWith, firstValue, keepsParam } from './span';

export interface FlowNode {
  readonly id: string;
  readonly type: 'workload' | 'namespace' | 'outside';
  readonly parent?: string;
  readonly label: string;
  readonly sub: string;
  /** `restricted`: policies restrict it both ways with nothing loose (`restrictedState`); only the Policy map draws it. */
  readonly tone: 'normal' | 'open' | 'restricted';
  readonly marks?: readonly string[];
  /** A workload's box only: the lines it shows on the policy map or on the traffic view, whichever shows more (`boxLines`). */
  readonly lines?: number;
}

interface EdgeBase {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly label: string;
  readonly ariaLabel: string;
  /** The line the layout routed for this edge, on the whole map, from the caller's box to the callee's (`layoutFlow`, `withRoutes`). */
  readonly route?: readonly Point[];
  /**
   * A policy's line netatlas cannot tell (GraphEdge `cannotTell`), or a line from the Internet none of whose ways in
   * netatlas is sure of, so the map draws it apart; absent on a sure line, and on every line Traffic measured or
   * Kubescape saw.
   */
  readonly cannotTell?: true;
  /**
   * The workloads a bundled line stands for, when its caller is a block of alike workloads: such lines of one pair share
   * the block's one route, each drawn beside the one before (`withRoutes`). Only the server reads them.
   */
  readonly members?: readonly string[];
  /**
   * What a person reads by pointing at a line's label: the names of the workloads a bundled line stands for, or every
   * way in from outside of the workload a line from the Internet reaches; absent on every other line.
   */
  readonly title?: string;
  /**
   * Set on a Traffic line that is quiet but whose calls the 24-hour pairs name, on a time that holds the last 24 hours
   * (TrafficEdge `seenInLastDay`): its mark stays quiet, but calls were made, so the line above the map must not count it
   * as one without calls. Only the server reads it.
   */
  readonly seenInLastDay?: true;
}

/** A call Kubescape saw, which always carries how it compares with the policies now. */
export interface ObservedFlowEdge extends EdgeBase {
  readonly kind: 'observed';
  readonly mark: ObservedMark;
}

/**
 * An edge of either map: a policy of either kind allows the call, the Traffic view measured it (with how it compares with
 * the policies, absent while the comparison is off), Kubescape saw it, or a way in from outside leads from the Internet
 * to the workload.
 */
export type FlowEdge =
  | (EdgeBase & { readonly kind: 'networkpolicy' | 'cilium' | 'istio'; readonly mark?: undefined })
  | (EdgeBase & { readonly kind: 'traffic'; readonly mark?: TrafficMark })
  | ObservedFlowEdge
  | (EdgeBase & { readonly kind: 'ways-in'; readonly mark?: undefined });

export interface Flow {
  readonly nodes: readonly FlowNode[];
  readonly edges: readonly FlowEdge[];
  readonly counts: { readonly workloads: number; readonly policies: number; readonly open: number };
}

export interface FlowOptions {
  readonly hidden: ReadonlySet<string>;
  /** The lines drawn: what each kind of policy allows, what Kubescape saw, and the ways in from outside. */
  readonly show: Readonly<Record<LineKind, boolean>>;
  /** Draws the Internet node even when no edge reaches it: a cluster with a traffic source always has it. */
  readonly outside?: boolean;
  /**
   * The ids of the workloads with a critical or high vulnerability in their own containers: an open one is marked open
   * and vulnerable, and one restricted both ways is marked vulnerable instead of restricted. The Policy map passes every
   * such workload (`vulnerableIds`), the Traffic map only the open ones (`openAndVulnerableIds`).
   */
  readonly vulnerable?: ReadonlySet<string>;
  /** The cluster's ways in from outside, whose lines from the Internet the Policy map draws; the Traffic map passes none. */
  readonly waysIn?: WaysIn;
}


/** The id of a namespace's box on the map; workload ids hold slashes, so the two never meet. */
export const namespaceNodeId = (name: string): string => `namespace:${name}`;

/** The mark of an open workload with a critical or high vulnerability in its own containers, last on its box on both maps: the Overview's term. */
export const VULNERABLE_MARK = 'open and vulnerable';
/** The mark's title, its words in full. */
export const VULNERABLE_TITLE = 'open, with critical or high vulnerabilities';
/** What the legends of both maps say about that mark. */
export const VULNERABLE_LEGEND = 'open and vulnerable: open, with critical or high vulnerabilities in its own containers';

/** The mark of a workload that policies restrict both ways with nothing loose, drawn in green with a shield (`restrictedState`). */
export const RESTRICTED_MARK = 'restricted both ways';
/** The mark of a workload restricted both ways that has a known critical or high vulnerability: no green, the red dot. */
export const RESTRICTED_VULNERABLE_MARK = 'vulnerable';
/** What the Policy map's legend says about each restricted state, after its other box lines. */
export const RESTRICTED_LEGEND = 'restricted both ways: policies allow only the calls its panel lists, in and out';
export const PART_LEGEND = 'restricted in part: its amber words or its panel say what is still allowed';
export const RESTRICTED_VULNERABLE_LEGEND = 'vulnerable: restricted, with critical or high vulnerabilities in its own containers';

/**
 * A mark as assistive technology hears it. The box has room for `vulnerable` alone beside its dot, so its name says
 * in full what the eye gets from the box having no green.
 */
export const spokenMark = (mark: string): string => (mark === RESTRICTED_VULNERABLE_MARK ? `${RESTRICTED_MARK}, ${RESTRICTED_VULNERABLE_MARK}` : mark);

/** The room a mark's sign takes before its first line: the red dot of either vulnerable mark, or the shield. */
const markIndent = (mark: string): number => (mark === VULNERABLE_MARK || mark === RESTRICTED_VULNERABLE_MARK ? MARK_DOT_WIDTH : mark === RESTRICTED_MARK ? MARK_SHIELD_WIDTH : 0);

/** The Policy map's legend entry for the Cilium line, after Istio's. */
export const CILIUM_LEGEND = 'a Cilium policy allows it';
/** The Policy map's legend entry for a line netatlas cannot tell, after Cilium's: such a line is drawn in its kind's pattern, thin and grey. */
export const CANNOT_TELL_LEGEND = "netatlas cannot tell whether it is allowed: a rule it does not evaluate decides it. The line keeps its kind's pattern, thin and grey";
/** The mark of a workload with a call netatlas cannot tell (WorkloadNode `cannotTell`), before the vulnerable mark. */
export const NOT_ALL_EVALUATED_MARK = 'not all evaluated';
export const NOT_ALL_EVALUATED_LEGEND = 'not all evaluated: a rule netatlas does not evaluate decides some of its calls, and its panel says which';

/** The Policy map's legend entries for the lines from the Internet, after the policy lines, while the Ways in kind is on. */
export const WAY_IN_LEGEND =
  'a way in from outside the cluster leads to it, labelled with where it is first reached (its host and path, or its address) and how many more. Whether the Internet reaches that address depends on the network around the cluster, which netatlas does not see';
export const WAY_IN_CANNOT_TELL_LEGEND = 'a way in from outside may lead to it, and netatlas cannot tell; its Ways in tab says why. The line is thin and grey';
export const WAY_IN_NO_ADDRESS_LEGEND = 'A way in whose address is not there yet draws no line; the panel of the workload behind it lists it.';

/** The legend's open line; it names Cilium's policies only where the cluster serves Cilium's kinds. */
export const openLegendText = (ciliumServed: boolean): string =>
  `open: no ${ciliumServed ? 'NetworkPolicy, Cilium policy or' : 'NetworkPolicy or'} ALLOW AuthorizationPolicy restricts who may call it`;

/** The Policy map's legend line, after the open one, for a workload open except through its waypoint (WorkloadNode `exceptWaypoint`). */
export const EXCEPT_WAYPOINT_LEGEND = 'open except through its waypoint: a policy at its waypoint decides calls to its Service, and nothing restricts calls that skip the waypoint';

/** The Policy map's legend of what Kubescape saw, one line per mark, each drawn in its mark's look. */
export const OBSERVED_LEGEND: readonly { readonly mark: ObservedMark; readonly text: string }[] = [
  { mark: 'allowed', text: 'Kubescape saw it, and a policy allows it' },
  { mark: 'uncovered', text: 'Kubescape saw it, no policy covers it' },
  { mark: 'refused', text: 'Kubescape saw it, though the policies now refuse it' },
  { mark: 'not-evaluated', text: 'Kubescape saw it, and netatlas cannot evaluate a policy that may decide it' },
];

/** The legend's link to the page on the connections Kubescape saw (CONNECTIONS_PAGE). */
export const OBSERVED_LEGEND_LINK = 'Kubescape records calls only while it learns each container';

/** What a box says, line by line: its name, the line under it and each mark. */
export type BoxText = { readonly name: readonly string[]; readonly sub: readonly string[]; readonly marks: readonly (readonly string[])[] };

/**
 * The lines of a box's name, the line under it and each mark at the box's inner width: the server counts them
 * (boxLines) and the box draws them (WorkloadBox). A mark's dot or shield shortens that mark's first line.
 */
export const boxText = (n: Pick<FlowNode, 'label' | 'sub' | 'marks'>): BoxText => ({
  name: wrappedLines(n.label, NODE_INNER_WIDTH),
  sub: wrappedLines(n.sub, NODE_INNER_WIDTH),
  marks: (n.marks ?? []).map((m) => wrappedLines(m, NODE_INNER_WIDTH, markIndent(m))),
});

/** The lines a box shows, which the layout makes it tall enough for. */
export const boxLines = (n: Pick<FlowNode, 'label' | 'sub' | 'marks'>): number => {
  const t = boxText(n);
  return t.name.length + t.sub.length + t.marks.reduce((lines, m) => lines + m.length, 0);
};

/**
 * The marks a workload keeps on the traffic view: the vulnerable ones, which are about the workload; the others speak
 * about its policies, which the traffic view does not draw.
 */
export const trafficMarks = (marks: readonly string[] | undefined): readonly string[] | undefined => {
  const kept = marks?.filter((m) => m === VULNERABLE_MARK || m === RESTRICTED_VULNERABLE_MARK);
  return kept?.length ? kept : undefined;
};

/** What a workload's box says under its name on the traffic view: whether its traffic is measured from both sides, and whether it is open. */
export function meshSub(w: WorkloadNode): string {
  const pods = count(w.pods, 'pod', 'pods');
  if (w.mesh === 'none') return w.open ? `${pods} · not in the mesh · open` : `${pods} · not in the mesh`;
  return w.open ? `${pods} · open` : `${pods} · in the mesh`;
}

const KIND_TEXT = { networkpolicy: 'a NetworkPolicy', cilium: 'a Cilium policy', istio: 'an Istio AuthorizationPolicy' } as const;

/** A workload's policies in a few words: `2 policies`, or none; a policy kind netatlas may not read is never "no policy". */
export function policiesText(w: WorkloadNode): string {
  if (w.policies.length) return count(w.policies.length, 'policy', 'policies');
  return w.noPolicy ? 'no policy' : 'cannot read its policies';
}

/** What a workload's box says under its name. */
const subOf = (w: WorkloadNode): string => `${count(w.pods, 'pod', 'pods')} · ${policiesText(w)}`;

/**
 * A rule with no peers allows anything on its ports; the map marks it on the workload instead of
 * drawing an edge to everything. A side no policy restricts allows anything on every port, so it gets
 * the same mark without ports. A workload no policy selects says so in its tone, so it gets none.
 * The ingress mark speaks about the network: where an enforced Istio policy also decides which
 * requests get in, it says so, since the Istio edges beside it admit fewer callers. On an open workload
 * no ALLOW policy decides who gets in, or one lets every request in, so Istio lets in every caller its
 * CUSTOM and DENY policies do not refuse, and the mark names them. With no ALLOW policy no Istio line is
 * drawn for those callers; an ALLOW policy that lets every request in draws its lines as any ALLOW policy does.
 * An open workload whose waypoint restricts the calls through it lets in only the callers that skip the waypoint.
 */
function marksOf(w: WorkloadNode): string[] {
  if (w.noPolicy) return [];
  const refusers = w.open && w.openRefusers.length ? refusersPhrase(w.openRefusers) : undefined;
  const caller = w.exceptWaypoint ? 'any caller not through its waypoint' : w.open ? 'any caller' : w.istioEnforced.length ? 'any caller on the network' : 'any caller';
  const peerless = (side: 'ingress' | 'egress', text: string) => w.anyPeer.filter((m) => m.side === side).map((m) => `${text} on ${m.ports}`);
  // After the ports, or after the waypoint, the refusing policies follow with `that`, so the mark does not read as if
  // they refused on some ports only, or as if the waypoint were among them.
  const joined = (m: string) => (refusers ? `${m}${w.exceptWaypoint ? ' that' : ''} ${refusers}` : m);
  const ingress = w.ingressOpen ? [joined(caller)] : peerless('ingress', caller).map((m) => (refusers ? `${m} that ${refusers}` : m));
  return [...ingress, ...(w.egressOpen ? ['may call anything'] : peerless('egress', 'may call anything'))];
}

/**
 * A workload's marks, as its box on the map and its row on the Workloads page show them. A workload restricted both
 * ways has nothing loose to mark, so its one mark says how it is restricted. The vulnerable mark is about the
 * workload, not its policies, so it stays last.
 */
export function workloadMarks(w: WorkloadNode, vulnerable: boolean, unreadable: readonly WatchedKind[]): readonly string[] {
  const state = restrictedState(w, vulnerable, unreadable);
  if (state === 'restricted') return [RESTRICTED_MARK];
  if (state === 'vulnerable') return [RESTRICTED_VULNERABLE_MARK];
  return [...marksOf(w), ...(w.cannotTell.length ? [NOT_ALL_EVALUATED_MARK] : []), ...(w.open && vulnerable ? [VULNERABLE_MARK] : [])];
}

/** What the map draws of what Kubescape saw: observedModel's lines, and the addresses outside that a line to the Internet stands for. */
export interface ObservedLines {
  readonly lines: readonly ObservedLine[];
  readonly outside: readonly OutsideDestination[];
}

/**
 * A call Kubescape saw as the map draws it. Its label gives the ports, `now refused` for a call the policies now refuse,
 * and how many workloads the selector Kubescape wrote matches; its look gives the other marks, so its spoken label says
 * every mark but allowed in words. Both ends are named with their namespace, as the panel's lines of what Kubescape saw
 * name a peer (`names`). A line to the Internet stands for each address its caller called on its port, and names them,
 * as those lines do.
 */
function observedEdge(l: ObservedLine, id: string, names: (id: string) => string, outside: readonly OutsideDestination[]): ObservedFlowEdge {
  const ports = `${l.protocol} ${l.port}`;
  const addresses = outside.filter((d) => d.protocol === l.protocol && d.port === l.port && d.callers.some((c) => c.id === l.from)).map((d) => addressText(d.address, d.names));
  const callee = l.to === OUTSIDE && addresses.length ? joinNames(addresses) : names(l.to);
  const label = [ports, ...(l.mark === 'refused' ? [OBSERVED_WORDS.refused] : []), ...(l.oneOf > 1 ? [`one of ${l.oneOf}`] : [])].join(', ');
  const words = [OBSERVED_WORDS[l.mark], l.oneOf > 1 ? oneOfWorkloads(l.oneOf) : undefined].filter((w): w is string => w !== undefined);
  return { id, source: l.from, target: l.to, kind: 'observed', label, mark: l.mark, ariaLabel: [`From ${names(l.from)} to ${callee}`, 'Kubescape saw it', ports, ...words].join(', ') };
}

/**
 * The map of one cluster as React Flow draws it: each shown namespace as a box before its workloads
 * (React Flow needs a parent before its children), then the Internet as one node with a stable id
 * when an edge reaches it or `outside` asks for it, and the edges of the kinds shown between shown
 * nodes, in the graph's order, with the calls Kubescape saw (`observed`) after them, in its order,
 * and last one line from the Internet to each shown workload a way in reaches, in the order of the
 * workloads' ids. Each kind comes after the ones before it, so no earlier line's id changes.
 */
export function toFlow(g: ClusterGraph, o: FlowOptions, observed?: ObservedLines): Flow {
  const shown = g.namespaces.filter((n) => !o.hidden.has(n.name) && n.workloads.length);
  const workloads = shown.flatMap((n) => n.workloads);
  const byId = new Map(workloads.map((w) => [w.id, w]));
  // A name is shared or not across the whole cluster, hidden namespaces too, as What stands out reads it.
  const names = readableNames(g.namespaces.flatMap((n) => n.workloads));
  const nameOf = (id: string) => (id === OUTSIDE ? 'Internet' : (names.get(id) ?? id));
  const visible = (id: string) => id === OUTSIDE || byId.has(id);
  const drawn = g.edges.filter((e) => o.show[e.kind] && visible(e.from) && visible(e.to));
  // An Istio edge no ALLOW policy decides is allowed by no policy: it says why Istio lets the call in. An unsure edge is
  // allowed by no policy for certain: it says which kind of policy may allow it, since its look is that kind's pattern
  // thinned, and why netatlas cannot tell.
  const allowedBy = (e: GraphEdge) =>
    e.cannotTell !== undefined
      ? `netatlas cannot tell whether ${KIND_TEXT[e.kind]} allows it: ${e.cannotTell}`
      : e.kind === 'istio' && !e.via.length
        ? noAllowPolicyText(nameOf(e.to), e.mayRefuse ?? [])
        : `allowed by ${KIND_TEXT[e.kind]}`;
  const ariaLabel = (e: GraphEdge) =>
    [`From ${nameOf(e.from)} to ${nameOf(e.to)}`, e.label, allowedBy(e), ...(e.depends ? [e.depends] : []), ...(e.plainText ? [e.plainText] : []), ...(e.way ? [e.way] : [])].join(', ');
  const nodes: FlowNode[] = shown.flatMap((n) => [
    { id: namespaceNodeId(n.name), type: 'namespace' as const, label: `namespace ${n.name}`, sub: '', tone: 'normal' as const },
    ...n.workloads.map((w): FlowNode => {
      const vulnerable = o.vulnerable?.has(w.id) ?? false;
      const state = restrictedState(w, vulnerable, g.unreadable);
      const marks = workloadMarks(w, vulnerable, g.unreadable);
      const sub = subOf(w);
      // The Traffic page lays out these boxes too and writes its own lines in them, so a box holds the lines of whichever view shows more.
      const lines = Math.max(boxLines({ label: w.name, sub, marks }), boxLines({ label: w.name, sub: meshSub(w), marks: trafficMarks(marks) }));
      const tone = state === 'restricted' ? 'restricted' : w.open ? 'open' : 'normal';
      return { id: w.id, type: 'workload', parent: namespaceNodeId(n.name), label: w.name, sub, tone, ...(marks.length ? { marks } : {}), lines };
    }),
  ]);
  const seen = o.show.observed && observed ? observed.lines.filter((l) => visible(l.from) && visible(l.to)) : [];
  const ways = o.show['ways-in'] ? o.waysIn : undefined;
  const reached = ways
    ? [...workloads].sort((a, b) => compareText(a.id, b.id)).flatMap((w) => {
        const text = wayInEdgeText(linesTo(ways, w.id), workloadText(w.namespace, w.name), nameOf(w.id));
        return text ? [{ id: w.id, text }] : [];
      })
    : [];
  const reachesOutside = reached.length > 0 || [...drawn, ...seen].some((e) => e.from === OUTSIDE || e.to === OUTSIDE);
  if (o.outside || reachesOutside) nodes.push({ id: OUTSIDE, type: 'outside', label: 'Internet', sub: 'outside the cluster', tone: 'normal' });
  const shownNamespaces = new Set(shown.map((n) => n.name));
  const workloadName = (id: string) => {
    const w = byId.get(id);
    return w ? workloadText(w.namespace, w.name) : nameOf(id);
  };
  return {
    nodes,
    edges: [
      ...drawn.map((e, i): FlowEdge => ({
        id: `edge-${i}`,
        source: e.from,
        target: e.to,
        kind: e.kind,
        label: e.cannotTell === undefined ? e.label : `${e.label} · cannot tell`,
        ariaLabel: ariaLabel(e),
        ...(e.cannotTell === undefined ? {} : { cannotTell: true as const }),
      })),
      ...seen.map((l, i) => observedEdge(l, `edge-${drawn.length + i}`, workloadName, observed?.outside ?? [])),
      ...reached.map(({ id, text }, i): FlowEdge => ({
        id: `edge-${drawn.length + seen.length + i}`,
        source: OUTSIDE,
        target: id,
        kind: 'ways-in',
        label: text.label,
        ariaLabel: text.ariaLabel,
        title: text.title,
        ...(text.cannotTell ? { cannotTell: true as const } : {}),
      })),
    ],
    counts: {
      workloads: workloads.length,
      // A policy the map names apart may cover no workload it shows, so such a policy is counted by its namespace.
      policies: uniqueRefs([...workloads.flatMap((w) => w.policies), ...g.notEvaluated.filter((r) => shownNamespaces.has(r.namespace))]).length,
      open: workloads.filter((w) => w.open).length,
    },
  };
}

export interface MapState extends FlowOptions {
  readonly selected?: string;
  readonly query: string;
}

/** A box's link on either map: it chooses its workload, or clears the choice given undefined, through `w`. */
export const chooseHref = (path: string, query: Readonly<Record<string, string | string[] | undefined>>, id: string | undefined): string => addressWith(path, query, 'w', id);
const list = (v: string) => new Set(v.split(',').map((s) => s.trim()).filter(Boolean));

/**
 * The map's state from its URL. `ns` lists the namespaces shown (by default every one but
 * `defaultHidden`), `show` the lines drawn (by default every kind of policy, Cilium's too, and the
 * ways in from outside; what Kubescape saw only when it is named; once `show` is given, only the kinds
 * it names, so an address saved before a kind existed keeps it off), `w` the workload the side panel
 * shows, and `q` the search. A parameter given twice counts once, by its first value.
 */
export function mapState(params: Readonly<Record<string, string | string[] | undefined>>, namespaces: readonly string[], defaultHidden: ReadonlySet<string>): MapState {
  const ns = firstValue(params.ns), show = firstValue(params.show), w = firstValue(params.w);
  const shown = ns === undefined ? undefined : list(ns);
  const kinds = show === undefined ? undefined : list(show);
  return {
    hidden: new Set(namespaces.filter((n) => (shown ? !shown.has(n) : defaultHidden.has(n)))),
    show: {
      networkpolicy: kinds?.has('networkpolicy') ?? true,
      cilium: kinds?.has('cilium') ?? true,
      istio: kinds?.has('istio') ?? true,
      observed: kinds?.has('observed') ?? false,
      'ways-in': kinds?.has('ways-in') ?? true,
    },
    ...(w ? { selected: w } : {}),
    query: firstValue(params.q)?.trim() ?? '',
  };
}
