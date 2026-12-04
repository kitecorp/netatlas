import type { Flow, FlowEdge, FlowNode } from './flow';
import type { Point } from './label-spots';
import { NAMESPACE_TITLE, NODE_WIDTH, textWidth } from './map-text';

// The types the layout gives and the packer reads are written here, not beside the layout on the server: the browser
// packs the map again for its own width, and src/model does not reach into the server.

export type PositionedNode = FlowNode & { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export interface PositionedFlow extends Omit<Flow, 'nodes'> {
  readonly nodes: readonly PositionedNode[];
  readonly width: number;
  readonly height: number;
  /**
   * Each routed call's line on the whole map, keyed `JSON.stringify([source, target])`; `{}` when no call was given.
   * The flow's own edges carry their routes on themselves (`FlowEdge.route`), each by its id, since two of them can
   * join the same two boxes.
   */
  readonly routes: Readonly<Record<string, readonly Point[]>>;
  /** The blocks of alike workloads, when the layout was given a row's width in boxes; their members' places are inside them. */
  readonly blocks?: readonly RowsBlock[];
}

/**
 * Alike workloads laid out as one box, their boxes in rows inside it. Its place is relative to its members' namespace
 * frame, as theirs is; its edge is the outline the lines of its members leave from.
 */
export interface RowsBlock {
  readonly id: string;
  readonly members: readonly string[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Roots that lines join, laid out together as the whole map was: their nodes in toFlow's order, children relative to their frames. */
export interface LaidGroup {
  readonly roots: readonly string[];
  readonly nodes: readonly PositionedNode[];
  readonly edgeIds: readonly string[];
}

/** A namespace no line touches: its frame, and its boxes by label, each as tall as the lines it shows. */
export interface LooseNamespace {
  readonly frame: FlowNode;
  readonly boxes: readonly (FlowNode & { readonly height: number })[];
}

/**
 * A map split into what packing moves: the groups whole, the namespaces with no line, and the boxes with no frame and
 * no line. `edges` carry their routes as their groups were laid out; `order` is toFlow's node order, which the packed
 * map keeps, since React Flow needs a parent before its children.
 */
export interface GroupedFlow extends Omit<Flow, 'nodes'> {
  readonly order: readonly string[];
  readonly groups: readonly LaidGroup[];
  readonly loose: readonly LooseNamespace[];
  readonly lonely: readonly PositionedNode[];
}

/** The room between two boxes or two blocks, as the layout keeps it between boxes of one layer. */
export const GAP = 32;
/** One column of boxes: a box and the room after it. */
export const STEP = NODE_WIDTH + GAP;
/** The room between two rows of boxes in a namespace laid out in rows. */
export const ROW_GAP = 20;
/** A frame's room above its boxes, for its title, and on its other sides, as the layout pads a namespace box. */
export const FRAME_TOP = 44;
export const FRAME_SIDE = 16;
/** The room around the whole map, as the layout pads it and as its canvas leaves around the map it draws and fits. */
export const MAP_PADDING = 24;

/** Two places this close in height are level, so the leftmost wins and rounding cannot move a block across. */
const LEVEL = 0.5;

/** The row counts tried for the namespaces with no line; the packing that comes out lowest is kept. */
const ROW_TRIALS = [1, 2, 3, 4, 5, 6, 8] as const;

export interface Block {
  readonly width: number;
  readonly height: number;
}

/**
 * The least width a namespace frame takes: its title with the same room each side, so a long name
 * (`namespace local-path-storage`) stays on one line rather than wrapping onto the box under it.
 */
export const titledWidth = (label: string): number => textWidth(label) + 2 * NAMESPACE_TITLE.left;

/** How many columns of boxes a width holds, never fewer than one: the last column needs no room after it. */
export const packColumns = (width: number): number => Math.max(1, Math.floor((width + GAP) / STEP));

/** A stretch of the skyline: from `x`, `w` wide, at the height `y` where the next block there may start. */
interface Segment {
  readonly x: number;
  readonly w: number;
  readonly y: number;
}

/** The skyline with the stretch from `x`, `w` wide, raised to `y`; the stretches it cuts keep their ends outside it. */
function raise(line: readonly Segment[], x: number, w: number, y: number): Segment[] {
  const out: Segment[] = [];
  for (const s of line) {
    const end = s.x + s.w;
    if (end <= x || s.x >= x + w) {
      out.push(s);
      continue;
    }
    if (s.x < x) out.push({ x: s.x, w: x - s.x, y: s.y });
    if (end > x + w) out.push({ x: x + w, w: end - (x + w), y: s.y });
  }
  out.push({ x, w, y });
  return out.toSorted((a, b) => a.x - b.x);
}

/**
 * Packs blocks into `width`, each in turn at the lowest place it fits, the leftmost of those, so a short block goes
 * under another one rather than leaving a hole beside a tall one. Each block keeps GAP from the blocks around it. A
 * block wider than `width` still goes at the left edge, where it is the only one across.
 */
export function skyline(blocks: readonly Block[], width: number): { readonly places: readonly Point[]; readonly width: number; readonly height: number } {
  let line: Segment[] = [{ x: 0, w: Math.max(width, ...blocks.map((b) => b.width)) + GAP, y: 0 }];
  const places: Point[] = [];
  let right = 0, bottom = 0;
  for (const block of blocks) {
    // The skyline always has a stretch at 0, which is always tried, so there is always a place. A place's height is
    // read over the block and the gap after it: a block that ends where a taller one starts would touch it.
    const at = line
      .filter((s) => s.x === 0 || s.x + block.width <= width)
      .map(({ x }): Point => ({ x, y: Math.max(...line.filter((s) => s.x < x + block.width + GAP && s.x + s.w > x).map((s) => s.y)) }))
      .reduce((best, p) => (p.y < best.y - LEVEL || (Math.abs(p.y - best.y) <= LEVEL && p.x < best.x) ? p : best));
    places.push(at);
    line = raise(line, at.x, block.width + GAP, at.y + block.height + GAP);
    right = Math.max(right, at.x + block.width);
    bottom = Math.max(bottom, at.y + block.height);
  }
  return { places, width: right, height: bottom };
}

/**
 * Boxes of the given heights in rows of up to `columns`, in the order given, each row as tall as its tallest box and each
 * box centred down its row: the rows' size, and each box's place from their corner.
 */
export function boxRows(heights: readonly number[], columns: number): Block & { readonly places: readonly (readonly [number, number])[] } {
  const c = Math.max(1, Math.min(columns, heights.length));
  const rows = Array.from({ length: Math.ceil(heights.length / c) }, (_, r) => heights.slice(r * c, (r + 1) * c));
  const tallest = rows.map((row) => Math.max(...row));
  const tops = tallest.map((_, r) => tallest.slice(0, r).reduce((sum, h) => sum + h + ROW_GAP, 0));
  return {
    width: c * STEP - GAP,
    height: tallest.reduce((sum, h) => sum + h, 0) + ROW_GAP * Math.max(0, rows.length - 1),
    places: heights.map((h, i): readonly [number, number] => {
      const r = Math.floor(i / c);
      return [(i % c) * STEP, (tops[r] ?? 0) + ((tallest[r] ?? h) - h) / 2];
    }),
  };
}

/**
 * A namespace with no line as a block: its boxes in rows of up to `columns`, in the order given (by label). The boxes'
 * places are relative to the frame.
 */
export function gridBlock(ns: LooseNamespace, columns: number): Block & { readonly boxes: readonly (readonly [number, number])[] } {
  const rows = boxRows(ns.boxes.map((b) => b.height), columns);
  return {
    width: Math.max(2 * FRAME_SIDE + rows.width, titledWidth(ns.frame.label)),
    height: FRAME_TOP + rows.height + FRAME_SIDE,
    boxes: rows.places.map(([x, y]): readonly [number, number] => [FRAME_SIDE + x, FRAME_TOP + y]),
  };
}

/** A block to pack, and what it becomes once placed at (x, y) on the map: its nodes, and its edges moved with it. */
interface Item extends Block {
  put(x: number, y: number): { readonly nodes: readonly PositionedNode[]; readonly edges: readonly FlowEdge[] };
}

/** A group moved whole: its roots by (dx, dy), its children relative to them, and its lines with it. */
function groupItem(group: LaidGroup, edges: readonly FlowEdge[]): Item {
  const roots = new Set(group.roots);
  const placed = group.nodes.filter((n) => roots.has(n.id));
  const left = Math.min(...placed.map((n) => n.x)), top = Math.min(...placed.map((n) => n.y));
  const ids = new Set(group.edgeIds);
  return {
    width: Math.max(...placed.map((n) => n.x + n.width)) - left,
    height: Math.max(...placed.map((n) => n.y + n.height)) - top,
    put(x, y) {
      const dx = x - left, dy = y - top;
      return {
        nodes: group.nodes.map((n) => (roots.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)),
        edges: edges.filter((e) => ids.has(e.id)).map((e) => (e.route ? { ...e, route: e.route.map((p) => ({ x: p.x + dx, y: p.y + dy })) } : e)),
      };
    },
  };
}

const lonelyItem = (n: PositionedNode): Item => ({ width: n.width, height: n.height, put: (x, y) => ({ nodes: [{ ...n, x, y }], edges: [] }) });

/** A namespace with no line in rows of `columns`, its frame as big as the rows need. */
function looseItem(ns: LooseNamespace, columns: number): Item {
  const block = gridBlock(ns, columns);
  return {
    width: block.width,
    height: block.height,
    put: (x, y) => ({
      nodes: [
        { ...ns.frame, x, y, width: block.width, height: block.height },
        ...ns.boxes.map((b, i): PositionedNode => {
          const [bx, by] = block.boxes[i] ?? [FRAME_SIDE, FRAME_TOP];
          return { ...b, x: bx, y: by, width: NODE_WIDTH };
        }),
      ],
      edges: [],
    }),
  };
}

/**
 * The map packed into `width`: the groups with lines whole, the boxes with no line, and the namespaces with no line in
 * rows, trying a few row counts and keeping the lowest packing. A pure function of the grouped map and the width, so
 * the server and the browser pack the same map for the same width alike.
 */
export function packFlow(g: GroupedFlow, width: number): PositionedFlow {
  const units = packColumns(width);
  const trials = ROW_TRIALS.map((rows) => {
    const items = [...g.groups.map((group) => groupItem(group, g.edges)), ...g.lonely.map(lonelyItem), ...g.loose.map((ns) => looseItem(ns, Math.min(units, Math.ceil(ns.boxes.length / rows))))]
      // Largest first, so the wide blocks set the rows and the small ones fill the holes; the sort is stable, so ties keep the order above.
      .toSorted((a, b) => b.width - a.width || b.height - a.height);
    return { items, packed: skyline(items, Math.max(width, ...items.map((i) => i.width))) };
  });
  const best = trials.reduce((b, t) => (t.packed.height < b.packed.height ? t : b));
  const parts = best.items.map((item, i) => {
    const at = best.packed.places[i] ?? { x: 0, y: 0 };
    return item.put(at.x + MAP_PADDING, at.y + MAP_PADDING);
  });
  const nodes = new Map(parts.flatMap((p) => p.nodes).map((n) => [n.id, n]));
  const moved = new Map(parts.flatMap((p) => p.edges).map((e) => [e.id, e]));
  return {
    nodes: g.order.flatMap((id) => nodes.get(id) ?? []),
    edges: g.edges.map((e) => moved.get(e.id) ?? e),
    counts: g.counts,
    width: best.packed.width + 2 * MAP_PADDING,
    height: best.packed.height + 2 * MAP_PADDING,
    routes: {},
  };
}
