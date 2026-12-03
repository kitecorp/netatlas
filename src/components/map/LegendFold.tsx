'use client';

import { type ReactNode, useId, useState } from 'react';
import { useLayoutChoices } from '@/components/frame/choices-cookie';
import { type Fold, type LayoutChoices, legendOpen } from '@/model/layout-choices';
import { useRoom } from './room';

/**
 * The legend behind a `Legend` button, the first item of its row. It folds apart on the page and in full screen, each
 * place remembered in the layout cookie: open on the page and folded in full screen until the person chooses, so in
 * full screen the map has the window. Each place is held here as well, so the live refresh, which renders the page
 * again from the cookie, never undoes a fold, and a browser that refuses the cookie keeps it until the page is left.
 */
export function LegendFold({ choices, children }: { readonly choices: LayoutChoices; readonly children: ReactNode }) {
  const { full } = useRoom();
  const { update } = useLayoutChoices(choices);
  const [folds, setFolds] = useState<Pick<LayoutChoices, 'legend' | 'legendFull'>>({ legend: choices.legend, legendFull: choices.legendFull });
  const open = legendOpen({ ...choices, ...folds }, full);
  const id = useId();
  const toggle = () => {
    const key = full ? 'legendFull' : 'legend';
    const next: Fold = open ? 'collapsed' : 'expanded';
    setFolds((f) => ({ ...f, [key]: next }));
    update((c) => ({ ...c, [key]: next }));
  };
  return (
    <div className="legend-fold">
      <button type="button" className="legend-toggle" aria-expanded={open} aria-controls={id} onClick={toggle}>
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="chevron">
          <path d="M2.5 4.5 L6 8 L9.5 4.5" />
        </svg>
        Legend
      </button>
      <div id={id} className="legend-body" hidden={!open}>
        {children}
      </div>
    </div>
  );
}
