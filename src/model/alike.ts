import { compareText } from './classes';
import { namespaceNodeId, type Flow, type FlowEdge, type FlowNode } from './flow';
import { byOrder } from './graph';
import type { Point } from './label-spots';

/** Workloads of one namespace that take calls from the same callers and make calls to the same callees, by label. */
export interface AlikeSet {
  /** `rows:` and the id of its first member, which no node id starts with. */
  readonly id: string;
  readonly namespace: string;
  readonly members: readonly string[];
}

export { alikeColumns } from './alike-columns';

const NAMESPACE_PREFIX = namespaceNodeId('');

/** The ids each id is joined to by the calls, one way. */
function joined(calls: readonly Pick<FlowEdge, 'source' | 'target'>[], from: 'source' | 'target'): Map<string, Set<string>> {
  const to = from === 'source' ? 'target' : 'source';
  const out = new Map<string, Set<string>>();
  for (const c of calls) out.set(c[from], (out.get(c[from]) ?? new Set()).add(c[to]));
  return out;
}

/**
 * The sets of alike workloads too many for one row of `columns`. ELK puts boxes with the same callers and callees in one
 * layer, and a layer has no width limit, so such a set is one row across the whole map. Only workload boxes inside a
 * namespace join: the Internet and the boxes of callers or services with no workload stand outside every frame. A
 * workload with no call at all shares its empty callers and callees with every other such workload of its namespace.
 */
export function alikeSets(f: Flow, calls: readonly Pick<FlowEdge, 'source' | 'target'>[], columns: number): readonly AlikeSet[] {
  const callees = joined(calls, 'source'), callers = joined(calls, 'target');
  const ends = (of: Map<string, Set<string>>, id: string): string[] => [...(of.get(id) ?? [])].toSorted(compareText);
  const workloads = f.nodes.filter((n): n is FlowNode & { readonly parent: string } => n.type === 'workload' && n.parent !== undefined);
  const alike = Map.groupBy(workloads, (n) => JSON.stringify([n.parent, ends(callers, n.id), ends(callees, n.id)]));
  return [...alike.values()]
    .filter((set) => set.length > columns)
    .map((set): AlikeSet => {
      const members = set.toSorted(byOrder((n) => n.label, (n) => n.id)).map((n) => n.id);
      return { id: `rows:${members[0] ?? ''}`, namespace: set[0]?.parent.slice(NAMESPACE_PREFIX.length) ?? '', members };
    })
    .toSorted(byOrder((s) => s.id));
}

/**
 * What a box's spoken name adds when the box is a member of a block: the outline that shows it is one of several alike
 * workloads is not read out, and the map draws their calls as one line to each peer, not one from this box. A box in no
 * block has its own lines, so it adds nothing.
 */
export function alikeWords(id: string, sets: readonly AlikeSet[]): string {
  const set = sets.find((s) => s.members.includes(id));
  return set ? `, one of ${set.members.length} alike workloads of ${set.namespace}, drawn as one line` : '';
}

/** How far each line of a block to one peer runs beside the one before it. */
const BESIDE = 6;

/**
 * The k-th line of a block to one peer, on the route the layout gave the first: every point moves across, so the line
 * runs beside the first, and only its bends move down, so it still starts and ends on the same box edges.
 */
export function besideRoute(route: readonly Point[], k: number): Point[] {
  const d = BESIDE * k;
  return route.map((p, i) => ({ x: p.x + d, y: i === 0 || i === route.length - 1 ? p.y : p.y + d }));
}
