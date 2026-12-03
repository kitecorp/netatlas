'use client';

import { createContext, type ReactNode, use, useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { DEFAULT_CHOICES, type Fold } from '@/model/layout-choices';
import { menuShown, WIDE_MENU_QUERY } from '@/model/menu';
import { useLayoutChoices } from './choices-cookie';

interface MenuState {
  /** Whether the menu shows its words now, at this window's width. */
  readonly shown: boolean;
  toggle(): void;
}

const MenuContext = createContext<MenuState>({ shown: true, toggle: () => undefined });

/** The menu's state for the Menu button, which sits inside the views column the frame holds. */
export const useMenu = (): MenuState => use(MenuContext);

function watchWidth(changed: () => void): () => void {
  const query = window.matchMedia(WIDE_MENU_QUERY);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}

const wideNow = () => window.matchMedia(WIDE_MENU_QUERY).matches;

/**
 * The server cannot know the window's width, so it renders the Menu button as on a wide window; the stylesheet draws
 * the right layout from the first paint, and the button's state follows once the script runs.
 */
const wideOnServer = () => true;

/**
 * The frame, whose `data-menu` the stylesheet reads to draw the views column open, as a rail or as a phone's bar. It
 * holds the person's choice in its own state, so the live refresh, which renders the frame again from the cookie,
 * never undoes a fold, and a browser that refuses the cookie still keeps the fold until the page is left.
 */
export function FrameShell({ menu, children }: { readonly menu: Fold | 'auto'; readonly children: ReactNode }) {
  const [choice, setChoice] = useState(menu);
  const wide = useSyncExternalStore(watchWidth, wideNow, wideOnServer);
  // Only the menu's own field is changed: the cookie's other choices belong to the legend, the drawer and the views.
  const { update } = useLayoutChoices(menu === 'auto' ? DEFAULT_CHOICES : { ...DEFAULT_CHOICES, menu });
  const toggle = useCallback(() => {
    const next: Fold = menuShown(choice, wideNow()) ? 'collapsed' : 'expanded';
    setChoice(next);
    update((c) => ({ ...c, menu: next }));
  }, [choice, update]);
  const state = useMemo(() => ({ shown: menuShown(choice, wide), toggle }), [choice, wide, toggle]);
  return (
    <MenuContext value={state}>
      <div className="frame" data-menu={choice}>
        {children}
      </div>
    </MenuContext>
  );
}
