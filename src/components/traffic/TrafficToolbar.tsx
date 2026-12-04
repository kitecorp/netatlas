'use client';

import type { ReactNode } from 'react';
import { useReplaceParam } from '@/components/frame/useReplaceParam';
import { NamespacePicker, type NamespacePickerProps } from '@/components/map/NamespacePicker';
import { FullScreenButton, ToolbarFrame } from '@/components/map/room';

export interface TrafficToolbarProps {
  readonly namespaces: NamespacePickerProps['namespaces'];
  readonly compare: boolean;
  /**
   * The time the figures are measured over, in the words of a sentence, such as `the last hour`, and the Time picker, a
   * server part passed in as it renders no script of its own. Both are absent for a cluster that names no Prometheus:
   * it has no figures over any time, and the page already says it has no traffic source.
   */
  readonly phrase?: string;
  readonly time?: ReactNode;
  /** The row that says a workload is chosen, under the controls and always there, so a choice does not add a row. */
  readonly choice?: ReactNode;
  /** What starts the toolbar, before what it measures. */
  readonly start?: ReactNode;
  /** What ends the toolbar, at its right end. */
  readonly end?: ReactNode;
}

/**
 * What the traffic view measures, then full screen, the namespaces it shows, its time, the comparison toggle and the
 * row of a chosen workload. The comparison is on unless the URL says `compare=0`, so turning it on again removes the
 * parameter.
 */
export function TrafficToolbar({ namespaces, compare, phrase, time, choice, start, end }: TrafficToolbarProps) {
  const replaceParam = useReplaceParam();
  return (
    <ToolbarFrame
      start={start}
      end={end}
      after={choice}
      lead={phrase === undefined ? undefined : <p className="muted toolbar-lead">Requests measured by Istio over {phrase}, read from Prometheus</p>}
    >
      <FullScreenButton />
      <NamespacePicker namespaces={namespaces} />
      {time}
      <button type="button" className="toggle toggle-compare" aria-pressed={compare} onClick={() => replaceParam('compare', compare ? '0' : undefined)}>
        Compare with policies
      </button>
    </ToolbarFrame>
  );
}
