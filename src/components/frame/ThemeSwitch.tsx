'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { type MouseEvent, type ReactNode, useId } from 'react';
import type { Theme } from '@/model/layout-choices';
import { useTheme } from './ThemeRoot';

/** The themes in the order the switch shows them, each with the word the page says. */
const NAMES: Readonly<Record<Theme, string>> = { dark: 'Dark', white: 'White' };
const THEMES = Object.keys(NAMES) as Theme[];
const OTHER: Readonly<Record<Theme, Theme>> = { dark: 'white', white: 'dark' };

/** The folded menu's drawing of the theme in use, drawn as the views' icons are; it takes the text's colour. */
const ICONS: Readonly<Record<Theme, ReactNode>> = {
  // A crescent moon.
  dark: <path d="M13 9.75 A5.5 5.5 0 1 1 6.25 3 A4.5 4.5 0 0 0 13 9.75 Z" />,
  // A sun and its rays.
  white: (
    <>
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 1.5 V2.75 M8 13.25 V14.5 M1.5 8 H2.75 M13.25 8 H14.5 M3.4 3.4 L4.3 4.3 M11.7 11.7 L12.6 12.6 M3.4 12.6 L4.3 11.7 M11.7 4.3 L12.6 3.4" />
    </>
  ),
};

/**
 * Theme, Dark or White, at the menu's foot: the View switch's look under the menu's own group label. It is a form, so
 * a page that runs no script changes the theme too: a choice posts to /api/theme, which writes the cookie and sends
 * the person back to this address. With scripts the page changes at once instead, with no request: the focus stays on
 * the button and the pressed state moves, as on the View switch, and that state is what a screen reader reads.
 *
 * Dark and White do not fit the folded menu's 44 px, so there the form shows one square instead, the theme in use
 * drawn on it, which switches to the other; its name says both. The stylesheet shows one form or the other, and the
 * one it does not show is out of the Tab order and of what a screen reader meets.
 */
export function ThemeSwitch() {
  const { theme, choose } = useTheme();
  const labelId = useId();
  // Every page renders per request, so the server's first render has the query too and the form's address is right
  // where no script runs.
  const path = usePathname();
  const query = useSearchParams().toString();
  const back = query === '' ? path : `${path}?${query}`;
  const press = (next: Theme) => (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    choose(next);
  };
  const other = OTHER[theme];
  const toggleName = `Theme: ${NAMES[theme]}. Switch to ${NAMES[other]}`;
  return (
    <form className="theme-switch" method="post" action="/api/theme">
      <input type="hidden" name="back" value={back} />
      <div className="theme-choices" role="group" aria-labelledby={labelId}>
        <span className="nav-label" id={labelId}>
          Theme
        </span>
        <div className="view-switch">
          {THEMES.map((t) => (
            <button key={t} type="submit" name="theme" value={t} className="view-button" aria-pressed={theme === t} onClick={press(t)}>
              {NAMES[t]}
            </button>
          ))}
        </div>
      </div>
      {/* Its tooltip is its name, as every other square of the folded menu has one. */}
      <button type="submit" name="theme" value={other} className="theme-toggle" aria-label={toggleName} title={toggleName} onClick={press(other)}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" className="icon-stroke">
          {ICONS[theme]}
        </svg>
      </button>
    </form>
  );
}
