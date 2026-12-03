import { expect, it } from 'vitest';
import { offersNetatlasAccount } from './netatlas-account';

// The editor offers Apply and Create with netatlas's own account only where the server would take them: in mode writer,
// to a person who may change things with that account. Anyone else gets the token button alone, as mode viewer shows it.
it.each<[string, 'writer' | 'viewer', boolean, boolean]>([
  ['mode writer, a person who may', 'writer', true, true],
  ['mode writer, a person who may not', 'writer', false, false],
  ['mode viewer, a person who may', 'viewer', true, false],
  ['mode viewer, a person who may not', 'viewer', false, false],
])('offersNetatlasAccount, %s', (_name, installMode, writes, expected) => {
  expect(offersNetatlasAccount(installMode, writes)).toBe(expected);
});
