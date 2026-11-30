/**
 * The page's address once one parameter is written, or removed given undefined, with the others kept: the query alone
 * while one is left, else the bare pathname, so that removing the last parameter leaves no `?`. The fragment is kept
 * at the end, so a search typed in Outbound, the last part of the Traffic page, still opens at that part.
 */
export function replacedAddress(at: { pathname: string; search: string; hash: string }, key: string, value: string | undefined): string {
  const params = new URLSearchParams(at.search);
  if (value === undefined) params.delete(key);
  else params.set(key, value);
  const query = params.toString();
  return `${query ? `?${query}` : at.pathname}${at.hash}`;
}
