'use client';

import { ReactFlow, ReactFlowProvider, type Node, type NodeProps, type NodeTypes } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useTheme } from '@/components/frame/ThemeRoot';
import { flowColourMode } from '@/model/layout-choices';
import type { ReachBox } from '@/server/reach-layout';

type ReachNodeData = { readonly box: ReachBox; readonly href: string | null };
type ReachFlowNode = Node<ReachNodeData, 'reach'>;

/** Where Skip the drawing takes the focus: the first thing after the drawing, inside the app. */
const AFTER_DRAWING = 'after-drawing';

/**
 * One box: its lines as the server counted them, each drawn whole. A box that leads to a start is a link to it, named by
 * the box's whole text: each line is a block, and a name built from them would put a space where a line breaks.
 */
function ReachNodeBox({ data }: NodeProps<ReachFlowNode>) {
  const { box, href } = data;
  const className = ['map-node', 'reach-node', box.kind === 'start' ? 'reach-start' : '', box.kind === 'more' ? 'reach-more' : ''].filter(Boolean).join(' ');
  const lines = box.lines.map((line, i) => (
    // A line can repeat in one box (two short words wrapped alike), so its place keys it.
    <span key={`${i} ${line}`} className="map-node-line">
      {line}
    </span>
  ));
  return href === null ? (
    <div className={className}>{lines}</div>
  ) : (
    <a className={className} href={href} aria-label={box.text}>
      {lines}
    </a>
  );
}

const nodeTypes: NodeTypes = { reach: ReachNodeBox };

export interface ReachDrawingProps {
  /** The id of the drawing, where a page loaded without scripts after a choice opens. */
  readonly id: string;
  /** The region's name: what the start reaches. */
  readonly name: string;
  readonly boxes: readonly ReachBox[];
  readonly width: number;
  readonly height: number;
  /** The steps shown, which a box's link keeps. */
  readonly steps: 1 | 2 | 3;
}

/**
 * What a start reaches, drawn by React Flow from boxes the server placed (`placeReach`), as the Policy map is: every box
 * has its size and place, so the server draws the whole drawing and a page with no script shows it. The canvas is as
 * large as the drawing and sits in a box that scrolls, so nothing is dragged or zoomed, and the wheel scrolls the page.
 *
 * No line joins two boxes: a column says which boxes a step reaches, not which box of the step before leads to each,
 * so a line would state a pairing netatlas did not compute. Every box after the start carries the same short lead-in
 * instead. React Flow's keys are off, since nothing here is panned, selected, deleted or zoomed: it listens on the whole
 * window, and would otherwise take Space from the page. Skip the drawing passes every link in it.
 */
export function ReachDrawing({ id, name, boxes, width, height, steps }: ReachDrawingProps) {
  const { theme } = useTheme();
  const nodes: ReachFlowNode[] = boxes.map((box) => {
    const size = { width: box.width, height: box.height };
    return {
      id: box.id,
      type: 'reach',
      position: { x: box.x, y: box.y },
      ...size,
      measured: size,
      // React Flow lets pointer events through only to nodes it can select or drag; these hold a link.
      style: { pointerEvents: 'all' },
      data: { box, href: box.start === null ? null : `?${new URLSearchParams({ from: box.start, steps: String(steps) }).toString()}` },
    };
  });
  return (
    <div className="reach-drawing" id={id}>
      <a
        className="map-skip"
        href={`#${AFTER_DRAWING}`}
        onClick={(event) => {
          event.preventDefault();
          document.getElementById(AFTER_DRAWING)?.focus();
        }}
      >
        Skip the drawing
      </a>
      <div className="reach-box" role="region" aria-label={name} tabIndex={0}>
        <ReactFlowProvider initialNodes={nodes} initialWidth={width} initialHeight={height}>
          <div style={{ width, height }}>
            <ReactFlow
              nodes={nodes}
              nodeTypes={nodeTypes}
              width={width}
              height={height}
              defaultViewport={{ x: 0, y: 0, zoom: 1 }}
              minZoom={1}
              maxZoom={1}
              colorMode={flowColourMode(theme)}
              nodesDraggable={false}
              nodesConnectable={false}
              nodesFocusable={false}
              edgesFocusable={false}
              elementsSelectable={false}
              panOnDrag={false}
              panOnScroll={false}
              zoomOnScroll={false}
              zoomOnPinch={false}
              zoomOnDoubleClick={false}
              preventScrolling={false}
              panActivationKeyCode={null}
              selectionKeyCode={null}
              multiSelectionKeyCode={null}
              deleteKeyCode={null}
              zoomActivationKeyCode={null}
              disableKeyboardA11y
              proOptions={{ hideAttribution: true }}
            />
          </div>
        </ReactFlowProvider>
      </div>
      {/* The library's credit, which React Flow draws over the canvas's corner, is hidden there and given under the
          drawing instead, as the map gives it under its own. Skip the drawing lands on its line, not on the link,
          which leaves the app: an Enter pressed out of habit there would open another site. */}
      <p id={AFTER_DRAWING} className="reach-credit" tabIndex={-1}>
        <a className="map-bar-credit" href="https://reactflow.dev" target="_blank" rel="noopener noreferrer">
          React Flow
        </a>
      </p>
    </div>
  );
}
