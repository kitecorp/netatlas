'use client';

import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import type { FlowEdge } from '@/model/flow';
import { WorkloadBox, type WorkloadBoxData } from './WorkloadBox';

export type WorkloadNodeData = WorkloadBoxData;

export type WorkloadFlowNode = Node<WorkloadNodeData, 'workload' | 'outside'>;

/**
 * Calls leave a box from its bottom edge and arrive at its top edge (the map is laid out top to bottom).
 * Each edge has one handle per kind of policy along the box's 176 px, so a call two kinds allow is drawn as
 * parallel lines, never one on top of the other. A NetworkPolicy and an Istio policy sit a quarter of the
 * width each side of the middle, 88 px apart: their labels, at the same height side by side, stay apart up to
 * 88 px wide each (`TCP 8080` takes 66). Cilium's sits 22 px in from the right edge, 110 px from the
 * NetworkPolicy's, since a call both network kinds allow is the pair a Cilium cluster draws most; beside
 * Istio's, 22 px away, the label placement keeps the two labels apart. The traffic view draws one edge per
 * pair, so its handle is the middle; a call Kubescape saw, which only the Policy map draws, takes the middle
 * there too, between the kinds of policy. A line from the Internet to what a way in reaches takes the mirror of
 * Cilium's, 22 px in from the left edge, so it never lies on a policy's line or a line Kubescape saw to the Internet.
 */
export const HANDLE_OFFSET: Readonly<Record<FlowEdge['kind'], number>> = { networkpolicy: -44, cilium: 66, istio: 44, traffic: 0, observed: 0, 'ways-in': -66 };
export const EDGE_KINDS: readonly FlowEdge['kind'][] = ['networkpolicy', 'cilium', 'istio', 'traffic', 'observed', 'ways-in'];

/** The handles along one edge of a box: where its lines arrive (`target`, the top) or leave (`source`, the bottom). */
export function BoxHandles({ type }: { readonly type: 'target' | 'source' }) {
  return EDGE_KINDS.map((k) => (
    <Handle
      key={k}
      id={`${type}-${k}`}
      type={type}
      position={type === 'target' ? Position.Top : Position.Bottom}
      isConnectable={false}
      className="map-handle"
      style={{ left: `calc(50% + ${HANDLE_OFFSET[k]}px)` }}
    />
  ));
}

/** A workload's box, or the Internet's, on the map: the box between the handles its lines arrive at and leave from. */
export function WorkloadNode({ id, data, type }: NodeProps<WorkloadFlowNode>) {
  return (
    <>
      <BoxHandles type="target" />
      <WorkloadBox id={id} outside={type === 'outside'} data={data} />
      <BoxHandles type="source" />
    </>
  );
}
