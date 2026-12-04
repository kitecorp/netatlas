import type { AlikeSet } from './alike';
import { compareText } from './classes';
import { count, joinNames } from './format';
import { meshSub, trafficMarks, type Flow, type FlowEdge, type FlowNode } from './flow';
import type { ClusterGraph } from './graph';
import { UNCOVERED_WORDS } from './observed-common';
import type { Span } from './span';
import { allowedText, ERROR_SHARE, figureLabel, figureWords, NO_FIGURES, OUTSIDE_MESH, OUTSIDE_MESH_NODE, type ExtraNode, type TrafficEdge, type TrafficMark, type TrafficModel, plusFigures } from './traffic';

/** What `trafficEdges` needs from the page: the mode, the ids of the nodes drawn, the name of each, and the time shown. */
export interface TrafficEdgeOptions {
  readonly compare: boolean;
  readonly visible: ReadonlySet<string>;
  readonly names: ReadonlyMap<string, string>;
  readonly span: Span;
  /** The sets of alike workloads the layout drew as blocks; absent when it folded none. */
  readonly sets?: readonly AlikeSet[];
}

/**
 * The policy map's nodes as the traffic view draws them: each workload says whether it is in the mesh,
 * and loses the marks of what its policies leave open, which speak about the policies, not the traffic.
 * The vulnerable marks are about the workload, so they stay. A box restricted both ways is drawn plain: the traffic
 * view says nothing of what the policies restrict, so a green border there would be colour with no words.
 */
export function trafficNodes<N extends FlowNode>(nodes: readonly N[], g: ClusterGraph): N[] {
  const workloads = new Map(g.namespaces.flatMap((n) => n.workloads).map((w) => [w.id, w]));
  return nodes.map((n) => {
    const w = n.type === 'workload' ? workloads.get(n.id) : undefined;
    return w ? { ...n, sub: meshSub(w), marks: trafficMarks(n.marks), tone: n.tone === 'restricted' ? 'normal' : n.tone } : n;
  });
}

/** The model's nodes that are not workloads of the graph, drawn as the Internet node is. */
export function extraFlowNodes(m: TrafficModel): FlowNode[] {
  return m.extraNodes.map(extraFlowNode);
}

const extraFlowNode = (n: ExtraNode): FlowNode => ({ id: n.id, type: 'outside', label: n.label, sub: n.sub, tone: 'normal' });

/** What the Traffic map is laid out with: its boxes, and the calls the layout routes between them. */
export interface TrafficLayout {
  readonly flow: Flow;
  readonly calls: readonly Pick<FlowEdge, 'source' | 'target'>[];
}

/**
 * What the Traffic map is laid out with, so that a call that comes or goes on a traffic poll moves no box for 24 hours:
 * the Policy map's flow, whose edges are the policy pairs, every pair of each model's edges (the calls of its time and
 * the idle policy pairs), and the calls of the 24-hour query (`TrafficModel.recentCalls`). The page gives the polled
 * 5-minute model and, for another time, that time's model too. A time up to 24 hours adds a pair the 24-hour query does
 * not have only where the 24-hour answer is minutes older than the time's (it is read every 10 minutes): a call that
 * started in between can move a box once. 7 days can add older pairs, whose lines would otherwise cross the map. The
 * models' extra nodes are laid out after the Policy map's, by id, the first model's where two have one id, with the
 * callers outside the mesh among them while the 24-hour query names one, whether or not one called in the time shown. Each call
 * is given once, in id order, since ELK places the boxes by the order of its edges too. The layout leaves out a call to
 * a node it does not have, such as one in a namespace not shown.
 */
export function trafficLayout(policyMap: Flow, models: readonly TrafficModel[]): TrafficLayout {
  const extras = new Map<string, FlowNode>();
  for (const n of models.flatMap(extraFlowNodes)) if (!extras.has(n.id)) extras.set(n.id, n);
  const recent = models.flatMap((m) => m.recentCalls);
  if (recent.some((c) => c.from === OUTSIDE_MESH) && !extras.has(OUTSIDE_MESH)) extras.set(OUTSIDE_MESH, extraFlowNode(OUTSIDE_MESH_NODE));
  const pairs = new Map([...models.flatMap((m) => m.edges), ...recent].map((c) => [JSON.stringify([c.from, c.to]), { source: c.from, target: c.to }]));
  return {
    flow: { ...policyMap, nodes: [...policyMap.nodes, ...[...extras.values()].sort((a, b) => compareText(a.id, b.id))] },
    calls: [...pairs].sort(([a], [b]) => compareText(a, b)).map(([, c]) => c),
  };
}

/** The marks of a call the policies let in, whose spoken label says first what lets it in (`allowedText`). */
const LET_IN: ReadonlySet<TrafficMark> = new Set(['allowed', 'unused', 'quiet', 'not-measured']);

/**
 * What each mark adds to an edge's spoken label, after what lets the call in; an edge the policies were not compared with
 * adds nothing. A call Kubescape saw that no policy covers is told in the same words (observed-common.ts). A quiet edge
 * had no call over the time shown, so its words name that time; an unused one had none in the 24 hours the 24-hour
 * query reads, which stays true at 7 days.
 */
export const markWords = (span: Span): Readonly<Record<TrafficMark, string | undefined>> => ({
  allowed: undefined,
  uncovered: UNCOVERED_WORDS,
  unused: 'no calls recorded in the last 24 hours',
  quiet: `no calls in ${span.phrase}`,
  'not-measured': 'traffic not measured',
  'refused-istio': 'refused by Istio',
  'refused-network': 'refused by the network',
  'answered-denied': 'answered though the policies now deny it',
  // The Outbound page lists where these calls go.
  outbound: 'leaves the cluster: see Outbound',
  'not-evaluated': undefined,
});

/** The legend of Compare with policies, one line per way an edge is drawn; a quiet edge is drawn as an unused one, and an edge not measured in the grey of one not compared. */
export const TRAFFIC_LEGEND: readonly { readonly mark: TrafficMark; readonly text: string }[] = [
  { mark: 'allowed', text: 'traffic seen, and a policy allows it' },
  { mark: 'uncovered', text: 'traffic seen, no policy covers it' },
  { mark: 'unused', text: 'allowed by a policy, no traffic seen' },
  { mark: 'refused-istio', text: 'refused by Istio' },
  { mark: 'refused-network', text: 'refused by the network' },
  { mark: 'answered-denied', text: 'answered though the policies now deny it' },
  // In the legend this line and the allowed one are both solid and differ by colour alone, so the words say where it
  // ends, as the map always draws it: on the labelled Internet node.
  { mark: 'outbound', text: 'leaves the cluster, to the Internet node' },
  // The grey of the edges not compared with the policies, which the edges not measured share.
  { mark: 'not-evaluated', text: 'not compared with the policies, or not measured' },
];

/** The legend's words for the outline drawn around a block of alike workloads. */
export const ALIKE_LEGEND = 'alike workloads of a namespace: one line stands for all that make the call';

/** The marks of an edge with no figures: no call was seen on it, or nothing was measured. */
export const IDLE_MARKS: ReadonlySet<TrafficMark> = new Set(['unused', 'quiet', 'not-measured']);

/** What an idle edge's label says in place of figures: how long nothing was seen, or that nothing was measured. */
const idleLabels = (span: Span): Partial<Readonly<Record<TrafficMark, string>>> => ({ unused: 'no traffic, 24 h', quiet: `no traffic, ${span.short}`, 'not-measured': 'not measured' });

/** A bundled line's title names every workload it stands for up to this many, then counts the rest. */
const TITLE_NAMES = 10;
/** A bundled line's spoken name names the workloads it stands for up to this many, and counts them beyond. */
const SPOKEN_NAMES = 3;

/**
 * Whether a call sits at or over the share of failed requests from which What stands out lists it under Errors. A
 * bundled line sums its calls, so one call that fails often would read as a small share among calls that do not.
 */
const failing = (e: TrafficEdge): boolean => !!e.figures && e.figures.requests > 0 && e.figures.errors / e.figures.requests >= ERROR_SHARE;

/**
 * The model's edges as React Flow draws them, between the nodes drawn: an edge with either end hidden
 * is left out, as the policy map leaves out its edges. Without the comparison an edge carries no mark
 * and says only what was measured, so the idle edges, which have nothing measured, are left out too.
 *
 * The layout routes one line from a block of alike workloads to each peer (`layoutFlow` with `sets`), so the calls of
 * a set's members to or from one peer are one edge from or to the block, with how many it stands for and the sum of their
 * figures; its `members` name them, and its `title` names them for a person. A bundled edge speaks for every call it
 * joins, so it joins only calls of which it says the same: the same mark with the policies compared, the same policy
 * words, the same notes, and the same side of the Errors share. The edges of one pair come in the order `markWords`
 * lists the marks, then in the order of their first member in the set, whatever order the calls came in, because the
 * layout draws each after the first beside the one before (`withRoutes`).
 */
export function trafficEdges(m: TrafficModel, { compare, visible, names, span, sets = [] }: TrafficEdgeOptions): FlowEdge[] {
  const name = (id: string) => names.get(id) ?? id;
  const words = markWords(span), idle = idleLabels(span);
  const marks = Object.keys(words);
  const markText = (e: TrafficEdge): string | undefined => (e.seenInLastDay ? `calls seen in the last 24 hours, not yet in the figures for ${span.phrase}` : words[e.mark]);
  const idleLabel = (e: TrafficEdge): string => (e.seenInLastDay ? 'seen in the last 24 hours' : (idle[e.mark] ?? ''));
  const said = (e: TrafficEdge, callee: string): (string | undefined)[] => (compare ? [...(LET_IN.has(e.mark) ? [allowedText('a policy', e, callee)] : []), markText(e)] : []);
  const setOf = new Map(sets.flatMap((s) => s.members.map((id): [string, AlikeSet] => [id, s])));
  const end = (id: string): string => setOf.get(id)?.id ?? id;
  const shown = m.edges.filter((e) => visible.has(e.from) && visible.has(e.to) && (compare || e.figures));
  const folded = (e: TrafficEdge): boolean => setOf.has(e.from) || setOf.has(e.to);
  const own = shown.flatMap((e, i): FlowEdge[] => {
    if (folded(e)) return [];
    const ariaLabel = [`From ${name(e.from)} to ${name(e.to)}`, ...(e.figures ? [figureWords(e.figures)] : []), ...said(e, name(e.to)), ...e.notes].filter(Boolean).join(', ');
    return [
      {
        id: `traffic-${i}`,
        source: e.from,
        target: e.to,
        kind: 'traffic',
        label: e.figures ? figureLabel(e.figures) : idleLabel(e),
        ariaLabel,
        ...(compare ? { mark: e.mark } : {}),
        ...(e.seenInLastDay ? { seenInLastDay: true as const } : {}),
      },
    ];
  });
  // The calls of one block to or from one peer, one group per set of words the line says of them. The policy words are
  // keyed with the block's id as the callee, which every member of a called block shares.
  const groups = new Map<string, { readonly source: string; readonly target: string; readonly mark: TrafficMark; readonly edges: TrafficEdge[] }>();
  for (const e of shown.filter(folded)) {
    const source = end(e.from), target = end(e.to), mark = e.mark;
    const key = JSON.stringify([source, target, compare ? mark : '', said(e, target), e.notes, failing(e)]);
    const group = groups.get(key) ?? { source, target, mark, edges: [] };
    groups.set(key, group);
    group.edges.push(e);
  }
  /** One end of a bundled edge: the members of its set that make these calls, by the set's order, or none for a peer. */
  const membersAt = (edges: readonly TrafficEdge[], at: 'from' | 'to'): readonly string[] => {
    const ids = new Set(edges.map((e) => e[at]));
    return edges[0] ? (setOf.get(edges[0][at])?.members.filter((id) => ids.has(id)) ?? []) : [];
  };
  const spoken = (id: string, members: readonly string[]): string => {
    const set = setOf.get(members[0] ?? '');
    if (!set) return name(id);
    return `${members.length <= SPOKEN_NAMES ? joinNames(members.map(name)) : count(members.length, 'workload', 'workloads')} of ${set.namespace}`;
  };
  const titled = (members: readonly string[]): string => {
    const shownNames = members.slice(0, TITLE_NAMES).map(name);
    return members.length > TITLE_NAMES ? `${shownNames.join(', ')} and ${members.length - TITLE_NAMES} more` : joinNames(shownNames);
  };
  const placeIn = (members: readonly string[]): number => setOf.get(members[0] ?? '')?.members.indexOf(members[0] ?? '') ?? 0;
  // Without the comparison a line carries no mark, so its place does not depend on one.
  const markOrder = (mark: TrafficMark): number => (compare ? marks.indexOf(mark) : 0);
  const bundled = [...groups.values()]
    .map((g) => {
      const callers = membersAt(g.edges, 'from'), called = membersAt(g.edges, 'to');
      return { ...g, callers, called, members: callers.length ? callers : called };
    })
    .toSorted(
      (a, b) => compareText(a.source, b.source) || compareText(a.target, b.target) || markOrder(a.mark) - markOrder(b.mark) || placeIn(a.members) - placeIn(b.members),
    )
    .map(({ source, target, edges, callers, called, members }, j): FlowEdge => {
      // Every call of the group says the same words, so any one of them speaks for the line.
      const [first] = edges;
      const measured = edges.flatMap((e) => (e.figures ? [e.figures] : []));
      const sum = measured.length ? measured.reduce(plusFigures, NO_FIGURES) : undefined;
      const figures = sum ? figureLabel(sum) : first ? idleLabel(first) : '';
      // A line of one call sums nothing, so its figures are that call's own.
      const inAll = sum ? `${figureWords(sum)}${edges.length > 1 ? ' in all' : ''}` : '';
      const to = spoken(target, called);
      const ariaLabel = [`From ${spoken(source, callers)} to ${to}`, inAll, ...(first ? [...said(first, to), ...first.notes] : [])].filter(Boolean).join(', ');
      const [only] = members;
      const counted = members.length === 1 && only ? name(only) : callers.length ? count(members.length, 'caller', 'callers') : `${members.length} called`;
      return {
        id: `traffic-rows-${j}`,
        source,
        target,
        kind: 'traffic',
        label: [counted, figures].filter(Boolean).join(' · '),
        ariaLabel,
        title: titled(members),
        ...(compare && first ? { mark: first.mark } : {}),
        // The words that say calls were seen are part of the group's key, so the first call speaks for every one here too.
        ...(first?.seenInLastDay ? { seenInLastDay: true as const } : {}),
        members,
      };
    });
  return [...own, ...bundled];
}
