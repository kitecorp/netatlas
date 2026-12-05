'use client';

import { BaseEdge, EdgeText, type Edge, type EdgeProps } from '@xyflow/react';
import type { Point } from '@/model/label-spots';
import { curvePath, edgeCurve, routePath } from './edge-labels';

/**
 * An edge of either map, with the point its label is centred at (the middle of the rectangle `edgeLabelBoxes` gives
 * it), the route the layout gave it, on the whole map, when it gave one, and its label's tooltip, when it has one: the
 * names a bundled line stands for, or every way in from outside of the workload a line from the Internet reaches.
 */
export type MapFlowEdge = Edge<{ labelAt?: Point; route?: readonly Point[]; title?: string }, 'map'>;

/**
 * A routed edge along its route, which goes around the boxes in its way; any other edge as React Flow's
 * default curve. Either way the label sits where the placement put it: at its chosen spot instead of always
 * the middle, and off the middle of its line, across it, where that keeps it clear of a namespace box's border.
 */
export function MapEdge({ sourceX, sourceY, targetX, targetY, data, markerEnd, style, label, labelStyle }: EdgeProps<MapFlowEdge>) {
  const route = data?.route;
  const path = route?.length ? routePath(route) : curvePath(edgeCurve({ x: sourceX, y: sourceY }, { x: targetX, y: targetY }));
  const at = data?.labelAt;
  if (!data?.title || !label || !at) return <BaseEdge path={path} markerEnd={markerEnd} style={style} label={label} labelX={at?.x} labelY={at?.y} labelStyle={labelStyle} />;
  // An SVG text takes its tooltip from a title element, which inside the text would join its words: it goes beside
  // the text, in the label's group, so the label reads as before and the pointer still gets the names.
  return (
    <>
      <BaseEdge path={path} markerEnd={markerEnd} style={style} />
      <EdgeText x={at.x} y={at.y} label={label} labelStyle={labelStyle}>
        <title>{data.title}</title>
      </EdgeText>
    </>
  );
}
