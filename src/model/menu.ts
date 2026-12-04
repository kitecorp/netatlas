import type { Fold } from './layout-choices';
import { type SpanKey, withSpan } from './span';

/**
 * Where the views column and the page fit side by side: the column's 224 px and the page's 560 px. The stylesheet
 * switches between the column and the phone's bar at the same width.
 */
export const WIDE_MENU_QUERY = '(min-width: 784px)';

/**
 * Whether the menu shows its words. With no choice made (`auto`) it shows on a window wide enough for it beside the
 * page and folds on a narrower one; a choice the person made holds at every width.
 */
export function menuShown(choice: Fold | 'auto', wide: boolean): boolean {
  return choice === 'auto' ? wide : choice === 'expanded';
}

export type View = 'overview' | 'workloads' | 'map' | 'policies' | 'traffic' | 'outbound' | 'findings';

export interface MenuGroup {
  /** The label above the group's views; the first group, Overview and Workloads, has none. */
  readonly group?: 'Network' | 'Security';
  readonly items: readonly { readonly view: View; readonly label: string }[];
}

/** The views column, in its order. A page that does not exist has no item, so every item opens a page. */
export const MENU: readonly MenuGroup[] = [
  {
    items: [
      { view: 'overview', label: 'Overview' },
      { view: 'workloads', label: 'Workloads' },
    ],
  },
  {
    group: 'Network',
    items: [
      { view: 'map', label: 'Policy map' },
      { view: 'policies', label: 'Policies' },
      { view: 'traffic', label: 'Traffic' },
      { view: 'outbound', label: 'Outbound' },
    ],
  },
  { group: 'Security', items: [{ view: 'findings', label: 'Findings' }] },
];

/** Only these views show a span of time, so a time chosen on one of them is carried to the other and nowhere else. */
const TIMED: ReadonlySet<View> = new Set<View>(['traffic', 'outbound']);

/**
 * The address of a view, of one cluster or of every cluster. The Overview shows every cluster, so it has one address.
 * The cluster's name is one path segment, encoded, so a name with a slash still opens its own page.
 */
export function viewHref(view: View, cluster?: string, time?: SpanKey): string {
  if (view === 'overview') return '/';
  const path = cluster === undefined ? `/${view}` : `/${view}/${encodeURIComponent(cluster)}`;
  return time !== undefined && TIMED.has(view) ? withSpan(path, time) : path;
}

/**
 * The cluster dropdown's choices: All clusters, then each cluster, opening the same view for it with the same time. The
 * Overview has no page per cluster, so a cluster chosen from it opens that cluster's Policy map. Outbound's search
 * (`search`, the plain value of `q`) still makes sense on another cluster, so its choices keep it, before the time, as
 * the page's own controls write them; no other view has that search, so theirs never carry it.
 */
export function clusterChoices(
  view: View,
  names: readonly string[],
  current?: string,
  time?: SpanKey,
  search = '',
): readonly { readonly label: string; readonly href: string; readonly current: boolean }[] {
  const each = view === 'overview' ? 'map' : view;
  const href = (cluster?: string): string => {
    const path = viewHref(cluster === undefined ? view : each, cluster);
    const searched = view === 'outbound' && search !== '' ? `${path}?${new URLSearchParams({ q: search }).toString()}` : path;
    return time !== undefined && TIMED.has(view) ? withSpan(searched, time) : searched;
  };
  return [{ label: 'All clusters', href: href(), current: current === undefined }, ...names.map((name) => ({ label: name, href: href(name), current: name === current }))];
}
