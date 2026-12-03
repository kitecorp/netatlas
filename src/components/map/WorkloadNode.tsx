'use client';

import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import type { FlowEdge } from '@/model/flow';
import { WorkloadBox, type WorkloadBoxData } from './WorkloadBox';

export type WorkloadNodeData = WorkloadBoxData;

export type WorkloadFlowNode = Node<WorkloadNodeData, 'workload' | 'outside'>;

/**
 * Calls leave a box from its bottom edge and arrive at its top edge (the map is laid out top to bottom).
 * Each edge has one handle per kind of policy, along the box's width a quarter of its 176 px each side of
 * the middle, so a call both kinds allow is drawn as two parallel lines 88 px apart: their labels, at the
 * same height side by side, stay apart up to 88 px wide each (`TCP 8080` takes 66). The traffic view draws
 * one edge per pair, so its handle is the middle; a call Kubescape saw, which only the Policy map draws, takes
 * the middle there too, between the two kinds of policy.
 */
export const HANDLE_OFFSET: Readonly<Record<FlowEdge['kind'], number>> = { networkpolicy: -44, istio: 44, traffic: 0, observed: 0 };
export const EDGE_KINDS: readonly FlowEdge['kind'][] = ['networkpolicy', 'istio', 'traffic', 'observed'];

/** A workload's box, or the Internet's, on the map: the box between the handles its lines arrive at and leave from. */
export function WorkloadNode({ id, data, type }: NodeProps<WorkloadFlowNode>) {
  return (
    <>
      {EDGE_KINDS.map((k) => (
        <Handle key={k} id={`target-${k}`} type="target" position={Position.Top} isConnectable={false} className="map-handle" style={{ left: `calc(50% + ${HANDLE_OFFSET[k]}px)` }} />
      ))}
      <WorkloadBox id={id} outside={type === 'outside'} data={data} />
      {EDGE_KINDS.map((k) => (
        <Handle key={k} id={`source-${k}`} type="source" position={Position.Bottom} isConnectable={false} className="map-handle" style={{ left: `calc(50% + ${HANDLE_OFFSET[k]}px)` }} />
      ))}
    </>
  );
}
