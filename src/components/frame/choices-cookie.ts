'use client';

import { useCallback, useRef, useState } from 'react';
import { COOKIE, cookieLine, type LayoutChoices, parseChoices, writeChoices } from '@/model/layout-choices';

/**
 * The layout cookie's value as the server reads it, or undefined where the browser holds none. Next decodes a cookie's
 * value once before the server parses it, and drops a value it cannot decode, so the browser does the same here: both
 * sides then see the same choices.
 */
function cookieValue(): string | undefined {
  let value: string | undefined;
  for (const pair of document.cookie.split(/; */)) {
    if (!pair.startsWith(`${COOKIE}=`)) continue;
    try {
      value = decodeURIComponent(pair.slice(COOKIE.length + 1));
    } catch {
      // A value the server drops reads as no choice made: the page it renders shows the defaults.
      value = '';
    }
  }
  return value;
}

function written(next: LayoutChoices): LayoutChoices {
  document.cookie = cookieLine(writeChoices(next), window.location.protocol === 'https:');
  return next;
}

/**
 * Changes the choices the cookie holds and writes them back. It starts from the cookie as it is now, not from a copy
 * a component took earlier, so a change made through another component on the page is kept.
 */
export function updateChoices(change: (c: LayoutChoices) => LayoutChoices): LayoutChoices {
  return written(change(parseChoices(cookieValue())));
}

/**
 * The choices for a client component, starting from what the server read. Each update starts from the cookie as it is
 * at that moment, because the menu, the legend and the drawer each hold this hook and one must not undo another's
 * change. Where the browser refuses the cookie, it cannot be read back, so the update starts from this hook's own
 * choices instead: each choice then holds until the page is left, and a reload gives the defaults.
 */
export function useLayoutChoices(initial: LayoutChoices): { readonly choices: LayoutChoices; update(change: (c: LayoutChoices) => LayoutChoices): void } {
  const [choices, setChoices] = useState(initial);
  // The latest choices, read when an update runs: a state updater may run twice, and a change such as a toggle must
  // be applied and written once.
  const own = useRef(initial);
  const update = useCallback((change: (c: LayoutChoices) => LayoutChoices) => {
    const now = cookieValue();
    const next = written(change(now === undefined ? own.current : parseChoices(now)));
    own.current = next;
    setChoices(next);
  }, []);
  return { choices, update };
}
