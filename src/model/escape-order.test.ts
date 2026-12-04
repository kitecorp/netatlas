import { expect, it } from 'vitest';
import { escapeCloses, type EscapeCloses, type OpenParts } from './escape-order';

/** What is open on the page: the parts named, and nothing else. */
const open = (...parts: (keyof OpenParts)[]): OpenParts => ({
  dialog: parts.includes('dialog'),
  dropdown: parts.includes('dropdown'),
  drawer: parts.includes('drawer'),
  chosen: parts.includes('chosen'),
  full: parts.includes('full'),
  searchWithText: parts.includes('searchWithText'),
});

// Escape closes one thing per press: an open dropdown first, then the drawer, then the chosen workload on the Traffic
// map, then full screen. An open dialog and a search field holding text keep Escape for themselves.
it.each<[string, OpenParts, EscapeCloses]>([
  ['an open dialog and a search field with text keep Escape, whatever else is open', open('dialog', 'dropdown', 'drawer', 'full', 'searchWithText'), 'none'],
  ['a search field with text keeps Escape over an open dropdown', open('dropdown', 'searchWithText'), 'none'],
  ['an open dropdown closes before the drawer and full screen', open('dropdown', 'drawer', 'full'), 'dropdown'],
  ['the drawer closes before full screen', open('drawer', 'full'), 'drawer'],
  ['full screen ends last', open('full'), 'full'],
  ['with nothing open, Escape closes nothing', open(), 'none'],
  ['the drawer closes before the chosen workload is cleared', open('drawer', 'chosen', 'full'), 'drawer'],
  ['the chosen workload is cleared before full screen ends', open('chosen', 'full'), 'chosen'],
  ['an open dropdown closes before the drawer and the chosen workload', open('dropdown', 'drawer', 'chosen', 'full'), 'dropdown'],
  ['a search field with text keeps Escape over a chosen workload', open('chosen', 'searchWithText'), 'none'],
])('escapeCloses %#: %s', (_name, parts, expected) => {
  expect(escapeCloses(parts)).toBe(expected);
});
