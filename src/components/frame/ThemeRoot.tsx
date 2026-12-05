'use client';

import { createContext, type ReactNode, use, useCallback, useMemo, useState } from 'react';
import { updateChoices } from '@/components/frame/choices-cookie';
import { type Theme, withTheme } from '@/model/layout-choices';

interface ThemeState {
  readonly theme: Theme;
  choose(next: Theme): void;
}

// No default value: every page is under the root layout, which holds ThemeRoot, so a component that finds none is
// wired wrong, and a quiet Dark would hide that.
const ThemeContext = createContext<ThemeState | null>(null);

/**
 * The theme for the client components that follow it (the switch, and React Flow in the maps and in Reach). The server
 * already wrote the theme on the page's html from the layout cookie, so `initial` is what the first paint shows.
 */
export function ThemeRoot({ initial, children }: { readonly initial: Theme; readonly children: ReactNode }) {
  const [theme, setTheme] = useState(initial);
  // The theme the server last drew the page in. A refresh from the server after the theme changed in another tab
  // writes the new theme on the html, so the switch and React Flow take it too. It is compared while rendering, as
  // React adjusts state to a changed prop, so nothing paints in the old theme first. A choice made here sets only the
  // theme and shows at once; the server's next refresh then brings the same theme.
  const [drawn, setDrawn] = useState(initial);
  if (initial !== drawn) {
    setDrawn(initial);
    setTheme(initial);
  }
  const choose = useCallback((next: Theme) => {
    // The cookie first, from its value at this moment, so the menu's, the legend's and the drawer's choices stay. Where
    // the browser refuses the cookie the page still changes, and the next page opens in Dark.
    updateChoices((c) => withTheme(c, next));
    document.documentElement.dataset.theme = next;
    setTheme(next);
  }, []);
  const value = useMemo(() => ({ theme, choose }), [theme, choose]);
  return <ThemeContext value={value}>{children}</ThemeContext>;
}

/** The page's theme and the way to change it: the cookie first, then the page's attribute. */
export function useTheme(): ThemeState {
  const state = use(ThemeContext);
  if (state === null) throw new Error('useTheme needs ThemeRoot above it');
  return state;
}
