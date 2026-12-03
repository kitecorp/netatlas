'use client';

import type { ReactNode } from 'react';
import { useReplaceParam } from '@/components/frame/useReplaceParam';
import { NamespacePicker, type NamespacePickerProps } from '@/components/map/NamespacePicker';
import { FullScreenButton, ToolbarFrame } from '@/components/map/room';

export interface TrafficToolbarProps {
  readonly namespaces: NamespacePickerProps['namespaces'];
  readonly compare: boolean;
  /** What starts the toolbar, before what it measures. */
  readonly start?: ReactNode;
  /** What ends the toolbar, at its right end. */
  readonly end?: ReactNode;
}

/**
 * What the traffic view measures, then full screen, the namespaces it shows, its window and the comparison toggle. The
 * window is fixed, so it is text, not a picker. The comparison is on unless the URL says `compare=0`, so turning it on
 * again removes the parameter.
 */
export function TrafficToolbar({ namespaces, compare, start, end }: TrafficToolbarProps) {
  const replaceParam = useReplaceParam();
  return (
    <ToolbarFrame start={start} end={end} lead={<p className="muted toolbar-lead">Requests measured by Istio, read from Prometheus</p>}>
      <FullScreenButton />
      <NamespacePicker namespaces={namespaces} />
      <span className="toolbar-text">Last 5 minutes</span>
      <button type="button" className="toggle toggle-compare" aria-pressed={compare} onClick={() => replaceParam('compare', compare ? '0' : undefined)}>
        Compare with policies
      </button>
    </ToolbarFrame>
  );
}
