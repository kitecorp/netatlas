import type { Fold } from './layout-choices';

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
