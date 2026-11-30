// The Traffic page holds two parts, read top to bottom: the Traffic map, then Outbound. Each part's id is the fragment
// its jump link and every address that opens it end with.

/** The id of the Traffic map part. */
export const TRAFFIC_MAP_PART = 'traffic-map';

/** The id of the Outbound part, the last part of the page. */
export const OUTBOUND_PART = 'outbound';

/**
 * The address of Outbound on the Traffic page: one cluster's page, or the page of every cluster without one, with the
 * search as given (empty, or starting `?`). It always starts with `/traffic` and the cluster's name is encoded, so no
 * address a person types can make it name another host or another path.
 */
export function outboundHref(cluster?: string, search = ''): string {
  const page = cluster ? `/traffic/${encodeURIComponent(cluster)}` : '/traffic';
  return `${page}${search}#${OUTBOUND_PART}`;
}
