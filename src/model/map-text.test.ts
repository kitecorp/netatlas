import { expect, it } from 'vitest';
import { wrappedLines } from './map-text';

// 158 px, a box's inner width, holds 21 characters of 12 px JetBrains Mono (7.2 px each); a line starts at a space,
// and a word longer than a line breaks across lines.
it.each<[string, string, number, number]>([
  ['a text that fits', 'may call anything', 0, 1],
  ['a text one character too long, with a space to break at', 'may call anything here', 0, 2],
  ['a single word longer than a line', 'recommender-callers-of-tcp', 0, 2],
  ['any caller', 'any caller', 0, 1],
  ['an empty text', '', 0, 0],
  // The open and vulnerable mark's 12 px dot leaves its first line 20 characters.
  ['a first line shortened by a dot', 'open and vulnerable x', 12, 2],
])('the lines a text wraps to %#: %s', (_n, text, indent, expected) => expect(wrappedLines(text, 158, indent)).toBe(expected));
