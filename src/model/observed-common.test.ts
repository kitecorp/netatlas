import { expect, it } from 'vitest';
import { nameText } from './observed-common';

// Kubescape records a full DNS name with its final dot, and a sentence that shows it that way reads as if it ended at
// the name. A name that is only a dot, or that is empty, has nothing before a dot to show, so it is shown as it is.
it.each<[string, string]>([
  ['outside-http.example.', 'outside-http.example'],
  ['outside-http.example', 'outside-http.example'],
  ['.', '.'],
  ['', ''],
])('nameText(%j)', (name, expected) => {
  expect(nameText(name)).toBe(expected);
});
