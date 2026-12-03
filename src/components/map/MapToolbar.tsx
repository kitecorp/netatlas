'use client';

import type { ReactNode } from 'react';
import { useReplaceParam } from '@/components/frame/useReplaceParam';
import type { Flow, FlowOptions } from '@/model/flow';
import { NamespacePicker, type NamespacePickerProps } from './NamespacePicker';
import { FullScreenButton, ToolbarFrame } from './room';

export interface MapToolbarProps {
  readonly counts: Flow['counts'];
  readonly namespaces: NamespacePickerProps['namespaces'];
  readonly show: FlowOptions['show'];
  /** What starts the toolbar, before the counts. */
  readonly start?: ReactNode;
  /** What ends the toolbar, at its right end. */
  readonly end?: ReactNode;
}

const KINDS = [
  { kind: 'networkpolicy', label: 'NetworkPolicy' },
  { kind: 'istio', label: 'Istio' },
  { kind: 'observed', label: 'Kubescape saw' },
] as const;

/**
 * The counts of what the map shows, then full screen, the namespaces it shows, and which lines it draws: each kind of
 * policy, and what Kubescape saw. Each choice of lines is written to the URL (`ns`, `show`), so the server draws the map
 * again and a link keeps it; the other parameters stay as they are. A kind's name is also its tooltip, because a short
 * window and full screen show its line alone.
 */
export function MapToolbar({ counts, namespaces, show, start, end }: MapToolbarProps) {
  const replaceParam = useReplaceParam();
  const toggleKind = (kind: keyof typeof show) => replaceParam('show', KINDS.filter((k) => (k.kind === kind ? !show[k.kind] : show[k.kind])).map((k) => k.kind).join(','));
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
      {KINDS.map((k) => (
        <button key={k.kind} type="button" className={`toggle toggle-${k.kind}`} aria-pressed={show[k.kind]} title={k.label} onClick={() => toggleKind(k.kind)}>
          <svg aria-hidden="true" width="24" height="8" viewBox="0 0 24 8" className={`line-${k.kind}`}>
            <path d="M1 4 L23 4" />
          </svg>
          <span className="toggle-name">{k.label}</span>
        </button>
      ))}
    </ToolbarFrame>
  );
}
