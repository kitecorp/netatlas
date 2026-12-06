import type { Fold } from './layout-choices';
import { type SpanKey, withSpan } from './span';

/**
 * Where the views column and the page fit side by side: the column's 224 px and the page's 560 px. The stylesheet
 * switches between the column and the phone's bar at the same width.
 */
export const WIDE_MENU_QUERY = '(min-width: 784px)';

/**
 * Whether the menu shows its words. On a wide window the kept choice decides, and with no choice made (`auto`) the
 * column shows. On a narrower window the menu is the phone's bar, and its list of pages shows only while it is open:
 * a phone starts every page with the page itself under the bar, whatever was chosen on a wide window, because the list
 * pushes the page down.
 */
export function menuShown(choice: Fold | 'auto', wide: boolean, listOpen: boolean): boolean {
  return wide ? choice !== 'collapsed' : listOpen;
}

/** What one press of the Menu button leaves: the kept choice, whether the phone's list is open, and what to remember. */
export interface MenuPress {
  readonly choice: Fold | 'auto';
  readonly listOpen: boolean;
  /** The choice the layout cookie remembers, or null where the press changes only the page's own state. */
  readonly write: Fold | null;
}

/**
 * On a wide window a press folds or opens the column and remembers it. It also closes a list left open on a phone:
 * nothing follows the window's width, so that list may still be open, and closing it here means a window narrowed
 * later starts folded. On a phone a press opens or closes the list alone and remembers nothing, so the next page
 * starts folded and the choice made on a wide window is kept for it.
 */
export function menuPress(choice: Fold | 'auto', wide: boolean, listOpen: boolean): MenuPress {
  if (!wide) return { choice, listOpen: !listOpen, write: null };
  const next: Fold = menuShown(choice, true, listOpen) ? 'collapsed' : 'expanded';
  return { choice: next, listOpen: false, write: next };
}

/** Every view with a page. A view may have a page before it has a menu item: MENU alone decides the items. */
export type View = 'overview' | 'workloads' | 'map' | 'policies' | 'traffic' | 'outbound' | 'exposure' | 'findings' | 'alerts' | 'access';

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
      { view: 'exposure', label: 'Exposure' },
    ],
  },
  {
    group: 'Security',
    items: [
      { view: 'findings', label: 'Findings' },
      { view: 'alerts', label: 'Alerts' },
      { view: 'access', label: 'Access' },
    ],
  },
];

/**
 * A view's name as its menu item carries it, which its heading and its titles read, so a view renamed in the menu is
 * renamed everywhere. A view that has a page before it has an item is named by its id.
 */
export const viewName = (view: View): string => MENU.flatMap((g) => g.items).find((i) => i.view === view)?.label ?? view;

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
