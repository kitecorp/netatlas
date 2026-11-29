import { OUTSIDE, uniqueRefs } from './classes';
import { count } from './format';
import { MARK_DOT_WIDTH, NODE_INNER_WIDTH, wrappedLines } from './map-text';
import type { ClusterGraph, GraphEdge, WorkloadNode } from './graph';
import { noAllowPolicyText, refusersPhrase } from './istio';
import { readableNames } from './readable-names';
import type { TrafficMark } from './traffic';

export interface FlowNode {
  readonly id: string;
  readonly type: 'workload' | 'namespace' | 'outside';
  readonly parent?: string;
  readonly label: string;
  readonly sub: string;
  readonly tone: 'normal' | 'open';
  readonly marks?: readonly string[];
  /** A workload's box only: the lines it shows on the policy map or on the traffic view, whichever shows more (`boxLines`). */
  readonly lines?: number;
}

export interface FlowEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly kind: 'networkpolicy' | 'istio' | 'traffic';
  readonly label: string;
  readonly ariaLabel: string;
  /** How a traffic edge compares with the policies; absent while the comparison is off. */
  readonly mark?: TrafficMark;
}

export interface Flow {
  readonly nodes: readonly FlowNode[];
  readonly edges: readonly FlowEdge[];
  readonly counts: { readonly workloads: number; readonly policies: number; readonly open: number };
}

export interface FlowOptions {
  readonly hidden: ReadonlySet<string>;
  readonly show: { readonly networkpolicy: boolean; readonly istio: boolean };
  /** Draws the Internet node even when no edge reaches it: a cluster with a traffic source always has it. */
  readonly outside?: boolean;
  /** The ids of the open workloads with a critical or high vulnerability in their own containers (`openAndVulnerableIds`). */
  readonly vulnerable?: ReadonlySet<string>;
}


/** The id of a namespace's box on the map; workload ids hold slashes, so the two never meet. */
export const namespaceNodeId = (name: string): string => `namespace:${name}`;

/** The mark of an open workload with a critical or high vulnerability in its own containers, last on its box on both maps: the Overview's term. */
export const VULNERABLE_MARK = 'open and vulnerable';
/** The mark's title, its words in full. */
export const VULNERABLE_TITLE = 'open, with critical or high vulnerabilities';
/** What the legends of both maps say about that mark. */
export const VULNERABLE_LEGEND = 'open and vulnerable: open, with critical or high vulnerabilities in its own containers';

/**
 * The lines a box shows: its name, which stays on one line, then the line under it and each mark, as they
 * wrap at the box's inner width. The open and vulnerable mark's dot shortens that mark's first line.
 */
export const boxLines = (n: Pick<FlowNode, 'sub' | 'marks'>): number =>
  1 + wrappedLines(n.sub, NODE_INNER_WIDTH) + (n.marks ?? []).reduce((lines, m) => lines + wrappedLines(m, NODE_INNER_WIDTH, m === VULNERABLE_MARK ? MARK_DOT_WIDTH : 0), 0);

/** The marks a workload keeps on the traffic view: the open and vulnerable one, which is about the workload; the others speak about its policies. */
export const trafficMarks = (marks: readonly string[] | undefined): readonly string[] | undefined => {
  const kept = marks?.filter((m) => m === VULNERABLE_MARK);
  return kept?.length ? kept : undefined;
};

/** What a workload's box says under its name on the traffic view: whether its traffic is measured from both sides, and whether it is open. */
export function meshSub(w: WorkloadNode): string {
  const pods = count(w.pods, 'pod', 'pods');
  if (w.mesh === 'none') return w.open ? `${pods} · not in the mesh · open` : `${pods} · not in the mesh`;
  return w.open ? `${pods} · open` : `${pods} · in the mesh`;
}

const KIND_TEXT = { networkpolicy: 'a NetworkPolicy', istio: 'an Istio AuthorizationPolicy' } as const;

/** What a workload's box says under its name; a policy kind netatlas may not read is never "no policy". */
function subOf(w: WorkloadNode): string {
  const pods = count(w.pods, 'pod', 'pods');
  if (w.policies.length) return `${pods} · ${count(w.policies.length, 'policy', 'policies')}`;
  return `${pods} · ${w.noPolicy ? 'no policy' : 'cannot read its policies'}`;
}

/**
 * A rule with no peers allows anything on its ports; the map marks it on the workload instead of
 * drawing an edge to everything. A side no policy restricts allows anything on every port, so it gets
 * the same mark without ports. A workload no policy selects says so in its tone, so it gets none.
 * The ingress mark speaks about the network: where an enforced Istio policy also decides which
 * requests get in, it says so, since the Istio edges beside it admit fewer callers. An open workload
 * has no ALLOW policy to decide that, so Istio lets in every caller its CUSTOM and DENY policies do not
 * refuse: the mark names them, and no Istio line is drawn for those callers.
 */
function marksOf(w: WorkloadNode): string[] {
  if (w.noPolicy) return [];
  const caller = w.open ? (w.openRefusers.length ? `any caller ${refusersPhrase(w.openRefusers)}` : 'any caller') : w.istioEnforced.length ? 'any caller on the network' : 'any caller';
  const peerless = (side: 'ingress' | 'egress', text: string) => w.anyPeer.filter((m) => m.side === side).map((m) => `${text} on ${m.ports}`);
  return [...(w.ingressOpen ? [caller] : peerless('ingress', caller)), ...(w.egressOpen ? ['may call anything'] : peerless('egress', 'may call anything'))];
}

/**
 * The map of one cluster as React Flow draws it: each shown namespace as a box before its workloads
 * (React Flow needs a parent before its children), then the Internet as one node with a stable id
 * when an edge reaches it or `outside` asks for it, and the edges of the kinds shown between shown
 * nodes, in the graph's order.
 */
export function toFlow(g: ClusterGraph, o: FlowOptions): Flow {
  const shown = g.namespaces.filter((n) => !o.hidden.has(n.name) && n.workloads.length);
  const workloads = shown.flatMap((n) => n.workloads);
  const byId = new Map(workloads.map((w) => [w.id, w]));
  // A name is shared or not across the whole cluster, hidden namespaces too, as What stands out reads it.
  const names = readableNames(g.namespaces.flatMap((n) => n.workloads));
  const nameOf = (id: string) => (id === OUTSIDE ? 'Internet' : (names.get(id) ?? id));
  const visible = (id: string) => id === OUTSIDE || byId.has(id);
  const drawn = g.edges.filter((e) => o.show[e.kind] && visible(e.from) && visible(e.to));
  // An Istio edge no ALLOW policy decides is allowed by no policy: it says why Istio lets the call in.
  const allowedBy = (e: GraphEdge) => (e.kind === 'istio' && !e.via.length ? noAllowPolicyText(nameOf(e.to), e.mayRefuse ?? []) : `allowed by ${KIND_TEXT[e.kind]}`);
  const ariaLabel = (e: GraphEdge) =>
    [`From ${nameOf(e.from)} to ${nameOf(e.to)}`, e.label, allowedBy(e), ...(e.depends ? [e.depends] : []), ...(e.plainText ? [e.plainText] : [])].join(', ');
  const nodes: FlowNode[] = shown.flatMap((n) => [
    { id: namespaceNodeId(n.name), type: 'namespace' as const, label: `namespace ${n.name}`, sub: '', tone: 'normal' as const },
    ...n.workloads.map((w): FlowNode => {
      const marks = [...marksOf(w), ...(o.vulnerable?.has(w.id) ? [VULNERABLE_MARK] : [])];
      const sub = subOf(w);
      // The traffic view draws this layout, so the box holds the lines of whichever view shows more.
      const lines = Math.max(boxLines({ sub, marks }), boxLines({ sub: meshSub(w), marks: trafficMarks(marks) }));
      return { id: w.id, type: 'workload', parent: namespaceNodeId(n.name), label: w.name, sub, tone: w.open ? 'open' : 'normal', ...(marks.length ? { marks } : {}), lines };
    }),
  ]);
  if (o.outside || drawn.some((e) => e.from === OUTSIDE || e.to === OUTSIDE)) nodes.push({ id: OUTSIDE, type: 'outside', label: 'Internet', sub: 'outside the cluster', tone: 'normal' });
  const shownNamespaces = new Set(shown.map((n) => n.name));
  return {
    nodes,
    edges: drawn.map((e, i) => ({ id: `edge-${i}`, source: e.from, target: e.to, kind: e.kind, label: e.label, ariaLabel: ariaLabel(e) })),
    counts: {
      workloads: workloads.length,
      // Waypoint policies select no workload, so they are counted by their namespace.
      policies: uniqueRefs([...workloads.flatMap((w) => w.policies), ...g.notEvaluated.filter((r) => shownNamespaces.has(r.namespace))]).length,
      open: workloads.filter((w) => w.open).length,
    },
  };
}

export interface MapState extends FlowOptions {
  readonly selected?: string;
  readonly query: string;
}

/** A URL parameter's value as every page reads it: a parameter given twice counts once, by its first value. */
export const firstValue = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
const list = (v: string) => new Set(v.split(',').map((s) => s.trim()).filter(Boolean));

/**
 * The map's state from its URL. `ns` lists the namespaces shown (by default every one but
 * `defaultHidden`), `show` the kinds of policy drawn (by default both), `w` the workload the side
 * panel shows, and `q` the search. A parameter given twice counts once, by its first value.
 */
export function mapState(params: Readonly<Record<string, string | string[] | undefined>>, namespaces: readonly string[], defaultHidden: ReadonlySet<string>): MapState {
  const ns = firstValue(params.ns), show = firstValue(params.show), w = firstValue(params.w);
  const shown = ns === undefined ? undefined : list(ns);
  const kinds = show === undefined ? undefined : list(show);
  return {
    hidden: new Set(namespaces.filter((n) => (shown ? !shown.has(n) : defaultHidden.has(n)))),
    show: { networkpolicy: kinds?.has('networkpolicy') ?? true, istio: kinds?.has('istio') ?? true },
    ...(w ? { selected: w } : {}),
    query: firstValue(params.q)?.trim() ?? '',
  };
}
