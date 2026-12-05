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
  menu: parts.includes('menu'),
});

// Escape closes one thing per press: an open dropdown first (the cluster's list in the bar among them), then the drawer,
// then the chosen workload on the Traffic map, then full screen, and the phone's open menu list last, once nothing on
// the page is open, so a press closes what the person sees. An open dialog and a search field holding text keep Escape
// for themselves.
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
  // The cluster's list in the bar is a dropdown: it closes before the phone's menu list.
  ["an open dropdown, the cluster's list among them, closes before the phone's menu list and the drawer", open('dropdown', 'menu', 'drawer'), 'dropdown'],
  ["the drawer closes before the phone's menu list, the chosen workload and full screen", open('menu', 'drawer', 'chosen', 'full'), 'drawer'],
  ["the drawer closes before the phone's menu list", open('menu', 'drawer'), 'drawer'],
  ["full screen ends before the phone's menu list closes", open('menu', 'full'), 'full'],
  ["the chosen workload is cleared before the phone's menu list closes", open('menu', 'chosen'), 'chosen'],
  ["the phone's menu list closes when nothing on the page is open", open('menu'), 'menu'],
  ["a search field with text keeps Escape over the phone's menu list", open('menu', 'searchWithText'), 'none'],
  ["an open dialog keeps Escape over the phone's menu list", open('dialog', 'menu'), 'none'],
])('escapeCloses %#: %s', (_name, parts, expected) => {
  expect(escapeCloses(parts)).toBe(expected);
});
