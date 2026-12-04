import ELK, { type ElkExtendedEdge, type ElkNode } from 'elkjs/lib/elk.bundled.js';
import { alikeSets, besideRoute, type AlikeSet } from '@/model/alike';
import { boxLines, namespaceNodeId, type Flow, type FlowEdge, type FlowNode } from '@/model/flow';
import { byOrder } from '@/model/graph';
import { memberRoute } from '@/model/traffic-focus';
import { placedOnMap, type Point } from '@/model/label-spots';
import { NODE_HEIGHT, NODE_WIDTH } from '@/model/map-text';
import { boxRows, FRAME_SIDE, FRAME_TOP, GAP, MAP_PADDING, titledWidth, type GroupedFlow, type LaidGroup, type LooseNamespace, type PositionedFlow, type PositionedNode, type RowsBlock } from '@/model/pack';
import { keptPromises } from './kept-promises';

export type { GroupedFlow, LaidGroup, LooseNamespace, PositionedFlow, PositionedNode, RowsBlock } from '@/model/pack';

/** A call the Traffic page draws, which the layout routes from its caller to its callee. */
export type Call = Pick<FlowEdge, 'source' | 'target'>;

/** The key of a call's route in `PositionedFlow.routes`. */
const routeKey = (c: Call): string => JSON.stringify([c.source, c.target]);

/** Each pair once, by its two ends only, so the figures in a call's label never start a new layout. */
const onePerPair = (calls: readonly Call[]): Call[] => [...new Map(calls.map((c): [string, Call] => [routeKey(c), { source: c.source, target: c.target }])).values()];

/**
 * The lines a 64 px box holds: inside its 1 px border and 6 px padding (`.map-node`, border-box), 50 px take
 * three 16 px lines (`.map-node-line`) of its name, the line under it and its marks.
 */
const LINES_IN_BOX = 3;
const LINE_HEIGHT = 16;

/** A box's height for the lines it shows: 64 px while they fit, and one line more for each line beyond. */
export const heightOfLines = (lines: number): number => NODE_HEIGHT + LINE_HEIGHT * Math.max(0, lines - LINES_IN_BOX);

/** A workload's box holds the lines of both views (`FlowNode.lines`); any other box, its own. */
const heightOf = (n: FlowNode): number => heightOfLines(n.lines ?? boxLines(n));

const elk = new ELK();

/**
 * Room between layers for two edge labels, such as `TCP 8080` and `GET /cart`, on the two lines a NetworkPolicy and an
 * Istio policy draw between the same two boxes. The two labels are wider together than the room between their lines, so
 * they take two rows: a routed line's label is centred at a fraction of the route's length, the middle first, then
 * spots further out (components/map/edge-labels.ts), of which 0.35 and 0.65 lie too near the middle for a second row,
 * so the second label takes 0.2. On a straight line across a 96 px gap those two centres lie 28.8 px apart, room for
 * two labels 24 px tall and 4 px apart, and the outer one keeps 7.2 px from its box, more than the 4 px a label keeps
 * from a box. Across the 80 px before, the two labels met (#47).
 */
const BETWEEN_LAYERS = 96;

/**
 * The room a namespace box leaves inside its sides and under its workloads, and the room a line keeps from a box it
 * runs beside, a namespace box among them: a line beside a frame keeps as far from it as a workload inside keeps from
 * it, and is not read as its border. ELK keeps `elk.spacing.edgeNode` between a line and each box of a layer it passes,
 * and `elk.layered.spacing.edgeNodeBetweenLayers` between a box and a line's turn between two layers, a namespace box
 * among those too (measured with elkjs 0.12.1 on atlas-b as layout.test.ts lays it out: on the Traffic map a line
 * passing kubescape's box moved from 10 to 16 px beside it, and on the Policy map a turn under shop's box from 15 to
 * 21 px below it).
 */
const SIDE_ROOM = FRAME_SIDE;

/** ELK reads spacing from the box that holds the nodes, so the map and each namespace box carry it. */
const SPACING = {
  // Boxes of one layer sit side by side; ELK keeps them this far apart whatever their width.
  'elk.spacing.nodeNode': String(GAP),
  'elk.layered.spacing.nodeNodeBetweenLayers': String(BETWEEN_LAYERS),
  'elk.spacing.edgeNode': String(SIDE_ROOM),
  'elk.layered.spacing.edgeNodeBetweenLayers': String(SIDE_ROOM),
};

const ROOT_OPTIONS = {
  ...SPACING,
  'elk.algorithm': 'layered',
  'elk.direction': 'DOWN',
  // Edges cross namespace boxes, so the layers are worked out across the whole map at once.
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.padding': `[top=${MAP_PADDING},left=${MAP_PADDING},bottom=${MAP_PADDING},right=${MAP_PADDING}]`,
};

/** Room above a namespace box's workloads for its `namespace <name>` label, and SIDE_ROOM on its other sides. */
const NAMESPACE_OPTIONS = { ...SPACING, 'elk.padding': `[top=${FRAME_TOP},left=${SIDE_ROOM},bottom=${SIDE_ROOM},right=${SIDE_ROOM}]` };

/**
 * A namespace box's options: at least as wide as its title with the same room each side, so a long name
 * (`namespace local-path-storage`) stays on one line rather than wrapping onto the workload under it.
 * The minimum is written as (height, width): with the direction DOWN and INCLUDE_CHILDREN, elkjs 0.12.1
 * lays the map out turned a quarter and reads a namespace box's minimum size in that frame (measured:
 * `(300,0)` gave a box 208 wide and 300 tall, while the direction RIGHT, or SEPARATE_CHILDREN, gave 300
 * wide). Journey 06's row "every namespace title is on one line" fails if a later elkjs reads it as (width, height).
 */
const namespaceOptions = (n: FlowNode) => ({
  ...NAMESPACE_OPTIONS,
  'elk.nodeSize.constraints': 'MINIMUM_SIZE',
  'elk.nodeSize.minimum': `(0,${Math.ceil(titledWidth(n.label))})`,
});

/**
 * The room a block of alike workloads keeps around its rows. ELK routes a block's lines from the block's edge, so with
 * this room a line leaves the block's outline and never one of its boxes.
 */
const OUTLINE_ROOM = 12;

/** The last layouts, by their flow, calls and row width: a map renders again on every probe and traffic poll, and the same three give the same layout. */
const KEPT_LAYOUTS = 32;
const laidOut = keptPromises<PositionedFlow>(KEPT_LAYOUTS);

/**
 * Positions toFlow's nodes with elkjs's layered layout, calls running top to bottom (a caller above what
 * it calls, so a long chain of callers grows down the page, which scrolls, rather than across a box the
 * map is shrunk to fit) and each namespace a box around its workloads. A child's x and y are relative to
 * its namespace box, as React Flow reads them; the order of the nodes is toFlow's, so a parent still
 * comes before its children.
 *
 * Each of the flow's own edges, the Policy map's lines, comes back with its route: ELK's orthogonal route
 * from the caller's box to the callee's, which keeps off every other box, where a curve drawn between the
 * boxes crossed some. Given calls, the Traffic page's, it lays them out as edges too and returns each one's
 * route in routes. The Policy map gives none, so its boxes are where they were before calls were laid out.
 *
 * Given `columns` too, the boxes a row holds at the map's readable start, each set of alike workloads too many for one
 * row (`alikeSets`) is laid out as one block, its boxes in rows of `columns` by label, and its calls as one line from the
 * block to each peer and from each caller to it, keyed by the block's id in routes. Without it, or without calls, nothing
 * is folded and every box keeps its place.
 */
export function layoutFlow(f: Flow, calls: readonly Call[] = [], columns?: number): Promise<PositionedFlow> {
  const ids = new Set(f.nodes.map((n) => n.id));
  // ELK throws on an edge to a node it does not have, so a call to a node not drawn is left out.
  const pairs = onePerPair(calls.filter((c) => ids.has(c.source) && ids.has(c.target)));
  return laidOut.get(JSON.stringify([f, pairs, columns]), () => place(f, pairs, columns));
}

const grouped = keptPromises<GroupedFlow>(KEPT_LAYOUTS);

/**
 * The Policy map in the parts the packer moves (`packFlow`): each set of roots that edges join, a namespace frame or the
 * Internet, laid out together as `layoutFlow` lays out a whole map, so a group's lines keep their routes; each namespace
 * no edge touches, its boxes by label; and each box with no frame and no edge, such as the Internet with no line. The
 * layout of a map with no line at all was one long row of frames, mostly empty space; packing fills the width instead.
 */
export function layoutGroups(f: Flow): Promise<GroupedFlow> {
  return grouped.get(JSON.stringify(f), () => groupAndPlace(f));
}

async function groupAndPlace(f: Flow): Promise<GroupedFlow> {
  const rootOf = new Map(f.nodes.map((n) => [n.id, n.parent ?? n.id]));
  const root = (id: string): string => rootOf.get(id) ?? id;
  // Union-find over the roots: each edge joins its two ends' roots.
  const leader = new Map<string, string>();
  const find = (r: string): string => {
    const up = leader.get(r);
    if (up === undefined || up === r) return r;
    const top = find(up);
    leader.set(r, top);
    return top;
  };
  for (const e of f.edges) {
    const a = find(root(e.source)), b = find(root(e.target));
    leader.set(a, a);
    if (a !== b) leader.set(b, a);
  }
  const roots = f.nodes.filter((n) => n.parent === undefined);
  const joined = Map.groupBy(
    roots.filter((n) => leader.has(n.id)),
    (n) => find(n.id),
  );
  const laid = await Promise.all(
    [...joined.values()].map(async (members) => {
      const ids = new Set(members.map((n) => n.id));
      const edges = f.edges.filter((e) => ids.has(root(e.source)));
      const p = await place({ ...f, nodes: f.nodes.filter((n) => ids.has(root(n.id))), edges }, []);
      return { group: { roots: [...ids], nodes: p.nodes, edgeIds: edges.map((e) => e.id) } satisfies LaidGroup, edges: p.edges };
    }),
  );
  // Every edge is in one group, the one its two ends' roots are in, and comes back with that group's route.
  const routed = new Map(laid.flatMap((l) => l.edges).map((e) => [e.id, e]));
  const loose = roots
    .filter((n) => n.type === 'namespace' && !leader.has(n.id))
    .map(
      (frame): LooseNamespace => ({
        frame,
        boxes: f.nodes
          .filter((n) => n.parent === frame.id)
          .map((n) => ({ ...n, height: heightOf(n) }))
          // Sorted on the server once, by code unit, so the browser packs the boxes in the same order whatever its locale.
          .toSorted(byOrder((n) => n.label, (n) => n.id)),
      }),
    );
  const lonely = roots.filter((n) => n.type !== 'namespace' && !leader.has(n.id)).map((n): PositionedNode => ({ ...n, x: 0, y: 0, width: NODE_WIDTH, height: heightOf(n) }));
  return { edges: f.edges.map((e) => routed.get(e.id) ?? e), counts: f.counts, order: f.nodes.map((n) => n.id), groups: laid.map((l) => l.group), loose, lonely };
}

/**
 * Each edge, with its route from the layout when the layout routed its pair. A block's lines to one peer that stand for
 * its members share the pair's one route, so each after the first is drawn beside the one before. These are the lines
 * the browser gets, and it never reads a line's members (its title names them) or whether the 24-hour pairs saw its
 * calls (its label and spoken name say so), so both are left out.
 */
export function withRoutes(p: PositionedFlow, edges: readonly FlowEdge[]): FlowEdge[] {
  const bundled = new Map<string, number>();
  return edges.map(({ members, seenInLastDay: _seen, ...e }) => {
    const key = routeKey(e);
    const route = p.routes[key];
    if (!route) return e;
    if (members === undefined) return { ...e, route };
    const k = bundled.get(key) ?? 0;
    bundled.set(key, k + 1);
    return { ...e, route: besideRoute(route, k) };
  });
}

/**
 * The lines of the chosen box, each on its route. A box the layout placed on its own, or a peer of a block, has the
 * layout's routes. A member of a block has none of its own, since the layout routed the block's one line to each peer:
 * each of its lines leaves the box inside the outline and joins the block's line to the same peer (`memberRoute`).
 * They are numbered by the x where the block's route ends, left to right, because the number sets where a line leaves
 * the box and its place in the gutter, so the line to the leftmost peer keeps furthest left out of the box. In the first
 * column the gutter is right of the box, so there the turns under the box are numbered from the right: the line that
 * leaves furthest right turns highest and reaches the gutter first. With rows of four no two of a member's lines then
 * cross. With rows of five a block's line can start between the gutters, and a line that joins it there crosses the
 * gutter of another line: two crossings remain, which numbering alone cannot avoid. A line into the block is the same line on the reversed route, reversed back.
 */
export function linesOfChosen(placed: PositionedFlow, edges: readonly FlowEdge[], chosen: string, sets: readonly AlikeSet[]): FlowEdge[] {
  const routed = withRoutes(placed, edges);
  const set = sets.find((s) => s.members.includes(chosen));
  const box = placedOnMap(placed.nodes).get(chosen);
  if (!set || !box) return routed;
  const blockOf = new Map(sets.flatMap((s) => s.members.map((id): [string, string] => [id, s.id])));
  const end = (id: string): string => blockOf.get(id) ?? id;
  // Every member's place is relative to the same namespace box, so the smallest of them is the first column.
  const at = new Map(placed.nodes.map((n) => [n.id, n.x]));
  const firstColumn = at.get(chosen) === Math.min(...set.members.flatMap((id) => at.get(id) ?? []));
  const lines = routed.map((e) => {
    const out = e.source === chosen;
    const route = placed.routes[JSON.stringify(out ? [set.id, end(e.target)] : [end(e.source), set.id])];
    return { e, out, fromBlock: route && (out ? route : route.toReversed()) };
  });
  const order = lines.filter((l) => l.fromBlock).toSorted((a, b) => (a.fromBlock?.at(-1)?.x ?? 0) - (b.fromBlock?.at(-1)?.x ?? 0));
  return lines.map((l) => {
    if (!l.fromBlock) return l.e;
    const route = memberRoute(box, firstColumn, l.fromBlock, order.indexOf(l), order.length);
    return { ...l.e, route: l.out ? route : route.toReversed() };
  });
}

/** The edge id ELK knows the call at `i` by; toFlow's edge ids never start with `call-`. */
const callId = (i: number): string => `call-${i}`;

/** A set of alike workloads as one box for ELK: its members' rows, with the outline's room around them. */
interface Fold {
  readonly set: AlikeSet;
  readonly frame: string;
  readonly rows: ReturnType<typeof boxRows>;
}

/**
 * The sets `layoutFlow` folds into blocks for these calls and row width: the page draws the calls of exactly these sets as
 * one line from each block, so it asks here rather than repeating the rule. A call to a node not drawn is not laid out,
 * so it makes no workload alike or unlike another.
 */
export function foldedSets(f: Flow, calls: readonly Call[], columns: number | undefined): readonly AlikeSet[] {
  const ids = new Set(f.nodes.map((n) => n.id));
  const drawn = calls.filter((c) => ids.has(c.source) && ids.has(c.target));
  // A flow without calls is the Policy map's, whose namespaces with no line are packed in rows already (packFlow).
  return columns === undefined || drawn.length === 0 ? [] : alikeSets(f, drawn, columns);
}

function folds(f: Flow, calls: readonly Call[], columns: number | undefined): readonly Fold[] {
  if (columns === undefined) return [];
  const byId = new Map(f.nodes.map((n) => [n.id, n]));
  return foldedSets(f, calls, columns).map((set) => ({
    set,
    frame: namespaceNodeId(set.namespace),
    rows: boxRows(set.members.flatMap((id) => byId.get(id) ?? []).map(heightOf), columns),
  }));
}

async function place(f: Flow, pairs: readonly Call[], columns?: number): Promise<PositionedFlow> {
  const folded = folds(f, pairs, columns);
  const blockOf = new Map(folded.flatMap((b) => b.set.members.map((id): [string, string] => [id, b.set.id])));
  const end = (id: string): string => blockOf.get(id) ?? id;
  // A block's calls are laid out as calls of the block, each pair once, so ELK routes one line where its members had one each.
  const calls = onePerPair(pairs.map((c) => ({ source: end(c.source), target: end(c.target) })));
  // ELK throws on an edge to a node it does not have, and a member is not one. Such an edge of the flow is a policy
  // line the Traffic map does not draw, so it is left out and comes back with no route.
  const edges = f.edges.filter((e) => !blockOf.has(e.source) && !blockOf.has(e.target));
  const box = (n: FlowNode): ElkNode => ({ id: n.id, width: NODE_WIDTH, height: heightOf(n) });
  const blockBox = (b: Fold): ElkNode => ({ id: b.set.id, width: b.rows.width + 2 * OUTLINE_ROOM, height: b.rows.height + 2 * OUTLINE_ROOM });
  const roots = f.nodes.filter((n) => n.parent === undefined);
  const graph: ElkNode = {
    id: 'map',
    layoutOptions: ROOT_OPTIONS,
    children: roots.map((r) =>
      r.type === 'namespace'
        ? { id: r.id, layoutOptions: namespaceOptions(r), children: [...f.nodes.filter((n) => n.parent === r.id && !blockOf.has(n.id)).map(box), ...folded.filter((b) => b.frame === r.id).map(blockBox)] }
        : box(r),
    ),
    edges: [...edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })), ...calls.map((c, i) => ({ id: callId(i), sources: [c.source], targets: [c.target] }))],
  };
  const laid = await elk.layout(graph);
  const placed = new Map<string, ElkNode>();
  for (const r of laid.children ?? []) {
    placed.set(r.id, r);
    for (const c of r.children ?? []) placed.set(c.id, c);
  }
  const blocks = folded.map((b): RowsBlock => {
    const p = placed.get(b.set.id);
    return { id: b.set.id, members: b.set.members, x: p?.x ?? 0, y: p?.y ?? 0, width: p?.width ?? 0, height: p?.height ?? 0 };
  });
  // A member's place is relative to its namespace frame, as the block's is, so it is the block's corner and its rows' place.
  const inRows = new Map(
    blocks.flatMap((b, i) =>
      b.members.map((id, j): [string, Point] => {
        const [x, y] = folded[i]?.rows.places[j] ?? [0, 0];
        return [id, { x: b.x + OUTLINE_ROOM + x, y: b.y + OUTLINE_ROOM + y }];
      }),
    ),
  );
  const nodes = f.nodes.map((n): PositionedNode => {
    const member = inRows.get(n.id);
    if (member) return { ...n, ...member, width: NODE_WIDTH, height: heightOf(n) };
    const p = placed.get(n.id);
    return { ...n, x: p?.x ?? 0, y: p?.y ?? 0, width: p?.width ?? NODE_WIDTH, height: p?.height ?? heightOf(n) };
  });
  const onMap = placedOnMap(nodes);
  const laidEdges = new Map((laid.edges ?? []).map((e): [string, ElkExtendedEdge] => [e.id, e]));
  /** The route ELK gave the edge it knows by this id, on the whole map; undefined when it gave none. */
  const routeOf = (id: string): readonly Point[] | undefined => {
    const e = laidEdges.get(id);
    if (!e?.sections?.length) return undefined;
    // A section's points are relative to the edge's container: the map, or the namespace box that holds both ends.
    const at = (e.container === undefined ? undefined : onMap.get(e.container)) ?? { x: 0, y: 0 };
    return e.sections.flatMap((s) => [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]).map((p) => ({ x: p.x + at.x, y: p.y + at.y }));
  };
  const routed = f.edges.map((e) => {
    const route = routeOf(e.id);
    return route ? { ...e, route } : e;
  });
  const routes: Record<string, readonly Point[]> = {};
  calls.forEach((c, i) => {
    const route = routeOf(callId(i));
    if (route) routes[routeKey(c)] = route;
  });
  return { ...f, nodes, edges: routed, width: laid.width ?? 0, height: laid.height ?? 0, routes, ...(columns === undefined ? {} : { blocks }) };
}
