import type { Node } from '@xyflow/react';
import { BoxHandles } from './WorkloadNode';

export type RowsFlowNode = Node<Record<string, never>, 'rows'>;

/**
 * The dashed outline around a block of alike workloads on the Traffic map, under their boxes. The block's lines leave
 * and reach it as a box's do, so it has a box's handles. It is drawn only: its boxes say what it holds, so assistive
 * technology does not meet it, and a press on it lands on the map's ground.
 */
export function RowsOutline() {
  return (
    <>
      <BoxHandles type="target" />
      <div className="map-rows" />
      <BoxHandles type="source" />
    </>
  );
}
