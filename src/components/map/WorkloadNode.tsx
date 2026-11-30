'use client';

import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import Link from 'next/link';
import { boxText, VULNERABLE_MARK, VULNERABLE_TITLE, type FlowEdge } from '@/model/flow';

export type WorkloadNodeData = {
  label: string;
  sub: string;
  tone: 'normal' | 'open';
  marks: readonly string[];
  /** Where choosing it leads: the same map with the side panel open on it. Absent on the traffic view, whose nodes open nothing. */
  href?: string;
  selected: boolean;
  highlighted: boolean;
};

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

/** A workload's box, or the Internet's: its name, what covers it, the marks of what it leaves open (rules with no peers, sides no policy restricts), and whether it is open and vulnerable. */
export function WorkloadNode({ data, type }: NodeProps<WorkloadFlowNode>) {
  const className = ['map-node', `map-node-${type === 'outside' ? 'outside' : data.tone}`, data.selected ? 'map-node-selected' : '', data.highlighted ? 'map-node-match' : '']
    .filter(Boolean)
    .join(' ');
  // The server sized the box for these lines (boxLines), so the box draws them as given, none of them wrapping.
  const text = boxText(data);
  // Each drawn line is a block, so the text a screen reader builds from them puts a space where a line breaks
  // (`local-path- provisioner`). The box gives its whole text once for assistive technology and hides the drawn lines
  // from it, so a link is named by that text too.
  const body = (
    <>
      <b title={data.label} aria-hidden="true">
        <TextLines lines={text.name} />
      </b>
      <span className="map-node-sub" aria-hidden="true">
        <TextLines lines={text.sub} />
      </span>
      {data.marks.map((m, i) => (
        <span key={m} aria-hidden="true" {...(m === VULNERABLE_MARK ? { className: 'map-node-mark map-node-mark-vulnerable', title: VULNERABLE_TITLE } : { className: 'map-node-mark' })}>
          <TextLines lines={text.marks[i] ?? []} />
        </span>
      ))}
      <span className="visually-hidden">{[data.label, data.sub, ...data.marks].join(' ')}</span>
    </>
  );
  return (
    <>
      {EDGE_KINDS.map((k) => (
        <Handle key={k} id={`target-${k}`} type="target" position={Position.Top} isConnectable={false} className="map-handle" style={{ left: `calc(50% + ${HANDLE_OFFSET[k]}px)` }} />
      ))}
      {data.href ? (
        <Link href={data.href} scroll={false} className={className} aria-current={data.selected ? 'true' : undefined}>
          {body}
        </Link>
      ) : (
        <div className={className}>{body}</div>
      )}
      {EDGE_KINDS.map((k) => (
        <Handle key={k} id={`source-${k}`} type="source" position={Position.Bottom} isConnectable={false} className="map-handle" style={{ left: `calc(50% + ${HANDLE_OFFSET[k]}px)` }} />
      ))}
    </>
  );
}

/** A text on the lines boxText gives it, each a block of its own that does not wrap. Two lines may hold the same text, so each is keyed by its place. */
function TextLines({ lines }: { readonly lines: readonly string[] }) {
  return lines.map((line, i) => (
    <span key={i} className="map-node-line">
      {line}
    </span>
  ));
}
