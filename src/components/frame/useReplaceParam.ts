'use client';

import { useRouter } from 'next/navigation';
import { replacedAddress } from './replaced-address';

/**
 * Writes one parameter of the page's URL (or removes it, given undefined) and keeps the others and the fragment
 * (`replacedAddress`), with `router.replace`: the server renders the page again from the URL, a link keeps the
 * choice, and the history gains no entry per toggle. `scroll: false` leaves the page where it is, so neither a toggle
 * nor a typed search moves it.
 */
export function useReplaceParam(): (key: string, value: string | undefined) => void {
  const router = useRouter();
  return (key, value) => router.replace(replacedAddress(window.location, key, value), { scroll: false });
}
