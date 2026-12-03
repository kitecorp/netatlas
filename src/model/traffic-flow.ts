import { compareText } from './classes';
import { meshSub, trafficMarks, type Flow, type FlowEdge, type FlowNode } from './flow';
import type { ClusterGraph } from './graph';
import { UNCOVERED_WORDS } from './observed-common';
import { allowedText, figureLabel, figureWords, OUTSIDE_MESH, OUTSIDE_MESH_NODE, type ExtraNode, type TrafficEdge, type TrafficMark, type TrafficModel } from './traffic';

/** What `trafficEdges` needs from the page: the mode, the ids of the nodes drawn, and the name of each. */
export interface TrafficEdgeOptions {
  readonly compare: boolean;
  readonly visible: ReadonlySet<string>;
  readonly names: ReadonlyMap<string, string>;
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
 * the Policy map's flow, whose edges are the policy pairs, every pair of the model's edges (the calls of the last
 * 5 minutes and the idle policy pairs), and the calls of the 24-hour query (`TrafficModel.recentCalls`). The model's extra
 * nodes are laid out after the Policy map's, by id, with the callers outside the mesh among them while the 24-hour query
 * names one, whether or not one called in the last 5 minutes. Each call is given once, in id order, since ELK places the
 * boxes by the order of its edges too. The layout leaves out a call to a node it does not have, such as one in a
 * namespace not shown.
 */
export function trafficLayout(policyMap: Flow, m: TrafficModel): TrafficLayout {
  const extras = new Map(extraFlowNodes(m).map((n) => [n.id, n]));
  if (m.recentCalls.some((c) => c.from === OUTSIDE_MESH) && !extras.has(OUTSIDE_MESH)) extras.set(OUTSIDE_MESH, extraFlowNode(OUTSIDE_MESH_NODE));
  const pairs = new Map([...m.edges, ...m.recentCalls].map((c) => [JSON.stringify([c.from, c.to]), { source: c.from, target: c.to }]));
  return {
    flow: { ...policyMap, nodes: [...policyMap.nodes, ...[...extras.values()].sort((a, b) => compareText(a.id, b.id))] },
    calls: [...pairs].sort(([a], [b]) => compareText(a, b)).map(([, c]) => c),
  };
}

/** The marks of a call the policies let in, whose spoken label says first what lets it in (`allowedText`). */
const LET_IN: ReadonlySet<TrafficMark> = new Set(['allowed', 'unused', 'quiet', 'not-measured']);

/**
 * What each mark adds to an edge's spoken label, after what lets the call in; an edge the policies were not compared with
 * adds nothing. A call Kubescape saw that no policy covers is told in the same words (observed-common.ts).
 */
export const MARK_WORDS: Readonly<Record<TrafficMark, string | undefined>> = {
  allowed: undefined,
  uncovered: UNCOVERED_WORDS,
  unused: 'no calls recorded in the last 24 hours',
  quiet: 'no calls in the last 5 minutes',
  'not-measured': 'traffic not measured',
  'refused-istio': 'refused by Istio',
  'refused-network': 'refused by the network',
  'answered-denied': 'answered though the policies now deny it',
  // Outbound is the part of the Traffic page under the map, which lists where these calls go.
  outbound: 'leaves the cluster: see Outbound below the map',
  'not-evaluated': undefined,
};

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

/** What an idle edge's label says in place of figures: how long nothing was seen, or that nothing was measured. */
const IDLE_LABELS: Partial<Readonly<Record<TrafficMark, string>>> = { unused: 'no traffic, 24 h', quiet: 'no traffic, 5 min', 'not-measured': 'not measured' };

const labelOf = (e: TrafficEdge): string => (e.figures ? figureLabel(e.figures) : (IDLE_LABELS[e.mark] ?? ''));

/**
 * The model's edges as React Flow draws them, between the nodes drawn: an edge with either end hidden
 * is left out, as the policy map leaves out its edges. Without the comparison an edge carries no mark
 * and says only what was measured, so the idle edges, which have nothing measured, are left out too.
 */
export function trafficEdges(m: TrafficModel, { compare, visible, names }: TrafficEdgeOptions): FlowEdge[] {
  const name = (id: string) => names.get(id) ?? id;
  return m.edges
    .filter((e) => visible.has(e.from) && visible.has(e.to) && (compare || e.figures))
    .map((e, i): FlowEdge => {
      const words = compare ? [...(LET_IN.has(e.mark) ? [allowedText('a policy', e, name(e.to))] : []), MARK_WORDS[e.mark]] : [];
      const ariaLabel = [`From ${name(e.from)} to ${name(e.to)}`, ...(e.figures ? [figureWords(e.figures)] : []), ...words, ...e.notes].filter(Boolean).join(', ');
      return { id: `traffic-${i}`, source: e.from, target: e.to, kind: 'traffic', label: labelOf(e), ariaLabel, ...(compare ? { mark: e.mark } : {}) };
    });
}
