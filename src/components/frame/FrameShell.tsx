'use client';

import { createContext, type ReactNode, type RefObject, use, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { escapeCloses } from '@/model/escape-order';
import { DEFAULT_CHOICES, type Fold } from '@/model/layout-choices';
import { menuPress, menuShown, WIDE_MENU_QUERY } from '@/model/menu';
import { useLayoutChoices } from './choices-cookie';
import { readOpenParts } from './open-parts';

interface MenuState {
  /** Whether the menu shows its words now, at this window's width. */
  readonly shown: boolean;
  toggle(): void;
  /** Whether the phone's list of pages is open, which its disclosure shows. */
  readonly listOpen: boolean;
  /** What the phone's disclosure, or a press that leaves the page, says the list is now. */
  listToggled(open: boolean): void;
  /** The phone's Menu, which takes the focus back when Escape closes the phone's list. */
  readonly phoneMenu: RefObject<HTMLElement | null>;
}

const MenuContext = createContext<MenuState>({ shown: true, toggle: () => undefined, listOpen: false, listToggled: () => undefined, phoneMenu: { current: null } });

/** The menu's state for the two Menus, which sit inside the views column the frame holds. */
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
 * The frame, whose `data-menu` the stylesheet reads to draw the views column open or as a rail, and whose
 * `data-menu-list` it reads to open the phone's list under the bar. It holds the person's choice in its own state, so
 * the live refresh, which renders the frame again from the cookie, never undoes a fold, and a browser that refuses the
 * cookie still keeps the fold until the page is left. The phone's list is the page's own state and is never written to
 * the cookie, so every page starts on a phone with the list closed. A list left open stays open while the window
 * widens and narrows again; only a wide window's press closes it. Without scripts the phone's disclosure opens the list
 * by itself; with them, this state is the one the disclosure follows.
 */
export function FrameShell({ menu, children }: { readonly menu: Fold | 'auto'; readonly children: ReactNode }) {
  const [choice, setChoice] = useState(menu);
  const [listOpen, setListOpen] = useState(false);
  const phoneMenu = useRef<HTMLElement>(null);
  const wide = useSyncExternalStore(watchWidth, wideNow, wideOnServer);
  // Only the menu's own field is changed: the cookie's other choices belong to the legend, the drawer and the views.
  const { update } = useLayoutChoices(menu === 'auto' ? DEFAULT_CHOICES : { ...DEFAULT_CHOICES, menu });
  const toggle = useCallback(() => {
    const press = menuPress(choice, wideNow(), listOpen);
    setChoice(press.choice);
    setListOpen(press.listOpen);
    const { write } = press;
    if (write !== null) update((c) => ({ ...c, menu: write }));
  }, [choice, listOpen, update]);
  // In the bubble phase, after the dropdowns' own listener, which marks the key it used; one press closes one thing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || escapeCloses(readOpenParts(document)) !== 'menu') return;
      event.preventDefault();
      setListOpen(false);
      // The mark that let this run is written only while the window is narrow, where the phone's Menu is the one drawn.
      phoneMenu.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const state = useMemo(() => ({ shown: menuShown(choice, wide, listOpen), toggle, listOpen, listToggled: setListOpen, phoneMenu }), [choice, wide, listOpen, toggle]);
  return (
    <MenuContext value={state}>
      <div className="frame" data-menu={choice} {...(!wide && listOpen ? { 'data-menu-list': 'open' } : {})}>
        {children}
      </div>
    </MenuContext>
  );
}
