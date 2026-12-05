'use client';

import { useEffect } from 'react';
import { useMenu } from './FrameShell';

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
 * The button that folds the views column away and brings it back, and on a phone opens and closes the list of pages
 * under the bar. Its name stays `Menu` in both states; the tooltip says what a press does. The phone's bar also shows
 * the word, since a phone has no tooltip and the bar has room for it; the column and the rail keep the icon alone. The
 * double chevron points where the menu goes: left to fold it into a rail, right to bring it back, and down to open the
 * phone's list, up to close it. A press closes an open picker in the column, whose list would otherwise hang out of the
 * narrower column; the focus stays on the button, which does not move in the DOM.
 */
export function MenuToggle({ controls }: { readonly controls: string }) {
  const { shown, toggle, button } = useMenu();
  useEffect(() => {
    const nav = document.getElementById(controls);
    if (!nav) return;
    const place = () => placeLists(nav);
    // A details element's toggle event does not bubble, so the column catches it on its way down.
    nav.addEventListener('toggle', place, true);
    nav.addEventListener('scroll', place);
    window.addEventListener('resize', place);
    return () => {
      nav.removeEventListener('toggle', place, true);
      nav.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
    };
  }, [controls]);
  const press = () => {
    for (const picker of document.getElementById(controls)?.querySelectorAll<HTMLDetailsElement>('details[open]') ?? []) picker.open = false;
    toggle();
  };
  return (
    <button ref={button} type="button" className="menu-toggle" aria-label="Menu" aria-expanded={shown} aria-controls={controls} title={shown ? 'Hide the menu' : 'Show the menu'} onClick={press}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 16 16" className="icon-stroke menu-icon">
        <path d="M8.25 3.75 L4 8 L8.25 12.25 M12.75 3.75 L8.5 8 L12.75 12.25" />
      </svg>
      <span className="menu-word">Menu</span>
    </button>
  );
}
