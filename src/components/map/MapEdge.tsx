'use client';

import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react';
import type { Point } from '@/model/label-spots';
import { curvePath, edgeCurve, routePath } from './edge-labels';

/**
 * An edge of either map, with the point its label is centred at (the middle of the rectangle `edgeLabelBoxes` gives
 * it), and the route the layout gave it, on the whole map, when it gave one.
 */
export type MapFlowEdge = Edge<{ labelAt?: Point; route?: readonly Point[] }, 'map'>;

/**
 * A routed edge along its route, which goes around the boxes in its way; any other edge as React Flow's
 * default curve. Either way the label sits where the placement put it: at its chosen spot instead of always
 * the middle, and off the middle of its line, across it, where that keeps it clear of a namespace box's border.
 */
export function MapEdge({ sourceX, sourceY, targetX, targetY, data, markerEnd, style, label, labelStyle }: EdgeProps<MapFlowEdge>) {
  const route = data?.route;
  const path = route?.length ? routePath(route) : curvePath(edgeCurve({ x: sourceX, y: sourceY }, { x: targetX, y: targetY }));
  return <BaseEdge path={path} markerEnd={markerEnd} style={style} label={label} labelX={data?.labelAt?.x} labelY={data?.labelAt?.y} labelStyle={labelStyle} />;
}
