'use client';

import { useEffect, useRef } from 'react';
import { useReplaceParam } from './useReplaceParam';

/** Typing waits this long for the next key before the page asks the server again. */
const SEARCH_WAIT_MS = 250;

/**
 * The search, in the header or in a part of the page. It is the `q` parameter of the URL, so the server filters what
 * it renders and a link keeps it; the other parameters and the fragment stay as they are.
 */
export function SearchBox({ value, placeholder }: { value: string; placeholder: string }) {
  const replaceParam = useReplaceParam();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onSearch = (text: string) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => replaceParam('q', text.trim() || undefined), SEARCH_WAIT_MS);
  };
  return (
    <label className="search">
      Search <input type="search" defaultValue={value} placeholder={placeholder} onChange={(e) => onSearch(e.target.value)} />
    </label>
  );
}
