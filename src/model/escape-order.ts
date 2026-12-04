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
}

export type EscapeCloses = 'none' | 'dropdown' | 'drawer' | 'chosen' | 'full';

/**
 * What one press of Escape closes: one thing at a time, the innermost first, so a person who presses it twice to close
 * a dropdown does not also leave full screen. An open dialog and a search field holding text keep Escape for
 * themselves, as the browser gives it to them.
 */
export function escapeCloses(open: OpenParts): EscapeCloses {
  if (open.dialog || open.searchWithText) return 'none';
  if (open.dropdown) return 'dropdown';
  if (open.drawer) return 'drawer';
  // A choice is cleared before full screen ends, so a person in full screen sees every call again and stays there.
  if (open.chosen) return 'chosen';
  if (open.full) return 'full';
  return 'none';
}
