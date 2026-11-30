import type { FlowEdge } from '@/model/flow';
import { labelSpots, placedOnMap, touch, type Point, type Rect } from '@/model/label-spots';
import { namespaceTitleBox, textWidth } from '@/model/map-text';
import type { PositionedFlow } from '@/server/layout';
import { HANDLE_OFFSET } from './WorkloadNode';

/** A cubic Bézier from a caller's bottom edge to a callee's top edge, as React Flow's default edge draws one. */
interface Curve {
  readonly from: Point;
  readonly c1: Point;
  readonly c2: Point;
  readonly to: Point;
}

/**
 * The curve of an edge from a bottom handle to a top handle, with the control points of React Flow's
 * `getBezierPath` at its default curvature (0.25): half the height between the ends below the caller
 * and above the callee, or a loop sized by the square root of that height when the callee is above the
 * caller. An edge the layout gave no route draws its path with it (`MapEdge`), so the spots the labels
 * are placed at lie on the line drawn.
 */
export function edgeCurve(from: Point, to: Point): Curve {
  const gap = to.y - from.y;
  const reach = gap >= 0 ? gap / 2 : 0.25 * 25 * Math.sqrt(-gap);
  return { from, c1: { x: from.x, y: from.y + reach }, c2: { x: to.x, y: to.y - reach }, to };
}

/** The point at `t` of the way along the curve, from 0 at the caller to 1 at the callee. */
function pointOn({ from, c1, c2, to }: Curve, t: number): Point {
  const u = 1 - t;
  const at = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return { x: at(from.x, c1.x, c2.x, to.x), y: at(from.y, c1.y, c2.y, to.y) };
}

/** The curve as an SVG path. */
export const curvePath = ({ from, c1, c2, to }: Curve): string => `M${from.x},${from.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${to.x},${to.y}`;

/** The axis across a straight leg: x across one that runs down, y across one that runs sideways. */
type Axis = 'x' | 'y';

/** The point at `t` of the route's length, and the axis across the leg it lies on when that leg runs straight down or sideways. */
function routeAt(route: readonly Point[], t: number): { readonly point: Point; readonly across?: Axis } {
  const legs = route.slice(1).map((to, i) => {
    const from = route[i] ?? to;
    return { from, to, length: Math.hypot(to.x - from.x, to.y - from.y) };
  });
  let left = t * legs.reduce((sum, l) => sum + l.length, 0);
  for (const { from, to, length } of legs) {
    if (left <= length && length > 0) {
      const point = { x: from.x + ((to.x - from.x) * left) / length, y: from.y + ((to.y - from.y) * left) / length };
      const across = from.x === to.x ? 'x' : from.y === to.y ? 'y' : undefined;
      return across ? { point, across } : { point };
    }
    left -= length;
  }
  const end = route.at(-1);
  if (!end) throw new Error('routeAt: a route needs at least one point');
  return { point: end };
}

/** The route as an SVG path of straight lines through its points. */
export const routePath = (route: readonly Point[]): string => route.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');

/**
 * Where along its edge a label may go, in the order tried: the middle, then further out each side; then, when those
 * five are all taken, the spots between them, nearest the middle first. The room a label keeps from the frames and
 * from the other labels (below) leaves all five taken more often, above all for two labels on two lines between the
 * same two namespaces, which share the room between the namespaces.
 */
const SPOTS = [0.5, 0.35, 0.65, 0.2, 0.8, 0.45, 0.55, 0.4, 0.6, 0.3, 0.7, 0.25, 0.75, 0.15, 0.85, 0.1, 0.9] as const;

/**
 * React Flow's background around a label's text: 2 px each side and 4 px above and below (`EdgeText`'s default
 * `labelBgPadding`, read in @xyflow/react 12.12.1), centred on the label's spot.
 */
const LABEL_PADDING = { x: 2, y: 4 } as const;

/** The height of a label's one line of 12 px text as the browser measures it: the label it draws is 24 px tall (measured on the kind battery). */
const LABEL_TEXT_HEIGHT = 16;

/** The room a label keeps from every other label, every box and every namespace title, so that it meets none of them. */
const LABEL_GAP = 4;

/**
 * The room a label keeps from a namespace box's border, inside the box or outside it, so that no label hides a border
 * or seems to sit on it: `TCP 8443`, drawn 2 px under shop's border, read as lying on it (#47).
 */
const FRAME_ROOM = 8;

/** The rectangle the map draws for a label of `text` centred at `at`: its text on its background. */
function drawnLabel(text: string, at: Point): Rect {
  const width = textWidth(text) + 2 * LABEL_PADDING.x, height = LABEL_TEXT_HEIGHT + 2 * LABEL_PADDING.y;
  return { x: at.x - width / 2, y: at.y - height / 2, width, height };
}

/** The rectangle grown by `by` on every side. */
const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by });

/**
 * A namespace box's border as four bands, each reaching `half` either side of one of its sides. A rectangle that
 * touches none of them lies wholly inside the box, `half` or more from its border, or wholly outside it, as far.
 */
function borderBands(box: Rect, half: number): Rect[] {
  const across = { width: box.width + 2 * half, height: 2 * half }, down = { width: 2 * half, height: box.height + 2 * half };
  const left = box.x - half, top = box.y - half;
  return [
    { x: left, y: top, ...across },
    { x: left, y: box.y + box.height - half, ...across },
    { x: left, y: top, ...down },
    { x: box.x + box.width - half, y: top, ...down },
  ];
}

/** A namespace box's title, `namespace <name>`, which the layout keeps on one line. */
function titleOf(box: Rect, title: string): Rect {
  const t = namespaceTitleBox(title);
  return { ...t, x: box.x + t.x, y: box.y + t.y };
}

/**
 * The room a label's own line keeps from the label's sides when the label sits off the middle of its line, across it:
 * with the line well inside it, the label still reads as its own line's and not the next one's.
 */
const OWN_LINE_ROOM = 8;

/** How far a label off the middle of its line moves across it at each try, the nearest place first. */
const ACROSS_STEP = 2;

/** A spot on a line, with the axis across the straight leg it lies on, when it lies on one. */
interface OnLine {
  readonly point: Point;
  readonly across?: Axis;
}

/**
 * Each labelled edge's label, by edge id, on either map, in the order the edges come. It goes to the first spot where it
 * keeps LABEL_GAP from every box drawn (workloads, the Internet and the extra nodes), every namespace box's title and
 * every label placed before it, and FRAME_ROOM from every namespace box's border. When centred on its line at a spot it
 * would come within FRAME_ROOM of a border, it may sit off the middle of the line there, across it, as far as its line
 * still passes through it OWN_LINE_ROOM from its sides (`acrossTheLine`): a line closer to a frame's side than half its
 * label's width leaves no centred spot. With no place that keeps every room, it takes the first spot that keeps clear of
 * the boxes, the titles and the labels alone, and with none of those either, the middle. `labelSpots` keeps rectangles
 * from overlapping, so each label and each box and title is given to it grown by half the gap, and each border as bands
 * reaching FRAME_ROOM less that half either side of it. A policy edge needs it as much as a traffic edge: an edge that
 * passes over a layer has its middle on that layer's row, among its boxes. Positions are the flow's own, so the choice
 * holds at any zoom. An edge the layout routed takes its spots along its route, the line `MapEdge` draws for it.
 */
function placeLabels(flow: PositionedFlow): ReadonlyMap<string, Rect> {
  const half = LABEL_GAP / 2;
  const placed = placedOnMap(flow.nodes);
  const boxes: Rect[] = [], frames: Rect[] = [];
  for (const n of flow.nodes) {
    const box = placed.get(n.id);
    if (!box) continue;
    if (n.type !== 'namespace') boxes.push(grown(box, half));
    else {
      boxes.push(grown(titleOf(box, n.label), half));
      frames.push(...borderBands(box, FRAME_ROOM - half));
    }
  }
  const labelled = flow.edges.flatMap((e) => {
    const s = placed.get(e.source), t = placed.get(e.target), text = e.label;
    if (!text || !s || !t) return [];
    const along = lineAlong(e, s, t), drawn = drawnLabel(text, { x: 0, y: 0 });
    const { width, height } = grown(drawn, half);
    const nearFrame = ({ point }: OnLine) => frames.some((b) => touch({ x: point.x - width / 2, y: point.y - height / 2, width, height }, b));
    const centred = SPOTS.map(along);
    const candidates = [...centred.map((c) => c.point), ...acrossTheLine(centred.filter(nearFrame), drawn)];
    return [{ id: e.id, text, candidates, fallbacks: centred.map((c) => c.point), width, height }];
  });
  const spots = labelSpots(labelled, boxes, frames);
  return new Map(
    labelled.flatMap((l, i) => {
      const at = spots[i];
      return at ? [[l.id, drawnLabel(l.text, at)] as const] : [];
    }),
  );
}

/**
 * The places off the middle of the line at each spot given, across the straight leg the spot lies on, both ways and
 * nearest first: as far as the line still passes through the drawn label OWN_LINE_ROOM from its sides across the line.
 */
function acrossTheLine(spots: readonly OnLine[], drawn: Rect): Point[] {
  const reach = (axis: Axis) => (axis === 'x' ? drawn.width : drawn.height) / 2 - OWN_LINE_ROOM;
  const reachOf = (s: OnLine) => (s.across ? reach(s.across) : 0);
  const furthest = Math.max(0, ...spots.map(reachOf));
  const places: Point[] = [];
  for (let by = ACROSS_STEP; by <= furthest; by += ACROSS_STEP) {
    for (const s of spots) {
      if (by > reachOf(s)) continue;
      for (const off of [by, -by]) places.push(s.across === 'x' ? { x: s.point.x + off, y: s.point.y } : { x: s.point.x, y: s.point.y + off });
    }
  }
  return places;
}

/**
 * The point at a fraction of the way along the line the map draws for an edge from box `s` to box `t`: its route, with
 * the axis across the leg there, or the curve between its handles, which has no straight leg to sit across.
 */
function lineAlong(e: FlowEdge, s: Rect, t: Rect): (f: number) => OnLine {
  const { route } = e;
  if (route) return (f) => routeAt(route, f);
  // From the caller's bottom edge to the callee's top edge, at the handles WorkloadNode draws for the edge's kind.
  const offset = HANDLE_OFFSET[e.kind];
  const curve = edgeCurve({ x: s.x + s.width / 2 + offset, y: s.y + s.height }, { x: t.x + t.width / 2 + offset, y: t.y });
  return (f) => ({ point: pointOn(curve, f) });
}

/**
 * For each labelled edge, by its id, the rectangle the map draws for its label on the whole map, its text on its
 * background, at the place `placeLabels` picks: `MapEdge` centres the label on this rectangle, so what the map draws and
 * what this answers are one placement.
 */
export function edgeLabelBoxes(flow: PositionedFlow): ReadonlyMap<string, Rect> {
  return placeLabels(flow);
}
