import { createHash } from 'node:crypto';
import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js';
import type { ReachView } from '@/model/access-reach';
import { NODE_INNER_WIDTH, NODE_WIDTH, wrappedLines } from '@/model/map-text';
import { keptPromises } from './kept-promises';
import { heightOfLines } from './layout';

/** A box of the drawing: the start in column 0, then a column per step. */
export interface PlacedReachNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly column: number;
}

export interface PlacedReach {
  readonly nodes: readonly PlacedReachNode[];
  readonly edges: readonly { readonly source: string; readonly target: string }[];
  readonly width: number;
  readonly height: number;
}

/** What the drawing shows in a box: its lines as the layout counted them, and the start it leads to, if any. */
export interface ReachBox extends PlacedReachNode {
  /** The whole text, which a screen reader reads once: the drawn lines, each a block, would be read with a space between. */
  readonly text: string;
  readonly lines: readonly string[];
  /** The address's `from` that makes this box the start; null for what a role grants, the start itself and a count. */
  readonly start: string | null;
  readonly kind: 'start' | 'node' | 'more';
}

const START_ID = 'start';
const nodeId = (column: number, index: number): string => `${column}:${index}`;
const moreId = (column: number): string => `${column}:more`;

/** Room between two boxes of a column, and between two columns: room for the lines from the start to read apart. */
const GAP = 16;
const BETWEEN_COLUMNS = 64;
const PADDING = 16;

/**
 * The lines a box holds, wrapped as the map's boxes wrap theirs (`wrappedLines`): the drawing writes each as given, on
 * one line, so the height the layout gives it fits them.
 */
const linesOf = (text: string): readonly string[] => wrappedLines(text, NODE_INNER_WIDTH);

/** Every box with its column and text, the start first, then each column's nodes in the view's order, then its count of the rest. */
function boxesOf(view: ReachView): readonly { readonly id: string; readonly column: number; readonly text: string; readonly start: string | null; readonly kind: ReachBox['kind'] }[] {
  return [
    { id: START_ID, column: 0, text: view.start, start: null, kind: 'start' as const },
    ...view.columns.flatMap((c, i) => [
      ...c.nodes.map((n, j) => ({ id: nodeId(i + 1, j), column: i + 1, text: n.text, start: n.start, kind: 'node' as const })),
      ...(c.more === null ? [] : [{ id: moreId(i + 1), column: i + 1, text: c.more, start: null, kind: 'more' as const }]),
    ]),
  ];
}

/**
 * The lines from the start to each box of the first step, for the layout's own use: they let ELK order the first
 * column against the start. They are not returned, because the view says which boxes a step holds, not which box leads
 * to which, so any line drawn would say a pairing netatlas did not compute.
 */
function edgesOf(view: ReachView): readonly { readonly source: string; readonly target: string }[] {
  return (view.columns[0]?.nodes ?? []).map((_, j) => ({ source: START_ID, target: nodeId(1, j) }));
}

const elk = new ELK();

const ROOT_OPTIONS = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  // Each step is a column of its own whether or not a line reaches it, so the columns are given, not worked out. A box
  // no line reaches is a graph of its own to ELK, which it would lay out apart and stack, out of its column.
  'elk.partitioning.activate': 'true',
  'elk.separateConnectedComponents': 'false',
  // A column keeps the view's order, which is by text, so a box is found where the reader expects it.
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
  'elk.spacing.nodeNode': String(GAP),
  'elk.layered.spacing.nodeNodeBetweenLayers': String(BETWEEN_COLUMNS),
  'elk.padding': `[top=${PADDING},left=${PADDING},bottom=${PADDING},right=${PADDING}]`,
};

async function place(view: ReachView): Promise<PlacedReach> {
  const boxes = boxesOf(view);
  const edges = edgesOf(view);
  const graph: ElkNode = {
    id: 'reach',
    layoutOptions: ROOT_OPTIONS,
    children: boxes.map((b) => ({ id: b.id, width: NODE_WIDTH, height: heightOfLines(linesOf(b.text).length), layoutOptions: { 'elk.partitioning.partition': String(b.column) } })),
    edges: edges.map((e, i) => ({ id: `e${i}`, sources: [e.source], targets: [e.target] })),
  };
  const laid = await elk.layout(graph);
  const at = new Map((laid.children ?? []).map((n) => [n.id, n]));
  return {
    nodes: boxes.map((b) => {
      const n = at.get(b.id);
      return { id: b.id, x: n?.x ?? 0, y: n?.y ?? 0, width: n?.width ?? NODE_WIDTH, height: n?.height ?? 0, column: b.column };
    }),
    edges: [],
    width: laid.width ?? 0,
    height: laid.height ?? 0,
  };
}

/** The last views laid out: a page renders again on each change of the cluster, and the same view gives the same drawing. */
const KEPT_LAYOUTS = 32;
const laidOut = keptPromises<PlacedReach>(KEPT_LAYOUTS);

/** Reach's boxes placed with elkjs's layered layout, left to right, the start first and a column per step, on the server. */
export function placeReach(view: ReachView): Promise<PlacedReach> {
  // A digest, not the text: a view with very long texts would otherwise cost the cache its whole text as a key.
  const key = createHash('sha256').update(JSON.stringify(view)).digest('hex');
  return laidOut.get(key, () => place(view));
}

/** Each placed box with what the drawing writes in it: the browser draws from these alone, with no layout of its own. */
export function reachBoxes(view: ReachView, placed: PlacedReach): readonly ReachBox[] {
  const boxes = new Map(boxesOf(view).map((b) => [b.id, b]));
  return placed.nodes.flatMap((n) => {
    const b = boxes.get(n.id);
    return b === undefined ? [] : [{ ...n, text: b.text, lines: linesOf(b.text), start: b.start, kind: b.kind }];
  });
}
