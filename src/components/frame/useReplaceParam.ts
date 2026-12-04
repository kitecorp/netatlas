'use client';

import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { replacedAddress } from './replaced-address';

type WriteParam = (key: string, value: string | undefined) => void;

/**
 * Writes one parameter of the page's URL (or removes it, given undefined) and keeps the others and the fragment
 * (`replacedAddress`): the server renders the page again from the URL, and a link keeps the choice. `scroll: false`
 * leaves the page where it is. The function is the same on every render, so an effect that holds it is not undone and
 * done again each time the page renders.
 */
function useWriteParam(how: 'replace' | 'push'): WriteParam {
  const router = useRouter();
  return useCallback((key, value) => router[how](replacedAddress(window.location, key, value), { scroll: false }), [router, how]);
}

/** For a toggle or a typed search: the history gains no entry per change. */
export const useReplaceParam = (): WriteParam => useWriteParam('replace');

/** For a change a person may want to step back from, as Back undoes the choice of a box: one entry of history each. */
export const usePushParam = (): WriteParam => useWriteParam('push');
