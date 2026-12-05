/** What is open on the page, as far as Escape is concerned. */
export interface OpenParts {
  readonly dialog: boolean;
  readonly dropdown: boolean;
  readonly drawer: boolean;
  /** A workload is chosen on the Traffic map, which then draws only its calls. */
  readonly chosen: boolean;
  readonly full: boolean;
  /** The focus is in a search field that holds text, whose Escape clears it. */
  readonly searchWithText: boolean;
  /** The phone's list of pages is open under the bar. */
  readonly menu: boolean;
}

export type EscapeCloses = 'none' | 'dropdown' | 'menu' | 'drawer' | 'chosen' | 'full';

/**
 * What one press of Escape closes: one thing at a time, the innermost first, so a person who presses it twice to close
 * a dropdown does not also leave full screen. An open dialog and a search field holding text keep Escape for
 * themselves, as the browser gives it to them.
 */
export function escapeCloses(open: OpenParts): EscapeCloses {
  if (open.dialog || open.searchWithText) return 'none';
  // The cluster's list in the bar is a dropdown too, so it closes before the phone's list it sits beside.
  if (open.dropdown) return 'dropdown';
  if (open.drawer) return 'drawer';
  // A choice is cleared before full screen ends, so a person in full screen sees every call again and stays there.
  if (open.chosen) return 'chosen';
  if (open.full) return 'full';
  // The phone's list of pages closes last, once nothing on the page is open, so a press closes what the person is
  // working in on the page before the list they came from.
  if (open.menu) return 'menu';
  return 'none';
}
