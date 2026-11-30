import { describe, expect, it } from 'vitest';
import type { Rect } from '@/model/label-spots';
import { namespaceTitleBox } from '@/model/map-text';
import type { PositionedFlow } from '@/server/layout';
import { edgeLabelBoxes, routePath } from './edge-labels';

/** A workload's box on the map, placed by hand. */
const box = (id: string, x: number, y: number, width = 176, height = 64) => ({ id, type: 'workload' as const, label: id, sub: '', tone: 'normal' as const, x, y, width, height });

// Down 100 px, then right 100 px.
const ROUTE = [{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }];

it('draws a route as straight lines through its points', () => expect(routePath(ROUTE)).toBe('M0,0 L0,100 L100,100'));

/** One labelled traffic edge from `caller` to `callee` among `nodes`, along `route` when given and else along its curve. */
const oneEdge = (nodes: PositionedFlow['nodes'], label: string, route?: readonly { x: number; y: number }[]): PositionedFlow => ({
  nodes,
  edges: [{ id: 'edge-0', source: 'caller', target: 'callee', kind: 'traffic', label, ariaLabel: `From caller to callee, ${label}`, ...(route ? { route: [...route] } : {}) }],
  counts: { workloads: nodes.length, policies: 0, open: 0 },
  width: 1000,
  height: 1000,
  routes: {},
});
/** The centre of the edge's label, to the whole pixel. */
const centreOf = (flow: PositionedFlow) => {
  const b = edgeLabelBoxes(flow).get('edge-0');
  return b && { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
};

// Down 100 px, then right 300 px: 400 px in all, so halfway is 100 px along the second leg, not the corner between them.
it('puts the label of a routed line with nothing near it halfway along the route', () => {
  expect(centreOf(oneEdge([box('caller', 600, 600), box('callee', 800, 800)], 'TCP 80', [{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 300, y: 100 }]))).toStrictEqual({ x: 100, y: 100 });
});

// An edge the layout gave no route is drawn as a curve (MapEdge), so its label's spot is picked along that curve. The
// line runs from the caller's bottom edge at (88, 64) to the callee's top edge at (488, 300). A small box covers the
// middle, where a curve and a straight line both pass, and another covers the label 0.35 of the way along a straight
// line, at (228, 147), but not along the curve, at (201, 155), where the label goes.
it('places the label of a line with no route along its curve', () => {
  const nodes = [box('caller', 0, 0), box('callee', 400, 300), box('middle', 270, 175, 20, 10), box('off-curve', 240, 130, 15, 10)];
  expect(centreOf(oneEdge(nodes, 'TCP 80'))).toStrictEqual({ x: 201, y: 155 });
});

// A label centred on its line keeps 8 px from a namespace box's side; where it would come closer, it moves across its
// line, as far as the line still passes through it 8 px from its own side. The line runs down inside shop's box, `at` px
// from its left side, from y 104 to 384; the label, `TCP 8080`, is 61.6 px wide, so centred it reaches 30.8 px each side.
describe("a label's place across its line, near a frame", () => {
  const shop = { id: 'namespace:shop', type: 'namespace' as const, label: 'namespace shop', sub: '', tone: 'normal' as const, x: 0, y: 0, width: 400, height: 470 };
  const inFrame = (at: number) => oneEdge([shop, box('caller', 200, 40), box('callee', 200, 384)], 'TCP 8080', [{ x: at, y: 104 }, { x: at, y: 384 }]);

  it.each<[string, number, { x: number; y: number; width: number; height: number }]>([
    // Centred, it would reach 30.8 px left of the line, past the side: it moves right by 22 px, its left 9.2 px inside the
    // side, with the line 8.8 px inside the label's.
    ['a line 18 px inside the side: off its middle, 8 px or more from the side, its line 8 px or more inside it', 18, { x: 9.2, y: 232, width: 61.6, height: 24 }],
    // Moved far enough to keep 8 px from the side, the label would leave its line less than 8 px inside it, so no place
    // keeps both, and it takes the middle of its line.
    ['a line 14 px inside the side: no place keeps both rooms, so the middle', 14, { x: -16.8, y: 232, width: 61.6, height: 24 }],
    // Centred, it keeps 9.2 px from the side.
    ['a line 40 px inside the side: centred', 40, { x: 9.2, y: 232, width: 61.6, height: 24 }],
  ])('%s', (_name, at, expected) => expect(edgeLabelBoxes(inFrame(at)).get('edge-0')).toStrictEqual(expected));

  // Only a frame moves a label off its line's middle. Here no frame is near, and the box `beside`, 20 px right of the
  // line along all of it, leaves no spot clear; off the middle, 22 px to the left, the label would clear it, but it stays
  // on its line's middle.
  it('a label far from every frame stays centred on its line, even where a box beside it leaves no spot clear', () => {
    const flow = oneEdge([box('caller', 600, 40), box('callee', 600, 400), box('beside', 220, 100, 100, 300)], 'TCP 8080', [{ x: 200, y: 104 }, { x: 200, y: 400 }]);
    expect(edgeLabelBoxes(flow).get('edge-0')).toStrictEqual({ x: 169.2, y: 240, width: 61.6, height: 24 });
  });
});

/** Two rectangles touch when they share more than an edge, as label-spots.ts reads it. */
const touch = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// A line 12 px inside a namespace box's left side: a label on it, 61.6 px wide, cannot keep 8 px from that side at any
// spot while the line still passes through it 8 px from its ends. Its middle, and the spots 0.35 and 0.65, lie on the
// box `beside`, which runs 4 px right of the line from y 200 to 300; the spot 0.2, at y 160, keeps clear of every box and
// of the namespace's title. With no spot that keeps every room, the label keeps off the boxes and titles first, as the
// map did before it kept room from the frames, and takes the middle only when no spot does that either.
it('puts a label with no spot that keeps every room where it lies on no box and no title', () => {
  const namespace = { id: 'namespace:shop', type: 'namespace' as const, label: 'namespace shop', sub: '', tone: 'normal' as const, x: 0, y: 0, width: 400, height: 470 };
  const flow: PositionedFlow = {
    nodes: [namespace, box('caller', 8, 40), box('beside', 16, 200, 176, 100), box('callee', 8, 384)],
    edges: [{ id: 'edge-0', source: 'caller', target: 'callee', kind: 'networkpolicy', label: 'TCP 8080', ariaLabel: 'From caller to callee, TCP 8080', route: [{ x: 12, y: 104 }, { x: 12, y: 384 }] }],
    counts: { workloads: 3, policies: 1, open: 0 },
    width: 448,
    height: 518,
    routes: {},
  };
  const title = namespaceTitleBox(namespace.label);
  const boxes = flow.nodes.filter((n) => n.type !== 'namespace');

  expect(
    [...edgeLabelBoxes(flow)].flatMap(([id, label]) => [
      ...boxes.filter((b) => touch(label, b)).map((b) => `${id} on ${b.id}`),
      ...(touch(label, title) ? [`${id} on the title ${namespace.label}`] : []),
    ]),
  ).toStrictEqual([]);
});

// The size of the label the map draws: its text, 7.2 px a character in the 12 px monospace font, with React Flow's
// background 2 px each side and 4 px above and below. Measured on the kind battery at c77abe0, atlas-b's maps at 100%
// (1920 by 1600): `TCP 443` 54.41 x 24, `TCP 8080` 61.61 x 24, `GET /cart` 68.81 x 24 on the Policy map, and
// `no traffic, 24 h` 119.20 x 24 on the Traffic map, each its label group's rectangle. The rows of journeys 02 and 06 read
// the label as drawn; this one keeps the box the placement works with the same size.
it('gives each label the size the map draws it at', () => {
  const texts = ['TCP 443', 'TCP 8080', 'GET /cart', 'no traffic, 24 h'];
  const flow: PositionedFlow = {
    nodes: texts.flatMap((_, i) => [box(`from-${i}`, 300 * i, 0), box(`to-${i}`, 300 * i, 300)]),
    edges: texts.map((label, i) => ({ id: `edge-${i}`, source: `from-${i}`, target: `to-${i}`, kind: 'traffic', label, ariaLabel: `From from-${i} to to-${i}, ${label}`, route: [{ x: 300 * i + 88, y: 64 }, { x: 300 * i + 88, y: 300 }] })),
    counts: { workloads: 8, policies: 0, open: 0 },
    width: 1076,
    height: 364,
    routes: {},
  };
  const boxes = edgeLabelBoxes(flow);
  const tenths = (n: number | undefined) => (n === undefined ? undefined : Math.round(n * 10) / 10);

  expect(flow.edges.map((e) => [e.label, tenths(boxes.get(e.id)?.width), tenths(boxes.get(e.id)?.height)])).toStrictEqual([
    ['TCP 443', 54.4, 24],
    ['TCP 8080', 61.6, 24],
    ['GET /cart', 68.8, 24],
    ['no traffic, 24 h', 119.2, 24],
  ]);
});
