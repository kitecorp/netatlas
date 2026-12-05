'use client';

import { useEffect, useRef } from 'react';
import { useMenu } from './FrameShell';

/** The double chevron both Menus draw; the stylesheet turns it to point where a press takes the menu. */
const CHEVRONS = (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 16 16" className="icon-stroke menu-icon">
    <path d="M8.25 3.75 L4 8 L8.25 12.25 M12.75 3.75 L8.5 8 L12.75 12.25" />
  </svg>
);

/** A press that opens a new tab or window leaves this page, and its list, as they are. */
const opensElsewhere = (event: MouseEvent) => event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/**
 * In the rail the views column is 64 px wide and scrolls on its own, so a picker's list cannot open inside it: the
 * stylesheet fixes the list to the window, and this places it beside its summary, over the page. Anywhere else the
 * list keeps its place under the summary, so any place written earlier is removed.
 */
function placeLists(nav: HTMLElement): void {
  for (const picker of nav.querySelectorAll<HTMLDetailsElement>('details')) {
    const list = picker.querySelector<HTMLElement>('.picker-menu');
    const summary = picker.querySelector('summary');
    if (!list || !summary) continue;
    if (picker.open && getComputedStyle(list).position === 'fixed') {
      const at = summary.getBoundingClientRect();
      list.style.left = `${Math.round(at.right + 8)}px`;
      list.style.top = `${Math.round(at.top)}px`;
    } else {
      list.style.removeProperty('left');
      list.style.removeProperty('top');
    }
  }
}

/**
 * The two Menus; the stylesheet draws one at a width, so only that one is in the accessibility tree.
 *
 * From 784 px up, the button that folds the views column away and brings it back. Its name stays `Menu` in both states;
 * the tooltip says what a press does. The double chevron points where the menu goes: left to fold it into a rail, right
 * to bring it back. A press closes an open picker in the column, whose list would otherwise hang out of the narrower
 * column; the focus stays on the button, which does not move in the DOM.
 *
 * Below it, the phone's Menu: a disclosure whose summary opens and closes the list of pages under the bar. It is a
 * disclosure so that the browser opens it by itself when the page's scripts fail to load, and the page can still be left
 * by its menu; the stylesheet shows the list while it is open. It shows the word, since a phone has no tooltip, and its
 * chevrons point down to open the list and up to close it. With scripts, the frame's state is the one truth: the
 * disclosure's toggle writes it, and a close from elsewhere (Escape, a page's link, the wide window's press) is written
 * back to the disclosure here, after hydration, so the server's markup and the first render agree.
 */
export function MenuToggle({ controls }: { readonly controls: string }) {
  const { shown, toggle, listOpen, listToggled, phoneMenu } = useMenu();
  const disclosure = useRef<HTMLDetailsElement>(null);
  // The list's state last written to the disclosure or read from it; null until the page's script first runs.
  const synced = useRef<boolean | null>(null);
  useEffect(() => {
    const details = disclosure.current;
    if (!details) return;
    if (synced.current === null) {
      // A press before the script ran opened the disclosure with no one to tell; the state takes it rather than undo it.
      synced.current = listOpen;
      if (details.open !== listOpen) listToggled(details.open);
      return;
    }
    // Only a change of the state is written: a second run with the same state, as React's development checks make,
    // must not close a disclosure the state has yet to take.
    if (synced.current === listOpen) return;
    synced.current = listOpen;
    if (details.open !== listOpen) details.open = listOpen;
  }, [listOpen, listToggled]);
  useEffect(() => {
    const nav = document.getElementById(controls);
    if (!nav) return;
    const place = () => placeLists(nav);
    // A page's link loads its page; the list closes at once, so the page left, and kept by the browser for Back, shows
    // its page and not the list.
    const leave = (event: MouseEvent) => {
      if (!opensElsewhere(event) && event.target instanceof Element && event.target.closest('.nav-list a')) listToggled(false);
    };
    // A details element's toggle event does not bubble, so the column catches it on its way down.
    nav.addEventListener('toggle', place, true);
    nav.addEventListener('scroll', place);
    nav.addEventListener('click', leave);
    window.addEventListener('resize', place);
    return () => {
      nav.removeEventListener('toggle', place, true);
      nav.removeEventListener('scroll', place);
      nav.removeEventListener('click', leave);
      window.removeEventListener('resize', place);
    };
  }, [controls, listToggled]);
  const press = () => {
    for (const picker of document.getElementById(controls)?.querySelectorAll<HTMLDetailsElement>('details.picker[open]') ?? []) picker.open = false;
    toggle();
  };
  return (
    <>
      <button type="button" className="menu-toggle" aria-label="Menu" aria-expanded={shown} aria-controls={controls} title={shown ? 'Hide the menu' : 'Show the menu'} onClick={press}>
        {CHEVRONS}
        <span className="menu-word">Menu</span>
      </button>
      {/* The browser opens it before hydration when a press comes first, so its `open` may differ from the server's. */}
      <details ref={disclosure} className="menu-disclosure" onToggle={(event) => listToggled(event.currentTarget.open)} suppressHydrationWarning>
        <summary ref={phoneMenu} className="menu-toggle" title={listOpen ? 'Hide the menu' : 'Show the menu'}>
          {CHEVRONS}
          <span className="menu-word">Menu</span>
        </summary>
      </details>
    </>
  );
}
