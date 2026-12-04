import { workloadIndex } from './destinations';
import type { FlowEdge, FlowNode } from './flow';
import type { Point } from './label-spots';
import type { Span } from './span';
import { IDLE_MARKS } from './traffic-flow';
import type { ClusterResources } from './types';
import { behindWaypoint, runsWaypoint } from './waypoints';

/** How a box at the other end of a kept line is tied to the chosen workload. */
export type Tie = 'calls' | 'called' | 'both';

/** What the Traffic map draws while a workload is chosen: only its lines, the boxes they reach named, every other box dimmed. */
export interface Focus {
  /** The id of the chosen box, so the line above the map can tell a workload from the Internet or the callers outside the mesh. */
  readonly chosen: string;
  readonly edges: readonly FlowEdge[];
  readonly ties: ReadonlyMap<string, Tie>;
  readonly faded: ReadonlySet<string>;
  /**
   * How many kept lines may stand for calls: every line but an idle one drawn while the policies are compared, which
   * says no call was seen. A line that reads not measured counts, since Istio could not count its calls.
   */
  readonly measured: number;
}

/**
 * The lines a chosen box keeps, from the map's lines (`bundled`, a block of alike workloads drawn as one line to each
 * peer) or the same calls with none bundled (`own`). A box that is an end of a drawn line keeps the drawn lines it is an
 * end of: a peer of a block keeps the block's one line, and every member of the block is tied to it. A member of a block
 * is an end of no drawn line, so it keeps its own lines, with its own rates, in place of its block's. Nothing is chosen
 * when the address names no box drawn, such as one in a namespace not shown, or a namespace frame: a shared address
 * must still open, so the map is drawn as with no choice.
 */
export function focusOn(chosen: string | undefined, nodes: readonly FlowNode[], bundled: readonly FlowEdge[], own: readonly FlowEdge[]): Focus | undefined {
  if (chosen === undefined || !nodes.some((n) => n.id === chosen && n.type !== 'namespace')) return undefined;
  const touches = (e: FlowEdge): boolean => e.source === chosen || e.target === chosen;
  const edges = (bundled.some(touches) ? bundled : own).filter(touches);
  const ties = new Map<string, Tie>();
  const tie = (id: string, how: Tie): void => {
    if (id === chosen) return;
    const was = ties.get(id);
    ties.set(id, was === undefined || was === how ? how : 'both');
  };
  for (const e of edges) {
    // The other end of a block's line is its members, each a box of its own; the block is not a box.
    const [other, how]: [string, Tie] = e.source === chosen ? [e.target, 'called'] : [e.source, 'calls'];
    for (const id of e.members ?? [other]) tie(id, how);
  }
  const faded = new Set(nodes.filter((n) => n.type !== 'namespace' && n.id !== chosen && !ties.has(n.id)).map((n) => n.id));
  // Of the lines with no figures, one that reads not measured and one whose calls the 24-hour pairs saw may stand for
  // calls; only the others say no call was seen.
  const idle = (e: FlowEdge): boolean => e.kind === 'traffic' && e.mark !== undefined && e.mark !== 'not-measured' && !e.seenInLastDay && IDLE_MARKS.has(e.mark);
  return { chosen, edges, ties, faded, measured: edges.filter((e) => !idle(e)).length };
}

const TIE_WORDS: Readonly<Record<Tie, string>> = {
  calls: ', calls the chosen workload',
  called: ', takes calls from the chosen workload',
  both: ', calls the chosen workload and takes calls from it',
};

/** What a box at the other end adds to its spoken name, so a screen reader says why it is not dimmed. */
export const tieWords = (tie: Tie): string => TIE_WORDS[tie];

/**
 * The line above the map while `name` is chosen. What Istio did not report is not the same as no call, so it says Istio
 * reported none only where Istio would have named one: a workload of the cluster in the mesh, not behind a waypoint
 * (calls to it name the waypoint, the rule the idle lines follow), a time with figures (without them Prometheus could
 * not answer), and no kept line that may stand for calls. A workload with no proxy reports nothing and a callee's
 * proxy cannot name it, so the line says that too; the Internet and the callers outside the mesh are not workloads of
 * the cluster, and calls to them may come from such a workload.
 */
export function focusLine(r: ClusterResources, name: string, focus: Focus, span: Span, figures: boolean): string {
  const index = workloadIndex(r);
  const workload = index.pods(focus.chosen).length > 0;
  const mesh = index.mesh(focus.chosen);
  if (workload && mesh !== 'none' && !behindWaypoint(runsWaypoint(r), mesh) && figures && focus.measured === 0) return `Istio reported no calls of ${name} with the workloads shown in ${span.phrase}.`;
  const shown = `Showing only the calls of ${name}.`;
  return workload && mesh === 'none' ? `${shown} ${name} is not in the mesh, so Istio cannot name the calls it makes.` : shown;
}

/** How far apart a member's lines leave its box, run in the gutter, and stand under it. */
const LEAVE_APART = 30;
const GUTTER_APART = 8;
const UNDER_APART = 4;
/** How far under its box a member's first line turns, and how far beside it the gutter runs. */
const UNDER = 6;
const GUTTER = 16;
/** How far above the block line's first bend a member's line joins it: off the block line, so the two are told apart. */
const ABOVE_BEND = 8;

/**
 * The j-th of a chosen member's n lines out of its block, on the route the layout gave the block's line to that peer.
 * It leaves the box's bottom, turns under it into the room between rows, runs in the gutter beside its column (right
 * of the box in the first column, left of it otherwise, so it stays inside the block's outline), leaves the outline
 * down to just above the block line's first bend, and goes on along the block line. A line into the block is the same
 * line on the reversed route, reversed back.
 */
export function memberRoute(box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }, firstColumn: boolean, blockRoute: readonly Point[], j: number, n: number): Point[] {
  const k = j - (n - 1) / 2;
  const bottom = box.y + box.height;
  const leave = box.x + box.width / 2 + k * LEAVE_APART;
  // The lines leave the box and run in the gutter in the same order, left to right. So the line nearest the gutter turns
  // highest, and no line's turn crosses another's way down: in the first column, whose gutter is right of the box, the
  // one that leaves furthest right; elsewhere, the one that leaves furthest left.
  const under = bottom + UNDER + (firstColumn ? n - 1 - j : j) * UNDER_APART;
  const gutter = (firstColumn ? box.x + box.width + GUTTER : box.x - GUTTER) + k * GUTTER_APART;
  const [start, bend, turn, ...after] = blockRoute;
  const head = [
    { x: leave, y: bottom },
    { x: leave, y: under },
    { x: gutter, y: under },
  ];
  if (!start || !bend) return head;
  // A straight block line has no bend: the member's line joins it just under the outline it leaves.
  if (!turn) {
    const join = start.y + ABOVE_BEND;
    return [...head, { x: gutter, y: join }, { x: start.x, y: join }, bend];
  }
  const join = bend.y - ABOVE_BEND;
  return [...head, { x: gutter, y: join }, { x: turn.x, y: join }, ...after];
}
