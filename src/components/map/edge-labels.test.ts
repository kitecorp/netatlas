import { expect, it } from 'vitest';
import type { PositionedFlow } from '@/server/layout';
import { edgeLabelSpots, pointOnRoute, routePath } from './edge-labels';

// Down 100 px, then right 100 px: 200 px in all, so a quarter of the way is 50 px down.
const ROUTE = [{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 100 }];

it.each<[number, { x: number; y: number }]>([
  [0, { x: 0, y: 0 }],
  [0.25, { x: 0, y: 50 }],
  [0.5, { x: 0, y: 100 }],
  [0.75, { x: 50, y: 100 }],
  [1, { x: 100, y: 100 }],
])('the point at %s of the way along a route', (t, expected) => expect(pointOnRoute(ROUTE, t)).toStrictEqual(expected));

it('draws a route as straight lines through its points', () => expect(routePath(ROUTE)).toBe('M0,0 L0,100 L100,100'));

// An edge the layout gave no route is drawn as a curve (MapEdge), so its label's spot is picked along that curve. The
// line runs from the caller's bottom edge at (88, 64) to the callee's top edge at (488, 300). A small box covers the
// middle, where a curve and a straight line both pass, and another covers the label 0.35 of the way along a straight
// line, at (228, 147), but not along the curve, at (201, 155), which leaves the curve's label at 0.35.
it('places the label of a line with no route along its curve', () => {
  const box = (id: string, x: number, y: number, width = 176, height = 64) => ({ id, type: 'workload' as const, label: id, sub: '', tone: 'normal' as const, x, y, width, height });
  const flow: PositionedFlow = {
    nodes: [box('caller', 0, 0), box('callee', 400, 300), box('middle', 270, 175, 20, 10), box('off-curve', 240, 130, 15, 10)],
    edges: [{ id: 'edge-0', source: 'caller', target: 'callee', kind: 'traffic', label: 'TCP 80', ariaLabel: 'From caller to callee, TCP 80' }],
    counts: { workloads: 4, policies: 0, open: 0 },
    width: 576,
    height: 364,
    routes: {},
  };
  expect(edgeLabelSpots(flow)).toStrictEqual(new Map([['edge-0', 0.35]]));
});
