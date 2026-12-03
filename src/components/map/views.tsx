'use client';

import { createContext, type ReactNode, use, useCallback, useMemo, useState } from 'react';
import { updateChoices } from '@/components/frame/choices-cookie';
import { type MapView, withView } from '@/model/layout-choices';

interface Views {
  readonly view: MapView;
  choose(view: MapView): void;
}

// Outside MapViews there is one view, the Map, and nothing to switch.
const ViewsContext = createContext<Views>({ view: 'map', choose: () => undefined });

/**
 * The view a cluster's map is shown in, for the switch in the toolbar and the two panes under it. It renders no element
 * of its own, so the toolbar, the hint and the legend stay the room's own children. The view is held from the first
 * render: the live refresh brings a new `start` whenever the lines come or go, and the view never changes under the
 * person; only a press on the switch changes it, and that press is remembered for this cluster.
 */
export function MapViews({ cluster, start, children }: { readonly cluster: string; readonly start: MapView; readonly children: ReactNode }) {
  const [view, setView] = useState(start);
  const choose = useCallback(
    (next: MapView) => {
      setView(next);
      updateChoices((c) => withView(c, cluster, next));
    },
    [cluster],
  );
  const value = useMemo(() => ({ view, choose }), [view, choose]);
  return <ViewsContext value={value}>{children}</ViewsContext>;
}

/** Two boxes and a line: the drawn map. */
const MAP_ICON = (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
    <rect x="1.75" y="1.75" width="5" height="3.5" rx="1" />
    <rect x="9.25" y="10.75" width="5" height="3.5" rx="1" />
    <path d="M4.25 5.25 V8 H11.75 V10.75" />
  </svg>
);

/** Four squares: the tiles. */
const GRID_ICON = (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
    <rect x="1.75" y="1.75" width="5" height="5" rx="1" />
    <rect x="9.25" y="1.75" width="5" height="5" rx="1" />
    <rect x="1.75" y="9.25" width="5" height="5" rx="1" />
    <rect x="9.25" y="9.25" width="5" height="5" rx="1" />
  </svg>
);

const VIEWS: readonly { readonly view: MapView; readonly name: string; readonly icon: ReactNode }[] = [
  { view: 'map', name: 'Map', icon: MAP_ICON },
  { view: 'grid', name: 'Grid', icon: GRID_ICON },
];

/**
 * The toolbar's first control: `Map` and `Grid`, the one shown pressed. Each is its own stop for Tab, and Enter or Space
 * shows its view with the focus kept on it, since the button stays where it is.
 */
export function ViewSwitch() {
  const { view, choose } = use(ViewsContext);
  return (
    <div className="view-switch" role="group" aria-label="View">
      {VIEWS.map((v) => (
        <button key={v.view} type="button" className="view-button" aria-pressed={view === v.view} title={v.name} onClick={() => choose(v.view)}>
          {v.icon}
          {v.name}
        </button>
      ))}
    </div>
  );
}

/**
 * One view's part of the room. Both are on the page from the server on, the one not shown `hidden`, so the first paint
 * is already the right view, and the hidden one is out of the way of Tab and of assistive technology.
 */
export function ViewPane({ view, children }: { readonly view: MapView; readonly children: ReactNode }) {
  const shown = use(ViewsContext).view === view;
  return (
    <div className="view-pane" hidden={!shown}>
      {children}
    </div>
  );
}
