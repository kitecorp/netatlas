'use client';

import type { ReactNode } from 'react';
import { ChoicePicker } from '@/components/frame/ChoicePicker';
import { useReplaceParam } from '@/components/frame/useReplaceParam';
import type { Flow, FlowOptions } from '@/model/flow';
import { LINE_KINDS, type LineKind, linesSummary, showAfter } from '@/model/line-kinds';
import { NamespacePicker, type NamespacePickerProps } from './NamespacePicker';
import { FullScreenButton, ToolbarFrame } from './room';

export interface MapToolbarProps {
  readonly counts: Flow['counts'];
  readonly namespaces: NamespacePickerProps['namespaces'];
  readonly show: FlowOptions['show'];
  /** The kinds of line the cluster can have, which the Lines dropdown lists (`listedKinds`). */
  readonly listed: readonly LineKind[];
  /** What starts the toolbar, before the counts. */
  readonly start?: ReactNode;
  /** What ends the toolbar, at its right end. */
  readonly end?: ReactNode;
}

/**
 * Which kinds of line the map draws, as a dropdown built as Namespaces is: a disclosure that a press outside it and
 * Escape close, holding one checkbox per kind the cluster can have, each with its line drawn beside its name. A change
 * is written to the URL (`show`), so the server draws the map again and a link keeps it; the checkbox keeps its place,
 * so the focus and the open dropdown stay.
 */
function LinesPicker({ show, listed }: { readonly show: FlowOptions['show']; readonly listed: readonly LineKind[] }) {
  const replaceParam = useReplaceParam();
  return (
    <ChoicePicker summary={linesSummary(show, listed)} legend="Lines">
      {LINE_KINDS.filter((k) => listed.includes(k.kind)).map((k) => (
        <label key={k.kind} className="picker-check">
          <input type="checkbox" checked={show[k.kind]} onChange={() => replaceParam('show', showAfter(show, listed, k.kind))} />
          <svg aria-hidden="true" width="28" height="8" viewBox="0 0 28 8" className={`line-${k.kind}`}>
            <path d="M1 4 L27 4" />
          </svg>
          {k.label}
        </label>
      ))}
    </ChoicePicker>
  );
}

/**
 * The counts of what the map shows, then full screen, the namespaces it shows, and which lines it draws. Each choice is
 * written to the URL (`ns`, `show`), so the server draws the map again and a link keeps it; the other parameters stay as
 * they are.
 */
export function MapToolbar({ counts, namespaces, show, listed, start, end }: MapToolbarProps) {
  return (
    <ToolbarFrame
      start={start}
      end={end}
      lead={
        <div className="map-counts toolbar-lead">
          <span>
            <b>{counts.workloads}</b> {counts.workloads === 1 ? 'workload' : 'workloads'}
          </span>
          <span>
            <b>{counts.policies}</b> {counts.policies === 1 ? 'policy' : 'policies'}
          </span>
          <span>
            <b className="open-text">{counts.open}</b> {counts.open === 1 ? 'open workload' : 'open workloads'}
          </span>
        </div>
      }
    >
      <FullScreenButton />
      <NamespacePicker namespaces={namespaces} />
      <LinesPicker show={show} listed={listed} />
    </ToolbarFrame>
  );
}
