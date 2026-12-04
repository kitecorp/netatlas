import { keepsParam } from '@/model/flow';

/**
 * The page's address once one parameter is written, or removed given undefined, with the others kept: the query alone
 * while one is left, else the bare pathname, so that removing the last parameter leaves no `?`. The fragment is kept
 * at the end, so a choice made after a jump to a part of a page, such as the Traffic map, still opens at that part.
 */
export function replacedAddress(at: { pathname: string; search: string; hash: string }, key: string, value: string | undefined): string {
  const params = new URLSearchParams(at.search);
  if (value === undefined) params.delete(key);
  else params.set(key, value);
  // The links of the page drop a time it does not show by the same rule, so the address never names one.
  for (const k of new Set(params.keys())) {
    const first = params.get(k);
    if (first !== null && !keepsParam(k, first)) params.delete(k);
  }
  const query = params.toString();
  return `${query ? `?${query}` : at.pathname}${at.hash}`;
}
