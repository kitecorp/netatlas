import type { PressTarget } from '@/model/dropdowns';
import type { OpenParts } from '@/model/escape-order';

/**
 * The page's dropdowns are disclosures drawn as pickers: the cluster picker, the editor's policy picker, the map's
 * Namespaces and Lines, and the findings' filters. Only an open one is a dropdown a press outside or Escape closes.
 */
const OPEN_DROPDOWN = 'details.picker[open]';

/** A press on any of these acts by itself, so a dropdown it lands outside of closes and lets it act. */
const CONTROL = 'a, button, summary, input, select, textarea, label';

/**
 * A native dialog that is open, or an element that is a dialog by its role (the editor's rule form is one), which is
 * open only while it is drawn: a node kept on the page but hidden has no boxes.
 */
const DIALOG = 'dialog[open], [role="dialog"]';
const openDialog = (doc: Document): boolean => [...doc.querySelectorAll(DIALOG)].some((el) => el.getClientRects().length > 0);

export const openDropdowns = (doc: Document): HTMLDetailsElement[] => [...doc.querySelectorAll<HTMLDetailsElement>(OPEN_DROPDOWN)];

/** The summary that opens and closes the dropdown, not one of a disclosure inside its list. */
export const summaryOf = (dropdown: HTMLDetailsElement): HTMLElement | null => dropdown.querySelector(':scope > summary');

/** What is open on the page, read from the DOM each time, since the map, the drawer and full screen each keep their own. */
export function readOpenParts(doc: Document): OpenParts {
  const focused = doc.activeElement;
  return {
    dialog: openDialog(doc),
    dropdown: doc.querySelector(OPEN_DROPDOWN) !== null,
    drawer: doc.querySelector('[data-drawer="open"]') !== null,
    // The Traffic map's row for a chosen workload is always there, and carries this mark only while one is chosen.
    chosen: doc.querySelector('[data-chosen-line]') !== null,
    full: doc.documentElement.hasAttribute('data-full'),
    searchWithText: focused instanceof HTMLInputElement && focused.type === 'search' && focused.value !== '',
    // The frame carries this mark only while the window is narrow and the list open: a wide window ignores the list.
    menu: doc.querySelector('[data-menu-list="open"]') !== null,
  };
}

/**
 * Where a press on `target` lands, seen from one open dropdown. A workload's box is its link (`data-workload`); the
 * map's empty ground is React Flow's pane where no box is, its lines included, since a drag there moves the map.
 */
export function pressTarget(target: Element, dropdown: HTMLDetailsElement): PressTarget {
  const summary = summaryOf(dropdown);
  if (summary?.contains(target)) return 'own-summary';
  if (dropdown.contains(target)) return 'inside';
  if (target.closest('[data-workload]')) return 'box';
  if (target.closest(CONTROL)) return 'control';
  if (target.closest('.react-flow__pane') && !target.closest('.react-flow__node')) return 'map-ground';
  return 'elsewhere';
}
