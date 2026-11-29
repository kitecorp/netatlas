'use client';

import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react';
import type { Point } from '@/model/label-spots';
import { curvePath, edgeCurve, pointOn, pointOnRoute, routePath } from './edge-labels';

/**
 * An edge of either map, with the fraction of the way along it where its label goes (`edgeLabelSpots`),
 * and the route the layout gave it, on the whole map, when it gave one.
 */
export type MapFlowEdge = Edge<{ spot: number; route?: readonly Point[] }, 'map'>;

/**
 * A routed edge along its route, which goes around the boxes in its way; any other edge as React Flow's
 * default curve. Either way the label sits at its chosen spot instead of always the middle.
 */
export function MapEdge({ sourceX, sourceY, targetX, targetY, data, markerEnd, style, label, labelStyle }: EdgeProps<MapFlowEdge>) {
  const spot = data?.spot ?? 0.5;
  const route = data?.route;
  if (route?.length) {
    const at = pointOnRoute(route, spot);
    return <BaseEdge path={routePath(route)} markerEnd={markerEnd} style={style} label={label} labelX={at.x} labelY={at.y} labelStyle={labelStyle} />;
  }
  const curve = edgeCurve({ x: sourceX, y: sourceY }, { x: targetX, y: targetY });
  const at = pointOn(curve, spot);
  return <BaseEdge path={curvePath(curve)} markerEnd={markerEnd} style={style} label={label} labelX={at.x} labelY={at.y} labelStyle={labelStyle} />;
}
